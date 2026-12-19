// @effect-diagnostics nodeBuiltinImport:off - Shared by the standalone Argos MCP proxy and the server sync service.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const ARGOS_COLLAB_DIR_SEGMENTS = ["collaboration", "argos"] as const;
export const ARGOS_COLLAB_PROFILES_DIR = "profiles";
export const ARGOS_COLLAB_PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const ARGOS_COLLAB_MEMBER_ID_MAX_LENGTH = 64;
export const ARGOS_COLLAB_MEMBER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
export const ARGOS_COLLAB_MEMBERS_DIR = "members";
export const ARGOS_COLLAB_BASES_DIR = "bases";
export const ARGOS_COLLAB_REPOSITORY_DIR = "repository";
export const ARGOS_COLLAB_REMOTE_MANIFEST_FILE = "remote-bases.json";
export const ARGOS_COLLAB_REMOTE_BASES_DIR = "remote-bases";
export const ARGOS_COLLAB_WORKSPACE_BINDINGS_FILE = "workspace-bindings.json";
export const ARGOS_COLLAB_SYNC_STATUS_FILE = "status.json";

const BASE_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,47}[a-z0-9])?$/;

export interface ArgosCollabWorkspaceConfig {
  readonly workspacePath: string;
  readonly folder: string;
  readonly remoteIds: ReadonlyArray<string>;
}

export interface ArgosCollabProfileConfig {
  readonly id: string;
  readonly repositoryUrl: string;
  readonly memberId: string;
  readonly workspaces: ReadonlyArray<ArgosCollabWorkspaceConfig>;
}

export interface ArgosCollabRemoteBaseEntry {
  readonly memberId: string;
  readonly baseKey: string;
  readonly name: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly sourceUpdatedAt: string | null;
  readonly path: string;
}

export interface ArgosCollabRemoteManifest {
  readonly version: 1;
  readonly generatedAt: string;
  readonly localMemberId: string;
  readonly enabled: boolean;
  readonly bases: ReadonlyArray<ArgosCollabRemoteBaseEntry>;
}

export interface ArgosCollabResolvedRemoteBase extends ArgosCollabRemoteBaseEntry {
  readonly root: string;
  readonly idPrefix: string;
}

export interface ArgosCollabWorkspaceBinding {
  readonly root: string;
  readonly profileId: string;
  readonly remoteIds: ReadonlyArray<string>;
}

export interface ArgosCollabWorkspaceBindings {
  readonly version: 1;
  readonly workspaces: ReadonlyArray<ArgosCollabWorkspaceBinding>;
}

export interface ArgosCollabLocalBaseRecord {
  readonly baseKey: string;
  readonly name: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
}

export interface ArgosCollabSyncStatusRecord {
  readonly lastSyncAt: string | null;
  readonly lastError: string | null;
  readonly configurationKey: string | null;
  readonly localBases: ReadonlyArray<ArgosCollabLocalBaseRecord>;
  readonly remoteBases: ReadonlyArray<ArgosCollabRemoteBaseEntry>;
}

export function isValidArgosCollaborationMemberId(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= ARGOS_COLLAB_MEMBER_ID_MAX_LENGTH &&
    ARGOS_COLLAB_MEMBER_ID_PATTERN.test(value)
  );
}

export function isValidArgosCollabProfileId(value: string): boolean {
  return value.length > 0 && value.length <= 48 && ARGOS_COLLAB_PROFILE_ID_PATTERN.test(value);
}

function containsControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint <= 0x1f || codePoint === 0x7f) return true;
  }
  return false;
}

export function isSafeArgosCollabRepositoryUrl(value: string): boolean {
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== value ||
    trimmed.length > 2_000 ||
    containsControlCharacter(trimmed) ||
    trimmed.startsWith("-")
  ) {
    return false;
  }
  // Reject git remote helper syntax such as ext::sh ... and Windows drive paths.
  if (/^[^/\\:]+::/.test(trimmed)) return false;
  if (trimmed.includes("\\")) return false;
  if (trimmed.startsWith("https://")) {
    try {
      const url = new URL(trimmed);
      return (
        url.protocol === "https:" &&
        url.hostname.length > 0 &&
        url.username.length === 0 &&
        url.password.length === 0 &&
        url.search.length === 0 &&
        url.hash.length === 0
      );
    } catch {
      return false;
    }
  }
  if (trimmed.startsWith("ssh://")) {
    try {
      const url = new URL(trimmed);
      return (
        url.protocol === "ssh:" &&
        url.hostname.length > 0 &&
        url.password.length === 0 &&
        url.search.length === 0 &&
        url.hash.length === 0
      );
    } catch {
      return false;
    }
  }
  if (trimmed.startsWith("file://")) {
    try {
      const url = new URL(trimmed);
      return url.protocol === "file:" && url.search.length === 0 && url.hash.length === 0;
    } catch {
      return false;
    }
  }
  // SCP-like SSH remote, for example git@github.com:org/repo.git.
  const scpMatch =
    /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):([^\s:].*)$/.exec(trimmed);
  if (scpMatch === null) return false;
  const host = (scpMatch[1] ?? "").toLowerCase();
  return (
    !["ext", "file", "ftp", "git", "http", "https", "rsync", "ssh"].includes(host) &&
    !trimmed.includes("?") &&
    !trimmed.includes("#")
  );
}

export function argosCollabRoot(stateDir: string): string {
  return NodePath.resolve(stateDir, ...ARGOS_COLLAB_DIR_SEGMENTS);
}

export function argosCollabProfileRoot(stateDir: string, profileId: string): string {
  if (!isValidArgosCollabProfileId(profileId)) {
    throw new Error(`Invalid Argos collaboration profile identifier '${profileId}'.`);
  }
  return NodePath.join(argosCollabRoot(stateDir), ARGOS_COLLAB_PROFILES_DIR, profileId);
}

export function isPathInside(parent: string, candidate: string): boolean {
  const relative = NodePath.relative(NodePath.resolve(parent), NodePath.resolve(candidate));
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

export function isSafeBaseKey(value: string): boolean {
  return value.length > 0 && value.length <= 48 && BASE_KEY_PATTERN.test(value);
}

export function sha256Hex(value: string): string {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function canonicalWorkspaceRoot(value: string): string {
  const resolved = NodePath.resolve(value);
  try {
    return NodeFS.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function canonicalPathMatchKey(canonicalPath: string): string {
  return NodePath.sep === "\\" ? canonicalPath.toLowerCase() : canonicalPath;
}

export function workspaceRootMatchKey(value: string): string {
  return canonicalPathMatchKey(canonicalWorkspaceRoot(value));
}

export function remoteBaseId(entry: {
  readonly memberId: string;
  readonly baseKey: string;
}): string {
  return `${entry.memberId}/${entry.baseKey}`;
}

export function parseRemoteBaseId(
  value: string,
): { readonly memberId: string; readonly baseKey: string; readonly id: string } | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  const separator = trimmed.indexOf("/");
  if (
    separator <= 0 ||
    separator !== trimmed.lastIndexOf("/") ||
    separator === trimmed.length - 1
  ) {
    return null;
  }
  const memberId = trimmed.slice(0, separator);
  const baseKey = trimmed.slice(separator + 1);
  if (!isValidArgosCollaborationMemberId(memberId) || !isSafeBaseKey(baseKey)) return null;
  return { memberId, baseKey, id: `${memberId}/${baseKey}` };
}

function validateProfileFields(profile: ArgosCollabProfileConfig): string | null {
  if (!isValidArgosCollabProfileId(profile.id)) {
    return "Argos collaboration repository profile identifier is invalid.";
  }
  if (!isSafeArgosCollabRepositoryUrl(profile.repositoryUrl)) {
    return "Argos collaboration repository URL is invalid. Use an HTTPS, SSH, or file Git URL without embedded credentials.";
  }
  if (!isValidArgosCollaborationMemberId(profile.memberId)) {
    return "Argos collaboration member identifier must be 1-64 lowercase letters, digits, dots, hyphens, or underscores, and start and end with a letter or digit.";
  }
  const folders = new Set<string>();
  const workspacePaths = new Set<string>();
  for (const [index, workspace] of profile.workspaces.entries()) {
    const label = `Workspace ${index + 1}`;
    const folder = workspace.folder.trim();
    if (folder.length === 0) {
      return `${label}: repository folder is required.`;
    }
    if (!isSafeBaseKey(folder)) {
      return `${label}: repository folder must be 1-48 lowercase letters, digits, or hyphens, and start and end with a letter or digit.`;
    }
    if (folders.has(folder)) {
      return `Argos collaboration repository folder '${folder}' is assigned more than once.`;
    }
    folders.add(folder);

    const workspacePath = workspace.workspacePath.trim();
    if (workspacePath.length === 0) {
      return `${label}: local workspace path is required.`;
    }
    if (!NodePath.isAbsolute(workspacePath)) {
      return `${label}: local workspace path must be absolute.`;
    }
    const pathKey = workspaceRootMatchKey(workspacePath);
    if (workspacePaths.has(pathKey)) {
      return `Argos collaboration workspace '${workspacePath}' is configured more than once.`;
    }
    workspacePaths.add(pathKey);

    for (const remoteId of workspace.remoteIds) {
      if (parseRemoteBaseId(remoteId) === null) {
        return `${label}: remote base ID '${remoteId}' must use <memberId>/<folder> with valid segments.`;
      }
    }
  }
  return null;
}

export function validateArgosCollaborationProfile(
  profile: ArgosCollabProfileConfig,
): string | null {
  return validateProfileFields(profile);
}

export function validateArgosCollaborationProfiles(
  profiles: ReadonlyArray<ArgosCollabProfileConfig>,
): ReadonlyArray<string | null> {
  const errors = profiles.map((profile) => validateProfileFields(profile));
  const ids = new Map<string, Array<number>>();
  const workspaceOwners = new Map<string, Array<number>>();

  for (const [index, profile] of profiles.entries()) {
    const id = profile.id.trim();
    if (id.length > 0) {
      const entries = ids.get(id) ?? [];
      entries.push(index);
      ids.set(id, entries);
    }
    for (const workspace of profile.workspaces) {
      const workspacePath = workspace.workspacePath.trim();
      if (workspacePath.length === 0 || !NodePath.isAbsolute(workspacePath)) continue;
      const pathKey = workspaceRootMatchKey(workspacePath);
      const entries = workspaceOwners.get(pathKey) ?? [];
      entries.push(index);
      workspaceOwners.set(pathKey, entries);
    }
  }

  for (const [id, indices] of ids) {
    if (indices.length < 2) continue;
    for (const index of indices) {
      errors[index] ??=
        `Argos collaboration profile identifier '${id}' is configured more than once.`;
    }
  }
  for (const indices of workspaceOwners.values()) {
    if (indices.length < 2) continue;
    for (const index of indices) {
      errors[index] ??=
        "A local workspace can belong to only one Argos collaboration repository profile.";
    }
  }
  return errors;
}

export function writeTextFileAtomicSync(filePath: string, content: string): void {
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${NodeCrypto.randomUUID()}.tmp`;
  NodeFS.writeFileSync(temporary, content, "utf8");
  try {
    NodeFS.renameSync(temporary, filePath);
  } catch (error) {
    try {
      NodeFS.copyFileSync(temporary, filePath);
      NodeFS.unlinkSync(temporary);
    } catch {
      NodeFS.rmSync(temporary, { force: true });
      throw error;
    }
  }
}

function readJsonFileSync(filePath: string): unknown | null {
  try {
    return JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function writeRemoteBasesManifest(
  stateDir: string,
  profileId: string,
  manifest: ArgosCollabRemoteManifest,
): void {
  const filePath = NodePath.join(
    argosCollabProfileRoot(stateDir, profileId),
    ARGOS_COLLAB_REMOTE_MANIFEST_FILE,
  );
  writeTextFileAtomicSync(filePath, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** Hides cached peer bases for one profile while it is paused or reconfigured. */
export function disableRemoteBases(stateDir: string, profileId: string): void {
  if (!isValidArgosCollabProfileId(profileId)) return;
  const filePath = NodePath.join(
    argosCollabProfileRoot(stateDir, profileId),
    ARGOS_COLLAB_REMOTE_MANIFEST_FILE,
  );
  const value = readJsonFileSync(filePath);
  if (!isRecord(value) || value.enabled === false) return;
  writeTextFileAtomicSync(filePath, `${JSON.stringify({ ...value, enabled: false }, null, 2)}\n`);
}

export function writeWorkspaceBindingsManifest(
  stateDir: string,
  workspaces: ReadonlyArray<{
    readonly profileId: string;
    readonly workspacePath: string;
    readonly remoteIds: ReadonlyArray<string>;
  }>,
): void {
  const byRoot = new Map<
    string,
    {
      readonly root: string;
      readonly profileId: string;
      readonly remoteIds: Array<string>;
    }
  >();
  for (const workspace of workspaces) {
    const profileId = workspace.profileId.trim();
    const workspacePath = workspace.workspacePath.trim();
    if (
      !isValidArgosCollabProfileId(profileId) ||
      workspacePath.length === 0 ||
      !NodePath.isAbsolute(workspacePath)
    ) {
      continue;
    }
    const root = canonicalWorkspaceRoot(workspacePath);
    const rootKey = canonicalPathMatchKey(root);
    const existing = byRoot.get(rootKey);
    if (existing !== undefined && existing.profileId !== profileId) continue;
    const remoteIds = existing?.remoteIds ?? [];
    for (const value of workspace.remoteIds) {
      const parsed = parseRemoteBaseId(value);
      if (parsed === null || remoteIds.includes(parsed.id)) continue;
      remoteIds.push(parsed.id);
    }
    if (existing === undefined) {
      byRoot.set(rootKey, { root, profileId, remoteIds });
    }
  }
  const manifest: ArgosCollabWorkspaceBindings = {
    version: 1,
    workspaces: [...byRoot.values()].map((entry) => ({
      root: entry.root,
      profileId: entry.profileId,
      remoteIds: entry.remoteIds,
    })),
  };
  const filePath = NodePath.join(argosCollabRoot(stateDir), ARGOS_COLLAB_WORKSPACE_BINDINGS_FILE);
  writeTextFileAtomicSync(filePath, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function readWorkspaceBindingsManifest(
  stateDir: string,
): ArgosCollabWorkspaceBindings | null {
  const value = readJsonFileSync(
    NodePath.join(argosCollabRoot(stateDir), ARGOS_COLLAB_WORKSPACE_BINDINGS_FILE),
  );
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.workspaces)) return null;
  const workspaces: Array<ArgosCollabWorkspaceBinding> = [];
  for (const entry of value.workspaces) {
    if (
      !isRecord(entry) ||
      typeof entry.root !== "string" ||
      entry.root.trim().length === 0 ||
      typeof entry.profileId !== "string" ||
      !isValidArgosCollabProfileId(entry.profileId) ||
      !Array.isArray(entry.remoteIds)
    ) {
      continue;
    }
    const remoteIds: Array<string> = [];
    for (const remoteId of entry.remoteIds) {
      if (typeof remoteId !== "string") continue;
      const parsed = parseRemoteBaseId(remoteId);
      if (parsed !== null && !remoteIds.includes(parsed.id)) remoteIds.push(parsed.id);
    }
    workspaces.push({
      root: NodePath.resolve(entry.root),
      profileId: entry.profileId,
      remoteIds,
    });
  }
  return { version: 1, workspaces };
}

export function resolveWorkspaceBinding(
  stateDir: string,
  rootInput: string,
): ArgosCollabWorkspaceBinding | null {
  const trimmedRoot = rootInput.trim();
  if (trimmedRoot.length === 0) return null;
  const manifest = readWorkspaceBindingsManifest(stateDir);
  if (manifest === null) return null;
  const targetKey = workspaceRootMatchKey(trimmedRoot);
  return (
    manifest.workspaces.find((entry) => canonicalPathMatchKey(entry.root) === targetKey) ?? null
  );
}

function resolvableBasePath(profileRoot: string, entry: Record<string, unknown>): string | null {
  if (
    typeof entry.memberId !== "string" ||
    !isValidArgosCollaborationMemberId(entry.memberId) ||
    typeof entry.baseKey !== "string" ||
    !isSafeBaseKey(entry.baseKey) ||
    typeof entry.name !== "string" ||
    entry.name.trim().length === 0 ||
    typeof entry.path !== "string" ||
    entry.path.trim().length === 0 ||
    typeof entry.nodeCount !== "number" ||
    !Number.isFinite(entry.nodeCount) ||
    typeof entry.edgeCount !== "number" ||
    !Number.isFinite(entry.edgeCount) ||
    (entry.sourceUpdatedAt !== null && typeof entry.sourceUpdatedAt !== "string")
  ) {
    return null;
  }
  if (NodePath.isAbsolute(entry.path)) return null;
  const remoteRoot = NodePath.join(profileRoot, ARGOS_COLLAB_REMOTE_BASES_DIR);
  const resolved = NodePath.resolve(profileRoot, entry.path);
  if (!isPathInside(remoteRoot, resolved)) return null;
  if (!NodeFS.existsSync(NodePath.join(resolved, ".argos", "knowledge.sqlite"))) return null;
  return resolved;
}

export function readRemoteBasesManifest(
  stateDir: string,
  profileId: string,
): ArgosCollabRemoteManifest | null {
  if (!isValidArgosCollabProfileId(profileId)) return null;
  const profileRoot = argosCollabProfileRoot(stateDir, profileId);
  const value = readJsonFileSync(NodePath.join(profileRoot, ARGOS_COLLAB_REMOTE_MANIFEST_FILE));
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.bases)) return null;
  const bases: Array<ArgosCollabRemoteBaseEntry> = [];
  for (const entry of value.bases) {
    if (!isRecord(entry)) continue;
    const resolved = resolvableBasePath(profileRoot, entry);
    if (resolved === null) continue;
    bases.push({
      memberId: String(entry.memberId),
      baseKey: String(entry.baseKey),
      name: String(entry.name).trim(),
      nodeCount: Math.max(0, Math.trunc(Number(entry.nodeCount))),
      edgeCount: Math.max(0, Math.trunc(Number(entry.edgeCount))),
      sourceUpdatedAt:
        entry.sourceUpdatedAt === null ? null : String(entry.sourceUpdatedAt).trim() || null,
      path: String(entry.path),
    });
  }
  return {
    version: 1,
    generatedAt: typeof value.generatedAt === "string" ? value.generatedAt : "",
    localMemberId: typeof value.localMemberId === "string" ? value.localMemberId : "",
    enabled: value.enabled !== false,
    bases,
  };
}

export function loadRemoteBases(
  stateDir: string,
  profileId: string,
): ReadonlyArray<ArgosCollabResolvedRemoteBase> {
  if (!isValidArgosCollabProfileId(profileId)) return [];
  const profileRoot = argosCollabProfileRoot(stateDir, profileId);
  const manifest = readRemoteBasesManifest(stateDir, profileId);
  if (manifest === null || !manifest.enabled) return [];
  const resolved: Array<ArgosCollabResolvedRemoteBase> = [];
  for (const entry of manifest.bases) {
    if (!isRecord(entry)) continue;
    const root = resolvableBasePath(profileRoot, entry as unknown as Record<string, unknown>);
    if (root === null) continue;
    resolved.push({
      ...entry,
      root,
      idPrefix: `collab:${entry.memberId}:${entry.baseKey}:`,
    });
  }
  return resolved;
}

export function readSyncStatusRecord(
  stateDir: string,
  profileId: string,
): ArgosCollabSyncStatusRecord | null {
  if (!isValidArgosCollabProfileId(profileId)) return null;
  const value = readJsonFileSync(
    NodePath.join(argosCollabProfileRoot(stateDir, profileId), ARGOS_COLLAB_SYNC_STATUS_FILE),
  );
  if (!isRecord(value)) return null;
  const localBases = Array.isArray(value.localBases)
    ? value.localBases.flatMap((entry) =>
        isRecord(entry) &&
        typeof entry.baseKey === "string" &&
        typeof entry.name === "string" &&
        typeof entry.nodeCount === "number" &&
        typeof entry.edgeCount === "number"
          ? [
              {
                baseKey: entry.baseKey,
                name: entry.name,
                nodeCount: entry.nodeCount,
                edgeCount: entry.edgeCount,
              },
            ]
          : [],
      )
    : [];
  const remoteBases = Array.isArray(value.remoteBases)
    ? value.remoteBases.flatMap((entry) =>
        isRecord(entry) &&
        typeof entry.memberId === "string" &&
        typeof entry.baseKey === "string" &&
        typeof entry.name === "string" &&
        typeof entry.nodeCount === "number" &&
        typeof entry.edgeCount === "number"
          ? [
              {
                memberId: entry.memberId,
                baseKey: entry.baseKey,
                name: entry.name,
                nodeCount: entry.nodeCount,
                edgeCount: entry.edgeCount,
                sourceUpdatedAt:
                  entry.sourceUpdatedAt === null
                    ? null
                    : typeof entry.sourceUpdatedAt === "string"
                      ? entry.sourceUpdatedAt
                      : null,
                path: typeof entry.path === "string" ? entry.path : "",
              },
            ]
          : [],
      )
    : [];
  return {
    lastSyncAt: typeof value.lastSyncAt === "string" ? value.lastSyncAt : null,
    lastError: typeof value.lastError === "string" ? value.lastError : null,
    configurationKey: typeof value.configurationKey === "string" ? value.configurationKey : null,
    localBases,
    remoteBases,
  };
}

export function writeSyncStatusRecord(
  stateDir: string,
  profileId: string,
  record: ArgosCollabSyncStatusRecord,
): void {
  writeTextFileAtomicSync(
    NodePath.join(argosCollabProfileRoot(stateDir, profileId), ARGOS_COLLAB_SYNC_STATUS_FILE),
    `${JSON.stringify(record, null, 2)}\n`,
  );
}
