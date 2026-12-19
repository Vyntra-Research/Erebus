// @effect-diagnostics nodeBuiltinImport:off - Proxy tests exercise filesystem-backed collaboration state.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  ArgosCollabProxyCore,
  type JsonObject,
  type JsonRpcResponse,
  type UpstreamResponse,
} from "./mcpProxy.ts";
import {
  argosCollabProfileRoot,
  argosCollabRoot,
  disableRemoteBases,
  writeRemoteBasesManifest,
  writeWorkspaceBindingsManifest,
  type ArgosCollabRemoteBaseEntry,
} from "./shared.ts";

const tempDirectories: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    tempDirectories
      .splice(0)
      .map((directory) =>
        NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined),
      ),
  );
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

interface RemoteBaseFixture {
  readonly memberId: string;
  readonly baseKey: string;
  readonly name: string;
  readonly nodeCount?: number;
  readonly edgeCount?: number;
}

async function seedProfileBases(
  stateDir: string,
  profileId: string,
  bases: ReadonlyArray<RemoteBaseFixture>,
): Promise<Array<ArgosCollabRemoteBaseEntry>> {
  const entries: Array<ArgosCollabRemoteBaseEntry> = [];
  const profileRoot = argosCollabProfileRoot(stateDir, profileId);
  for (const base of bases) {
    const relativePath = NodePath.posix.join(
      "remote-bases",
      "gen-test",
      base.memberId,
      base.baseKey,
    );
    const root = NodePath.join(profileRoot, relativePath);
    await NodeFSP.mkdir(NodePath.join(root, ".argos"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(root, ".argos", "knowledge.sqlite"), "");
    await NodeFSP.writeFile(
      NodePath.join(root, ".argos", "config.json"),
      JSON.stringify({ name: base.name }),
    );
    entries.push({
      memberId: base.memberId,
      baseKey: base.baseKey,
      name: base.name,
      nodeCount: base.nodeCount ?? 1,
      edgeCount: base.edgeCount ?? 0,
      sourceUpdatedAt: "2026-12-19T00:00:00.000Z",
      path: relativePath,
    });
  }
  return entries;
}

function writeProfileManifest(
  stateDir: string,
  profileId: string,
  entries: ReadonlyArray<ArgosCollabRemoteBaseEntry>,
): void {
  writeRemoteBasesManifest(stateDir, profileId, {
    version: 1,
    generatedAt: "2026-12-19T00:00:00.000Z",
    localMemberId: "local",
    enabled: true,
    bases: entries,
  });
}

async function makeStateDirWithRemotes(
  bases: ReadonlyArray<RemoteBaseFixture>,
  bindings?: ReadonlyArray<{
    readonly profileId?: string;
    readonly workspacePath: string;
    readonly remoteIds: ReadonlyArray<string>;
  }>,
): Promise<string> {
  const stateDir = await makeTempDir("erebus-argos-proxy-state-");
  const profileId = "primary";
  const entries = await seedProfileBases(stateDir, profileId, bases);
  if (entries.length > 0) writeProfileManifest(stateDir, profileId, entries);
  writeWorkspaceBindingsManifest(
    stateDir,
    (
      bindings ?? [
        {
          workspacePath: "/local-workspace",
          remoteIds: entries.map((entry) => `${entry.memberId}/${entry.baseKey}`),
        },
      ]
    ).map((binding) => ({
      profileId: binding.profileId ?? profileId,
      workspacePath: binding.workspacePath,
      remoteIds: binding.remoteIds,
    })),
  );
  return stateDir;
}

interface RecordedCall {
  readonly method: string;
  readonly params: JsonObject | undefined;
}

function makeProxy(
  stateDir: string,
  handler: (call: RecordedCall) => UpstreamResponse,
): {
  readonly core: ArgosCollabProxyCore;
  readonly calls: Array<RecordedCall>;
} {
  const calls: Array<RecordedCall> = [];
  const core = new ArgosCollabProxyCore({
    stateDir,
    requestUpstream: async (method, params) => {
      const call = { method, params };
      calls.push(call);
      return handler(call);
    },
  });
  return { core, calls };
}

function toolCallArgs(call: RecordedCall): JsonObject {
  const params = call.params;
  if (params === undefined || typeof params.arguments !== "object" || params.arguments === null) {
    return {};
  }
  return params.arguments as JsonObject;
}

function toolResult(value: JsonObject): UpstreamResponse {
  return {
    result: {
      content: [{ type: "text", text: JSON.stringify(value) }],
      structuredContent: value,
    },
  };
}

interface ToolResponseResult {
  readonly isError?: boolean;
  readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
  readonly structuredContent?: JsonObject;
}

async function callTool(
  core: ArgosCollabProxyCore,
  name: string,
  args: JsonObject,
): Promise<ToolResponseResult> {
  const response = await core.handleRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(response).toBeDefined();
  return (response as JsonRpcResponse).result as ToolResponseResult;
}

function toolError(result: ToolResponseResult): string {
  if (
    result.structuredContent !== undefined &&
    typeof result.structuredContent.error === "string"
  ) {
    return result.structuredContent.error;
  }
  return result.content?.[0]?.text ?? "";
}

describe("Argos collaboration MCP proxy", () => {
  it("adds collaboration guidance to read-tool descriptions only", async () => {
    const stateDir = await makeStateDirWithRemotes([]);
    const { core, calls } = makeProxy(stateDir, () => ({
      result: {
        tools: [
          { name: "argos_search", description: "Search notes." },
          { name: "argos_update_node", description: "Update a note." },
        ],
      },
    }));

    const response = await core.handleRequest({ jsonrpc: "2.0", id: 7, method: "tools/list" });
    if (response === undefined) throw new Error("Expected a tools/list response.");
    const tools = (response.result as { tools: Array<{ name: string; description: string }> })
      .tools;

    expect(calls).toHaveLength(1);
    expect(tools[0]?.description).toBe(
      "Search notes. Peer collaboration bases are read-only; when present, read results include a separate `collaboration` section and remote node IDs use the `collab:<memberId>:<baseKey>:<nodeId>` prefix.",
    );
    expect(tools[1]?.description).toBe("Update a note.");
  });

  it("bounds peer arguments to the properties the upstream tool schema supports", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    const baseRoot = NodePath.join(
      argosCollabProfileRoot(stateDir, "primary"),
      "remote-bases",
      "gen-test",
      "alice",
      "alpha",
    );
    const { core, calls } = makeProxy(stateDir, (call) => {
      if (call.method === "tools/list") {
        return {
          result: {
            tools: [
              {
                name: "argos_search",
                description: "Search notes.",
                inputSchema: {
                  type: "object",
                  properties: {
                    root: {},
                    query: {},
                    type: {},
                    depth: {},
                    limit: {},
                  },
                },
              },
              {
                name: "argos_get_node",
                description: "Read a note.",
                inputSchema: {
                  type: "object",
                  properties: { root: {}, id: {}, relationLimit: {} },
                },
              },
            ],
          },
        };
      }
      return toolResult({ result: [] });
    });

    await core.handleRequest({ jsonrpc: "2.0", id: 10, method: "tools/list" });
    calls.length = 0;

    await callTool(core, "argos_search", {
      root: "/local-workspace",
      query: "auth",
      snippetLimit: 4,
      offset: 0,
      maxPayloadBytes: 65_536,
    });
    expect(calls).toHaveLength(2);
    expect(toolCallArgs(calls[1]!)).toEqual({
      root: baseRoot,
      query: "auth",
      limit: 4,
      depth: 1,
    });

    const targeted = await callTool(core, "argos_get_node", {
      root: "/local-workspace",
      id: "collab:alice:alpha:N000001",
      lineLimit: 120,
      charLimit: 8_192,
    });
    expect(targeted.isError).toBeUndefined();
    expect(toolCallArgs(calls[2]!)).toEqual({
      root: baseRoot,
      id: "N000001",
      relationLimit: 50,
    });
  });

  it("fans search out to peer bases with bounded arguments and prefixed IDs", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
      { memberId: "bob", baseKey: "beta", name: "Beta" },
    ]);
    const { core, calls } = makeProxy(stateDir, (call) => {
      const args = toolCallArgs(call);
      if (args.root === "/local-workspace") {
        return toolResult({
          query: "auth",
          results: [
            {
              node: {
                publicId: "N000001",
                fromId: "N000001",
                toId: "N000002",
              },
            },
          ],
          hasMore: false,
        });
      }
      if (String(args.root).includes("alice")) {
        return toolResult({
          query: "auth",
          results: [{ node: { publicId: "N000009" } }],
          frontierNodeIds: ["N000009"],
        });
      }
      return toolResult({ query: "auth", results: [], frontierNodeIds: [] });
    });

    const result = await callTool(core, "argos_search", {
      root: "/local-workspace",
      query: "auth",
      limit: 99,
      depth: 3,
      snippetLimit: 4,
      snippetChars: 999,
      maxPayloadBytes: 65_536,
      offset: 0,
    });

    expect(result.isError).toBeUndefined();
    expect(calls).toHaveLength(3);
    expect(toolCallArgs(calls[0]!)).toMatchObject({
      root: "/local-workspace",
      limit: 99,
      depth: 3,
      snippetLimit: 4,
    });
    const remoteCalls = calls.slice(1).map(toolCallArgs);
    expect(remoteCalls[0]).toMatchObject({
      query: "auth",
      limit: 4,
      depth: 1,
      snippetLimit: 1,
      snippetChars: 240,
      maxPayloadBytes: 8_192,
      offset: 0,
    });
    expect(String(remoteCalls[0]?.root)).toContain(NodePath.join("alice", "alpha"));
    expect(String(remoteCalls[1]?.root)).toContain(NodePath.join("bob", "beta"));

    const payload = result.structuredContent!;
    expect(payload.results).toEqual([
      { node: { publicId: "N000001", fromId: "N000001", toId: "N000002" } },
    ]);
    const collaboration = payload.collaboration as JsonObject;
    expect(collaboration.readonly).toBe(true);
    const bases = collaboration.bases as Array<JsonObject>;
    expect(bases).toHaveLength(2);
    expect(bases[0]).toMatchObject({
      memberId: "alice",
      baseKey: "alpha",
      name: "Alpha",
      readonly: true,
      idPrefix: "collab:alice:alpha:",
    });
    expect(bases[0]?.result).toEqual({
      query: "auth",
      results: [{ node: { publicId: "collab:alice:alpha:N000009" } }],
      frontierNodeIds: ["collab:alice:alpha:N000009"],
    });
    expect(bases[1]?.result).toEqual({
      query: "auth",
      results: [],
      frontierNodeIds: [],
    });
  });

  it("skips peer fan-out for later local pages", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    const { core, calls } = makeProxy(stateDir, () =>
      toolResult({ nodes: [], hasMore: false, nextOffset: null }),
    );

    const result = await callTool(core, "argos_list_nodes", {
      root: "/local-workspace",
      limit: 50,
      offset: 20,
    });

    expect(calls).toHaveLength(1);
    expect(toolCallArgs(calls[0]!)).toMatchObject({ root: "/local-workspace", offset: 20 });
    expect(result.structuredContent).toEqual({ nodes: [], hasMore: false, nextOffset: null });
  });

  it("routes prefixed node IDs to only their peer base and prefixes nested IDs", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
      { memberId: "bob", baseKey: "beta", name: "Beta" },
    ]);
    const { core, calls } = makeProxy(stateDir, () =>
      toolResult({
        context: {
          requestedId: "N000007",
          resolvedFrom: "N000006",
          node: { publicId: "N000007" },
          outgoing: [
            {
              publicId: "E000001",
              fromId: "N000007",
              toId: "N000008",
            },
          ],
        },
      }),
    );

    const result = await callTool(core, "argos_get_node", {
      root: "/local-workspace",
      id: "collab:alice:alpha:N000007",
      relationLimit: 500,
      lineLimit: 999,
      charLimit: 99_999,
    });

    expect(result.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    const args = toolCallArgs(calls[0]!);
    expect(String(args.root)).toContain(NodePath.join("alice", "alpha"));
    expect(args).toMatchObject({
      id: "N000007",
      relationLimit: 50,
      lineLimit: 120,
      charLimit: 12_000,
    });
    expect(result.structuredContent).toEqual({
      context: {
        requestedId: "collab:alice:alpha:N000007",
        resolvedFrom: "collab:alice:alpha:N000006",
        node: { publicId: "collab:alice:alpha:N000007" },
        outgoing: [
          {
            publicId: "E000001",
            fromId: "collab:alice:alpha:N000007",
            toId: "collab:alice:alpha:N000008",
          },
        ],
      },
      collaborationSource: {
        kind: "collaboration",
        memberId: "alice",
        baseKey: "alpha",
        name: "Alpha",
        readonly: true,
        idPrefix: "collab:alice:alpha:",
      },
    });
  });

  it("keeps local writes on the local base without querying peer bases", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    const { core, calls } = makeProxy(stateDir, () => toolResult({ ok: true, nodeId: "N000001" }));

    const result = await callTool(core, "argos_update_node", {
      root: "/local-workspace",
      id: "N000001",
      content: "updated",
    });

    expect(calls).toHaveLength(1);
    expect(toolCallArgs(calls[0]!)).toEqual({
      root: "/local-workspace",
      id: "N000001",
      content: "updated",
    });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ ok: true, nodeId: "N000001" });
  });

  it("rejects writes and malformed targets that reference peer bases", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    const { core, calls } = makeProxy(stateDir, () =>
      toolResult({ context: { node: { publicId: "N000001" } } }),
    );

    const update = await callTool(core, "argos_update_node", {
      root: "/local-workspace",
      id: "collab:alice:alpha:N000001",
      content: "changed",
    });
    expect(update.isError).toBe(true);
    expect(toolError(update)).toContain("read-only");

    const create = await callTool(core, "argos_create_node", {
      root: "/local-workspace",
      type: "target",
      title: "x",
      distinctFrom: ["collab:alice:alpha:N000001"],
    });
    expect(create.isError).toBe(true);
    expect(toolError(create)).toContain("read-only");

    const collabRootSearch = await callTool(core, "argos_search", {
      root: argosCollabRoot(stateDir),
      query: "x",
    });
    expect(collabRootSearch.isError).toBe(true);
    expect(toolError(collabRootSearch)).toContain("read-only");

    const malformed = await callTool(core, "argos_get_node", {
      root: "/local-workspace",
      id: "collab:alice",
    });
    expect(malformed.isError).toBe(true);
    expect(toolError(malformed)).toContain("Invalid collaboration node ID");

    const unknownBase = await callTool(core, "argos_get_node", {
      root: "/local-workspace",
      id: "collab:carol:missing:N000001",
    });
    expect(unknownBase.isError).toBe(true);
    expect(toolError(unknownBase)).toContain("Unknown or unavailable collaboration base");

    expect(calls).toHaveLength(0);
  });

  it("omits a peer base whose result would exceed the collaboration budget", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    const { core } = makeProxy(stateDir, (call) => {
      const args = toolCallArgs(call);
      if (args.root === "/local-workspace") {
        return toolResult({ results: [] });
      }
      return toolResult({ results: [], blob: "x".repeat(40 * 1024) });
    });

    const result = await callTool(core, "argos_search", {
      root: "/local-workspace",
      query: "x",
    });

    const collaboration = result.structuredContent?.collaboration as JsonObject;
    expect(collaboration.readonly).toBe(true);
    expect(collaboration.bases).toEqual([]);
    expect(collaboration.omittedBases).toBe(1);
    expect(collaboration.truncated).toBe(true);
  });

  it("lists peer bases in status without querying them", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha", nodeCount: 4, edgeCount: 2 },
    ]);
    const { core, calls } = makeProxy(stateDir, () =>
      toolResult({ nodes: 2, edges: 1, schemaVersion: 1 }),
    );

    const result = await callTool(core, "argos_status", { root: "/local-workspace" });

    expect(calls).toHaveLength(1);
    expect(result.structuredContent).toEqual({
      nodes: 2,
      edges: 1,
      schemaVersion: 1,
      collaboration: {
        readonly: true,
        note: "Peer bases are read-only. Remote node IDs are already prefixed with collab:<memberId>:<baseKey>: and work with read-only tools; writes only change the local base.",
        bases: [
          {
            memberId: "alice",
            baseKey: "alpha",
            name: "Alpha",
            nodeCount: 4,
            edgeCount: 2,
            readonly: true,
            idPrefix: "collab:alice:alpha:",
          },
        ],
      },
    });
  });

  it("still returns peer results when the local Argos call fails", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    const { core, calls } = makeProxy(stateDir, (call) => {
      const args = toolCallArgs(call);
      if (args.root === "/local-workspace") {
        return {
          result: {
            isError: true,
            content: [{ type: "text", text: "Argos is not initialized at /local-workspace" }],
            structuredContent: { ok: false, error: "Argos is not initialized at /local-workspace" },
          },
        };
      }
      return toolResult({ results: [{ node: { publicId: "N000009" } }] });
    });

    const search = await callTool(core, "argos_search", {
      root: "/local-workspace",
      query: "auth",
    });
    expect(search.isError).toBeUndefined();
    expect(search.structuredContent).toMatchObject({
      localError: "Argos is not initialized at /local-workspace",
      collaboration: {
        readonly: true,
        bases: [
          {
            memberId: "alice",
            baseKey: "alpha",
            result: { results: [{ node: { publicId: "collab:alice:alpha:N000009" } }] },
          },
        ],
      },
    });

    const status = await callTool(core, "argos_status", { root: "/local-workspace" });
    expect(status.isError).toBeUndefined();
    expect(status.structuredContent).toMatchObject({
      localError: "Argos is not initialized at /local-workspace",
      collaboration: {
        readonly: true,
        bases: [{ memberId: "alice", baseKey: "alpha", readonly: true }],
      },
    });
    expect(calls).toHaveLength(3);
  });

  it("limits peer results and targeted reads to the workspace's configured remote IDs", async () => {
    const stateDir = await makeStateDirWithRemotes(
      [
        { memberId: "alice", baseKey: "alpha", name: "Alpha" },
        { memberId: "bob", baseKey: "beta", name: "Beta" },
      ],
      [{ workspacePath: "/local-workspace", remoteIds: ["alice/alpha"] }],
    );
    const { core, calls } = makeProxy(stateDir, (call) => {
      const args = toolCallArgs(call);
      if (args.root === "/local-workspace" || args.root === "/unbound-workspace") {
        return toolResult({ results: [{ node: { publicId: "N000001" } }] });
      }
      return toolResult({ results: [{ node: { publicId: "N000009" } }] });
    });

    const search = await callTool(core, "argos_search", {
      root: "/local-workspace",
      query: "auth",
    });
    const collaboration = search.structuredContent?.collaboration as JsonObject;
    expect(
      (collaboration.bases as Array<JsonObject>).map(
        (base) => `${String(base.memberId)}/${String(base.baseKey)}`,
      ),
    ).toEqual(["alice/alpha"]);
    expect(calls).toHaveLength(2);

    const unbound = await callTool(core, "argos_search", {
      root: "/unbound-workspace",
      query: "auth",
    });
    expect(unbound.structuredContent).toEqual({
      results: [{ node: { publicId: "N000001" } }],
    });
    expect(calls).toHaveLength(3);

    const notAssociated = await callTool(core, "argos_get_node", {
      root: "/local-workspace",
      id: "collab:bob:beta:N000001",
    });
    expect(notAssociated.isError).toBe(true);
    expect(toolError(notAssociated)).toContain("not associated with this workspace context");
    expect(calls).toHaveLength(3);

    const associated = await callTool(core, "argos_get_node", {
      root: "/local-workspace",
      id: "collab:alice:alpha:N000001",
    });
    expect(calls).toHaveLength(4);
    expect(associated.structuredContent).toMatchObject({
      collaborationSource: { memberId: "alice", baseKey: "alpha" },
    });
  });

  it("loads peer bases from the repository profile bound to each workspace", async () => {
    const stateDir = await makeTempDir("erebus-argos-proxy-profiles-");
    const entriesA = await seedProfileBases(stateDir, "team-a", [
      { memberId: "alice", baseKey: "alpha", name: "Alpha A" },
    ]);
    const entriesB = await seedProfileBases(stateDir, "team-b", [
      { memberId: "alice", baseKey: "alpha", name: "Alpha B" },
      { memberId: "bob", baseKey: "beta", name: "Beta B" },
    ]);
    writeProfileManifest(stateDir, "team-a", entriesA);
    writeProfileManifest(stateDir, "team-b", entriesB);
    writeWorkspaceBindingsManifest(stateDir, [
      { profileId: "team-a", workspacePath: "/workspace-a", remoteIds: ["alice/alpha"] },
      { profileId: "team-b", workspacePath: "/workspace-b", remoteIds: ["alice/alpha"] },
    ]);
    const { core, calls } = makeProxy(stateDir, (call) => {
      const args = toolCallArgs(call);
      if (args.root === "/workspace-a" || args.root === "/workspace-b") {
        return toolResult({ results: [] });
      }
      if (call.params?.name === "argos_get_node") {
        return toolResult({
          context: {
            node: {
              publicId: "N000001",
              title: String(args.root).includes("team-a") ? "A" : "B",
            },
          },
        });
      }
      return toolResult({ results: [{ node: { publicId: "N000001" } }] });
    });

    const first = await callTool(core, "argos_search", { root: "/workspace-a", query: "x" });
    const firstCollaboration = first.structuredContent?.collaboration as JsonObject;
    expect(firstCollaboration.bases).toMatchObject([
      { name: "Alpha A", memberId: "alice", baseKey: "alpha" },
    ]);
    expect(String(toolCallArgs(calls[1]!).root)).toContain("team-a");

    const second = await callTool(core, "argos_search", { root: "/workspace-b", query: "x" });
    const secondCollaboration = second.structuredContent?.collaboration as JsonObject;
    expect(secondCollaboration.bases).toMatchObject([{ name: "Alpha B" }]);
    expect(String(toolCallArgs(calls[3]!).root)).toContain("team-b");

    const targeted = await callTool(core, "argos_get_node", {
      root: "/workspace-b",
      id: "collab:alice:alpha:N000001",
    });
    expect(String(toolCallArgs(calls[4]!).root)).toContain("team-b");
    expect(targeted.structuredContent).toMatchObject({
      collaborationSource: { memberId: "alice", baseKey: "alpha", name: "Alpha B" },
    });

    const otherProfileBase = await callTool(core, "argos_get_node", {
      root: "/workspace-a",
      id: "collab:bob:beta:N000001",
    });
    expect(otherProfileBase.isError).toBe(true);
    expect(toolError(otherProfileBase)).toContain("Unknown or unavailable collaboration base");
    expect(calls).toHaveLength(5);
  });

  it("hides peer bases when collaboration exposure is disabled", async () => {
    const stateDir = await makeStateDirWithRemotes([
      { memberId: "alice", baseKey: "alpha", name: "Alpha" },
    ]);
    disableRemoteBases(stateDir, "primary");
    const { core, calls } = makeProxy(stateDir, () =>
      toolResult({ results: [{ node: { publicId: "N000001" } }] }),
    );

    const result = await callTool(core, "argos_search", {
      root: "/local-workspace",
      query: "x",
    });

    expect(calls).toHaveLength(1);
    expect(result.structuredContent).toEqual({
      results: [{ node: { publicId: "N000001" } }],
    });
  });
});
