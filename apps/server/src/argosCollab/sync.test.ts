// @effect-diagnostics nodeBuiltinImport:off - Sync tests integrate real Git repositories and SQLite snapshots.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  ARGOS_COLLAB_REPOSITORY_DIR,
  argosCollabProfileRoot,
  isSafeArgosCollabRepositoryUrl,
  loadRemoteBases,
  readRemoteBasesManifest,
} from "./shared.ts";
import { syncArgosCollaboration } from "./sync.ts";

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

function runGit(args: ReadonlyArray<string>, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "git",
      args,
      {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
          LANG: "C",
          LC_ALL: "C",
        },
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          reject(
            new Error(
              `git ${args.join(" ")} failed: ${String(stderr ?? "").trim() || error.message}`,
            ),
          );
          return;
        }
        resolve(String(stdout ?? ""));
      },
    );
  });
}

async function createBareRemote(root: string): Promise<string> {
  const remote = NodePath.join(root, "remote.git");
  await runGit(["init", "--bare", remote], root);
  await runGit(["symbolic-ref", "HEAD", "refs/heads/main"], remote);
  return remote;
}

function createWorkspaceBase(
  workspace: string,
  name: string,
  nodeCount: number,
  edgeCount = 0,
): void {
  const argosDir = NodePath.join(workspace, ".argos");
  NodeFS.mkdirSync(argosDir, { recursive: true });
  const database = new NodeSqlite.DatabaseSync(NodePath.join(argosDir, "knowledge.sqlite"));
  try {
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("CREATE TABLE nodes (id INTEGER PRIMARY KEY, updated_at TEXT NOT NULL)");
    database.exec("CREATE TABLE edges (id INTEGER PRIMARY KEY)");
    const insertNode = database.prepare("INSERT INTO nodes (updated_at) VALUES (?)");
    for (let index = 0; index < nodeCount; index += 1) {
      insertNode.run(`2026-12-19T01:00:${String(index % 60).padStart(2, "0")}.000Z`);
    }
    const insertEdge = database.prepare("INSERT INTO edges DEFAULT VALUES");
    for (let index = 0; index < edgeCount; index += 1) {
      insertEdge.run();
    }
  } finally {
    database.close();
  }
  NodeFS.writeFileSync(
    NodePath.join(argosDir, "config.json"),
    `${JSON.stringify(
      {
        formatVersion: 1,
        name,
        nodeTypes: ["target"],
        relationTypes: ["contains"],
        ageNoticeDays: 30,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

function updateWorkspaceNodeCount(workspace: string, name: string, nodeCount: number): void {
  NodeFS.rmSync(NodePath.join(workspace, ".argos", "knowledge.sqlite"), { force: true });
  createWorkspaceBase(workspace, name, nodeCount);
}

function readCounts(dbPath: string): { readonly nodes: number; readonly edges: number } {
  const database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    const nodes = database.prepare("SELECT COUNT(*) AS count FROM nodes").get() as {
      readonly count: number;
    };
    const edges = database.prepare("SELECT COUNT(*) AS count FROM edges").get() as {
      readonly count: number;
    };
    return { nodes: Number(nodes.count), edges: Number(edges.count) };
  } finally {
    database.close();
  }
}

function treePaths(output: string): Array<string> {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();
}

describe("Argos collaboration sync", () => {
  it("publishes only member bases and materializes peer bases read-only", async () => {
    const root = await makeTempDir("erebus-argos-collab-sync-");
    const remote = await createBareRemote(root);
    const repositoryUrl = NodeURL.pathToFileURL(remote).href;

    const stateA = NodePath.join(root, "state-a");
    const workspaceA = NodePath.join(root, "workspace-a");
    createWorkspaceBase(workspaceA, "Alpha", 2, 1);
    const workspaceUnused = NodePath.join(root, "workspace-unused");
    createWorkspaceBase(workspaceUnused, "Unused", 5);
    const first = await syncArgosCollaboration({
      stateDir: stateA,
      profileId: "primary",
      repositoryUrl,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceA, folder: "team-alpha" }],
      now: () => Date.UTC(2026, 11, 19, 1, 0, 0),
    });

    expect(first.localBases).toEqual([
      { baseKey: "team-alpha", name: "Alpha", nodeCount: 2, edgeCount: 1 },
    ]);
    expect(first.remoteBases).toEqual([]);
    expect(NodeFS.readdirSync(workspaceA)).toEqual([".argos"]);
    expect(treePaths(await runGit(["ls-tree", "-r", "--name-only", "main"], remote))).toEqual([
      "members/alice/bases/team-alpha/.argos/config.json",
      "members/alice/bases/team-alpha/.argos/knowledge.sqlite",
    ]);

    const stateB = NodePath.join(root, "state-b");
    const workspaceB = NodePath.join(root, "workspace-b");
    createWorkspaceBase(workspaceB, "Beta", 1);
    const second = await syncArgosCollaboration({
      stateDir: stateB,
      profileId: "primary",
      repositoryUrl,
      memberId: "bob",
      workspaces: [{ workspacePath: workspaceB, folder: "team-beta" }],
      now: () => Date.UTC(2026, 11, 19, 2, 0, 0),
    });

    expect(second.localBases).toEqual([
      { baseKey: "team-beta", name: "Beta", nodeCount: 1, edgeCount: 0 },
    ]);
    expect(second.remoteBases).toHaveLength(1);
    expect(second.remoteBases[0]).toMatchObject({
      memberId: "alice",
      baseKey: "team-alpha",
      name: "Alpha",
      nodeCount: 2,
      edgeCount: 1,
    });
    const manifestB = readRemoteBasesManifest(stateB, "primary");
    expect(manifestB?.localMemberId).toBe("bob");
    const loadedB = loadRemoteBases(stateB, "primary");
    expect(loadedB).toHaveLength(1);
    const peerRoot = loadedB[0]!.root;
    expect(peerRoot).not.toContain(stateA);
    expect(
      JSON.parse(
        NodeFS.readFileSync(NodePath.join(peerRoot, ".argos", "obsidian-sync.json"), "utf8"),
      ),
    ).toMatchObject({ formatVersion: 1, enabled: false });
    expect(readCounts(NodePath.join(peerRoot, ".argos", "knowledge.sqlite"))).toEqual({
      nodes: 2,
      edges: 1,
    });
    expect(
      JSON.parse(NodeFS.readFileSync(NodePath.join(peerRoot, ".argos", "config.json"), "utf8")),
    ).toMatchObject({ name: "Alpha" });

    const third = await syncArgosCollaboration({
      stateDir: stateA,
      profileId: "primary",
      repositoryUrl,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceA, folder: "team-alpha" }],
      now: () => Date.UTC(2026, 11, 19, 3, 0, 0),
    });
    expect(third.localBases).toEqual([
      { baseKey: "team-alpha", name: "Alpha", nodeCount: 2, edgeCount: 1 },
    ]);
    expect(third.remoteBases).toHaveLength(1);
    expect(third.remoteBases[0]).toMatchObject({
      memberId: "bob",
      baseKey: "team-beta",
      name: "Beta",
      nodeCount: 1,
      edgeCount: 0,
    });

    // Removing a workspace from the configuration removes its published base on the next sync.
    await NodeFSP.rm(workspaceB, { recursive: true, force: true });
    const pruned = await syncArgosCollaboration({
      stateDir: stateB,
      profileId: "primary",
      repositoryUrl,
      memberId: "bob",
      workspaces: [],
      now: () => Date.UTC(2026, 11, 19, 4, 0, 0),
    });
    expect(pruned.localBases).toEqual([]);
    expect(pruned.remoteBases).toMatchObject([{ memberId: "alice", baseKey: "team-alpha" }]);
    expect(treePaths(await runGit(["ls-tree", "-r", "--name-only", "main"], remote))).toEqual([
      "members/alice/bases/team-alpha/.argos/config.json",
      "members/alice/bases/team-alpha/.argos/knowledge.sqlite",
    ]);

    const workspaceC = NodePath.join(root, "workspace-c");
    createWorkspaceBase(workspaceC, "Gamma", 3);
    const configured = await syncArgosCollaboration({
      stateDir: stateB,
      profileId: "primary",
      repositoryUrl,
      memberId: "bob",
      workspaces: [{ workspacePath: workspaceC, folder: "team-gamma" }],
      now: () => Date.UTC(2026, 11, 19, 5, 0, 0),
    });
    expect(configured.localBases).toEqual([
      { baseKey: "team-gamma", name: "Gamma", nodeCount: 3, edgeCount: 0 },
    ]);
    expect(configured.remoteBases).toMatchObject([{ memberId: "alice", baseKey: "team-alpha" }]);
    expect(treePaths(await runGit(["ls-tree", "-r", "--name-only", "main"], remote))).toContain(
      "members/bob/bases/team-gamma/.argos/knowledge.sqlite",
    );

    // Temp snapshot directories never linger under the profile directory.
    const profileEntries = await NodeFSP.readdir(argosCollabProfileRoot(stateB, "primary"));
    expect(profileEntries.some((entry) => entry.startsWith("snapshots-"))).toBe(false);
  });

  it("keeps multiple repository profiles isolated even with identical member and folder names", async () => {
    const root = await makeTempDir("erebus-argos-collab-profiles-");
    await NodeFSP.mkdir(NodePath.join(root, "remote-a"));
    await NodeFSP.mkdir(NodePath.join(root, "remote-b"));
    const remoteA = await createBareRemote(NodePath.join(root, "remote-a"));
    const remoteB = await createBareRemote(NodePath.join(root, "remote-b"));
    const state = NodePath.join(root, "state");
    const workspaceA = NodePath.join(root, "workspace-a");
    const workspaceB = NodePath.join(root, "workspace-b");
    createWorkspaceBase(workspaceA, "Alpha", 2, 1);
    createWorkspaceBase(workspaceB, "Beta", 3);

    await syncArgosCollaboration({
      stateDir: state,
      profileId: "team-a",
      repositoryUrl: NodeURL.pathToFileURL(remoteA).href,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceA, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 1, 0, 0),
    });
    await syncArgosCollaboration({
      stateDir: state,
      profileId: "team-b",
      repositoryUrl: NodeURL.pathToFileURL(remoteB).href,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceB, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 2, 0, 0),
    });

    expect(
      await runGit(["show", "main:members/alice/bases/shared/.argos/config.json"], remoteA),
    ).toContain('"name": "Alpha"');
    expect(
      await runGit(["show", "main:members/alice/bases/shared/.argos/config.json"], remoteB),
    ).toContain('"name": "Beta"');
    expect(
      NodePath.join(argosCollabProfileRoot(state, "team-a"), ARGOS_COLLAB_REPOSITORY_DIR),
    ).not.toBe(NodePath.join(argosCollabProfileRoot(state, "team-b"), ARGOS_COLLAB_REPOSITORY_DIR));

    const peerState = NodePath.join(root, "peer-state");
    const peerWorkspace = NodePath.join(root, "peer-workspace");
    createWorkspaceBase(peerWorkspace, "Peer Notes", 4);
    await syncArgosCollaboration({
      stateDir: peerState,
      profileId: "team-a",
      repositoryUrl: NodeURL.pathToFileURL(remoteA).href,
      memberId: "bob",
      workspaces: [{ workspacePath: peerWorkspace, folder: "notes" }],
      now: () => Date.UTC(2026, 11, 19, 3, 0, 0),
    });

    const refreshedA = await syncArgosCollaboration({
      stateDir: state,
      profileId: "team-a",
      repositoryUrl: NodeURL.pathToFileURL(remoteA).href,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceA, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 4, 0, 0),
    });
    const refreshedB = await syncArgosCollaboration({
      stateDir: state,
      profileId: "team-b",
      repositoryUrl: NodeURL.pathToFileURL(remoteB).href,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceB, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 5, 0, 0),
    });

    expect(refreshedA.remoteBases).toMatchObject([
      { memberId: "bob", baseKey: "notes", name: "Peer Notes", nodeCount: 4, edgeCount: 0 },
    ]);
    expect(refreshedB.remoteBases).toEqual([]);
    expect(loadRemoteBases(state, "team-a")).toMatchObject([{ memberId: "bob", baseKey: "notes" }]);
    expect(loadRemoteBases(state, "team-b")).toEqual([]);
  });

  it("surfaces a conflicting push and recovers after the member identifier changes", async () => {
    const root = await makeTempDir("erebus-argos-collab-conflict-");
    const remote = await createBareRemote(root);
    const repositoryUrl = NodeURL.pathToFileURL(remote).href;
    const state1 = NodePath.join(root, "state-1");
    const state2 = NodePath.join(root, "state-2");
    const workspace1 = NodePath.join(root, "workspace-1");
    const workspace2 = NodePath.join(root, "workspace-2");

    createWorkspaceBase(workspace1, "Shared", 1);
    createWorkspaceBase(workspace2, "Shared", 1);
    await syncArgosCollaboration({
      stateDir: state1,
      profileId: "primary",
      repositoryUrl,
      memberId: "alice",
      workspaces: [{ workspacePath: workspace1, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 1, 0, 0),
    });
    await syncArgosCollaboration({
      stateDir: state2,
      profileId: "primary",
      repositoryUrl,
      memberId: "alice",
      workspaces: [{ workspacePath: workspace2, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 2, 0, 0),
    });

    // Remote advances while the second clone keeps a diverging local commit
    // on the same member files, as happens when two machines share an id.
    updateWorkspaceNodeCount(workspace1, "Shared", 2);
    await syncArgosCollaboration({
      stateDir: state1,
      profileId: "primary",
      repositoryUrl,
      memberId: "alice",
      workspaces: [{ workspacePath: workspace1, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 3, 0, 0),
    });
    const repo2 = NodePath.join(
      argosCollabProfileRoot(state2, "primary"),
      ARGOS_COLLAB_REPOSITORY_DIR,
    );
    NodeFS.writeFileSync(
      NodePath.join(repo2, "members", "alice", "bases", "shared", ".argos", "knowledge.sqlite"),
      "diverged-local-snapshot",
    );
    await runGit(["add", "-A"], repo2);
    await runGit(
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@erebus.local",
        "commit",
        "-m",
        "test: diverged local snapshot",
      ],
      repo2,
    );

    updateWorkspaceNodeCount(workspace2, "Shared", 3);
    await expect(
      syncArgosCollaboration({
        stateDir: state2,
        profileId: "primary",
        repositoryUrl,
        memberId: "alice",
        workspaces: [{ workspacePath: workspace2, folder: "shared" }],
        now: () => Date.UTC(2026, 11, 19, 4, 0, 0),
      }),
    ).rejects.toThrow(/conflicted with remote changes.*unique member identifier/i);

    // The failed sync reset the local clone, so changing the id publishes cleanly.
    const recovered = await syncArgosCollaboration({
      stateDir: state2,
      profileId: "primary",
      repositoryUrl,
      memberId: "carol",
      workspaces: [{ workspacePath: workspace2, folder: "shared" }],
      now: () => Date.UTC(2026, 11, 19, 5, 0, 0),
    });
    expect(recovered.localBases).toEqual([
      { baseKey: "shared", name: "Shared", nodeCount: 3, edgeCount: 0 },
    ]);
    expect(recovered.remoteBases).toMatchObject([
      { memberId: "alice", baseKey: "shared", nodeCount: 2 },
    ]);
    const tree = treePaths(await runGit(["ls-tree", "-r", "--name-only", "main"], remote));
    expect(tree).toContain("members/alice/bases/shared/.argos/knowledge.sqlite");
    expect(tree).toContain("members/carol/bases/shared/.argos/knowledge.sqlite");
  });

  it("handles concurrent pushes from different members", async () => {
    const root = await makeTempDir("erebus-argos-collab-race-");
    const remote = await createBareRemote(root);
    const repositoryUrl = NodeURL.pathToFileURL(remote).href;
    const seedState = NodePath.join(root, "state-seed");
    const seedWorkspace = NodePath.join(root, "workspace-seed");
    createWorkspaceBase(seedWorkspace, "Seed", 1);
    await syncArgosCollaboration({
      stateDir: seedState,
      profileId: "primary",
      repositoryUrl,
      memberId: "seed",
      workspaces: [{ workspacePath: seedWorkspace, folder: "seed" }],
      now: () => Date.UTC(2026, 11, 19, 1, 0, 0),
    });

    const stateA = NodePath.join(root, "state-a");
    const workspaceA = NodePath.join(root, "workspace-a");
    createWorkspaceBase(workspaceA, "Alpha", 2);
    const stateB = NodePath.join(root, "state-b");
    const workspaceB = NodePath.join(root, "workspace-b");
    createWorkspaceBase(workspaceB, "Beta", 3);

    const [resultA, resultB] = await Promise.all([
      syncArgosCollaboration({
        stateDir: stateA,
        profileId: "primary",
        repositoryUrl,
        memberId: "alice",
        workspaces: [{ workspacePath: workspaceA, folder: "alpha" }],
        now: () => Date.UTC(2026, 11, 19, 2, 0, 0),
      }),
      syncArgosCollaboration({
        stateDir: stateB,
        profileId: "primary",
        repositoryUrl,
        memberId: "bob",
        workspaces: [{ workspacePath: workspaceB, folder: "beta" }],
        now: () => Date.UTC(2026, 11, 19, 3, 0, 0),
      }),
    ]);
    expect(resultA.localBases).toEqual([
      { baseKey: "alpha", name: "Alpha", nodeCount: 2, edgeCount: 0 },
    ]);
    expect(resultB.localBases).toEqual([
      { baseKey: "beta", name: "Beta", nodeCount: 3, edgeCount: 0 },
    ]);

    const final = await syncArgosCollaboration({
      stateDir: stateA,
      profileId: "primary",
      repositoryUrl,
      memberId: "alice",
      workspaces: [{ workspacePath: workspaceA, folder: "alpha" }],
      now: () => Date.UTC(2026, 11, 19, 4, 0, 0),
    });
    expect(final.remoteBases.map((base) => `${base.memberId}/${base.baseKey}`).sort()).toEqual([
      "bob/beta",
      "seed/seed",
    ]);
    const tree = treePaths(await runGit(["ls-tree", "-r", "--name-only", "main"], remote));
    expect(tree).toContain("members/alice/bases/alpha/.argos/knowledge.sqlite");
    expect(tree).toContain("members/bob/bases/beta/.argos/knowledge.sqlite");
    expect(tree).toContain("members/seed/bases/seed/.argos/knowledge.sqlite");
  });

  it("rejects unsafe repository URLs and member identifiers before touching state", async () => {
    const root = await makeTempDir("erebus-argos-collab-validate-");
    const stateDir = NodePath.join(root, "state");

    expect(isSafeArgosCollabRepositoryUrl("https://github.com/org/repo.git")).toBe(true);
    expect(isSafeArgosCollabRepositoryUrl("git@github.com:org/repo.git")).toBe(true);
    expect(isSafeArgosCollabRepositoryUrl("ssh://git@example.com/org/repo.git")).toBe(true);
    expect(isSafeArgosCollabRepositoryUrl("ext::sh -c calc")).toBe(false);
    expect(isSafeArgosCollabRepositoryUrl("https://user:token@example.com/repo.git")).toBe(false);

    await expect(
      syncArgosCollaboration({
        stateDir,
        profileId: "primary",
        repositoryUrl: "ext::sh -c calc",
        memberId: "alice",
        workspaces: [],
      }),
    ).rejects.toThrow(/repository URL is invalid/i);
    await expect(
      syncArgosCollaboration({
        stateDir,
        profileId: "primary",
        repositoryUrl: "https://github.com/org/repo.git",
        memberId: "../alice",
        workspaces: [],
      }),
    ).rejects.toThrow(/member identifier/i);
    await expect(
      syncArgosCollaboration({
        stateDir,
        profileId: "primary",
        repositoryUrl: "https://github.com/org/repo.git",
        memberId: "alice",
        workspaces: [{ workspacePath: "relative/workspace", folder: "research" }],
      }),
    ).rejects.toThrow(/local workspace path must be absolute/i);
    await expect(
      syncArgosCollaboration({
        stateDir,
        profileId: "primary",
        repositoryUrl: "https://github.com/org/repo.git",
        memberId: "alice",
        workspaces: [{ workspacePath: stateDir, folder: "Bad Folder" }],
      }),
    ).rejects.toThrow(/repository folder/i);
    await expect(
      syncArgosCollaboration({
        stateDir,
        profileId: "primary",
        repositoryUrl: "https://github.com/org/repo.git",
        memberId: "alice",
        workspaces: [
          { workspacePath: NodePath.join(root, "one"), folder: "research" },
          { workspacePath: NodePath.join(root, "two"), folder: "research" },
        ],
      }),
    ).rejects.toThrow(/assigned more than once/i);
    await expect(NodeFSP.access(stateDir)).rejects.toThrow();
  });

  it("fails when a configured workspace has no initialized Argos base", async () => {
    const root = await makeTempDir("erebus-argos-collab-missing-base-");
    const remote = await createBareRemote(root);
    const stateDir = NodePath.join(root, "state");
    const workspace = NodePath.join(root, "workspace");
    await NodeFSP.mkdir(workspace, { recursive: true });

    await expect(
      syncArgosCollaboration({
        stateDir,
        profileId: "primary",
        repositoryUrl: NodeURL.pathToFileURL(remote).href,
        memberId: "alice",
        workspaces: [{ workspacePath: workspace, folder: "research" }],
      }),
    ).rejects.toThrow(/does not contain an initialized \.argos base/i);
  });
});
