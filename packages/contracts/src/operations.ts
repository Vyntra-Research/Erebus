import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString, TurnId } from "./baseSchemas.ts";
import { RuntimeMode } from "./orchestration.ts";

const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema);
const nonEmpty = (maxLength: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(maxLength));
const bounded = (maxLength: number) => Schema.String.check(Schema.isMaxLength(maxLength));

/** Surfaces an operation policy may allow or deny while the run is alive. */
export const PipelineSurface = Schema.Literals([
  "web",
  "browser",
  "microVms",
  "computerUse",
  "modules",
  "swarm",
  "coagents",
  "argos",
  "research",
]);
export type PipelineSurface = typeof PipelineSurface.Type;

export const PipelineResourcePolicy = Schema.Struct({
  runtimeMode: RuntimeMode,
  allowedSurfaces: Schema.Array(PipelineSurface),
  notes: bounded(4_000),
});
export type PipelineResourcePolicy = typeof PipelineResourcePolicy.Type;

export const PipelineStageDefinition = Schema.Struct({
  id: nonEmpty(120),
  title: nonEmpty(200),
  goal: nonEmpty(4_000),
  instructions: nonEmpty(8_000),
  heuristics: bounded(4_000),
  exitCriteria: Schema.Array(nonEmpty(1_000)).check(Schema.isMaxLength(20)),
  blockBeforeStart: Schema.Boolean,
});
export type PipelineStageDefinition = typeof PipelineStageDefinition.Type;

export const PipelinePresetDraft = Schema.Struct({
  name: nonEmpty(120),
  description: bounded(2_000),
  objective: nonEmpty(4_000),
  heuristics: bounded(6_000),
  strategy: bounded(6_000),
  resources: PipelineResourcePolicy,
  stages: Schema.Array(PipelineStageDefinition).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(30),
  ),
});
export type PipelinePresetDraft = typeof PipelinePresetDraft.Type;

export const PipelinePreset = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  name: nonEmpty(120),
  description: bounded(2_000),
  objective: nonEmpty(4_000),
  heuristics: bounded(6_000),
  strategy: bounded(6_000),
  resources: PipelineResourcePolicy,
  stages: Schema.Array(PipelineStageDefinition).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(30),
  ),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PipelinePreset = typeof PipelinePreset.Type;

export const OperationRunStatus = Schema.Literals([
  "running",
  "paused",
  "blocked",
  "completed",
  "failed",
  "aborted",
]);
export type OperationRunStatus = typeof OperationRunStatus.Type;

export const LIVE_OPERATION_RUN_STATUSES = ["running", "paused", "blocked"] as const;

export const OperationStatusReason = Schema.Literals([
  "user",
  "thread_stopped",
  "thread_interrupted",
  "thread_crashed",
  "server_restart",
  "stage_gate",
  "agent_blocked",
  "stage_failed",
  "delivery_missing",
]);
export type OperationStatusReason = typeof OperationStatusReason.Type;

export const OperationStageStatus = Schema.Literals([
  "pending",
  "active",
  "blocked",
  "delivered",
  "failed",
  "skipped",
]);
export type OperationStageStatus = typeof OperationStageStatus.Type;

export const OperationDelivery = Schema.Struct({
  id: Schema.String,
  stageId: Schema.String,
  summary: nonEmpty(12_000),
  evidence: Schema.Array(bounded(2_000)).check(Schema.isMaxLength(100)),
  createdAt: IsoDateTime,
});
export type OperationDelivery = typeof OperationDelivery.Type;

export const OperationStageState = Schema.Struct({
  stageId: Schema.String,
  status: OperationStageStatus,
  gate: Schema.Boolean,
  deliveries: Schema.Array(OperationDelivery),
  reminderCount: Schema.Int,
  blockedReason: Schema.NullOr(bounded(2_000)),
  failureReason: Schema.NullOr(bounded(2_000)),
  turnId: Schema.NullOr(TurnId),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
});
export type OperationStageState = typeof OperationStageState.Type;

export const OperationPendingStatus = Schema.Struct({
  kind: Schema.Literals(["delivered", "blocked", "failed"]),
  stageId: Schema.String,
  summary: Schema.String,
  evidence: Schema.Array(Schema.String),
  reason: Schema.NullOr(Schema.String),
  recordedAt: IsoDateTime,
});
export type OperationPendingStatus = typeof OperationPendingStatus.Type;

export const OperationRun = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  presetId: Schema.String,
  presetName: Schema.String,
  presetDigest: Schema.String,
  definition: PipelinePresetDraft,
  status: OperationRunStatus,
  statusReason: Schema.NullOr(OperationStatusReason),
  currentStageIndex: Schema.Int,
  stages: Schema.Array(OperationStageState),
  policy: PipelineResourcePolicy,
  priorRuntimeMode: Schema.NullOr(RuntimeMode),
  pendingStatus: Schema.NullOr(OperationPendingStatus),
  brief: Schema.String,
  operatorNote: Schema.String,
  revision: Schema.Int,
  awaitingTurnAt: Schema.NullOr(IsoDateTime),
  turnStartedAt: Schema.NullOr(IsoDateTime),
  lastSettledAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  startedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type OperationRun = typeof OperationRun.Type;

export const OperationEventType = Schema.Literals([
  "run.started",
  "run.paused",
  "run.resumed",
  "run.updated",
  "run.gate.blocked",
  "run.gate.continued",
  "run.completed",
  "run.failed",
  "run.aborted",
  "run.reconciled",
  "stage.started",
  "stage.status.recorded",
  "stage.delivery.discarded",
  "stage.delivered",
  "stage.blocked",
  "stage.failed",
  "stage.reminder.sent",
]);
export type OperationEventType = typeof OperationEventType.Type;

export const OperationActor = Schema.Literals(["user", "agent", "supervisor", "system"]);
export type OperationActor = typeof OperationActor.Type;

export const OperationEvent = Schema.Struct({
  id: Schema.String,
  runId: Schema.String,
  seq: Schema.Int,
  type: OperationEventType,
  actor: OperationActor,
  turnId: Schema.NullOr(TurnId),
  payload: Schema.Unknown,
  createdAt: IsoDateTime,
});
export type OperationEvent = typeof OperationEvent.Type;

/** Full live view sent over the operations subscription. */
export const OperationsSnapshot = Schema.Struct({
  presets: Schema.Array(PipelinePreset),
  runs: Schema.Array(OperationRun),
});
export type OperationsSnapshot = typeof OperationsSnapshot.Type;

export const CreatePipelinePresetInput = Schema.Struct({
  draft: PipelinePresetDraft,
});
export type CreatePipelinePresetInput = typeof CreatePipelinePresetInput.Type;

export const UpdatePipelinePresetInput = Schema.Struct({
  id: Schema.String,
  draft: PipelinePresetDraft,
});
export type UpdatePipelinePresetInput = typeof UpdatePipelinePresetInput.Type;

export const DeletePipelinePresetInput = Schema.Struct({
  id: Schema.String,
});
export type DeletePipelinePresetInput = typeof DeletePipelinePresetInput.Type;

export const DuplicatePipelinePresetInput = Schema.Struct({
  id: Schema.String,
});
export type DuplicatePipelinePresetInput = typeof DuplicatePipelinePresetInput.Type;

export const DeletePipelinePresetResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type DeletePipelinePresetResult = typeof DeletePipelinePresetResult.Type;

export const StartOperationInput = Schema.Struct({
  threadId: ThreadId,
  presetId: Schema.String,
  brief: optional(bounded(8_000)),
});
export type StartOperationInput = typeof StartOperationInput.Type;

export const OperationRunInput = Schema.Struct({
  runId: Schema.String,
});
export type OperationRunInput = typeof OperationRunInput.Type;

export const OperationGateUpdate = Schema.Struct({
  stageId: Schema.String,
  gate: Schema.Boolean,
});
export type OperationGateUpdate = typeof OperationGateUpdate.Type;

export const OperationPendingStageEdit = Schema.Struct({
  stageId: Schema.String,
  title: nonEmpty(200),
  goal: nonEmpty(4_000),
  instructions: nonEmpty(8_000),
  heuristics: bounded(4_000),
  exitCriteria: Schema.Array(nonEmpty(1_000)).check(Schema.isMaxLength(20)),
});
export type OperationPendingStageEdit = typeof OperationPendingStageEdit.Type;

export const UpdateOperationRunInput = Schema.Struct({
  runId: Schema.String,
  gates: optional(Schema.Array(OperationGateUpdate)),
  operatorNote: optional(bounded(4_000)),
  objective: optional(nonEmpty(4_000)),
  heuristics: optional(bounded(6_000)),
  strategy: optional(bounded(6_000)),
  resources: optional(PipelineResourcePolicy),
  editStage: optional(OperationPendingStageEdit),
});
export type UpdateOperationRunInput = typeof UpdateOperationRunInput.Type;

export const OperationsErrorCode = Schema.Literals([
  "preset-not-found",
  "preset-name-taken",
  "invalid-definition",
  "run-not-found",
  "run-active",
  "thread-not-found",
  "thread-busy",
  "invalid-state",
  "failed",
]);
export type OperationsErrorCode = typeof OperationsErrorCode.Type;

export class OperationsError extends Schema.TaggedErrorClass<OperationsError>()("OperationsError", {
  operation: Schema.String,
  code: OperationsErrorCode,
  detail: TrimmedNonEmptyString,
}) {
  override get message(): string {
    return `Operations ${this.operation} failed (${this.code}): ${this.detail}`;
  }
}
