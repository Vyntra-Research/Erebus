import type {
  OperationActor,
  OperationEvent,
  OperationEventType,
  OperationRun,
  PipelinePreset,
  ThreadId,
  TurnId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { ProjectionRepositoryError } from "../../persistence/Errors.ts";

export interface OperationEventDraft {
  readonly id: string;
  readonly type: OperationEventType;
  readonly actor: OperationActor;
  readonly turnId: TurnId | null;
  readonly payload: unknown;
  readonly createdAt: string;
}

export interface OperationRunMutation<A> {
  readonly run: OperationRun;
  readonly events: ReadonlyArray<OperationEventDraft>;
  readonly result: A;
}

export interface OperationsStoreShape {
  readonly listPresets: () => Effect.Effect<
    ReadonlyArray<PipelinePreset>,
    ProjectionRepositoryError
  >;
  readonly getPreset: (
    presetId: string,
  ) => Effect.Effect<PipelinePreset | null, ProjectionRepositoryError>;
  readonly createPreset: (preset: PipelinePreset) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly updatePreset: (preset: PipelinePreset) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly deletePreset: (presetId: string) => Effect.Effect<boolean, ProjectionRepositoryError>;
  readonly createRun: (
    run: OperationRun,
    events: ReadonlyArray<OperationEventDraft>,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly getRun: (runId: string) => Effect.Effect<OperationRun | null, ProjectionRepositoryError>;
  readonly findLiveRunByThread: (
    threadId: ThreadId,
  ) => Effect.Effect<OperationRun | null, ProjectionRepositoryError>;
  readonly listRuns: () => Effect.Effect<ReadonlyArray<OperationRun>, ProjectionRepositoryError>;
  readonly mutateRun: <A>(
    runId: string,
    updater: (run: OperationRun) => OperationRunMutation<A> | null,
  ) => Effect.Effect<
    { readonly run: OperationRun; readonly result: A } | null,
    ProjectionRepositoryError
  >;
  readonly listEvents: (
    runId: string,
  ) => Effect.Effect<ReadonlyArray<OperationEvent>, ProjectionRepositoryError>;
  /** Hot stream notified after every preset or run mutation. */
  readonly changes: Stream.Stream<void>;
}

export class OperationsStore extends Context.Service<OperationsStore, OperationsStoreShape>()(
  "erebus/operations/Services/OperationsStore",
) {}
