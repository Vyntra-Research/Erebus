// @effect-diagnostics nodeBuiltinImport:off - Service tests integrate temporary Git repositories.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ArgosCollaboration from "./service.ts";
import {
  ARGOS_COLLAB_SYNC_STATUS_FILE,
  argosCollabProfileRoot,
  canonicalWorkspaceRoot,
  readWorkspaceBindingsManifest,
} from "./shared.ts";

function makeServiceLayer(
  prefix: string,
  settingsOverrides: Parameters<typeof ServerSettings.layerTest>[0] = {},
) {
  const infrastructure = Layer.mergeAll(
    ServerConfig.layerTest(process.cwd(), { prefix }).pipe(Layer.provide(NodeServices.layer)),
    ServerSettings.layerTest(settingsOverrides),
  );
  return ArgosCollaboration.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provide(NodeServices.layer),
  );
}

function initBareRepository(directory: string): Promise<void> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "git",
      ["init", "--bare", directory],
      { encoding: "utf8", windowsHide: true },
      (error, _stdout, stderr) => {
        if (error !== null) {
          reject(new Error(String(stderr ?? "").trim() || error.message));
          return;
        }
        NodeChildProcess.execFile(
          "git",
          ["symbolic-ref", "HEAD", "refs/heads/main"],
          { cwd: directory, encoding: "utf8", windowsHide: true },
          (symbolicError, _symbolicStdout, symbolicStderr) => {
            if (symbolicError !== null) {
              reject(new Error(String(symbolicStderr ?? "").trim() || symbolicError.message));
              return;
            }
            resolve();
          },
        );
      },
    );
  });
}

function createWorkspaceBase(workspace: string, name: string): void {
  const argosDir = NodePath.join(workspace, ".argos");
  NodeFS.mkdirSync(argosDir, { recursive: true });
  const database = new NodeSqlite.DatabaseSync(NodePath.join(argosDir, "knowledge.sqlite"));
  try {
    database.exec("CREATE TABLE nodes (id INTEGER PRIMARY KEY, updated_at TEXT NOT NULL)");
    database.exec("CREATE TABLE edges (id INTEGER PRIMARY KEY)");
  } finally {
    database.close();
  }
  NodeFS.writeFileSync(
    NodePath.join(argosDir, "config.json"),
    `${JSON.stringify({ formatVersion: 1, name }, null, 2)}\n`,
    "utf8",
  );
}

it.layer(NodeServices.layer)("Argos collaboration service", (it) => {
  it.effect(
    "reports disabled and invalid profiles and rejects manual sync before configuration",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const service = yield* ArgosCollaboration.ArgosCollaborationService;
        const settings = yield* ServerSettings.ServerSettingsService;

        const initial = yield* service.getStatus;
        expect(initial).toEqual({ profiles: [] });

        const unknownSync = yield* Effect.result(service.syncNow("missing"));
        expect(unknownSync._tag).toBe("Failure");
        if (unknownSync._tag === "Failure") {
          expect(unknownSync.failure.detail).toContain("was not found");
        }

        yield* settings.updateSettings({
          argosCollaboration: {
            profiles: [
              {
                id: "team",
                enabled: false,
                repositoryUrl: "https://github.com/org/argos-memory.git",
                memberId: "alice",
                workspaces: [],
              },
            ],
          },
        });

        const disabledStatus = yield* service.getStatus;
        expect(disabledStatus.profiles).toHaveLength(1);
        expect(disabledStatus.profiles[0]).toMatchObject({
          id: "team",
          enabled: false,
          configured: true,
          configurationError: null,
          state: "disabled",
        });
        const disabledSync = yield* Effect.result(service.syncNow("team"));
        expect(disabledSync._tag).toBe("Failure");
        if (disabledSync._tag === "Failure") {
          expect(disabledSync.failure.detail).toContain(
            "Enable this Argos collaboration repository profile",
          );
        }

        yield* settings.updateSettings({
          argosCollaboration: {
            profiles: [
              {
                id: "team",
                enabled: true,
                repositoryUrl: "https://github.com/org/argos-memory.git",
                memberId: "../alice",
                workspaces: [],
              },
            ],
          },
        });

        const invalid = yield* service.getStatus;
        expect(invalid.profiles[0]).toMatchObject({
          id: "team",
          enabled: true,
          configured: false,
          memberId: "../alice",
          state: "idle",
        });
        expect(invalid.profiles[0]?.configurationError).toContain("member identifier");
        const invalidSync = yield* Effect.result(service.syncNow("team"));
        expect(invalidSync._tag).toBe("Failure");
        if (invalidSync._tag === "Failure") {
          expect(invalidSync.failure.detail).toContain("member identifier");
        }
        expect(readWorkspaceBindingsManifest(config.stateDir)).toEqual({
          version: 1,
          workspaces: [],
        });
      }).pipe(Effect.provide(makeServiceLayer("erebus-argos-service-status-"))),
  );

  it.effect("runs a manual sync, persists ready status, and writes workspace bindings", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const service = yield* ArgosCollaboration.ArgosCollaborationService;
      const settings = yield* ServerSettings.ServerSettingsService;
      const remoteRoot = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "erebus-argos-service-remote-",
      });
      const remote = path.join(remoteRoot, "remote.git");
      yield* Effect.promise(() => initBareRepository(remote));
      const workspace = path.join(remoteRoot, "workspace");
      createWorkspaceBase(workspace, "Research");

      yield* settings.updateSettings({
        argosCollaboration: {
          profiles: [
            {
              id: "team",
              enabled: true,
              repositoryUrl: NodeURL.pathToFileURL(remote).href,
              memberId: "alice",
              workspaces: [
                {
                  workspacePath: workspace,
                  folder: "research",
                  remoteIds: ["bob/notes"],
                },
              ],
            },
          ],
        },
      });

      const status = yield* service.syncNow("team");
      expect(status.id).toBe("team");
      expect(status.enabled).toBe(true);
      expect(status.configured).toBe(true);
      expect(status.configurationError).toBeNull();
      expect(status.memberId).toBe("alice");
      expect(status.state).toBe("ready");
      expect(status.lastSyncAt).not.toBeNull();
      expect(status.lastError).toBeNull();
      expect(status.localBases).toEqual([
        { baseKey: "research", name: "Research", nodeCount: 0, edgeCount: 0 },
      ]);
      expect(status.remoteBases).toEqual([]);

      const statusPath = path.join(
        argosCollabProfileRoot(config.stateDir, "team"),
        ARGOS_COLLAB_SYNC_STATUS_FILE,
      );
      expect(yield* fileSystem.exists(statusPath)).toBe(true);
      const persistedText = yield* fileSystem.readFileString(statusPath);
      expect(persistedText).toContain(`"lastSyncAt": "${status.lastSyncAt ?? ""}"`);
      expect(persistedText).toContain('"lastError": null');
      expect(readWorkspaceBindingsManifest(config.stateDir)).toEqual({
        version: 1,
        workspaces: [
          {
            root: canonicalWorkspaceRoot(workspace),
            profileId: "team",
            remoteIds: ["bob/notes"],
          },
        ],
      });

      const cachedStatus = yield* service.getStatus;
      expect(cachedStatus.profiles).toHaveLength(1);
      expect(cachedStatus.profiles[0]).toMatchObject({
        id: "team",
        state: "ready",
        lastSyncAt: status.lastSyncAt,
      });
    }).pipe(Effect.provide(makeServiceLayer("erebus-argos-service-sync-"))),
  );

  it.effect("syncs multiple repository profiles independently and rejects shared workspaces", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const service = yield* ArgosCollaboration.ArgosCollaborationService;
      const settings = yield* ServerSettings.ServerSettingsService;
      const remoteRoot = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "erebus-argos-service-multi-",
      });
      const remoteA = path.join(remoteRoot, "remote-a.git");
      const remoteB = path.join(remoteRoot, "remote-b.git");
      yield* Effect.promise(() =>
        Promise.all([initBareRepository(remoteA), initBareRepository(remoteB)]),
      );
      const workspaceA = path.join(remoteRoot, "workspace-a");
      const workspaceB = path.join(remoteRoot, "workspace-b");
      createWorkspaceBase(workspaceA, "Alpha");
      createWorkspaceBase(workspaceB, "Beta");

      const profileA = {
        id: "team-a",
        enabled: true,
        repositoryUrl: NodeURL.pathToFileURL(remoteA).href,
        memberId: "alice",
        workspaces: [{ workspacePath: workspaceA, folder: "shared", remoteIds: ["bob/notes"] }],
      };
      const profileB = {
        id: "team-b",
        enabled: true,
        repositoryUrl: NodeURL.pathToFileURL(remoteB).href,
        memberId: "alice",
        workspaces: [{ workspacePath: workspaceB, folder: "shared", remoteIds: [] }],
      };
      yield* settings.updateSettings({
        argosCollaboration: { profiles: [profileA, profileB] },
      });

      const [statusA, statusB] = yield* Effect.all(
        [service.syncNow("team-a"), service.syncNow("team-b")],
        { concurrency: 2 },
      );
      expect(statusA.id).toBe("team-a");
      expect(statusA.localBases).toEqual([
        { baseKey: "shared", name: "Alpha", nodeCount: 0, edgeCount: 0 },
      ]);
      expect(statusB.id).toBe("team-b");
      expect(statusB.localBases).toEqual([
        { baseKey: "shared", name: "Beta", nodeCount: 0, edgeCount: 0 },
      ]);

      expect(readWorkspaceBindingsManifest(config.stateDir)).toEqual({
        version: 1,
        workspaces: [
          {
            root: canonicalWorkspaceRoot(workspaceA),
            profileId: "team-a",
            remoteIds: ["bob/notes"],
          },
          {
            root: canonicalWorkspaceRoot(workspaceB),
            profileId: "team-b",
            remoteIds: [],
          },
        ],
      });
      const allStatuses = yield* service.getStatus;
      expect(allStatuses.profiles.map((profile) => profile.id)).toEqual(["team-a", "team-b"]);
      expect(allStatuses.profiles.map((profile) => profile.state)).toEqual(["ready", "ready"]);

      yield* settings.updateSettings({
        argosCollaboration: {
          profiles: [
            profileA,
            {
              ...profileB,
              workspaces: [{ workspacePath: workspaceA, folder: "shared", remoteIds: [] }],
            },
          ],
        },
      });
      const duplicated = yield* service.getStatus;
      expect(duplicated.profiles.map((profile) => profile.configured)).toEqual([false, false]);
      expect(duplicated.profiles[0]?.configurationError).toContain(
        "only one Argos collaboration repository profile",
      );
      const duplicatedSync = yield* Effect.result(service.syncNow("team-a"));
      expect(duplicatedSync._tag).toBe("Failure");
      expect(readWorkspaceBindingsManifest(config.stateDir)).toEqual({
        version: 1,
        workspaces: [],
      });
    }).pipe(Effect.provide(makeServiceLayer("erebus-argos-service-multi-"))),
  );
});
