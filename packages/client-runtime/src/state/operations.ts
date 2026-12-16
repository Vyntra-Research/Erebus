import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/unstable/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/**
 * Client state for Operations Pipeline presets and active runs. One live
 * snapshot subscription powers the dashboard, the thread Operation bar, and
 * the right-panel Operation surface.
 */
export function createOperationsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  const command = (label: string, tag: Parameters<typeof createEnvironmentRpcCommand>[1]["tag"]) =>
    createEnvironmentRpcCommand(runtime, { label, tag, scheduler, concurrency });

  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:operations:snapshot",
      tag: WS_METHODS.operationsSubscribe,
      idleTtlMs: 5 * 60_000,
    }),
    createPreset: command(
      "environment-data:operations:create-preset",
      WS_METHODS.operationsCreatePreset,
    ),
    updatePreset: command(
      "environment-data:operations:update-preset",
      WS_METHODS.operationsUpdatePreset,
    ),
    deletePreset: command(
      "environment-data:operations:delete-preset",
      WS_METHODS.operationsDeletePreset,
    ),
    duplicatePreset: command(
      "environment-data:operations:duplicate-preset",
      WS_METHODS.operationsDuplicatePreset,
    ),
    startRun: command("environment-data:operations:start-run", WS_METHODS.operationsStartRun),
    pauseRun: command("environment-data:operations:pause-run", WS_METHODS.operationsPauseRun),
    resumeRun: command("environment-data:operations:resume-run", WS_METHODS.operationsResumeRun),
    abortRun: command("environment-data:operations:abort-run", WS_METHODS.operationsAbortRun),
    updateRun: command("environment-data:operations:update-run", WS_METHODS.operationsUpdateRun),
  };
}
