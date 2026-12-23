/**
 * CodexDriver — first concrete `ProviderDriver` in the new per-instance model.
 *
 * A driver is a plain value (not a Context.Service) whose `create()` returns
 * one `ProviderInstance` bundling:
 *   - `snapshot`   — the live `ServerProviderShape` for this instance;
 *   - `adapter`    — the Codex session/turn/approval runtime;
 *   - `textGeneration` — commit/PR/branch/title generation via `codex exec`.
 *
 * Each call to `create()` captures the `codexConfig` argument in closures
 * owned by the returned instance. Extra Codex instances receive an automatic
 * auth overlay: app-server processes and credentials stay separate while the
 * canonical Codex home keeps sessions, configuration, skills, and plugins
 * shared.
 *
 * Resource lifecycle: `create()` runs in a scope handed in by the registry.
 * Closing that scope releases the adapter's child processes, the managed
 * snapshot's refresh fibre, and the text-generation binaries' transient
 * scratch files. The registry uses this to tear down an instance when its
 * `providerInstances` entry disappears or its config changes.
 *
 * @module provider/Drivers/CodexDriver
 */
import {
  CodexSettings,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient } from "effect/unstable/http";
import { ChildProcessSpawner } from "effect/unstable/process";

import { makeCodexTextGeneration } from "../../textGeneration/CodexTextGeneration.ts";
import { installManagedArgosForCodex } from "../../argosRuntime.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import { ServerConfig } from "../../config.ts";
import { removeLegacyManagedProteusRuntime } from "../../legacyResearchRuntimeCleanup.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { resolveAgentPersonaDeveloperInstructions } from "../AgentPersona.ts";
import { CoagentToolController } from "../../coagents/Services/CoagentToolController.ts";
import { OperationsToolController } from "../../operations/Services/OperationsToolController.ts";
import { ResearchToolController } from "../../research/Services/ResearchToolController.ts";
import { materializeErebusResearchSkills } from "../../research/researchSkills.ts";
import { ProviderDriverError } from "../Errors.ts";
import { makeCodexAdapter } from "../Layers/CodexAdapter.ts";
import { CodexRequestGateway } from "../Layers/CodexRequestGateway.ts";
import { resolveCodexLaunchArgs } from "../Layers/codexLaunchArgs.ts";
import {
  checkCodexProviderStatus,
  makePendingCodexProvider,
  readCodexAccountUsage,
} from "../Layers/CodexProvider.ts";
import { ProviderEventLoggers } from "../Layers/ProviderEventLoggers.ts";
import { makeManagedServerProvider } from "../makeManagedServerProvider.ts";
import * as ModelManifest from "../ModelManifest.ts";
import type { ProviderDriver, ProviderInstance } from "../ProviderDriver.ts";
import type { ServerProviderDraft } from "../providerSnapshot.ts";
import { mergeProviderInstanceEnvironment } from "../ProviderInstanceEnvironment.ts";
import {
  enrichProviderSnapshotWithVersionAdvisory,
  makePackageManagedProviderMaintenanceResolver,
  resolveProviderMaintenanceCapabilitiesEffect,
} from "../providerMaintenance.ts";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "../providerUpdateSettings.ts";
import {
  codexContinuationIdentity,
  materializeErebusCodexExecPolicy,
  materializeCodexShadowHome,
  resolveCodexHomeLayout,
  withAutomaticCodexAccountOverlay,
} from "./CodexHomeLayout.ts";
import { reconcileCodexRolloutPaths } from "./CodexRolloutPathRepair.ts";
const decodeCodexSettings = Schema.decodeSync(CodexSettings);

const DRIVER_KIND = ProviderDriverKind.make("codex");
const UPDATE = makePackageManagedProviderMaintenanceResolver({
  provider: DRIVER_KIND,
  npmPackageName: "@openai/codex",
  homebrewFormula: "codex",
  nativeUpdate: null,
});

/**
 * Services the driver needs to materialize an instance. Surfaced as the
 * driver's `R` so the registry layer aggregates these across every
 * registered driver and the runtime satisfies them once.
 */
export type CodexDriverEnv =
  | BackgroundPolicy.BackgroundPolicy
  | ChildProcessSpawner.ChildProcessSpawner
  | Crypto.Crypto
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | ModelManifest.ModelManifest
  | Path.Path
  | ProviderEventLoggers
  | ServerConfig
  | ServerSettingsService;

/**
 * Stamp instance identity onto a `ServerProvider` snapshot produced by the
 * driver-kind-only codex helpers. Once `buildServerProvider` in
 * `providerSnapshot.ts` is widened to accept `instanceId`/`driver`, this
 * wrapper disappears.
 */
const withInstanceIdentity =
  (input: {
    readonly instanceId: ProviderInstance["instanceId"];
    readonly displayName: string | undefined;
    readonly accentColor: string | undefined;
    readonly continuationGroupKey: string;
  }) =>
  (snapshot: ServerProviderDraft): ServerProvider => ({
    ...snapshot,
    instanceId: input.instanceId,
    driver: DRIVER_KIND,
    ...(input.displayName ? { displayName: input.displayName } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    continuation: { groupKey: input.continuationGroupKey },
  });

export const CodexDriver: ProviderDriver<CodexSettings, CodexDriverEnv> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "Codex",
    supportsMultipleInstances: true,
  },
  configSchema: CodexSettings,
  defaultConfig: (): CodexSettings => decodeCodexSettings({}),
  create: ({ instanceId, displayName, accentColor, environment, enabled, config }) =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const httpClient = yield* HttpClient.HttpClient;
      const path = yield* Path.Path;
      const serverConfig = yield* ServerConfig;
      const serverSettings = yield* ServerSettingsService;
      const eventLoggers = yield* ProviderEventLoggers;
      const requestGateway = yield* CodexRequestGateway;
      const modelManifest = yield* ModelManifest.ModelManifest;
      const researchToolController = yield* ResearchToolController;
      const coagentToolController = yield* CoagentToolController;
      const operationsToolController = Option.getOrUndefined(
        yield* Effect.serviceOption(OperationsToolController),
      );
      const processEnv = mergeProviderInstanceEnvironment(environment);
      const defaultInstanceId = defaultInstanceIdForDriver(DRIVER_KIND);
      const accountConfig = withAutomaticCodexAccountOverlay(config, {
        instanceId,
        defaultInstanceId,
        accountHomePath: path.join(
          serverConfig.stateDir,
          "providers",
          "codex",
          "accounts",
          instanceId,
        ),
      });
      const homeLayout = yield* resolveCodexHomeLayout(accountConfig, {
        defaultHomePath: path.join(serverConfig.stateDir, "providers", "codex"),
      });
      const continuationIdentity = codexContinuationIdentity(homeLayout);
      const stampIdentity = withInstanceIdentity({
        instanceId,
        displayName,
        accentColor,
        continuationGroupKey: continuationIdentity.continuationKey,
      });
      yield* removeLegacyManagedProteusRuntime(
        homeLayout.sharedHomePath,
        serverConfig.stateDir,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER_KIND,
              instanceId,
              detail: cause.detail,
              cause,
            }),
        ),
      );
      if (enabled) {
        // Research runtimes are shared by every account. Install Argos before
        // materializing the overlay so its managed entries already exist in the
        // shared home and are linked into the account home.
        yield* materializeErebusResearchSkills(path.join(homeLayout.sharedHomePath, "skills")).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail: cause.message,
                cause,
              }),
          ),
        );
        yield* installManagedArgosForCodex(homeLayout.sharedHomePath, {
          managedRuntimeRoot: path.join(serverConfig.stateDir, "managed", "argos-runtime"),
          stateDir: serverConfig.stateDir,
        }).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail: cause.detail,
                cause,
              }),
          ),
        );
        yield* materializeErebusCodexExecPolicy(homeLayout.sharedHomePath).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail: cause.message,
                cause,
              }),
          ),
        );
        yield* materializeCodexShadowHome(homeLayout).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail: cause.message,
                cause,
              }),
          ),
        );
        yield* reconcileCodexRolloutPaths(
          homeLayout.effectiveHomePath ?? homeLayout.sharedHomePath,
        ).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail: cause.message,
                cause,
              }),
          ),
        );
      }
      const effectiveConfig = {
        ...accountConfig,
        enabled,
        homePath: homeLayout.effectiveHomePath ?? "",
      } satisfies CodexSettings;
      if (enabled) {
        yield* requestGateway.registerAccount({
          instanceId,
          homePath: homeLayout.effectiveHomePath ?? homeLayout.sharedHomePath,
        });
      }
      const maintenanceCapabilities = yield* resolveProviderMaintenanceCapabilitiesEffect(UPDATE, {
        binaryPath: effectiveConfig.binaryPath,
        env: processEnv,
      });

      // `makeCodexAdapter` and `makeCodexTextGeneration` have `never` error
      // channels at construction time — their failure modes are all on the
      // per-operation closures they return. No `mapError` wrapper is needed
      // here; the registry only has to worry about snapshot-build and
      // spawner-availability failures surfaced from `checkCodexProviderStatus`
      // below.
      const adapter = yield* makeCodexAdapter(effectiveConfig, {
        instanceId,
        environment: processEnv,
        ...(requestGateway.enabled
          ? {
              requestGateway: {
                endpoint: requestGateway.endpoint,
                authorizationToken: requestGateway.authorizationToken,
              },
            }
          : {}),
        ...(eventLoggers.native ? { nativeEventLogger: eventLoggers.native } : {}),
        ...(researchToolController ? { researchToolController } : {}),
        ...(coagentToolController ? { coagentToolController } : {}),
        ...(operationsToolController ? { operationsToolController } : {}),
        getAgentPersonaDeveloperInstructions: () =>
          serverSettings.getSettings.pipe(
            Effect.map((settings) =>
              resolveAgentPersonaDeveloperInstructions(settings.agentPersonaPreset),
            ),
            Effect.orDie,
          ),
      });
      const textGeneration = yield* makeCodexTextGeneration(effectiveConfig, processEnv);

      // Build a managed snapshot whose settings never change — mutations come
      // in as instance rebuilds from the registry rather than in-place
      // updates. Pre-provide `ChildProcessSpawner` so the check fits
      // `makeManagedServerProvider.checkProvider`'s `R = never`.
      // Kick the TTL-gated manifest refresh in the background and classify
      // with the in-memory manifest, so a slow or hung fetch never delays the
      // provider check. A refresh that lands mid-probe applies on the next one.
      const checkProvider = modelManifest.refreshInBackground.pipe(
        Effect.andThen(
          Effect.zipWith(
            checkCodexProviderStatus(effectiveConfig, undefined, processEnv),
            modelManifest.current,
            (draft, manifest) =>
              stampIdentity(ModelManifest.applyModelManifest(draft, manifest, DRIVER_KIND)),
            { concurrent: true },
          ),
        ),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      );
      const snapshotSettings = makeProviderSnapshotSettingsSource(effectiveConfig, serverSettings);
      const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<CodexSettings>>({
        maintenanceCapabilities,
        getSettings: snapshotSettings.getSettings,
        streamSettings: snapshotSettings.streamSettings,
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: (settings) =>
          Effect.zipWith(
            makePendingCodexProvider(settings.provider),
            modelManifest.current,
            (draft, manifest) =>
              stampIdentity(ModelManifest.applyModelManifest(draft, manifest, DRIVER_KIND)),
          ),
        checkProvider,
        refreshAccountUsage: readCodexAccountUsage({
          binaryPath: effectiveConfig.binaryPath,
          homePath: effectiveConfig.homePath,
          launchArgs: resolveCodexLaunchArgs(effectiveConfig.launchArgs, processEnv),
          cwd: process.cwd(),
          environment: processEnv,
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.scoped,
          Effect.timeoutOption(Duration.seconds(8)),
          Effect.orElseSucceed(() => Option.none()),
          Effect.map(Option.getOrUndefined),
        ),
        enrichSnapshot: ({ settings, snapshot, publishSnapshot }) =>
          enrichProviderSnapshotWithVersionAdvisory(snapshot, maintenanceCapabilities, {
            enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
          }).pipe(
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.flatMap((enrichedSnapshot) => publishSnapshot(enrichedSnapshot)),
          ),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER_KIND,
              instanceId,
              detail: `Failed to build Codex snapshot: ${cause.message ?? String(cause)}`,
              cause,
            }),
        ),
      );

      return {
        instanceId,
        driverKind: DRIVER_KIND,
        continuationIdentity,
        displayName,
        accentColor,
        enabled,
        snapshot,
        adapter,
        textGeneration,
      } satisfies ProviderInstance;
    }),
};
