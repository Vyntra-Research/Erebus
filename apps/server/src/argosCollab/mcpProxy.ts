// @effect-diagnostics nodeBuiltinImport:off - Standalone MCP proxy logic shared with tests and the stdio entrypoint.
import {
  argosCollabRoot,
  canonicalWorkspaceRoot,
  isPathInside,
  loadRemoteBases,
  remoteBaseId,
  resolveWorkspaceBinding,
  type ArgosCollabResolvedRemoteBase,
} from "./shared.ts";

export type JsonObject = Record<string, unknown>;

export interface JsonRpcError {
  readonly code?: number;
  readonly message?: string;
  readonly data?: unknown;
}

export interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: JsonObject;
}

export interface UpstreamResponse {
  readonly result?: unknown;
  readonly error?: JsonRpcError;
}

export interface JsonRpcResponse extends JsonObject {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
}

interface ToolCallResult extends JsonObject {
  readonly content?: unknown;
  readonly structuredContent?: unknown;
  readonly isError?: unknown;
}

export interface ArgosCollabProxyCoreOptions {
  readonly stateDir: string;
  readonly requestUpstream: (
    method: string,
    params: JsonObject | undefined,
  ) => Promise<UpstreamResponse>;
}

const REMOTE_ID_PREFIX = "collab:";
const READ_NODE_ID_FIELD: Readonly<Record<string, string>> = {
  argos_get_node: "id",
  argos_inspect_node: "id",
  argos_map: "id",
  argos_find_chains: "fromId",
  argos_find_gaps: "id",
};
const COLLAB_READ_TOOLS: ReadonlySet<string> = new Set([
  "argos_status",
  "argos_search",
  "argos_list_nodes",
  "argos_get_node",
  "argos_inspect_node",
  "argos_map",
  "argos_find_chains",
  "argos_find_gaps",
]);
const FANOUT_TOOLS: ReadonlySet<string> = new Set(["argos_search", "argos_list_nodes"]);
const ID_FIELD_KEYS: ReadonlySet<string> = new Set([
  "id",
  "fromId",
  "toId",
  "sourceId",
  "intoId",
  "nodeId",
  "distinctFrom",
]);
const NODE_ID_STRING_KEYS: ReadonlySet<string> = new Set([
  "publicId",
  "fromId",
  "toId",
  "requestedId",
  "resolvedFrom",
  "nodeId",
]);
const NODE_ID_ARRAY_KEYS: ReadonlySet<string> = new Set(["relatedNodeIds", "frontierNodeIds"]);
const NODE_ID_PATTERN = /^N\d+$/;

const READ_TOOL_COLLAB_NOTE =
  " Peer collaboration bases are read-only; when present, read results include a separate `collaboration` section and remote node IDs use the `collab:<memberId>:<baseKey>:<nodeId>` prefix.";
const COLLAB_RESULT_NOTE =
  "Peer bases are read-only. Remote node IDs are already prefixed with collab:<memberId>:<baseKey>: and work with read-only tools; writes only change the local base.";
const MAX_COLLAB_SECTION_BYTES = 24 * 1024;
const MAX_TOTAL_RESULT_BYTES = 128 * 1024;
const MAX_REMOTE_BASES_PER_CALL = 12;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message.trim();
  const text = String(error).trim();
  return text.length > 0 ? text : "Argos collaboration proxy failed.";
}

function truncateText(value: string, maxLength: number): string {
  const sanitized = Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x08 || (codePoint >= 0x0b && codePoint <= 0x1f) || codePoint === 0x7f
      ? " "
      : character;
  })
    .join("")
    .trim();
  return sanitized.length <= maxLength ? sanitized : `${sanitized.slice(0, maxLength - 1)}…`;
}

function numericArgument(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function clampedInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  const parsed = numericArgument(value);
  if (parsed === undefined) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.trunc(parsed)));
}

export function parseRemoteNodeId(value: string): {
  readonly memberId: string;
  readonly baseKey: string;
  readonly localId: string;
} | null {
  if (!value.startsWith(REMOTE_ID_PREFIX)) return null;
  const parts = value.split(":");
  if (parts.length < 4 || parts[0] !== "collab") return null;
  const memberId = parts[1] ?? "";
  const baseKey = parts[2] ?? "";
  const localId = parts.slice(3).join(":");
  if (memberId.length === 0 || baseKey.length === 0 || localId.length === 0) return null;
  return { memberId, baseKey, localId };
}

export function clampRemoteToolArguments(
  toolName: string,
  args: JsonObject,
  supportedArgs: ReadonlySet<string> | null = null,
): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(args)) {
    if (key === "root") continue;
    if (supportedArgs !== null && !supportedArgs.has(key)) continue;
    result[key] = value;
  }
  const supports = (key: string) => supportedArgs !== null && supportedArgs.has(key);
  const clampField = (key: string, minimum: number, maximum: number, fallback: number) => {
    if (key in result) {
      result[key] = clampedInteger(result[key], minimum, maximum, fallback);
    } else if (supports(key)) {
      result[key] = clampedInteger(undefined, minimum, maximum, fallback);
    }
  };
  const resetToZero = (key: string) => {
    if (key in result || supports(key)) result[key] = 0;
  };

  if (toolName === "argos_search") {
    clampField("limit", 1, 4, 4);
    clampField("depth", 0, 1, 1);
    clampField("snippetLimit", 1, 1, 1);
    clampField("snippetChars", 120, 240, 240);
    if ("maxPayloadBytes" in result || supports("maxPayloadBytes")) {
      result.maxPayloadBytes = 8 * 1024;
    }
    resetToZero("offset");
    return result;
  }
  if (toolName === "argos_list_nodes") {
    clampField("limit", 1, 4, 4);
    resetToZero("offset");
    return result;
  }
  if (toolName === "argos_get_node") {
    clampField("relationLimit", 1, 50, 50);
    clampField("lineLimit", 1, 120, 80);
    clampField("charLimit", 256, 12_000, 8_192);
    return result;
  }
  if (toolName === "argos_inspect_node") {
    clampField("mapLimit", 1, 40, 40);
    clampField("relationLimit", 1, 100, 100);
    clampField("maxHops", 1, 4, 4);
    clampField("chainLimit", 1, 10, 10);
    if ("maxPayloadBytes" in result || supports("maxPayloadBytes")) {
      result.maxPayloadBytes = clampedInteger(result.maxPayloadBytes, 8_192, 16_384, 16_384);
    }
    return result;
  }
  if (toolName === "argos_map") {
    clampField("depth", 0, 2, 2);
    clampField("limit", 1, 40, 40);
    return result;
  }
  if (toolName === "argos_find_chains") {
    clampField("maxHops", 1, 5, 5);
    clampField("limit", 1, 10, 10);
    return result;
  }
  return result;
}

export function prefixRemoteNodeIds<T>(value: T, idPrefix: string): T {
  const visit = (input: unknown, key: string | null): unknown => {
    if (Array.isArray(input)) {
      if (key !== null && NODE_ID_ARRAY_KEYS.has(key)) {
        return input.map((item) =>
          typeof item === "string" && NODE_ID_PATTERN.test(item) ? `${idPrefix}${item}` : item,
        );
      }
      return input.map((item) => visit(item, null));
    }
    if (isRecord(input)) {
      const next: JsonObject = {};
      for (const [entryKey, entryValue] of Object.entries(input)) {
        if (
          NODE_ID_STRING_KEYS.has(entryKey) &&
          typeof entryValue === "string" &&
          NODE_ID_PATTERN.test(entryValue)
        ) {
          next[entryKey] = `${idPrefix}${entryValue}`;
        } else {
          next[entryKey] = visit(entryValue, entryKey);
        }
      }
      return next;
    }
    return input;
  };
  return visit(value, null) as T;
}

function buildToolResult(value: unknown): JsonObject {
  const structuredContent = isRecord(value) ? value : { result: value };
  return {
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

function extractToolResultValue(result: ToolCallResult): unknown {
  if (isRecord(result.structuredContent)) return result.structuredContent;
  if (!Array.isArray(result.content)) return undefined;
  for (const item of result.content) {
    if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") continue;
    try {
      const parsed: unknown = JSON.parse(item.text);
      if (isRecord(parsed)) return parsed;
    } catch {
      // Keep looking at other content items.
    }
  }
  return undefined;
}

function extractToolErrorText(result: ToolCallResult): string {
  if (isRecord(result.structuredContent) && typeof result.structuredContent.error === "string") {
    return result.structuredContent.error.trim() || "Argos tool failed.";
  }
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (isRecord(item) && typeof item.text === "string" && item.text.trim().length > 0) {
        return item.text.trim();
      }
    }
  }
  return "Argos tool failed.";
}

function findRemotePrefixedId(value: unknown, key: string | null): string | null {
  if (key !== null && ID_FIELD_KEYS.has(key)) {
    if (typeof value === "string" && value.startsWith(REMOTE_ID_PREFIX)) return value;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && item.startsWith(REMOTE_ID_PREFIX)) return item;
      }
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRemotePrefixedId(item, null);
      if (found !== null) return found;
    }
    return null;
  }
  if (isRecord(value)) {
    for (const [entryKey, entryValue] of Object.entries(value)) {
      const found = findRemotePrefixedId(entryValue, entryKey);
      if (found !== null) return found;
    }
  }
  return null;
}

function collaborationSource(base: ArgosCollabResolvedRemoteBase): JsonObject {
  return {
    kind: "collaboration",
    memberId: base.memberId,
    baseKey: base.baseKey,
    name: base.name,
    readonly: true,
    idPrefix: base.idPrefix,
  };
}

function collaborationBaseSummary(base: ArgosCollabResolvedRemoteBase): JsonObject {
  return {
    memberId: base.memberId,
    baseKey: base.baseKey,
    name: base.name,
    nodeCount: base.nodeCount,
    edgeCount: base.edgeCount,
    readonly: true,
    idPrefix: base.idPrefix,
  };
}

export class ArgosCollabProxyCore {
  private readonly stateDir: string;
  private readonly requestUpstream: ArgosCollabProxyCoreOptions["requestUpstream"];
  private readonly supportedToolArgs = new Map<string, ReadonlySet<string>>();

  constructor(options: ArgosCollabProxyCoreOptions) {
    this.stateDir = options.stateDir;
    this.requestUpstream = options.requestUpstream;
  }

  private supportedArgsForTool(toolName: string): ReadonlySet<string> | null {
    return this.supportedToolArgs.get(toolName) ?? null;
  }

  private async requestUpstreamTool(name: string, args: JsonObject): Promise<ToolCallResult> {
    const response = await this.requestUpstream("tools/call", { name, arguments: args });
    if (response.error !== undefined) {
      throw new Error(response.error.message ?? "Argos MCP request failed.");
    }
    if (!isRecord(response.result)) {
      throw new Error("Argos MCP returned an invalid tool result.");
    }
    return response.result as ToolCallResult;
  }

  private async callLocalTool(name: string, args: JsonObject): Promise<ToolCallResult> {
    return this.requestUpstreamTool(name, args);
  }

  private assertNotCollabRoot(args: JsonObject): void {
    if (typeof args.root !== "string" || args.root.trim().length === 0) return;
    const resolved = canonicalWorkspaceRoot(args.root);
    if (isPathInside(argosCollabRoot(this.stateDir), resolved)) {
      throw new Error(
        "Collaboration repositories and peer bases are read-only. Run Argos operations against the local workspace root.",
      );
    }
  }

  private async handleRemoteTargetedCall(
    toolName: string,
    args: JsonObject,
    nodeIdField: string,
    base: ArgosCollabResolvedRemoteBase,
    parsed: NonNullable<ReturnType<typeof parseRemoteNodeId>>,
  ): Promise<ToolCallResult> {
    const remoteArgs = {
      ...clampRemoteToolArguments(
        toolName,
        { ...args, [nodeIdField]: parsed.localId },
        this.supportedArgsForTool(toolName),
      ),
      root: base.root,
    };
    const result = await this.requestUpstreamTool(toolName, remoteArgs);
    if (result.isError === true) {
      throw new Error(
        `Collaboration base ${base.memberId}/${base.baseKey}: ${extractToolErrorText(result)}`,
      );
    }
    const value = extractToolResultValue(result);
    if (value === undefined) {
      throw new Error(
        `Collaboration base ${base.memberId}/${base.baseKey} returned an unreadable ${toolName} result.`,
      );
    }
    const prefixed = prefixRemoteNodeIds(value, base.idPrefix);
    const annotated = isRecord(prefixed)
      ? { ...prefixed, collaborationSource: collaborationSource(base) }
      : { result: prefixed, collaborationSource: collaborationSource(base) };
    return buildToolResult(annotated);
  }

  private async fanOutToRemoteBases(
    toolName: string,
    args: JsonObject,
    localResult: ToolCallResult,
    localValue: unknown,
    bases: ReadonlyArray<ArgosCollabResolvedRemoteBase>,
  ): Promise<ToolCallResult> {
    if (!isRecord(localValue)) return localResult;
    const offset = numericArgument(args.offset);
    if (offset !== undefined && offset > 0) return localResult;
    const localBytes = Buffer.byteLength(JSON.stringify(localValue), "utf8");
    let remaining = Math.min(
      MAX_COLLAB_SECTION_BYTES,
      Math.max(1024, MAX_TOTAL_RESULT_BYTES - localBytes - 512),
    );
    const selectedBases = bases.slice(0, MAX_REMOTE_BASES_PER_CALL);
    let omittedBases = Math.max(0, bases.length - selectedBases.length);
    let truncated = omittedBases > 0;
    const entries: Array<JsonObject> = [];
    const remoteArgsBase = clampRemoteToolArguments(
      toolName,
      args,
      this.supportedArgsForTool(toolName),
    );

    for (const base of selectedBases) {
      if (remaining <= 0) {
        omittedBases += 1;
        truncated = true;
        continue;
      }
      try {
        const result = await this.requestUpstreamTool(toolName, {
          ...remoteArgsBase,
          root: base.root,
        });
        if (result.isError === true) {
          const entry: JsonObject = {
            memberId: base.memberId,
            baseKey: base.baseKey,
            name: base.name,
            readonly: true,
            error: truncateText(extractToolErrorText(result), 300),
          };
          const bytes = Buffer.byteLength(JSON.stringify(entry), "utf8") + 2;
          if (bytes <= remaining) {
            entries.push(entry);
            remaining -= bytes;
          } else {
            omittedBases += 1;
            truncated = true;
          }
          continue;
        }
        const value = extractToolResultValue(result);
        if (value === undefined) {
          const entry: JsonObject = {
            memberId: base.memberId,
            baseKey: base.baseKey,
            name: base.name,
            readonly: true,
            error: "The peer base returned an unreadable result.",
          };
          const bytes = Buffer.byteLength(JSON.stringify(entry), "utf8") + 2;
          if (bytes <= remaining) {
            entries.push(entry);
            remaining -= bytes;
          } else {
            omittedBases += 1;
            truncated = true;
          }
          continue;
        }
        const entry: JsonObject = {
          memberId: base.memberId,
          baseKey: base.baseKey,
          name: base.name,
          readonly: true,
          idPrefix: base.idPrefix,
          result: prefixRemoteNodeIds(value, base.idPrefix),
        };
        const bytes = Buffer.byteLength(JSON.stringify(entry), "utf8") + 2;
        if (bytes <= remaining) {
          entries.push(entry);
          remaining -= bytes;
        } else {
          omittedBases += 1;
          truncated = true;
        }
      } catch (error) {
        const entry: JsonObject = {
          memberId: base.memberId,
          baseKey: base.baseKey,
          name: base.name,
          readonly: true,
          error: truncateText(errorMessage(error), 300),
        };
        const bytes = Buffer.byteLength(JSON.stringify(entry), "utf8") + 2;
        if (bytes <= remaining) {
          entries.push(entry);
          remaining -= bytes;
        } else {
          omittedBases += 1;
          truncated = true;
        }
      }
    }

    const collaboration: JsonObject = {
      readonly: true,
      note: COLLAB_RESULT_NOTE,
      bases: entries,
      ...(omittedBases > 0 ? { omittedBases } : {}),
      ...(truncated ? { truncated: true } : {}),
    };
    return buildToolResult({ ...localValue, collaboration });
  }

  private handleStatusTool(
    localValue: JsonObject,
    bases: ReadonlyArray<ArgosCollabResolvedRemoteBase>,
  ): ToolCallResult {
    const selected = bases.slice(0, MAX_REMOTE_BASES_PER_CALL);
    const collaboration: JsonObject = {
      readonly: true,
      note: COLLAB_RESULT_NOTE,
      bases: selected.map(collaborationBaseSummary),
      ...(bases.length > selected.length ? { omittedBases: bases.length - selected.length } : {}),
    };
    return buildToolResult({ ...localValue, collaboration });
  }

  private async handleToolCall(name: string, args: JsonObject): Promise<ToolCallResult> {
    if (name.length === 0) throw new Error("Argos MCP tool call is missing a tool name.");
    this.assertNotCollabRoot(args);

    const rootArg = typeof args.root === "string" ? args.root : "";
    const binding = resolveWorkspaceBinding(this.stateDir, rootArg);
    const profileBases = binding === null ? [] : loadRemoteBases(this.stateDir, binding.profileId);
    const selectedRemoteIds = new Set(binding?.remoteIds ?? []);
    const bases = profileBases.filter((base) => selectedRemoteIds.has(remoteBaseId(base)));
    const nodeIdField = READ_NODE_ID_FIELD[name];
    const rawNodeId = nodeIdField === undefined ? undefined : args[nodeIdField];
    if (
      nodeIdField !== undefined &&
      typeof rawNodeId === "string" &&
      rawNodeId.startsWith(REMOTE_ID_PREFIX)
    ) {
      const parsed = parseRemoteNodeId(rawNodeId);
      if (parsed === null) {
        throw new Error(
          `Invalid collaboration node ID '${rawNodeId}'. Use collab:<memberId>:<baseKey>:<nodeId>.`,
        );
      }
      const base = bases.find(
        (candidate) =>
          candidate.memberId === parsed.memberId && candidate.baseKey === parsed.baseKey,
      );
      if (base === undefined) {
        const availableElsewhere = profileBases.find(
          (candidate) =>
            candidate.memberId === parsed.memberId && candidate.baseKey === parsed.baseKey,
        );
        if (availableElsewhere !== undefined) {
          throw new Error(
            `Collaboration base '${parsed.memberId}/${parsed.baseKey}' is not associated with this workspace context. Add its remote base ID in Settings -> Collaboration.`,
          );
        }
        throw new Error(
          `Unknown or unavailable collaboration base '${parsed.memberId}/${parsed.baseKey}'.`,
        );
      }
      return this.handleRemoteTargetedCall(name, args, nodeIdField, base, parsed);
    }

    const remoteId = findRemotePrefixedId(args, null);
    if (remoteId !== null) {
      throw new Error(
        "Remote Argos collaboration bases are read-only. Use only read tools with collab:<memberId>:<baseKey>:<nodeId> IDs; writes must target the local base.",
      );
    }

    const localResult = await this.callLocalTool(name, args);

    if (name === "argos_status") {
      if (bases.length === 0) return localResult;
      if (localResult.isError === true) {
        return this.handleStatusTool(
          { localError: truncateText(extractToolErrorText(localResult), 1_000) },
          bases,
        );
      }
      const localValue = extractToolResultValue(localResult);
      if (!isRecord(localValue)) return localResult;
      return this.handleStatusTool(localValue, bases);
    }

    if (!FANOUT_TOOLS.has(name) || bases.length === 0) return localResult;
    if (localResult.isError === true) {
      return this.fanOutToRemoteBases(
        name,
        args,
        localResult,
        { localError: truncateText(extractToolErrorText(localResult), 1_000) },
        bases,
      );
    }
    const localValue = extractToolResultValue(localResult);
    if (localValue === undefined) return localResult;
    return this.fanOutToRemoteBases(name, args, localResult, localValue, bases);
  }

  async handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | undefined> {
    const id = request.id;
    if (id === undefined) return undefined;
    const method = typeof request.method === "string" ? request.method : "";
    const params = isRecord(request.params) ? request.params : undefined;

    if (method === "tools/list") {
      const response = await this.requestUpstream(method, params);
      if (response.error !== undefined) {
        return { jsonrpc: "2.0", id, error: response.error };
      }
      const result = isRecord(response.result) ? response.result : {};
      const tools = Array.isArray(result.tools)
        ? result.tools.map((tool) => {
            if (isRecord(tool) && typeof tool.name === "string") {
              const inputSchema = isRecord(tool.inputSchema) ? tool.inputSchema : null;
              const properties =
                inputSchema !== null && isRecord(inputSchema.properties)
                  ? inputSchema.properties
                  : null;
              if (properties !== null) {
                this.supportedToolArgs.set(tool.name, new Set(Object.keys(properties)));
              }
            }
            if (
              !isRecord(tool) ||
              typeof tool.name !== "string" ||
              !COLLAB_READ_TOOLS.has(tool.name) ||
              typeof tool.description !== "string" ||
              tool.description.includes("Peer collaboration bases are read-only")
            ) {
              return tool;
            }
            return { ...tool, description: `${tool.description}${READ_TOOL_COLLAB_NOTE}` };
          })
        : result.tools;
      return { jsonrpc: "2.0", id, result: { ...result, tools } };
    }

    if (method === "tools/call") {
      try {
        const name = typeof params?.name === "string" ? params.name : "";
        const args = isRecord(params?.arguments) ? params.arguments : {};
        const result = await this.handleToolCall(name, args);
        return { jsonrpc: "2.0", id, result };
      } catch (error) {
        const message = errorMessage(error);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: message }],
            structuredContent: { ok: false, error: message },
          },
        };
      }
    }

    const response = await this.requestUpstream(method, params);
    if (response.error !== undefined) {
      return { jsonrpc: "2.0", id, error: response.error };
    }
    return { jsonrpc: "2.0", id, result: response.result ?? {} };
  }
}
