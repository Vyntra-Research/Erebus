import * as NodeCrypto from "node:crypto";

import type { OperationPendingStatus, OperationRun, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as CodexSchema from "effect-codex-app-server/schema";

import { OperationsStore } from "../Services/OperationsStore.ts";
import { OperationsToolController } from "../Services/OperationsToolController.ts";
import { buildOperationContractInstructions } from "../operationsPrompts.ts";
import { isErebusOperationsToolCall } from "../operationsTools.ts";

const nowIso = DateTime.now.pipe(Effect.map((value) => DateTime.formatIso(value)));
const uuid = (): string => NodeCrypto.randomUUID();

const response = (value: unknown, success = true): CodexSchema.DynamicToolCallResponse => ({
  success,
  contentItems: [{ type: "inputText", text: JSON.stringify(value) }],
});

const failure = (message: string, issues: ReadonlyArray<string> = []) =>
  response({ accepted: false, status: "rejected", message, issues }, false);

const deliverInput = Schema.Struct({
  stageId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  summary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(12_000)),
  evidence: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000))).check(
      Schema.isMaxLength(100),
    ),
  ),
});

const reportStatusInput = Schema.Struct({
  stageId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  status: Schema.Literals(["blocked", "failed"]),
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
});

const decodeInput =
  <A>(schema: Schema.Schema<A>) =>
  (value: unknown): A | null => {
    const decoded = Schema.decodeUnknownOption(schema as never)(value as never);
    return Option.isSome(decoded) ? (decoded.value as A) : null;
  };

const parseDeliver = decodeInput(deliverInput);
const parseReportStatus = decodeInput(reportStatusInput);

const activeStage = (run: OperationRun) => {
  const definitionStage = run.definition.stages[run.currentStageIndex];
  const state = run.stages[run.currentStageIndex];
  return definitionStage && state ? { definitionStage, state } : null;
};

const make = Effect.gen(function* () {
  const store = yield* OperationsStore;

  const recordPendingStatus = Effect.fn("OperationsToolController.recordPendingStatus")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly stageId: string;
      readonly kind: OperationPendingStatus["kind"];
      readonly summary: string;
      readonly evidence: ReadonlyArray<string>;
      readonly reason: string | null;
    }) {
      const now = yield* nowIso;
      const live = yield* store.findLiveRunByThread(input.threadId);
      if (!live) {
        return failure(
          "No active operation exists in this thread. Do not report an operation status.",
        );
      }
      const stage = activeStage(live);
      if (!stage) {
        return failure("The active operation has no active stage.");
      }
      if (live.status !== "running") {
        return failure(
          `The operation is ${live.status}${live.statusReason ? ` (${live.statusReason})` : ""}; no status call is accepted right now. Wait for the user or supervisor.`,
        );
      }
      if (input.stageId !== stage.state.stageId || stage.state.status !== "active") {
        return failure(
          `Stage id is not the active stage. Current stageId is ${stage.state.stageId} (${stage.definitionStage.title}); received ${input.stageId}.`,
        );
      }
      if (live.pendingStatus !== null) {
        return failure(
          "An explicit status was already recorded for this turn. End the turn now; the supervisor will settle the stage.",
          [`recorded kind: ${live.pendingStatus.kind}`],
        );
      }
      const pending: OperationPendingStatus = {
        kind: input.kind,
        stageId: input.stageId,
        summary: input.summary,
        evidence: [...input.evidence],
        reason: input.reason,
        recordedAt: now,
      };
      const mutated = yield* store.mutateRun(live.id, (current) => {
        const currentStage = current.stages[current.currentStageIndex];
        if (
          current.status !== "running" ||
          current.pendingStatus !== null ||
          currentStage?.stageId !== input.stageId ||
          currentStage.status !== "active"
        ) {
          return null;
        }
        return {
          run: { ...current, pendingStatus: pending, updatedAt: now },
          events: [
            {
              id: uuid(),
              type: "stage.status.recorded",
              actor: "agent",
              turnId: currentStage.turnId ?? null,
              payload: {
                kind: input.kind,
                stageId: input.stageId,
                summary: input.summary,
                reason: input.reason,
                evidence: input.evidence,
              },
              createdAt: now,
            },
          ],
          result: null,
        };
      });
      if (!mutated) {
        return failure(
          "The operation state changed before the status could be recorded. Call operations.status and retry.",
        );
      }
      return response({
        accepted: true,
        kind: input.kind,
        stageId: input.stageId,
        recordedAt: now,
        next: "Status recorded. End this turn now; the supervisor settles the stage only after the turn completes.",
      });
    },
  );

  const handle: OperationsToolController["Service"]["handle"] = (context, params) =>
    Effect.gen(function* () {
      if (!isErebusOperationsToolCall(params)) {
        return failure("Unknown Erebus operations tool.", [
          params.namespace ?? "",
          params.tool ?? "",
        ]);
      }
      switch (params.tool) {
        case "status": {
          const live = yield* store.findLiveRunByThread(context.threadId);
          if (!live) {
            return response({
              active: false,
              message: "No active operation exists in this thread.",
            });
          }
          return response({ active: true, run: live });
        }
        case "deliver": {
          const input = parseDeliver(params.arguments ?? {});
          if (!input) {
            return failure(
              "Invalid operations.deliver input. Provide stageId, summary, and optional evidence as an array of strings.",
            );
          }
          return yield* recordPendingStatus({
            threadId: context.threadId,
            stageId: input.stageId,
            kind: "delivered",
            summary: input.summary,
            evidence: input.evidence ?? [],
            reason: null,
          });
        }
        case "report_status": {
          const input = parseReportStatus(params.arguments ?? {});
          if (!input) {
            return failure(
              "Invalid operations.report_status input. Provide stageId, status (blocked or failed), and reason.",
            );
          }
          return yield* recordPendingStatus({
            threadId: context.threadId,
            stageId: input.stageId,
            kind: input.status,
            summary: input.reason,
            evidence: [],
            reason: input.reason,
          });
        }
        default:
          return failure("Unknown Erebus operations tool.", [params.tool ?? ""]);
      }
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Erebus operations tool failed", {
          tool: params.tool,
          threadId: context.threadId,
          cause,
        }).pipe(
          Effect.as(
            failure("The operations command could not be accepted.", [
              cause instanceof Error ? cause.message : String(cause),
            ]),
          ),
        ),
      ),
    );

  return OperationsToolController.of({
    handle,
    instructions: (context) =>
      Effect.gen(function* () {
        const live = yield* store.findLiveRunByThread(context.threadId);
        return live ? buildOperationContractInstructions(live) : "";
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to build operations instructions", {
            threadId: context.threadId,
            cause,
          }).pipe(Effect.as("")),
        ),
      ),
  });
});

export const OperationsToolControllerLive = Layer.effect(OperationsToolController, make);
