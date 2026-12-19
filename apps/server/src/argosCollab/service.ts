import {
  ServerArgosCollaborationError,
  type ServerArgosCollaborationProfileStatus,
  type ServerArgosCollaborationStatus,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../config.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import {
  disableRemoteBases,
  readSyncStatusRecord,
  sha256Hex,
  validateArgosCollaborationProfiles,
  writeSyncStatusRecord,
  writeWorkspaceBindingsManifest,
  type ArgosCollabLocalBaseRecord,
  type ArgosCollabProfileConfig,
  type ArgosCollabRemoteBaseEntry,
  type ArgosCollabSyncStatusRecord,
} from "./shared.ts";
import { syncArgosCollaboration } from "./sync.ts";

const SYNC_INTERVAL_SECONDS = 60;

type RuntimeStatusState = "idle" | "syncing" | "ready" | "error";
type ProfileSettings = ServerSettings["argosCollaboration"]["profiles"][number];

interface RuntimeProfileStatus {
  readonly state: RuntimeStatusState;
  readonly lastSyncAt: string | null;
  readonly lastError: string | null;
  readonly configurationKey: string | null;
  readonly localBases: ReadonlyArray<ArgosCollabLocalBaseRecord>;
  readonly remoteBases: ReadonlyArray<ArgosCollabRemoteBaseEntry>;
}

export interface ArgosCollaborationServiceShape {
  readonly start: Effect.Effect<void, never, Scope.Scope>;
  readonly getStatus: Effect.Effect<ServerArgosCollaborationStatus, ServerArgosCollaborationError>;
  readonly syncNow: (
    profileId: string,
  ) => Effect.Effect<ServerArgosCollaborationProfileStatus, ServerArgosCollaborationError>;
}

export class ArgosCollaborationService extends Context.Service<
  ArgosCollaborationService,
  ArgosCollaborationServiceShape
>()("erebus/argosCollab/service/ArgosCollaborationService") {}

function encodeKeyField(value: string): string {
  return `${value.length}:${value}`;
}

function configurationKey(profile: ProfileSettings): string {
  const parts = [
    profile.enabled ? "1" : "0",
    encodeKeyField(profile.repositoryUrl),
    encodeKeyField(profile.memberId),
  ];
  for (const workspace of profile.workspaces) {
    parts.push(
      "w",
      encodeKeyField(workspace.workspacePath),
      encodeKeyField(workspace.folder),
      String(workspace.remoteIds.length),
    );
    for (const remoteId of workspace.remoteIds) parts.push(encodeKeyField(remoteId));
  }
  return sha256Hex(parts.join("|")).slice(0, 32);
}

function collaborationError(
  operation: "status" | "sync",
  detail: string,
  cause?: unknown,
): ServerArgosCollaborationError {
  return new ServerArgosCollaborationError({
    operation,
    detail,
    ...(cause === undefined ? {} : { cause }),
  });
}

function emptyRuntimeStatus(): RuntimeProfileStatus {
  return {
    state: "idle",
    lastSyncAt: null,
    lastError: null,
    configurationKey: null,
    localBases: [],
    remoteBases: [],
  };
}

function runtimeStatusFromRecord(record: ArgosCollabSyncStatusRecord | null): RuntimeProfileStatus {
  if (record === null) return emptyRuntimeStatus();
  return {
    state: record.lastError !== null ? "error" : "ready",
    lastSyncAt: record.lastSyncAt,
    lastError: record.lastError,
    configurationKey: record.configurationKey,
    localBases: record.localBases,
    remoteBases: record.remoteBases,
  };
}

function toProfileConfig(profile: ProfileSettings): ArgosCollabProfileConfig {
  return {
    id: profile.id,
    repositoryUrl: profile.repositoryUrl,
    memberId: profile.memberId,
    workspaces: profile.workspaces,
  };
}

function profileStatus(
  profile: ProfileSettings,
  validationError: string | null,
  runtime: RuntimeProfileStatus,
): ServerArgosCollaborationProfileStatus {
  const configured = validationError === null;
  const key = configurationKey(profile);
  const sameConfiguration = runtime.configurationKey === key;

  if (!profile.enabled) {
    return {
      id: profile.id,
      enabled: false,
      configured,
      configurationError: validationError,
      memberId: profile.memberId,
      state: "disabled",
      lastSyncAt: null,
      lastError: null,
      localBases: [],
      remoteBases: [],
    };
  }
  if (!configured) {
    return {
      id: profile.id,
      enabled: true,
      configured: false,
      configurationError: validationError,
      memberId: profile.memberId,
      state: "idle",
      lastSyncAt: null,
      lastError: null,
      localBases: [],
      remoteBases: [],
    };
  }
  if (!sameConfiguration) {
    return {
      id: profile.id,
      enabled: true,
      configured: true,
      configurationError: null,
      memberId: profile.memberId,
      state: runtime.state === "syncing" ? "syncing" : "idle",
      lastSyncAt: null,
      lastError: null,
      localBases: [],
      remoteBases: [],
    };
  }
  return {
    id: profile.id,
    enabled: true,
    configured: true,
    configurationError: null,
    memberId: profile.memberId,
    state: runtime.state,
    lastSyncAt: runtime.lastSyncAt,
    lastError: runtime.lastError,
    localBases: runtime.localBases.map((base) => ({
      baseKey: base.baseKey,
      name: base.name,
      nodeCount: base.nodeCount,
      edgeCount: base.edgeCount,
    })),
    remoteBases: runtime.remoteBases.map((base) => ({
      memberId: base.memberId,
      baseKey: base.baseKey,
      name: base.name,
      nodeCount: base.nodeCount,
      edgeCount: base.edgeCount,
    })),
  };
}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig;
  const settingsService = yield* ServerSettingsModule.ServerSettingsService;

  const runtimeRef = yield* Ref.make<ReadonlyMap<string, RuntimeProfileStatus>>(new Map());
  const watchedKeysRef = yield* Ref.make<ReadonlyMap<string, string>>(new Map());
  const startedRef = yield* Ref.make(false);
  const mutex = yield* Semaphore.make(1);

  const runtimeStatusFor = (profileId: string): Effect.Effect<RuntimeProfileStatus> =>
    Effect.gen(function* () {
      const current = yield* Ref.get(runtimeRef);
      const existing = current.get(profileId);
      if (existing !== undefined) return existing;
      const runtime = runtimeStatusFromRecord(
        yield* Effect.sync(() => readSyncStatusRecord(config.stateDir, profileId)),
      );
      yield* Ref.update(runtimeRef, (map) => new Map(map).set(profileId, runtime));
      return runtime;
    });

  const setRuntimeStatus = (profileId: string, status: RuntimeProfileStatus): Effect.Effect<void> =>
    Ref.update(runtimeRef, (map) => new Map(map).set(profileId, status));

  const updateProxyConfiguration = (
    profiles: ReadonlyArray<ProfileSettings>,
  ): Effect.Effect<void> => {
    const errors = validateArgosCollaborationProfiles(profiles.map(toProfileConfig));
    const workspaces = profiles.flatMap((profile, index) =>
      errors[index] === null && profile.enabled
        ? profile.workspaces.map((workspace) => ({
            profileId: profile.id,
            workspacePath: workspace.workspacePath,
            remoteIds: workspace.remoteIds,
          }))
        : [],
    );
    return Effect.try({
      try: () => {
        writeWorkspaceBindingsManifest(config.stateDir, workspaces);
      },
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(
      Effect.catch((detail) =>
        Effect.logWarning("Argos collaboration could not update workspace bindings.", { detail }),
      ),
    );
  };

  const disableProfileExposure = (profileId: string): Effect.Effect<void> =>
    Effect.try({
      try: () => {
        disableRemoteBases(config.stateDir, profileId);
      },
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(
      Effect.catch((detail) =>
        Effect.logWarning("Argos collaboration could not hide cached peer bases.", {
          profileId,
          detail,
        }),
      ),
    );

  const persistRecord = (
    profileId: string,
    record: ArgosCollabSyncStatusRecord,
  ): Effect.Effect<void> =>
    Effect.try({
      try: () => {
        writeSyncStatusRecord(config.stateDir, profileId, record);
      },
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(
      Effect.catch((detail) =>
        Effect.logWarning("Argos collaboration could not persist its sync status.", {
          profileId,
          detail,
        }),
      ),
    );

  const statusFromSettings = (
    settings: ServerSettings,
  ): Effect.Effect<ServerArgosCollaborationStatus> =>
    Effect.gen(function* () {
      const profiles = settings.argosCollaboration.profiles;
      const errors = validateArgosCollaborationProfiles(profiles.map(toProfileConfig));
      const statuses: Array<ServerArgosCollaborationProfileStatus> = [];
      for (const [index, profile] of profiles.entries()) {
        const runtime = yield* runtimeStatusFor(profile.id);
        statuses.push(profileStatus(profile, errors[index] ?? null, runtime));
      }
      return { profiles: statuses };
    });

  const readSettings = (
    operation: "status" | "sync",
  ): Effect.Effect<ServerSettings, ServerArgosCollaborationError> =>
    settingsService.getSettings.pipe(
      Effect.mapError((cause) =>
        collaborationError(
          operation,
          operation === "status"
            ? "Erebus could not read its settings before checking Argos collaboration."
            : "Erebus could not read its settings before syncing Argos collaboration.",
          cause,
        ),
      ),
    );

  const runSync = (
    profileIdInput: string,
    requireEnabled: boolean,
  ): Effect.Effect<ServerArgosCollaborationProfileStatus, ServerArgosCollaborationError> =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        const settings = yield* readSettings("sync");
        const profiles = settings.argosCollaboration.profiles;
        const index = profiles.findIndex((profile) => profile.id === profileIdInput);
        if (index === -1) {
          return yield* collaborationError(
            "sync",
            `Argos collaboration repository profile '${profileIdInput}' was not found.`,
          );
        }
        const collaboration = profiles[index]!;
        const profileId = collaboration.id;
        yield* updateProxyConfiguration(profiles);

        if (!collaboration.enabled) {
          yield* disableProfileExposure(profileId);
          if (requireEnabled) {
            return yield* collaborationError(
              "sync",
              "Enable this Argos collaboration repository profile before syncing.",
            );
          }
          const runtime = yield* runtimeStatusFor(profileId);
          return profileStatus(collaboration, null, runtime);
        }

        const validationErrors = validateArgosCollaborationProfiles(profiles.map(toProfileConfig));
        const validationError = validationErrors[index] ?? null;
        if (validationError !== null) {
          yield* disableProfileExposure(profileId);
          return yield* collaborationError("sync", validationError);
        }

        const key = configurationKey(collaboration);
        const previous = yield* runtimeStatusFor(profileId);
        const sameConfiguration = previous.configurationKey === key;
        if (!sameConfiguration) yield* disableProfileExposure(profileId);
        yield* setRuntimeStatus(profileId, {
          state: "syncing",
          lastSyncAt: sameConfiguration ? previous.lastSyncAt : null,
          lastError: null,
          configurationKey: key,
          localBases: sameConfiguration ? previous.localBases : [],
          remoteBases: sameConfiguration ? previous.remoteBases : [],
        } satisfies RuntimeProfileStatus);

        const outcome = yield* Effect.tryPromise({
          try: () =>
            syncArgosCollaboration({
              stateDir: config.stateDir,
              profileId,
              repositoryUrl: collaboration.repositoryUrl,
              memberId: collaboration.memberId,
              workspaces: collaboration.workspaces.map((workspace) => ({
                workspacePath: workspace.workspacePath,
                folder: workspace.folder,
              })),
            }),
          catch: (cause) =>
            cause instanceof Error && cause.message.trim().length > 0
              ? cause.message.trim()
              : "Argos collaboration sync failed.",
        }).pipe(Effect.result);

        if (outcome._tag === "Success") {
          const record: ArgosCollabSyncStatusRecord = {
            lastSyncAt: outcome.success.syncedAt,
            lastError: null,
            configurationKey: key,
            localBases: outcome.success.localBases,
            remoteBases: outcome.success.remoteBases,
          };
          yield* persistRecord(profileId, record);
          const ready: RuntimeProfileStatus = {
            state: "ready",
            lastSyncAt: record.lastSyncAt,
            lastError: null,
            configurationKey: key,
            localBases: record.localBases,
            remoteBases: record.remoteBases,
          };
          yield* setRuntimeStatus(profileId, ready);
          return profileStatus(collaboration, null, ready);
        }

        const message = outcome.failure;
        const record: ArgosCollabSyncStatusRecord = {
          lastSyncAt: sameConfiguration ? previous.lastSyncAt : null,
          lastError: message,
          configurationKey: key,
          localBases: sameConfiguration ? previous.localBases : [],
          remoteBases: sameConfiguration ? previous.remoteBases : [],
        };
        yield* persistRecord(profileId, record);
        yield* setRuntimeStatus(profileId, {
          state: "error",
          lastSyncAt: record.lastSyncAt,
          lastError: message,
          configurationKey: key,
          localBases: record.localBases,
          remoteBases: record.remoteBases,
        } satisfies RuntimeProfileStatus);
        yield* Effect.logWarning("Argos collaboration sync failed.", {
          profileId,
          detail: message,
        });
        return yield* collaborationError("sync", message);
      }),
    );

  const getStatus = readSettings("status").pipe(Effect.flatMap(statusFromSettings));
  const syncNow = (profileId: string) => runSync(profileId, true);

  const start: ArgosCollaborationServiceShape["start"] = Effect.gen(function* () {
    const shouldStart = yield* Ref.modify(startedRef, (started) => [!started, true]);
    if (!shouldStart) return;

    const changes = yield* settingsService.subscribeChanges;
    const initialSettings = yield* settingsService.getSettings.pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Argos collaboration could not read settings on startup.", {
          detail: cause.message,
        }).pipe(Effect.as(null)),
      ),
    );
    if (initialSettings !== null) {
      const initialProfiles = initialSettings.argosCollaboration.profiles;
      yield* Ref.set(
        watchedKeysRef,
        new Map(initialProfiles.map((profile) => [profile.id, configurationKey(profile)])),
      );
      yield* updateProxyConfiguration(initialProfiles);
    }

    yield* Effect.forkScoped(
      Stream.runForEach(changes, (nextSettings) =>
        Effect.gen(function* () {
          const profiles = nextSettings.argosCollaboration.profiles;
          const previousKeys = yield* Ref.get(watchedKeysRef);
          const nextKeys = new Map(
            profiles.map((profile) => [profile.id, configurationKey(profile)]),
          );
          yield* Ref.set(watchedKeysRef, nextKeys);
          const errors = validateArgosCollaborationProfiles(profiles.map(toProfileConfig));
          const changedProfiles: Array<ProfileSettings> = [];

          for (const [index, profile] of profiles.entries()) {
            const key = nextKeys.get(profile.id)!;
            const previousKey = previousKeys.get(profile.id);
            if (previousKey === key) continue;
            yield* disableProfileExposure(profile.id);
            if (profile.enabled && errors[index] === null) changedProfiles.push(profile);
          }
          const nextIds = new Set(nextKeys.keys());
          for (const previousId of previousKeys.keys()) {
            if (!nextIds.has(previousId)) yield* disableProfileExposure(previousId);
          }

          yield* updateProxyConfiguration(profiles);
          for (const profile of changedProfiles) {
            yield* runSync(profile.id, false).pipe(Effect.catch(() => Effect.void));
          }
        }),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Argos collaboration settings watcher stopped.", { cause }),
        ),
      ),
    );

    if (initialSettings !== null) {
      const initialProfiles = initialSettings.argosCollaboration.profiles;
      const errors = validateArgosCollaborationProfiles(initialProfiles.map(toProfileConfig));
      for (const [index, profile] of initialProfiles.entries()) {
        if (profile.enabled && errors[index] === null) {
          yield* Effect.forkScoped(
            runSync(profile.id, false).pipe(Effect.catch(() => Effect.void)),
          );
        } else {
          yield* disableProfileExposure(profile.id);
        }
      }
    }

    const periodicLoop = Effect.forever(
      Effect.gen(function* () {
        yield* Effect.sleep(Duration.seconds(SYNC_INTERVAL_SECONDS));
        const current = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
        if (current === null) return;
        const profiles = current.argosCollaboration.profiles;
        const errors = validateArgosCollaborationProfiles(profiles.map(toProfileConfig));
        for (const [index, profile] of profiles.entries()) {
          if (!profile.enabled || errors[index] !== null) continue;
          yield* runSync(profile.id, false).pipe(Effect.catch(() => Effect.void));
        }
      }),
    );
    yield* Effect.forkScoped(periodicLoop);
  });

  return ArgosCollaborationService.of({
    start,
    getStatus,
    syncNow,
  });
});

export const layer = Layer.effect(ArgosCollaborationService, make);
