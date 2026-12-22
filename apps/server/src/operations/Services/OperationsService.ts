import type {
  OperationRun,
  OperationsSnapshot,
  PipelinePreset,
  StartOperationInput,
  UpdateOperationRunInput,
  DeletePipelinePresetResult,
  UpdatePipelinePresetInput,
  CreatePipelinePresetInput,
  DeletePipelinePresetInput,
  DuplicatePipelinePresetInput,
  OperationRunInput,
} from "@t3tools/contracts";
import type { OrchestrationSession } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { OperationsError } from "@t3tools/contracts";

export interface OperationsServiceShape {
  readonly createPreset: (
    input: CreatePipelinePresetInput,
  ) => Effect.Effect<PipelinePreset, OperationsError>;
  readonly updatePreset: (
    input: UpdatePipelinePresetInput,
  ) => Effect.Effect<PipelinePreset, OperationsError>;
  readonly deletePreset: (
    input: DeletePipelinePresetInput,
  ) => Effect.Effect<DeletePipelinePresetResult, OperationsError>;
  readonly duplicatePreset: (
    input: DuplicatePipelinePresetInput,
  ) => Effect.Effect<PipelinePreset, OperationsError>;
  readonly startRun: (input: StartOperationInput) => Effect.Effect<OperationRun, OperationsError>;
  readonly pauseRun: (input: OperationRunInput) => Effect.Effect<OperationRun, OperationsError>;
  readonly resumeRun: (input: OperationRunInput) => Effect.Effect<OperationRun, OperationsError>;
  readonly abortRun: (input: OperationRunInput) => Effect.Effect<OperationRun, OperationsError>;
  readonly updateRun: (
    input: UpdateOperationRunInput,
  ) => Effect.Effect<OperationRun, OperationsError>;
  readonly snapshot: () => Effect.Effect<OperationsSnapshot, OperationsError>;
  readonly stream: () => Stream.Stream<OperationsSnapshot, OperationsError>;
  readonly handleSessionSet: (input: {
    readonly threadId: OperationRun["threadId"];
    readonly session: OrchestrationSession;
  }) => Effect.Effect<void, OperationsError>;
  readonly handleThreadInterrupt: (input: {
    readonly threadId: OperationRun["threadId"];
    readonly createdAt: string;
  }) => Effect.Effect<void, OperationsError>;
  readonly reconcileStartup: () => Effect.Effect<void, OperationsError>;
}

export class OperationsService extends Context.Service<OperationsService, OperationsServiceShape>()(
  "erebus/operations/Services/OperationsService",
) {}
