// @effect-diagnostics nodeBuiltinImport:off,preferSchemaOverJson:off - the vault exporter writes app-owned Markdown and Obsidian JSON config files.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  WebRuntimeAnnotation,
  WebRuntimeExchangeDetail,
  WebRuntimeGraphNeighborhood,
  WebRuntimeGraphPage,
  WebRuntimeRpcError,
  WebRuntimeTrafficPage,
  type WebRuntimeGraphEdge,
  type WebRuntimeGraphNode,
  type WebRuntimeObsidianExportInput,
  type WebRuntimeObsidianExportResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { decodeWebRuntimeResponse, webRuntimeRpcFailure } from "./WebRuntimeBridge.ts";
import type { WebRuntimeClient } from "./WebRuntimeClient.ts";

const GRAPH_KINDS = ["host", "origin", "route", "operation", "parameter", "websocket"] as const;
const GRAPH_PAGE_LIMIT = 500;
const MAX_EXCHANGES_PER_NODE = 2;
const MAX_TOTAL_EXCHANGES = 200;
const BODY_PREVIEW_LIMIT = 2_000;
const HEADER_PREVIEW_LIMIT = 4_000;
const EXPORT_MARKER = ".erebus-obsidian-export.json";
const EXPORT_VERSION = 1;
const KIND_DIRS: Readonly<Record<string, string>> = {
  host: "hosts",
  origin: "origins",
  route: "routes",
  operation: "operations",
  parameter: "parameters",
  websocket: "websockets",
};

interface ExportNode extends WebRuntimeGraphNode {
  readonly inScope: boolean;
  readonly file: string;
}

interface ExportEvidence {
  readonly detail: WebRuntimeExchangeDetail;
}

function hashSuffix(value: string): string {
  return NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, 8);
}

function slugPart(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 52);
  return slug.length > 0 ? slug : "node";
}

function graphPartitionHost(node: WebRuntimeGraphNode): string | null {
  if (node.kind === "host") {
    const label = node.label.trim().toLowerCase();
    return label.length > 0 ? label : null;
  }
  if (node.kind !== "origin") return null;
  try {
    return new URL(node.label).host.toLowerCase();
  } catch {
    return null;
  }
}

function readableNodeSlug(node: WebRuntimeGraphNode): string {
  if (node.kind === "route") {
    return node.label === "/" ? "root" : slugPart(node.label);
  }
  if (node.kind === "parameter") {
    const metadata =
      node.metadata !== null && typeof node.metadata === "object"
        ? (node.metadata as Record<string, unknown>)
        : {};
    const location = typeof metadata.location === "string" ? metadata.location : "";
    const name = typeof metadata.name === "string" ? metadata.name : node.label;
    return slugPart(location ? `${location}-${name}` : name);
  }
  return slugPart(node.label);
}

function vaultLink(node: ExportNode, label = node.label): string {
  return `[[${node.file}|${label.replaceAll("]", "\\]")}]]`;
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}

function truncate(value: string, limit: number): string {
  return value.length <= limit
    ? value
    : `${value.slice(0, limit)}\n… truncated (${value.length} bytes)`;
}

function headerBlock(
  headers: ReadonlyArray<{ readonly name: string; readonly value: string }>,
): string {
  if (headers.length === 0) return "_None._";
  return `\`\`\`http\n${truncate(
    headers.map((header) => `${header.name}: ${header.value}`).join("\n"),
    HEADER_PREVIEW_LIMIT,
  )}\n\`\`\``;
}

function bodyBlock(body: WebRuntimeExchangeDetail["requestBody"], includeBodies: boolean): string {
  if (body === null) return "_No body._";
  const details = [
    `state: ${body.state}`,
    `size: ${body.capturedSize}/${body.originalSize} bytes`,
    ...(body.mime ? [`mime: ${body.mime}`] : []),
    ...(body.reason ? [`reason: ${body.reason}`] : []),
  ];
  const preview =
    includeBodies && body.textPreview
      ? `\n\n\`\`\`\n${truncate(body.textPreview, BODY_PREVIEW_LIMIT)}\n\`\`\``
      : "";
  return `${details.join("  \n")}${preview}`;
}

function parseOperation(
  canonicalKey: string,
): { method: string; host: string; path: string } | null {
  if (!canonicalKey.startsWith("operation:")) return null;
  const remainder = canonicalKey.slice("operation:".length);
  const separator = remainder.indexOf(":");
  if (separator <= 0) return null;
  const method = remainder.slice(0, separator).toUpperCase();
  const urlText = remainder.slice(separator + 1);
  try {
    const url = new URL(urlText);
    return { method, host: url.host, path: url.pathname };
  } catch {
    return null;
  }
}

function noteFrontmatter(node: ExportNode): string {
  return [
    "---",
    "type: erebus-web-node",
    `kind: ${node.kind}`,
    `nodeId: ${yamlString(node.id)}`,
    `canonicalKey: ${yamlString(node.canonicalKey)}`,
    `label: ${yamlString(node.label)}`,
    `firstSeen: ${yamlString(node.firstSeen)}`,
    `lastSeen: ${yamlString(node.lastSeen)}`,
    `evidenceCount: ${node.evidenceCount}`,
    `inScope: ${node.inScope}`,
    `exportVersion: ${EXPORT_VERSION}`,
    "tags:",
    "  - erebus",
    `  - ${node.kind}`,
    ...(node.inScope ? ["  - in-scope"] : []),
    "---",
  ].join("\n");
}

function edgeLine(
  direction: "out" | "in",
  edge: WebRuntimeGraphEdge,
  nodesById: ReadonlyMap<string, ExportNode>,
): string | null {
  const otherId = direction === "out" ? edge.targetId : edge.sourceId;
  const other = nodesById.get(otherId);
  if (!other) return null;
  return `- ${direction === "out" ? "→" : "←"} \`${edge.kind}\` ${vaultLink(other)}`;
}

function renderNote(input: {
  readonly node: ExportNode;
  readonly nodesById: ReadonlyMap<string, ExportNode>;
  readonly edges: ReadonlyArray<WebRuntimeGraphEdge>;
  readonly annotations: ReadonlyArray<{
    readonly body: string;
    readonly tags: ReadonlyArray<string>;
  }>;
  readonly evidence: ReadonlyArray<ExportEvidence>;
  readonly includeBodies: boolean;
}): string {
  const { node } = input;
  const outgoing = input.edges.filter((edge) => edge.sourceId === node.id);
  const incoming = input.edges.filter((edge) => edge.targetId === node.id);
  const edgeLines = [
    ...outgoing
      .map((edge) => edgeLine("out", edge, input.nodesById))
      .filter((line): line is string => line !== null),
    ...incoming
      .map((edge) => edgeLine("in", edge, input.nodesById))
      .filter((line): line is string => line !== null),
  ];
  const sections = [noteFrontmatter(node), `# ${node.label}`, ""];

  if (edgeLines.length > 0) {
    sections.push("## Connections", "", ...edgeLines, "");
  }

  sections.push("## Metadata", "", "```json", JSON.stringify(node.metadata, null, 2), "```", "");

  if (input.annotations.length > 0) {
    sections.push("## Notes", "");
    for (const annotation of input.annotations) {
      sections.push(
        annotation.tags.length > 0
          ? `> ${annotation.body.replaceAll("\n", "\n> ")}\n>\n> ${annotation.tags.map((tag) => `#${tag}`).join(" ")}`
          : `> ${annotation.body.replaceAll("\n", "\n> ")}`,
        "",
      );
    }
  }

  if (input.evidence.length > 0) {
    sections.push("## Evidence", "");
    for (const { detail } of input.evidence) {
      const summary = detail.summary;
      sections.push(
        `### ${summary.method} ${summary.url} — ${summary.status ?? "no response"}`,
        "",
        `Captured: ${summary.capturedAt}  `,
        `Scope: ${summary.scope}  `,
        `Duration: ${summary.durationMs ?? "unknown"} ms`,
        "",
        "**Request headers**",
        "",
        headerBlock(detail.requestHeaders),
        "",
        "**Request body**",
        "",
        bodyBlock(detail.requestBody, input.includeBodies),
        "",
        "**Response headers**",
        "",
        headerBlock(detail.responseHeaders),
        "",
        "**Response body**",
        "",
        bodyBlock(detail.responseBody, input.includeBodies),
        "",
      );
      if (detail.error) {
        sections.push(`> Error: ${detail.error}`, "");
      }
    }
  }

  return `${sections.join("\n").trimEnd()}\n`;
}

const ensureDirectory = (directory: string): Effect.Effect<void, WebRuntimeRpcError> =>
  Effect.tryPromise({
    try: () => NodeFSP.mkdir(directory, { recursive: true }),
    catch: (cause) =>
      new WebRuntimeRpcError({
        code: "unavailable",
        operation: "export Obsidian vault",
        message: `Could not create ${directory}: ${String(cause)}`,
      }),
  }).pipe(Effect.asVoid);

const writeText = (file: string, text: string): Effect.Effect<void, WebRuntimeRpcError> =>
  Effect.tryPromise({
    try: () => NodeFSP.writeFile(file, text, "utf8"),
    catch: (cause) =>
      new WebRuntimeRpcError({
        code: "unavailable",
        operation: "export Obsidian vault",
        message: `Could not write ${file}: ${String(cause)}`,
      }),
  }).pipe(Effect.asVoid);

const readMarker = (directory: string): Effect.Effect<string | null> =>
  Effect.tryPromise({
    try: async () => {
      try {
        return await NodeFSP.readFile(NodePath.join(directory, EXPORT_MARKER), "utf8");
      } catch {
        return null;
      }
    },
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));

const targetDirectory = (workspaceRoot: string, requested: string | undefined): string => {
  if (!requested || requested.trim().length === 0) {
    return NodePath.join(workspaceRoot, "web-obsidian");
  }
  return NodePath.isAbsolute(requested)
    ? NodePath.resolve(requested)
    : NodePath.resolve(workspaceRoot, requested);
};

const markerText = (generatedAt: string): string =>
  JSON.stringify({ version: EXPORT_VERSION, generatedAt });

const EXPLORER_BASE_FILE = "Erebus Explorer.base";
const GRAPH_COLORS: ReadonlyArray<{ readonly kind: string; readonly rgb: number }> = [
  { kind: "host", rgb: 0x3b82f6 },
  { kind: "origin", rgb: 0x06b6d4 },
  { kind: "route", rgb: 0x22c55e },
  { kind: "operation", rgb: 0xf59e0b },
  { kind: "parameter", rgb: 0xa855f7 },
  { kind: "websocket", rgb: 0xec4899 },
];

const explorerBaseText = `filters:
  and:
    - 'file.ext == "md"'
    - kind
properties:
  file.name:
    displayName: Note
  kind:
    displayName: Kind
  label:
    displayName: Label
  evidenceCount:
    displayName: Evidence
  inScope:
    displayName: In scope
  firstSeen:
    displayName: First seen
  lastSeen:
    displayName: Last seen
views:
  - type: table
    name: All nodes
    limit: 2000
    groupBy:
      property: kind
      direction: ASC
    order:
      - file.name
      - kind
      - label
      - evidenceCount
      - lastSeen
  - type: table
    name: In scope
    limit: 2000
    filters: 'inScope == true'
    groupBy:
      property: kind
      direction: ASC
    order:
      - file.name
      - kind
      - label
      - evidenceCount
      - lastSeen
  - type: table
    name: Hosts and origins
    limit: 500
    filters: 'kind == "host" or kind == "origin"'
    order:
      - file.name
      - kind
      - evidenceCount
      - lastSeen
  - type: table
    name: Routes and operations
    limit: 2000
    filters: 'kind == "route" or kind == "operation"'
    groupBy:
      property: kind
      direction: ASC
    order:
      - file.name
      - label
      - evidenceCount
      - lastSeen
  - type: table
    name: Parameters
    limit: 2000
    filters: 'kind == "parameter"'
    order:
      - file.name
      - label
      - evidenceCount
      - lastSeen
  - type: table
    name: WebSockets
    limit: 500
    filters: 'kind == "websocket"'
    order:
      - file.name
      - label
      - evidenceCount
      - lastSeen
`;

const ensureGraphColors = (directory: string): Effect.Effect<void, never> =>
  Effect.promise(async () => {
    const graphDirectory = NodePath.join(directory, ".obsidian");
    const graphPath = NodePath.join(graphDirectory, "graph.json");
    await NodeFSP.mkdir(graphDirectory, { recursive: true }).catch(() => undefined);
    let config: Record<string, unknown> = {};
    try {
      // @effect-diagnostics-next-line preferSchemaOverJson:off - Obsidian graph settings are an external JSON document.
      const parsed: unknown = JSON.parse(await NodeFSP.readFile(graphPath, "utf8"));
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        config = parsed as Record<string, unknown>;
      }
    } catch {
      config = {};
    }
    const groups = Array.isArray(config.colorGroups)
      ? (config.colorGroups as Array<Record<string, unknown>>)
      : [];
    const existing = new Set(
      groups
        .map((group) => group.query)
        .filter((query): query is string => typeof query === "string"),
    );
    for (const color of GRAPH_COLORS) {
      const query = `[kind:${color.kind}]`;
      if (existing.has(query)) continue;
      groups.push({ query, color: { a: 1, rgb: color.rgb } });
    }
    config.colorGroups = groups;
    // @effect-diagnostics-next-line preferSchemaOverJson:off - Obsidian reads its own JSON settings format.
    await NodeFSP.writeFile(graphPath, `${JSON.stringify(config, null, 2)}\n`, "utf8").catch(
      () => undefined,
    );
  });

export const exportObsidianVault = (input: {
  readonly runtime: WebRuntimeClient["Service"];
  readonly options: WebRuntimeObsidianExportInput;
}): Effect.Effect<WebRuntimeObsidianExportResult, WebRuntimeRpcError> =>
  Effect.gen(function* () {
    const workspaceRoot = yield* input.runtime.activeWorkspaceRoot.pipe(
      Effect.mapError((error) => webRuntimeRpcFailure("export Obsidian vault", error)),
    );
    const directory = targetDirectory(workspaceRoot, input.options.directory);
    const marker = yield* readMarker(directory);
    if (marker === null) {
      const existing = yield* Effect.promise(() =>
        NodeFSP.readdir(directory).catch(() => [] as string[]),
      );
      if (existing.length > 0) {
        return yield* new WebRuntimeRpcError({
          code: "unavailable",
          operation: "export Obsidian vault",
          message: `Refusing to overwrite ${directory}: it exists without an Erebus export marker.`,
        });
      }
    }

    const requestGraph = (path: string) =>
      input.runtime.requestJsonForWorkspace(workspaceRoot, path).pipe(
        Effect.mapError((error) => webRuntimeRpcFailure("export Obsidian vault", error)),
        Effect.flatMap((value) =>
          decodeWebRuntimeResponse("export Obsidian vault", WebRuntimeGraphPage, value),
        ),
      );
    const requestNeighborhood = (id: string) =>
      input.runtime
        .requestJsonForWorkspace(workspaceRoot, `/v1/map/${encodeURIComponent(id)}`)
        .pipe(
          Effect.mapError((error) => webRuntimeRpcFailure("export Obsidian vault", error)),
          Effect.flatMap((value) =>
            decodeWebRuntimeResponse("export Obsidian vault", WebRuntimeGraphNeighborhood, value),
          ),
        );

    const graphPath = (
      kind: string,
      text?: string,
      scope?: "in_scope" | "out_of_scope" | "unknown",
    ): string => {
      const query = new URLSearchParams({ limit: String(GRAPH_PAGE_LIMIT), kind });
      if (text !== undefined) query.set("text", text);
      if (scope !== undefined) query.set("scope", scope);
      return `/v1/map?${query.toString()}`;
    };
    const structuralKinds = ["host", "origin", "websocket"] as const;
    const partitionedKinds = ["route", "operation", "parameter"] as const;
    // Host and origin pages are bounded well below the page limit in practice.
    // Routes, operations, and parameters can exceed it, so fetch them per host
    // to keep every captured node in the export instead of only the most recent
    // 500. The map text filter matches the host inside canonical URLs.
    const structuralPages = yield* Effect.forEach(
      structuralKinds,
      (kind) => requestGraph(graphPath(kind)),
      { concurrency: 3 },
    );
    const scopedStructuralPages = yield* Effect.forEach(
      structuralKinds,
      (kind) => requestGraph(graphPath(kind, undefined, "in_scope")),
      { concurrency: 3 },
    );
    const outOfScopeStructuralPages = yield* Effect.forEach(
      structuralKinds,
      (kind) => requestGraph(graphPath(kind, undefined, "out_of_scope")),
      { concurrency: 3 },
    );
    const partitionHosts = new Set<string>();
    for (const node of structuralPages.flatMap((page) => page.nodes)) {
      const host = graphPartitionHost(node);
      if (host !== null) partitionHosts.add(host);
    }
    const partitionRequests = partitionedKinds.flatMap((kind) =>
      [...partitionHosts].map((host) => ({ kind, host })),
    );
    const partitionPages = yield* Effect.forEach(
      partitionRequests,
      ({ kind, host }) => requestGraph(graphPath(kind, `://${host}`)),
      { concurrency: 8 },
    );
    const scopedPartitionPages = yield* Effect.forEach(
      partitionRequests,
      ({ kind, host }) => requestGraph(graphPath(kind, `://${host}`, "in_scope")),
      { concurrency: 8 },
    );
    const outOfScopePartitionPages = yield* Effect.forEach(
      partitionRequests,
      ({ kind, host }) => requestGraph(graphPath(kind, `://${host}`, "out_of_scope")),
      { concurrency: 8 },
    );
    const pages = [...structuralPages, ...partitionPages];
    const scopedPages = [...scopedStructuralPages, ...scopedPartitionPages];
    const outOfScopePages = [...outOfScopeStructuralPages, ...outOfScopePartitionPages];
    const inScopeIds = new Set(scopedPages.flatMap((page) => page.nodes.map((node) => node.id)));
    const outOfScopeIds = new Set(
      outOfScopePages.flatMap((page) => page.nodes.map((node) => node.id)),
    );
    const uniqueNodes = new Map<string, WebRuntimeGraphNode>();
    for (const page of pages) {
      for (const node of page.nodes) {
        if (outOfScopeIds.has(node.id)) continue;
        uniqueNodes.set(node.id, node);
      }
    }
    const usedNames = new Map<string, Set<string>>();
    const nodesById = new Map<string, ExportNode>();
    for (const node of uniqueNodes.values()) {
      const directory = KIND_DIRS[node.kind] ?? "nodes";
      const names = usedNames.get(directory) ?? new Set<string>();
      const base = readableNodeSlug(node);
      const name = names.has(base) ? `${base}-${hashSuffix(node.id)}` : base;
      names.add(name);
      usedNames.set(directory, names);
      nodesById.set(node.id, {
        ...node,
        inScope: inScopeIds.has(node.id),
        file: `${directory}/${name}`,
      });
    }

    const edgeCenters = [...nodesById.values()].filter(
      (node) => node.kind === "origin" || node.kind === "operation" || node.kind === "websocket",
    );
    const neighborhoods = yield* Effect.forEach(
      edgeCenters,
      (node) => requestNeighborhood(node.id),
      { concurrency: 8 },
    );
    const edges = new Map<string, WebRuntimeGraphEdge>();
    for (const neighborhood of neighborhoods) {
      for (const edge of neighborhood.edges) {
        edges.set(`${edge.sourceId}\u0000${edge.targetId}\u0000${edge.kind}`, edge);
      }
    }
    // The export excludes out-of-scope nodes, so drop any edge that now points
    // at a node that is not in the vault.
    for (const [key, edge] of edges) {
      if (!nodesById.has(edge.sourceId) || !nodesById.has(edge.targetId)) {
        edges.delete(key);
      }
    }

    const annotations = yield* input.runtime
      .requestJsonForWorkspace(workspaceRoot, "/v1/annotations?limit=500")
      .pipe(
        Effect.mapError((error) => webRuntimeRpcFailure("export Obsidian vault", error)),
        Effect.flatMap((value) =>
          decodeWebRuntimeResponse(
            "export Obsidian vault",
            Schema.Array(WebRuntimeAnnotation),
            value,
          ),
        ),
      );
    const annotationsByNode = new Map<
      string,
      Array<{ body: string; tags: ReadonlyArray<string> }>
    >();
    for (const annotation of annotations) {
      if (annotation.targetType !== "graph_node") continue;
      const list = annotationsByNode.get(annotation.targetId) ?? [];
      list.push({ body: annotation.body, tags: annotation.tags });
      annotationsByNode.set(annotation.targetId, list);
    }

    const perNode = Math.min(input.options.maxExchangesPerNode ?? MAX_EXCHANGES_PER_NODE, 10);
    const evidenceByNode = new Map<string, ExportEvidence[]>();
    let remaining = MAX_TOTAL_EXCHANGES;
    for (const node of nodesById.values()) {
      if (node.kind !== "operation" || perNode === 0 || remaining <= 0) continue;
      const parsed = parseOperation(node.canonicalKey);
      if (!parsed) continue;
      const query = new URLSearchParams({
        limit: String(Math.min(perNode, remaining)),
        method: parsed.method,
        host: parsed.host,
        path: parsed.path,
      });
      const traffic = yield* input.runtime
        .requestJsonForWorkspace(workspaceRoot, `/v1/traffic?${query.toString()}`)
        .pipe(
          Effect.mapError((error) => webRuntimeRpcFailure("export Obsidian vault", error)),
          Effect.flatMap((value) =>
            decodeWebRuntimeResponse("export Obsidian vault", WebRuntimeTrafficPage, value),
          ),
        );
      const evidence: ExportEvidence[] = [];
      for (const item of traffic.items.slice(0, Math.min(perNode, remaining))) {
        const detail = yield* input.runtime
          .requestJsonForWorkspace(workspaceRoot, `/v1/traffic/${encodeURIComponent(item.id)}`)
          .pipe(
            Effect.mapError((error) => webRuntimeRpcFailure("export Obsidian vault", error)),
            Effect.flatMap((value) =>
              decodeWebRuntimeResponse("export Obsidian vault", WebRuntimeExchangeDetail, value),
            ),
          );
        evidence.push({ detail });
        remaining -= 1;
      }
      if (evidence.length > 0) evidenceByNode.set(node.id, evidence);
    }

    yield* ensureDirectory(directory);
    for (const kind of GRAPH_KINDS) {
      yield* ensureDirectory(NodePath.join(directory, KIND_DIRS[kind] ?? "nodes"));
    }

    const written = new Set<string>();
    let noteCount = 0;
    for (const node of nodesById.values()) {
      const file = NodePath.join(directory, `${node.file}.md`);
      const text = renderNote({
        node,
        nodesById,
        edges: [...edges.values()],
        annotations: annotationsByNode.get(node.id) ?? [],
        evidence: evidenceByNode.get(node.id) ?? [],
        includeBodies: input.options.includeBodies ?? true,
      });
      yield* writeText(file, text);
      written.add(file);
      noteCount += 1;
    }

    const generatedAt = DateTime.formatIso(yield* DateTime.now);
    const hostNodes = [...nodesById.values()]
      .filter((node) => node.kind === "host")
      .sort((left, right) => left.label.localeCompare(right.label));
    const indexText = [
      "---",
      "type: erebus-web-index",
      `exportVersion: ${EXPORT_VERSION}`,
      "tags:",
      "  - erebus",
      "  - web-map",
      "---",
      "# Erebus web map",
      "",
      `Nodes: ${nodesById.size} · Edges: ${edges.size} · Generated: ${generatedAt}`,
      "",
      "## Hosts",
      "",
      ...(hostNodes.length > 0
        ? hostNodes.map((node) => `- ${vaultLink(node)} (${node.evidenceCount} observations)`)
        : ["_No hosts captured._"]),
      "",
      "## Kinds",
      "",
      ...GRAPH_KINDS.map((kind) => {
        const count = [...nodesById.values()].filter((node) => node.kind === kind).length;
        return `- ${kind}: ${count}`;
      }),
    ].join("\n");
    yield* writeText(NodePath.join(directory, "index.md"), `${indexText}\n`);
    written.add(NodePath.join(directory, "index.md"));
    noteCount += 1;
    yield* writeText(NodePath.join(directory, EXPLORER_BASE_FILE), explorerBaseText);
    written.add(NodePath.join(directory, EXPLORER_BASE_FILE));
    noteCount += 1;
    yield* ensureGraphColors(directory);

    const cleanDirectory = async (current: string, isRoot: boolean): Promise<void> => {
      const entries = await NodeFSP.readdir(current, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const full = NodePath.join(current, entry.name);
        if (entry.isDirectory()) {
          if (Object.values(KIND_DIRS).includes(entry.name)) await cleanDirectory(full, false);
          continue;
        }
        if (!isRoot && entry.isFile() && entry.name.endsWith(".md") && !written.has(full)) {
          await NodeFSP.rm(full, { force: true });
        }
      }
    };
    yield* Effect.tryPromise({
      try: () => cleanDirectory(directory, true),
      catch: (cause) =>
        new WebRuntimeRpcError({
          code: "unavailable",
          operation: "export Obsidian vault",
          message: `Could not clean stale notes in ${directory}: ${String(cause)}`,
        }),
    });

    yield* writeText(NodePath.join(directory, EXPORT_MARKER), markerText(generatedAt));

    return {
      directory,
      nodeCount: nodesById.size,
      edgeCount: edges.size,
      noteCount,
    };
  }).pipe(Effect.withSpan("webRuntime.exportObsidianVault"));
