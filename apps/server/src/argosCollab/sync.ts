// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Git and SQLite snapshot work is isolated here and wrapped by the Effect service.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import {
  ARGOS_COLLAB_BASES_DIR,
  ARGOS_COLLAB_MEMBERS_DIR,
  ARGOS_COLLAB_REMOTE_BASES_DIR,
  ARGOS_COLLAB_REPOSITORY_DIR,
  argosCollabProfileRoot,
  argosCollabRoot,
  isPathInside,
  isSafeBaseKey,
  isValidArgosCollaborationMemberId,
  validateArgosCollaborationProfile,
  writeRemoteBasesManifest,
  type ArgosCollabLocalBaseRecord,
  type ArgosCollabRemoteBaseEntry,
  type ArgosCollabRemoteManifest,
} from "./shared.ts";

export interface ArgosCollabSyncWorkspace {
  readonly workspacePath: string;
  readonly folder: string;
}

export interface ArgosCollabSyncInput {
  readonly stateDir: string;
  readonly profileId: string;
  readonly repositoryUrl: string;
  readonly memberId: string;
  readonly workspaces: ReadonlyArray<ArgosCollabSyncWorkspace>;
  readonly now?: () => number;
}

export interface ArgosCollabSyncResult {
  readonly syncedAt: string;
  readonly localBases: ReadonlyArray<ArgosCollabLocalBaseRecord>;
  readonly remoteBases: ReadonlyArray<ArgosCollabRemoteBaseEntry>;
}

interface GitResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface LocalBaseSnapshot {
  readonly baseKey: string;
  readonly name: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly sourceUpdatedAt: string | null;
  readonly snapshotPath: string;
  readonly configContent: string;
}

interface GitRunOptions {
  readonly cwd: string;
  readonly timeoutMs?: number;
}

const NETWORK_GIT_TIMEOUT_MS = 120_000;
const LOCAL_GIT_TIMEOUT_MS = 30_000;
const REMOTE_BASE_GENERATION_RETENTION_MS = 15 * 60_000;
const MAX_CONFIG_BYTES = 1_000_000;
const MAX_BASE_NAME_CHARS = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeErrorText(value: string, repositoryUrl?: string): string {
  let text = value;
  if (repositoryUrl !== undefined && repositoryUrl.length > 0) {
    text = text.replaceAll(repositoryUrl, "<repository>");
  }
  text = text
    .replace(/((?:https?|ssh|git):\/\/)[^/\s@]+@/gi, "$1<redacted>@")
    .replace(/[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):/g, "<redacted>@$1:");
  // Strip ANSI escapes and collapse whitespace so errors fit in a settings panel.
  const ansiEscape = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
  text = text.replace(ansiEscape, "").replace(/\s+/g, " ").trim();
  return text.length <= 600 ? text : `${text.slice(0, 599)}…`;
}

function truncateBaseName(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= MAX_BASE_NAME_CHARS) return trimmed;
  return trimmed.slice(0, MAX_BASE_NAME_CHARS - 1);
}

function gitEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    LANG: "C",
    LC_ALL: "C",
  };
}

function executeGit(args: ReadonlyArray<string>, options: GitRunOptions): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "git",
      args,
      {
        cwd: options.cwd,
        env: gitEnvironment(),
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: options.timeoutMs ?? LOCAL_GIT_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
          return;
        }
        const code = (error as { readonly code?: unknown }).code;
        if (typeof code === "number") {
          resolve({
            exitCode: code,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
          });
          return;
        }
        if (code === "ENOENT") {
          reject(new Error("Git is not installed or is not available on PATH."));
          return;
        }
        const detail = String(stderr ?? "").trim() || error.message;
        reject(new Error(detail));
      },
    );
  });
}

async function runGitChecked(
  args: ReadonlyArray<string>,
  options: GitRunOptions & {
    readonly label: string;
    readonly allowExitCodes?: ReadonlyArray<number>;
  },
): Promise<GitResult> {
  const result = await executeGit(args, options).catch((error: unknown) => {
    throw new Error(
      `${options.label} failed: ${sanitizeErrorText(error instanceof Error ? error.message : String(error))}`,
    );
  });
  const allowed = options.allowExitCodes ?? [0];
  if (result.exitCode === null || !allowed.includes(result.exitCode)) {
    const detail = sanitizeErrorText(result.stderr.trim() || result.stdout.trim());
    throw new Error(
      `${options.label} failed with exit code ${String(result.exitCode ?? "unknown")}${detail.length > 0 ? `: ${detail}` : "."}`,
    );
  }
  return result;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await NodeFSP.access(path);
    return true;
  } catch {
    return false;
  }
}

async function lstatOrNull(path: string): Promise<NodeFS.Stats | null> {
  try {
    return await NodeFSP.lstat(path);
  } catch {
    return null;
  }
}

async function canonicalExistingPath(value: string): Promise<string> {
  const resolved = NodePath.resolve(value);
  try {
    return await NodeFSP.realpath(resolved);
  } catch {
    return resolved;
  }
}

async function ensureRepository(collabRoot: string, repositoryUrl: string): Promise<string> {
  const repoDir = NodePath.join(collabRoot, ARGOS_COLLAB_REPOSITORY_DIR);
  await NodeFSP.mkdir(collabRoot, { recursive: true });
  if (await pathExists(repoDir)) {
    const gitDir = await lstatOrNull(NodePath.join(repoDir, ".git"));
    const origin = gitDir?.isDirectory()
      ? await executeGit(["remote", "get-url", "origin"], { cwd: repoDir }).catch(() => null)
      : null;
    if (origin?.exitCode === 0 && origin.stdout.trim() === repositoryUrl) {
      await configureRepository(repoDir);
      return repoDir;
    }
    if (!isPathInside(collabRoot, repoDir)) {
      throw new Error("Refusing to replace a collaboration repository outside Erebus state.");
    }
    await NodeFSP.rm(repoDir, { recursive: true, force: true });
  }

  await runGitChecked(
    [
      "-c",
      "core.autocrlf=false",
      "-c",
      "core.symlinks=false",
      "clone",
      "--",
      repositoryUrl,
      repoDir,
    ],
    {
      cwd: collabRoot,
      label: "Clone collaboration repository",
      timeoutMs: NETWORK_GIT_TIMEOUT_MS,
    },
  );
  await configureRepository(repoDir);
  return repoDir;
}

async function configureRepository(repoDir: string): Promise<void> {
  await runGitChecked(["config", "--local", "core.autocrlf", "false"], {
    cwd: repoDir,
    label: "Configure collaboration repository",
  });
  await runGitChecked(["config", "--local", "core.symlinks", "false"], {
    cwd: repoDir,
    label: "Configure collaboration repository",
  });
}

async function configureMemberIdentity(repoDir: string, memberId: string): Promise<void> {
  await runGitChecked(["config", "--local", "user.name", "Erebus Collab"], {
    cwd: repoDir,
    label: "Configure collaboration identity",
  });
  await runGitChecked(["config", "--local", "user.email", `${memberId}@erebus.local`], {
    cwd: repoDir,
    label: "Configure collaboration identity",
  });
}

async function headExists(repoDir: string): Promise<boolean> {
  const result = await executeGit(["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: repoDir });
  return result.exitCode === 0;
}

async function remoteBranchExists(repoDir: string, branch: string): Promise<boolean> {
  const result = await executeGit(
    ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`],
    { cwd: repoDir },
  );
  return result.exitCode === 0;
}

async function resolveBranch(repoDir: string): Promise<string> {
  const symbolic = await executeGit(
    ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
    { cwd: repoDir },
  );
  if (symbolic.exitCode === 0) {
    const value = symbolic.stdout.trim();
    if (value.startsWith("origin/") && value.length > "origin/".length) {
      return value.slice("origin/".length);
    }
  }
  const branchesResult = await executeGit(
    ["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"],
    { cwd: repoDir },
  );
  if (branchesResult.exitCode === 0) {
    const branches = branchesResult.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith("origin/") && line !== "origin/HEAD")
      .map((line) => line.slice("origin/".length));
    const preferred =
      branches.find((branch) => branch === "main") ??
      branches.find((branch) => branch === "master") ??
      branches[0];
    if (preferred !== undefined) return preferred;
  }
  const localHead = await executeGit(["symbolic-ref", "--quiet", "--short", "HEAD"], {
    cwd: repoDir,
  });
  if (localHead.exitCode === 0) {
    const branch = localHead.stdout.trim();
    if (branch.length > 0) return branch;
  }
  return "main";
}

async function resetToRemote(repoDir: string, remoteRef: string): Promise<void> {
  await executeGit(["reset", "--hard", remoteRef], { cwd: repoDir }).catch(() => undefined);
  await executeGit(["clean", "-fd"], { cwd: repoDir }).catch(() => undefined);
}

async function integrateRemote(repoDir: string, repositoryUrl: string): Promise<string> {
  if (await headExists(repoDir)) {
    await runGitChecked(["reset", "--hard", "HEAD"], {
      cwd: repoDir,
      label: "Reset collaboration workspace",
    });
    await runGitChecked(["clean", "-fd"], {
      cwd: repoDir,
      label: "Clean collaboration workspace",
    });
  }

  await runGitChecked(["fetch", "origin", "--prune"], {
    cwd: repoDir,
    label: "Fetch collaboration repository",
    timeoutMs: NETWORK_GIT_TIMEOUT_MS,
  });

  const branch = await resolveBranch(repoDir);
  const remoteRef = `refs/remotes/origin/${branch}`;
  if (!(await remoteBranchExists(repoDir, branch))) {
    if (!(await headExists(repoDir))) {
      await runGitChecked(["checkout", "-B", branch], {
        cwd: repoDir,
        label: "Check out collaboration branch",
      });
    }
    return branch;
  }

  if (!(await headExists(repoDir))) {
    await runGitChecked(["checkout", "-B", branch, remoteRef], {
      cwd: repoDir,
      label: "Check out collaboration branch",
    });
    return branch;
  }

  const rebase = await executeGit(["rebase", remoteRef], { cwd: repoDir });
  if (rebase.exitCode !== 0) {
    await executeGit(["rebase", "--abort"], { cwd: repoDir }).catch(() => undefined);
    await resetToRemote(repoDir, remoteRef);
    const detail = sanitizeErrorText(rebase.stderr.trim() || rebase.stdout.trim(), repositoryUrl);
    throw new Error(
      `Collaboration sync conflicted with remote changes${detail.length > 0 ? `: ${detail}` : "."} Use a unique member identifier for each machine or member.`,
    );
  }
  return branch;
}

async function readLocalSnapshot(
  root: string,
  snapshotParent: string,
): Promise<{
  readonly name: string;
  readonly configContent: string;
  readonly snapshotPath: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly sourceUpdatedAt: string | null;
} | null> {
  const argosDir = NodePath.join(root, ".argos");
  const dbPath = NodePath.join(argosDir, "knowledge.sqlite");
  const configPath = NodePath.join(argosDir, "config.json");
  const [dbStat, configStat] = await Promise.all([lstatOrNull(dbPath), lstatOrNull(configPath)]);
  if (dbStat === null || !dbStat.isFile() || configStat === null || !configStat.isFile()) {
    return null;
  }
  if (configStat.size > MAX_CONFIG_BYTES) {
    throw new Error(`Argos config at ${NodePath.basename(root)} is too large.`);
  }
  const configContent = await NodeFSP.readFile(configPath, "utf8");
  let config: unknown;
  try {
    config = JSON.parse(configContent) as unknown;
  } catch {
    throw new Error(`Argos config at ${NodePath.basename(root)} is not valid JSON.`);
  }
  const configuredName =
    isRecord(config) && typeof config.name === "string" ? config.name.trim() : "";
  const name = truncateBaseName(
    configuredName.length > 0 ? configuredName : NodePath.basename(root),
  );

  const temporaryDirectory = await NodeFSP.mkdtemp(NodePath.join(snapshotParent, "snapshot-"));
  const snapshotPath = NodePath.join(temporaryDirectory, "knowledge.sqlite");
  let database: NodeSqlite.DatabaseSync | null = null;
  try {
    database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    database.exec("PRAGMA busy_timeout = 10000");
    database.exec(`VACUUM INTO '${snapshotPath.replaceAll("'", "''")}'`);
  } catch (error) {
    throw new Error(
      `Could not snapshot Argos base '${name}': ${sanitizeErrorText(error instanceof Error ? error.message : String(error))}`,
      { cause: error },
    );
  } finally {
    database?.close();
  }

  let nodeCount = 0;
  let edgeCount = 0;
  let sourceUpdatedAt: string | null = null;
  let verifier: NodeSqlite.DatabaseSync | null = null;
  try {
    verifier = new NodeSqlite.DatabaseSync(snapshotPath, { readOnly: true });
    const nodes = verifier.prepare("SELECT COUNT(*) AS count FROM nodes").get() as
      | Record<string, unknown>
      | undefined;
    const edges = verifier.prepare("SELECT COUNT(*) AS count FROM edges").get() as
      | Record<string, unknown>
      | undefined;
    const latest = verifier.prepare("SELECT MAX(updated_at) AS updated_at FROM nodes").get() as
      | Record<string, unknown>
      | undefined;
    nodeCount = Math.max(0, Math.trunc(Number(nodes?.count ?? 0)));
    edgeCount = Math.max(0, Math.trunc(Number(edges?.count ?? 0)));
    sourceUpdatedAt =
      typeof latest?.updated_at === "string" && latest.updated_at.trim().length > 0
        ? latest.updated_at
        : null;
  } catch (error) {
    throw new Error(
      `Could not read Argos snapshot for '${name}': ${sanitizeErrorText(error instanceof Error ? error.message : String(error))}`,
      { cause: error },
    );
  } finally {
    verifier?.close();
  }

  return { name, configContent, snapshotPath, nodeCount, edgeCount, sourceUpdatedAt };
}

async function copyConfiguredWorkspaceSnapshots(
  collabRoot: string,
  profileRoot: string,
  repoDir: string,
  memberId: string,
  workspaces: ReadonlyArray<ArgosCollabSyncWorkspace>,
): Promise<ReadonlyArray<ArgosCollabLocalBaseRecord>> {
  const tempRoot = await NodeFSP.mkdtemp(NodePath.join(profileRoot, "snapshots-"));
  try {
    const planned: Array<{ readonly baseKey: string; readonly snapshot: LocalBaseSnapshot }> = [];
    for (const workspace of workspaces) {
      const canonical = await canonicalExistingPath(workspace.workspacePath);
      if (!NodePath.isAbsolute(canonical)) {
        throw new Error(
          `Configured Argos workspace '${workspace.workspacePath}' must be an absolute path.`,
        );
      }
      if (isPathInside(collabRoot, canonical)) {
        throw new Error(
          `Configured Argos workspace '${workspace.workspacePath}' cannot be inside Erebus collaboration state.`,
        );
      }
      const snapshot = await readLocalSnapshot(canonical, tempRoot);
      if (snapshot === null) {
        throw new Error(
          `Configured Argos workspace '${workspace.workspacePath}' does not contain an initialized .argos base.`,
        );
      }
      planned.push({
        baseKey: workspace.folder,
        snapshot: { ...snapshot, baseKey: workspace.folder },
      });
    }

    const ownBasesDir = NodePath.join(
      repoDir,
      ARGOS_COLLAB_MEMBERS_DIR,
      memberId,
      ARGOS_COLLAB_BASES_DIR,
    );
    await NodeFSP.mkdir(ownBasesDir, { recursive: true });
    const desiredKeys = new Set(planned.map((entry) => entry.baseKey));
    for (const existing of await NodeFSP.readdir(ownBasesDir, { withFileTypes: true })) {
      if (!desiredKeys.has(existing.name)) {
        await NodeFSP.rm(NodePath.join(ownBasesDir, existing.name), {
          recursive: true,
          force: true,
        });
      }
    }

    const localBases: Array<ArgosCollabLocalBaseRecord> = [];
    for (const { baseKey, snapshot } of planned) {
      const baseArgosDir = NodePath.join(ownBasesDir, baseKey, ".argos");
      await NodeFSP.mkdir(baseArgosDir, { recursive: true });
      const targetDbPath = NodePath.join(baseArgosDir, "knowledge.sqlite");
      const targetConfigPath = NodePath.join(baseArgosDir, "config.json");
      const sourceDbBytes = await NodeFSP.readFile(snapshot.snapshotPath);
      const existingDbBytes = await NodeFSP.readFile(targetDbPath).catch(() => null);
      if (existingDbBytes === null || !existingDbBytes.equals(sourceDbBytes)) {
        await NodeFSP.writeFile(targetDbPath, sourceDbBytes);
      }
      const existingConfig = await NodeFSP.readFile(targetConfigPath, "utf8").catch(() => null);
      if (existingConfig !== snapshot.configContent) {
        await NodeFSP.writeFile(targetConfigPath, snapshot.configContent, "utf8");
      }
      localBases.push({
        baseKey,
        name: snapshot.name,
        nodeCount: snapshot.nodeCount,
        edgeCount: snapshot.edgeCount,
      });
    }

    return localBases;
  } finally {
    await NodeFSP.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

function pushFailureMessage(push: GitResult, repositoryUrl: string, label: string): string {
  const detail = sanitizeErrorText(push.stderr.trim() || push.stdout.trim(), repositoryUrl);
  return `${label} failed with exit code ${String(push.exitCode ?? "unknown")}${detail.length > 0 ? `: ${detail}` : "."}`;
}

async function stageCommitAndPush(
  repoDir: string,
  memberId: string,
  branch: string,
  repositoryUrl: string,
): Promise<void> {
  await runGitChecked(["add", "-A"], {
    cwd: repoDir,
    label: "Stage collaboration base",
  });
  const staged = await runGitChecked(["diff", "--cached", "--quiet"], {
    cwd: repoDir,
    label: "Check collaboration changes",
    allowExitCodes: [0, 1],
  });
  if (staged.exitCode === 1) {
    await runGitChecked(["commit", "-m", `argos-collab: sync ${memberId}`], {
      cwd: repoDir,
      label: "Commit collaboration base",
    });
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!(await headExists(repoDir))) return;
    const remoteBranch = await remoteBranchExists(repoDir, branch);
    const ahead = remoteBranch
      ? await executeGit(["rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`], {
          cwd: repoDir,
        })
      : { exitCode: 0, stdout: "1", stderr: "" };
    const aheadCount = ahead.exitCode === 0 ? Number.parseInt(ahead.stdout.trim(), 10) || 0 : 1;
    if (remoteBranch && aheadCount === 0) return;

    const push = await executeGit(["push", "origin", `HEAD:refs/heads/${branch}`], {
      cwd: repoDir,
      timeoutMs: NETWORK_GIT_TIMEOUT_MS,
    });
    if (push.exitCode === 0) return;

    if (attempt === 2) {
      throw new Error(pushFailureMessage(push, repositoryUrl, "Push collaboration repository"));
    }

    const fetch = await executeGit(["fetch", "origin", "--prune"], {
      cwd: repoDir,
      timeoutMs: NETWORK_GIT_TIMEOUT_MS,
    });
    if (fetch.exitCode !== 0) {
      throw new Error(pushFailureMessage(push, repositoryUrl, "Push collaboration repository"));
    }
    if (await remoteBranchExists(repoDir, branch)) {
      const remoteRef = `refs/remotes/origin/${branch}`;
      const rebase = await executeGit(["rebase", remoteRef], { cwd: repoDir });
      if (rebase.exitCode !== 0) {
        await executeGit(["rebase", "--abort"], { cwd: repoDir }).catch(() => undefined);
        await resetToRemote(repoDir, remoteRef);
        const detail = sanitizeErrorText(
          rebase.stderr.trim() || rebase.stdout.trim(),
          repositoryUrl,
        );
        throw new Error(
          `Collaboration sync conflicted with a concurrent remote update${detail.length > 0 ? `: ${detail}` : "."} Use a unique member identifier for each machine or member.`,
        );
      }
    }
  }
}

async function readRemoteBaseStats(dbPath: string): Promise<{
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly sourceUpdatedAt: string | null;
} | null> {
  let database: NodeSqlite.DatabaseSync | null = null;
  try {
    database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    const nodes = database.prepare("SELECT COUNT(*) AS count FROM nodes").get() as
      | Record<string, unknown>
      | undefined;
    const edges = database.prepare("SELECT COUNT(*) AS count FROM edges").get() as
      | Record<string, unknown>
      | undefined;
    const latest = database.prepare("SELECT MAX(updated_at) AS updated_at FROM nodes").get() as
      | Record<string, unknown>
      | undefined;
    return {
      nodeCount: Math.max(0, Math.trunc(Number(nodes?.count ?? 0))),
      edgeCount: Math.max(0, Math.trunc(Number(edges?.count ?? 0))),
      sourceUpdatedAt:
        typeof latest?.updated_at === "string" && latest.updated_at.trim().length > 0
          ? latest.updated_at
          : null,
    };
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

async function materializeRemoteBases(
  stateDir: string,
  profileId: string,
  repoDir: string,
  memberId: string,
  timestamp: number,
): Promise<ReadonlyArray<ArgosCollabRemoteBaseEntry>> {
  const profileRoot = argosCollabProfileRoot(stateDir, profileId);
  const remoteBasesRoot = NodePath.join(profileRoot, ARGOS_COLLAB_REMOTE_BASES_DIR);
  await NodeFSP.mkdir(remoteBasesRoot, { recursive: true });
  const generationName = `gen-${timestamp}-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const generationRoot = NodePath.join(remoteBasesRoot, generationName);
  const membersRoot = NodePath.join(repoDir, ARGOS_COLLAB_MEMBERS_DIR);
  const members = await NodeFSP.readdir(membersRoot, { withFileTypes: true }).catch(() => []);
  const entries: Array<ArgosCollabRemoteBaseEntry> = [];

  for (const memberEntry of members.sort((left, right) => left.name.localeCompare(right.name))) {
    if (
      !memberEntry.isDirectory() ||
      memberEntry.name === memberId ||
      !isValidArgosCollaborationMemberId(memberEntry.name)
    ) {
      continue;
    }
    const basesRoot = NodePath.join(membersRoot, memberEntry.name, ARGOS_COLLAB_BASES_DIR);
    const baseEntries = await NodeFSP.readdir(basesRoot, { withFileTypes: true }).catch(() => []);
    for (const baseEntry of baseEntries.sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      if (!baseEntry.isDirectory() || !isSafeBaseKey(baseEntry.name)) continue;
      const sourceArgosDir = NodePath.join(basesRoot, baseEntry.name, ".argos");
      const sourceDbPath = NodePath.join(sourceArgosDir, "knowledge.sqlite");
      const sourceConfigPath = NodePath.join(sourceArgosDir, "config.json");
      const [dbStat, configStat] = await Promise.all([
        lstatOrNull(sourceDbPath),
        lstatOrNull(sourceConfigPath),
      ]);
      if (
        dbStat === null ||
        !dbStat.isFile() ||
        configStat === null ||
        !configStat.isFile() ||
        configStat.size > MAX_CONFIG_BYTES
      ) {
        continue;
      }
      const configContent = await NodeFSP.readFile(sourceConfigPath, "utf8").catch(() => null);
      if (configContent === null) continue;
      let config: unknown;
      try {
        config = JSON.parse(configContent) as unknown;
      } catch {
        continue;
      }
      const configuredName =
        isRecord(config) && typeof config.name === "string" ? config.name.trim() : "";
      const name = truncateBaseName(configuredName.length > 0 ? configuredName : baseEntry.name);
      const stats = await readRemoteBaseStats(sourceDbPath);
      if (stats === null) continue;
      const relativeRoot = NodePath.posix.join(
        ARGOS_COLLAB_REMOTE_BASES_DIR,
        generationName,
        memberEntry.name,
        baseEntry.name,
      );
      const destinationRoot = NodePath.join(generationRoot, memberEntry.name, baseEntry.name);
      const destinationArgosDir = NodePath.join(destinationRoot, ".argos");
      await NodeFSP.mkdir(destinationArgosDir, { recursive: true });
      await NodeFSP.copyFile(sourceDbPath, NodePath.join(destinationArgosDir, "knowledge.sqlite"));
      await NodeFSP.writeFile(
        NodePath.join(destinationArgosDir, "config.json"),
        configContent,
        "utf8",
      );
      await NodeFSP.writeFile(
        NodePath.join(destinationArgosDir, "obsidian-sync.json"),
        `${JSON.stringify(
          {
            formatVersion: 1,
            enabled: false,
            output: ".argos/obsidian",
            intervalSeconds: 30,
            prune: true,
            attemptToken: null,
            lastAttemptAt: null,
            lastExportAt: null,
            lastResult: null,
            lastError: null,
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
      entries.push({
        memberId: memberEntry.name,
        baseKey: baseEntry.name,
        name,
        nodeCount: stats.nodeCount,
        edgeCount: stats.edgeCount,
        sourceUpdatedAt: stats.sourceUpdatedAt,
        path: relativeRoot,
      });
    }
  }

  const manifest: ArgosCollabRemoteManifest = {
    version: 1,
    generatedAt: new Date(timestamp).toISOString(),
    localMemberId: memberId,
    enabled: true,
    bases: entries,
  };
  writeRemoteBasesManifest(stateDir, profileId, manifest);

  // Old generations stay around briefly for in-flight proxy reads, then are
  // cleaned best-effort without ever blocking a sync.
  const generations = await NodeFSP.readdir(remoteBasesRoot, { withFileTypes: true }).catch(
    () => [],
  );
  for (const generation of generations) {
    if (!generation.isDirectory() || generation.name === generationName) continue;
    const generationPath = NodePath.join(remoteBasesRoot, generation.name);
    const stat = await lstatOrNull(generationPath);
    if (stat === null || timestamp - stat.mtimeMs < REMOTE_BASE_GENERATION_RETENTION_MS) {
      continue;
    }
    await NodeFSP.rm(generationPath, { recursive: true, force: true }).catch(() => undefined);
  }

  return entries;
}

export async function syncArgosCollaboration(
  input: ArgosCollabSyncInput,
): Promise<ArgosCollabSyncResult> {
  const profileId = input.profileId.trim();
  const repositoryUrl = input.repositoryUrl.trim();
  const memberId = input.memberId.trim();
  const workspaces = input.workspaces.map((workspace) => ({
    workspacePath: workspace.workspacePath.trim(),
    folder: workspace.folder.trim(),
    remoteIds: [] as ReadonlyArray<string>,
  }));
  const validationError = validateArgosCollaborationProfile({
    id: profileId,
    repositoryUrl,
    memberId,
    workspaces,
  });
  if (validationError !== null) throw new Error(validationError);

  const timestamp = (input.now ?? Date.now)();
  const collabRoot = argosCollabRoot(input.stateDir);
  const profileRoot = argosCollabProfileRoot(input.stateDir, profileId);
  await NodeFSP.mkdir(profileRoot, { recursive: true });

  const repoDir = await ensureRepository(profileRoot, repositoryUrl);
  await configureMemberIdentity(repoDir, memberId);
  const branch = await integrateRemote(repoDir, repositoryUrl);

  const localBases = await copyConfiguredWorkspaceSnapshots(
    collabRoot,
    profileRoot,
    repoDir,
    memberId,
    workspaces,
  );
  await stageCommitAndPush(repoDir, memberId, branch, repositoryUrl);
  const remoteBases = await materializeRemoteBases(
    input.stateDir,
    profileId,
    repoDir,
    memberId,
    timestamp,
  );

  return {
    syncedAt: new Date(timestamp).toISOString(),
    localBases,
    remoteBases,
  };
}
