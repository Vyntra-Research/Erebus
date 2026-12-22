import type { OperationRun, PipelineStageDefinition } from "@t3tools/contracts";

const stageAt = (run: OperationRun): PipelineStageDefinition | null =>
  run.definition.stages[run.currentStageIndex] ?? null;

const policyLine = (run: OperationRun): string => {
  const policy = run.policy;
  const allowed =
    policy.allowedSurfaces.length > 0
      ? policy.allowedSurfaces.join(", ")
      : "none (deny all Erebus surfaces)";
  return [
    `Runtime mode: ${policy.runtimeMode}`,
    `Allowed Erebus surfaces: ${allowed}`,
    ...(policy.notes.trim().length > 0 ? [`Resource notes: ${policy.notes.trim()}`] : []),
  ].join("; ");
};

const stageLines = (stage: PipelineStageDefinition): ReadonlyArray<string> => [
  `Goal: ${stage.goal}`,
  `Instructions: ${stage.instructions}`,
  ...(stage.heuristics.trim().length > 0 ? [`Stage heuristics: ${stage.heuristics.trim()}`] : []),
  ...(stage.exitCriteria.length > 0
    ? [`Exit criteria: ${stage.exitCriteria.map((criterion) => `- ${criterion}`).join("\n")}`]
    : []),
];

const previousDeliveryLines = (run: OperationRun): string | null => {
  if (run.currentStageIndex <= 0) return null;
  const previousIndex = run.currentStageIndex - 1;
  const previousState = run.stages[previousIndex];
  if (!previousState || previousState.deliveries.length === 0) return null;
  const previousStage = run.definition.stages[previousIndex];
  const delivery = previousState.deliveries[previousState.deliveries.length - 1]!;
  return [
    "<previous_delivery>",
    `Stage ${previousIndex + 1} (${previousStage?.title ?? previousState.stageId}) delivered:`,
    delivery.summary,
    ...(delivery.evidence.length > 0 ? [`Evidence: ${delivery.evidence.join(" | ")}`] : []),
    "</previous_delivery>",
  ].join("\n");
};

/**
 * Persistent contract injected into every coordinator turn while a live
 * operation exists on the thread.
 */
export const buildOperationContractInstructions = (run: OperationRun): string => {
  const stage = stageAt(run);
  if (!stage) return "";
  const stageNumber = run.currentStageIndex + 1;
  const stageCount = run.definition.stages.length;
  const lines = [
    `<erebus_operations_contract run_id=${JSON.stringify(run.id)} status=${JSON.stringify(run.status)} stage="${stageNumber}/${stageCount}">`,
    "You are the coordinator of an Erebus Operations Pipeline. The operation contract is authoritative while it is live.",
    `Operation: ${run.presetName}`,
    `Objective: ${run.definition.objective}`,
    ...(run.brief.trim().length > 0 ? [`Operator brief: ${run.brief.trim()}`] : []),
    ...(run.operatorNote.trim().length > 0
      ? [`Operator note (live): ${run.operatorNote.trim()}`]
      : []),
    ...(run.definition.strategy.trim().length > 0
      ? [`Strategy: ${run.definition.strategy.trim()}`]
      : []),
    ...(run.definition.heuristics.trim().length > 0
      ? [`Heuristics: ${run.definition.heuristics.trim()}`]
      : []),
    `Resources: ${policyLine(run)}`,
    `Current stage: ${stageNumber}/${stageCount} · ${stage.title} (stageId ${JSON.stringify(stage.id)})`,
    ...stageLines(stage),
    "Contract rules:",
    "- While the operation is running, you must end every turn with an explicit status call: operations.deliver when the stage goal is delivered, or operations.report_status with blocked or failed. Do not end a turn without one.",
    "- Record at most one explicit status per turn. After recording it, end the turn; the supervisor advances the stage only after the turn settles.",
    "- End a turn only to deliver the current stage or to report blocked/failed with a concrete reason. Do not stop early just to summarize progress or wait for permission.",
    "- A turn that ends without an explicit status triggers one correction reminder; if the next turn also ends without one, the operation pauses as delivery_missing.",
    "- Use exactly the current stageId shown above. You cannot deliver or report a different stage.",
    "- Do not advance or skip stages yourself; the supervisor owns stage transitions and gates.",
    "- Call operations.status when you need the full run state or prior deliveries.",
    "- On providers using the MCP fallback, the tools are named operations_status, operations_deliver, and operations_report_status.",
    "- When the operation is paused, blocked, completed, or aborted, wait for the user or the supervisor; do not fabricate a status.",
    "</erebus_operations_contract>",
  ];
  return lines.join("\n");
};

export const buildStageStartPrompt = (run: OperationRun): string => {
  const stage = stageAt(run);
  if (!stage) return "";
  const stageNumber = run.currentStageIndex + 1;
  const stageCount = run.definition.stages.length;
  const previous = previousDeliveryLines(run);
  return [
    `<erebus_operation_stage run_id=${JSON.stringify(run.id)} stage_id=${JSON.stringify(stage.id)} stage="${stageNumber}/${stageCount}" mode="start">`,
    `The operation "${run.presetName}" is starting or continuing at stage ${stageNumber}/${stageCount}: ${stage.title}.`,
    `Operation objective: ${run.definition.objective}`,
    ...(run.brief.trim().length > 0 ? [`Operator brief for this run: ${run.brief.trim()}`] : []),
    ...(run.operatorNote.trim().length > 0
      ? [`Operator note (live): ${run.operatorNote.trim()}`]
      : []),
    ...(previous ? [previous] : []),
    ...stageLines(stage),
    `Resources: ${policyLine(run)}`,
    "Work the stage until its goal is delivered or you must report blocked/failed. Before ending this turn you MUST call operations.deliver (or operations_deliver on MCP fallback) with the current stageId, summary, and evidence, or operations.report_status with blocked/failed and a reason. Do not end the turn without an explicit status.",
    "</erebus_operation_stage>",
  ].join("\n");
};

export const buildStageContinuationPrompt = (input: {
  readonly run: OperationRun;
  readonly mode: "resume" | "retry" | "blocked";
}): string => {
  const run = input.run;
  const stage = stageAt(run);
  if (!stage) return "";
  const stageNumber = run.currentStageIndex + 1;
  const stageCount = run.definition.stages.length;
  const state = run.stages[run.currentStageIndex];
  const reasonLine =
    input.mode === "blocked"
      ? "The user is resuming the operation after the stage was reported blocked. Incorporate any user message in the conversation and continue the current stage."
      : input.mode === "retry"
        ? `The previous attempt failed: ${state?.failureReason ?? "unspecified failure"}. Retry the current stage from the available evidence; do not restart from scratch when prior work is recoverable.`
        : "The operation was paused or interrupted and is resuming at the same stage. Recover from available evidence and continue the current stage; do not restart from scratch when prior work is recoverable.";
  return [
    `<erebus_operation_stage run_id=${JSON.stringify(run.id)} stage_id=${JSON.stringify(stage.id)} stage="${stageNumber}/${stageCount}" mode="${input.mode}">`,
    reasonLine,
    `Operation objective: ${run.definition.objective}`,
    ...(run.operatorNote.trim().length > 0
      ? [`Operator note (live): ${run.operatorNote.trim()}`]
      : []),
    ...stageLines(stage),
    `Resources: ${policyLine(run)}`,
    "Before ending this turn you MUST call operations.deliver with the current stageId, summary, and evidence, or operations.report_status with blocked/failed and a reason. Do not end the turn without an explicit status.",
    "</erebus_operation_stage>",
  ].join("\n");
};

export const buildMissingStatusPrompt = (run: OperationRun): string => {
  const stage = stageAt(run);
  if (!stage) return "";
  const stageNumber = run.currentStageIndex + 1;
  return [
    `<erebus_operation_status_required run_id=${JSON.stringify(run.id)} stage_id=${JSON.stringify(stage.id)}>`,
    `You ended the previous turn without an explicit status for stage ${stageNumber} (${stage.title}).`,
    "The operation did not advance. If the goal is delivered, call operations.deliver with the current stageId, summary, and evidence now. If you need a decision or cannot proceed, call operations.report_status with blocked or failed and a reason. Otherwise continue the stage and end with an explicit status. This is the only automatic reminder: another turn without an explicit status pauses the operation as delivery_missing. An MCP fallback session uses operations_deliver and operations_report_status. Do not end this turn without one.",
    "</erebus_operation_status_required>",
  ].join("\n");
};

export const buildStatusSummary = (scope: string, run: OperationRun): string =>
  `Operations — ${run.presetName}: ${scope}`;
