import * as NodeCrypto from "node:crypto";

import {
  CommandId,
  EventId,
  MessageId,
  OperationsError,
  type OperationActor,
  type OperationEventType,
  type OperationRun,
  type OperationStageState,
  type OperationsSnapshot,
  type OrchestrationSession,
  type PipelinePreset,
  type PipelinePresetDraft,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { OperationsService } from "../Services/OperationsService.ts";
import { OperationsStore, type OperationEventDraft } from "../Services/OperationsStore.ts";
import {
  buildMissingStatusPrompt,
  buildStageContinuationPrompt,
  buildStageStartPrompt,
  buildStatusSummary,
} from "../operationsPrompts.ts";

const nowIso = DateTime.now.pipe(Effect.map((value) => DateTime.formatIso(value)));
const uuid = (): string => NodeCrypto.randomUUID();
const digest = (value: unknown): string =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

const makeOperationsError = (operation: string, code: OperationsError["code"], detail: string) =>
  new OperationsError({
    operation,
    code,
    detail: detail.trim().length > 0 ? detail.trim() : "Operation failed",
  });

const failureDetail = (cause: unknown): string => {
  if (cause instanceof Error && cause.message.trim().length > 0) return cause.message;
  const text = String(cause);
  return text.trim().length > 0 ? text : "Unexpected operations failure";
};

const failure = (operation: string, code: OperationsError["code"], detail: string) =>
  Effect.fail(makeOperationsError(operation, code, detail));

const slugify = (name: string): string => {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug.length > 0 ? slug : "operation";
};

const uniqueSlug = (name: string, existing: ReadonlyArray<PipelinePreset>): string => {
  const base = slugify(name);
  const taken = new Set(existing.map((preset) => preset.slug));
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${NodeCrypto.randomBytes(3).toString("hex")}`;
};

const validateDefinition = (draft: PipelinePresetDraft): string | null => {
  if (draft.stages.length === 0) return "The pipeline needs at least one stage.";
  const ids = new Set<string>();
  for (const stage of draft.stages) {
    if (ids.has(stage.id)) return `Duplicate stage id: ${stage.id}`;
    ids.add(stage.id);
    if (stage.title.trim().length === 0) return "Every stage needs a title.";
    if (stage.goal.trim().length === 0) return "Every stage needs a goal.";
    if (stage.instructions.trim().length === 0) return "Every stage needs instructions.";
  }
  return null;
};

const definitionFromPreset = (preset: PipelinePreset): PipelinePresetDraft => ({
  name: preset.name,
  description: preset.description,
  objective: preset.objective,
  heuristics: preset.heuristics,
  strategy: preset.strategy,
  resources: { ...preset.resources, allowedSurfaces: [...preset.resources.allowedSurfaces] },
  stages: preset.stages.map((stage) => ({
    ...stage,
    exitCriteria: [...stage.exitCriteria],
  })),
});

const cloneDefinition = (definition: PipelinePresetDraft): PipelinePresetDraft =>
  JSON.parse(JSON.stringify(definition)) as PipelinePresetDraft;

const makeEvent = (
  type: OperationEventType,
  actor: OperationActor,
  createdAt: string,
  options: {
    readonly turnId?: OperationRun["stages"][number]["turnId"];
    readonly payload?: unknown;
  } = {},
): OperationEventDraft => ({
  id: uuid(),
  type,
  actor,
  turnId: options.turnId ?? null,
  payload: options.payload ?? null,
  createdAt,
});

const updateStage = (
  run: OperationRun,
  index: number,
  patch: Partial<OperationStageState>,
): OperationRun => ({
  ...run,
  stages: run.stages.map((stage, stageIndex) =>
    stageIndex === index ? { ...stage, ...patch } : stage,
  ),
});

const liveStatuses = new Set(["running", "paused", "blocked"]);

const make = Effect.gen(function* () {
  const store = yield* OperationsStore;
  const engine = yield* OrchestrationEngineService;
  const projections = yield* ProjectionSnapshotQuery;

  const mapStoreError = (operation: string) => (cause: unknown) =>
    makeOperationsError(operation, "failed", failureDetail(cause));

  const getPresetOrFail = (presetId: string, operation: string) =>
    store.getPreset(presetId).pipe(
      Effect.mapError(mapStoreError(operation)),
      Effect.flatMap((preset) =>
        preset
          ? Effect.succeed(preset)
          : failure(operation, "preset-not-found", `No preset exists with id '${presetId}'.`),
      ),
    );

  const getRunOrFail = (runId: string, operation: string) =>
    store.getRun(runId).pipe(
      Effect.mapError(mapStoreError(operation)),
      Effect.flatMap((run) =>
        run
          ? Effect.succeed(run)
          : failure(operation, "run-not-found", `No run exists with id '${runId}'.`),
      ),
    );

  const dispatchIgnoringFailure = <A, E>(
    label: string,
    effect: Effect.Effect<A, E>,
  ): Effect.Effect<boolean> =>
    effect.pipe(
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning(`Operations ${label} dispatch failed`, { cause }).pipe(Effect.as(false)),
      ),
    );

  const setThreadRuntimeMode = (
    threadId: OperationRun["threadId"],
    runtimeMode: OperationRun["policy"]["runtimeMode"],
    createdAt: string,
  ) =>
    engine.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make(`operations-runtime-mode:${uuid()}`),
      threadId,
      runtimeMode,
      createdAt,
    });

  const interruptThreadTurn = (threadId: OperationRun["threadId"], createdAt: string) =>
    engine.dispatch({
      type: "thread.turn.interrupt",
      commandId: CommandId.make(`operations-interrupt:${uuid()}`),
      threadId,
      createdAt,
    });

  const appendActivity = (input: {
    readonly run: OperationRun;
    readonly kind: string;
    readonly summary: string;
    readonly tone: "info" | "error";
    readonly payload?: Record<string, unknown>;
    readonly createdAt: string;
  }) =>
    dispatchIgnoringFailure(
      "activity",
      engine.dispatch({
        type: "thread.activity.append",
        commandId: CommandId.make(`operations-activity:${uuid()}`),
        threadId: input.run.threadId,
        activity: {
          id: EventId.make(`operations-activity:${uuid()}`),
          tone: input.tone,
          kind: input.kind,
          summary: input.summary,
          payload: {
            runId: input.run.id,
            presetId: input.run.presetId,
            presetName: input.run.presetName,
            status: input.run.status,
            statusReason: input.run.statusReason,
            currentStageIndex: input.run.currentStageIndex,
            stageCount: input.run.definition.stages.length,
            ...input.payload,
          },
          turnId: null,
          createdAt: input.createdAt,
        },
        createdAt: input.createdAt,
      }),
    );

  const appendRunActivity = (
    run: OperationRun,
    kind: string,
    summary: string,
    createdAt: string,
    options: {
      readonly tone?: "info" | "error";
      readonly payload?: Record<string, unknown>;
    } = {},
  ) =>
    appendActivity({
      run,
      kind,
      summary: buildStatusSummary(summary, run),
      tone: options.tone ?? "info",
      createdAt,
      ...(options.payload ? { payload: options.payload } : {}),
    }).pipe(Effect.asVoid);

  const threadIsBusy = (shell: {
    readonly session: OrchestrationSession | null;
    readonly latestTurn: { readonly state: string } | null;
  }): boolean =>
    shell.session !== null &&
    (shell.session.status === "running" ||
      shell.session.status === "starting" ||
      shell.session.activeTurnId !== null ||
      shell.latestTurn?.state === "running");

  const requestTurn = (run: OperationRun, prompt: string, createdAt: string) =>
    Effect.gen(function* () {
      if (prompt.trim().length === 0) return false;
      const shell = yield* projections.getThreadShellById(run.threadId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.catch((cause) =>
          Effect.logWarning("Operations could not read the thread shell before starting a turn", {
            runId: run.id,
            threadId: run.threadId,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
      );
      if (!shell) return false;
      return yield* dispatchIgnoringFailure(
        "turn.start",
        engine.dispatch({
          type: "thread.turn.start",
          commandId: CommandId.make(`operations-turn:${uuid()}`),
          threadId: run.threadId,
          message: {
            messageId: MessageId.make(`operation-message:${uuid()}`),
            role: "user",
            text: prompt,
            attachments: [],
          },
          modelSelection: shell.modelSelection,
          runtimeMode: run.policy.runtimeMode,
          interactionMode: shell.interactionMode,
          createdAt,
        }),
      );
    });

  const pauseForTurnFailure = Effect.fn("OperationsService.pauseForTurnFailure")(function* (
    runId: string,
    detail: string,
  ) {
    const now = yield* nowIso;
    const mutated = yield* store
      .mutateRun(runId, (current) => {
        if (!liveStatuses.has(current.status) || current.status !== "running") return null;
        const next: OperationRun = {
          ...current,
          status: "paused",
          statusReason: "thread_crashed",
          pendingStatus: null,
          awaitingTurnAt: null,
          turnStartedAt: null,
          updatedAt: now,
        };
        return {
          run: next,
          events: [
            makeEvent("run.paused", "supervisor", now, {
              payload: { reason: "thread_crashed", detail },
            }),
          ],
          result: next,
        };
      })
      .pipe(Effect.mapError(mapStoreError("pauseForTurnFailure")));
    if (!mutated) return null;
    yield* appendRunActivity(mutated.run, "operations.run.paused", `paused — ${detail}`, now, {
      tone: "error",
      payload: { reason: "thread_crashed" },
    });
    return mutated.run;
  });

  const presetInputFrom = (preset: PipelinePreset, draft: PipelinePresetDraft): PipelinePreset => ({
    ...preset,
    ...draft,
    resources: { ...draft.resources, allowedSurfaces: [...draft.resources.allowedSurfaces] },
    stages: draft.stages.map((stage) => ({ ...stage, exitCriteria: [...stage.exitCriteria] })),
  });

  const createPreset: OperationsService["Service"]["createPreset"] = (input) =>
    Effect.gen(function* () {
      const validation = validateDefinition(input.draft);
      if (validation) return yield* failure("createPreset", "invalid-definition", validation);
      const now = yield* nowIso;
      const presets = yield* store
        .listPresets()
        .pipe(Effect.mapError(mapStoreError("createPreset")));
      const preset: PipelinePreset = {
        ...input.draft,
        id: uuid(),
        slug: uniqueSlug(input.draft.name, presets),
        resources: {
          ...input.draft.resources,
          allowedSurfaces: [...input.draft.resources.allowedSurfaces],
        },
        stages: input.draft.stages.map((stage) => ({
          ...stage,
          exitCriteria: [...stage.exitCriteria],
        })),
        createdAt: now,
        updatedAt: now,
      };
      yield* store.createPreset(preset).pipe(Effect.mapError(mapStoreError("createPreset")));
      return preset;
    });

  const updatePreset: OperationsService["Service"]["updatePreset"] = (input) =>
    Effect.gen(function* () {
      const validation = validateDefinition(input.draft);
      if (validation) return yield* failure("updatePreset", "invalid-definition", validation);
      const existing = yield* getPresetOrFail(input.id, "updatePreset");
      const now = yield* nowIso;
      const updated = presetInputFrom({ ...existing, updatedAt: now }, input.draft);
      yield* store.updatePreset(updated).pipe(Effect.mapError(mapStoreError("updatePreset")));
      return updated;
    });

  const deletePreset: OperationsService["Service"]["deletePreset"] = (input) =>
    Effect.gen(function* () {
      const deleted = yield* store
        .deletePreset(input.id)
        .pipe(Effect.mapError(mapStoreError("deletePreset")));
      return { deleted };
    });

  const duplicatePreset: OperationsService["Service"]["duplicatePreset"] = (input) =>
    Effect.gen(function* () {
      const existing = yield* getPresetOrFail(input.id, "duplicatePreset");
      const presets = yield* store
        .listPresets()
        .pipe(Effect.mapError(mapStoreError("duplicatePreset")));
      const now = yield* nowIso;
      const draft = definitionFromPreset(existing);
      const name = `${existing.name} (copy)`.slice(0, 120);
      const copy: PipelinePreset = {
        ...draft,
        name,
        id: uuid(),
        slug: uniqueSlug(name, presets),
        stages: draft.stages.map((stage) => ({ ...stage, exitCriteria: [...stage.exitCriteria] })),
        resources: { ...draft.resources, allowedSurfaces: [...draft.resources.allowedSurfaces] },
        createdAt: now,
        updatedAt: now,
      };
      yield* store.createPreset(copy).pipe(Effect.mapError(mapStoreError("duplicatePreset")));
      return copy;
    });

  const startRun: OperationsService["Service"]["startRun"] = (input) =>
    Effect.gen(function* () {
      const presets = yield* store.listPresets().pipe(Effect.mapError(mapStoreError("startRun")));
      const needle = input.presetId.trim().toLowerCase();
      const preset =
        presets.find((candidate) => candidate.id === input.presetId) ??
        presets.find((candidate) => candidate.slug.toLowerCase() === needle) ??
        presets.find((candidate) => candidate.name.toLowerCase() === needle);
      if (!preset) {
        return yield* failure(
          "startRun",
          "preset-not-found",
          `No preset matches '${input.presetId}'. Create one in the Operations dashboard first.`,
        );
      }
      const shell = yield* projections
        .getThreadShellById(input.threadId)
        .pipe(Effect.mapError(mapStoreError("startRun")), Effect.map(Option.getOrUndefined));
      if (!shell) {
        return yield* failure("startRun", "thread-not-found", "The target thread does not exist.");
      }
      const existing = yield* store
        .findLiveRunByThread(input.threadId)
        .pipe(Effect.mapError(mapStoreError("startRun")));
      if (existing) {
        return yield* failure(
          "startRun",
          "run-active",
          `Thread already has an active operation "${existing.presetName}". Resume, abort, or finish it first.`,
        );
      }
      if (threadIsBusy(shell)) {
        return yield* failure(
          "startRun",
          "thread-busy",
          "The thread has a turn in progress. Wait for it to finish or stop it before starting an operation.",
        );
      }
      const now = yield* nowIso;
      const definition = definitionFromPreset(preset);
      const stages: OperationStageState[] = definition.stages.map((stage) => ({
        stageId: stage.id,
        status: "pending",
        gate: stage.blockBeforeStart,
        deliveries: [],
        reminderCount: 0,
        blockedReason: null,
        failureReason: null,
        turnId: null,
        startedAt: null,
        completedAt: null,
      }));
      const firstGate = stages[0]?.gate === true;
      if (firstGate && stages[0]) {
        stages[0] = {
          ...stages[0],
          status: "blocked",
          blockedReason: "Gate enabled before stage start.",
        };
      } else if (stages[0]) {
        stages[0] = { ...stages[0], status: "active", startedAt: now };
      }
      const run: OperationRun = {
        id: uuid(),
        threadId: input.threadId,
        projectId: shell.projectId,
        presetId: preset.id,
        presetName: preset.name,
        presetDigest: digest(definition),
        definition: cloneDefinition(definition),
        status: firstGate ? "blocked" : "running",
        statusReason: firstGate ? "stage_gate" : null,
        currentStageIndex: 0,
        stages,
        policy: {
          ...definition.resources,
          allowedSurfaces: [...definition.resources.allowedSurfaces],
        },
        priorRuntimeMode: shell.runtimeMode,
        pendingStatus: null,
        brief: input.brief?.trim() ?? "",
        operatorNote: "",
        revision: 1,
        awaitingTurnAt: firstGate ? null : now,
        turnStartedAt: null,
        lastSettledAt: null,
        createdAt: now,
        updatedAt: now,
        startedAt: now,
        completedAt: null,
      };
      const events: OperationEventDraft[] = [
        makeEvent("run.started", "user", now, {
          payload: {
            presetId: preset.id,
            presetName: preset.name,
            presetDigest: run.presetDigest,
            stageCount: stages.length,
            brief: run.brief,
          },
        }),
        ...(firstGate
          ? [
              makeEvent("run.gate.blocked", "supervisor", now, {
                payload: { stageId: stages[0]!.stageId },
              }),
            ]
          : [
              makeEvent("stage.started", "supervisor", now, {
                payload: { stageId: stages[0]!.stageId },
              }),
            ]),
      ];
      yield* store.createRun(run, events).pipe(Effect.mapError(mapStoreError("startRun")));

      if (run.policy.runtimeMode !== shell.runtimeMode) {
        yield* dispatchIgnoringFailure(
          "runtimeMode",
          setThreadRuntimeMode(run.threadId, run.policy.runtimeMode, now),
        );
      }
      if (firstGate) {
        yield* appendRunActivity(
          run,
          "operations.run.blocked",
          `blocked before stage 1 — ${definition.stages[0]?.title ?? "stage"}`,
          now,
          { payload: { stageId: stages[0]?.stageId, reason: "stage_gate" } },
        );
        return run;
      }
      yield* appendRunActivity(
        run,
        "operations.stage.started",
        `stage 1/${stages.length} started — ${definition.stages[0]?.title ?? "stage"}`,
        now,
        { payload: { stageId: stages[0]?.stageId, stageIndex: 0 } },
      );
      const started = yield* requestTurn(run, buildStageStartPrompt(run), now);
      if (!started) {
        const paused = yield* pauseForTurnFailure(
          run.id,
          "The operation turn could not be started.",
        );
        return paused ?? run;
      }
      return run;
    });

  const pauseRun: OperationsService["Service"]["pauseRun"] = (input) =>
    Effect.gen(function* () {
      const run = yield* getRunOrFail(input.runId, "pauseRun");
      if (run.status === "paused") return run;
      if (run.status !== "running") {
        return yield* failure(
          "pauseRun",
          "invalid-state",
          `Only a running operation can be paused; it is ${run.status}.`,
        );
      }
      const now = yield* nowIso;
      const hadPending = run.pendingStatus !== null;
      const mutated = yield* store
        .mutateRun(run.id, (current) => {
          if (current.status !== "running") return null;
          const next: OperationRun = {
            ...current,
            status: "paused",
            statusReason: "user",
            pendingStatus: null,
            awaitingTurnAt: null,
            turnStartedAt: null,
            updatedAt: now,
          };
          return {
            run: next,
            events: [
              ...(current.pendingStatus
                ? [
                    makeEvent("stage.delivery.discarded", "supervisor", now, {
                      payload: { reason: "paused", pendingStatus: current.pendingStatus },
                    }),
                  ]
                : []),
              makeEvent("run.paused", "user", now, { payload: { reason: "user" } }),
            ],
            result: next,
          };
        })
        .pipe(Effect.mapError(mapStoreError("pauseRun")));
      if (!mutated) {
        return yield* failure("pauseRun", "invalid-state", "The operation changed while pausing.");
      }
      yield* appendRunActivity(mutated.run, "operations.run.paused", "paused by user", now, {
        payload: { reason: "user", discardedPendingStatus: hadPending },
      });
      const shell = yield* projections.getThreadShellById(run.threadId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.catch((cause) =>
          Effect.logWarning("Operations could not read the thread shell while pausing", {
            runId: run.id,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
      );
      if (shell && threadIsBusy(shell)) {
        yield* dispatchIgnoringFailure("interrupt", interruptThreadTurn(run.threadId, now));
      }
      return mutated.run;
    });

  const resumeRun: OperationsService["Service"]["resumeRun"] = (input) =>
    Effect.gen(function* () {
      const run = yield* getRunOrFail(input.runId, "resumeRun");
      if (run.status === "running") return run;
      if (run.status === "completed" || run.status === "aborted") {
        return yield* failure(
          "resumeRun",
          "invalid-state",
          `A ${run.status} operation cannot be resumed.`,
        );
      }
      if (run.status === "failed") {
        const live = yield* store
          .findLiveRunByThread(run.threadId)
          .pipe(Effect.mapError(mapStoreError("resumeRun")));
        if (live && live.id !== run.id) {
          return yield* failure(
            "resumeRun",
            "run-active",
            `Thread already has another active operation "${live.presetName}".`,
          );
        }
      }
      const now = yield* nowIso;
      const mode: "resume" | "retry" | "blocked" | "start" =
        run.status === "failed"
          ? "retry"
          : run.status === "blocked" && run.statusReason === "stage_gate"
            ? "start"
            : run.status === "blocked" && run.statusReason === "agent_blocked"
              ? "blocked"
              : "resume";
      const stageIndex = run.currentStageIndex;
      const stageState = run.stages[stageIndex];
      if (!stageState) {
        return yield* failure("resumeRun", "invalid-state", "The operation has no current stage.");
      }
      const mutated = yield* store
        .mutateRun(run.id, (current) => {
          if (
            current.status === "running" ||
            current.status === "completed" ||
            current.status === "aborted"
          ) {
            return null;
          }
          const currentStage = current.stages[current.currentStageIndex];
          if (!currentStage) return null;
          const nextStage: OperationStageState =
            mode === "start"
              ? {
                  ...currentStage,
                  status: "active",
                  startedAt: now,
                  completedAt: null,
                  blockedReason: null,
                  failureReason: null,
                  reminderCount: 0,
                  turnId: null,
                }
              : mode === "retry"
                ? {
                    ...currentStage,
                    status: "active",
                    startedAt: now,
                    completedAt: null,
                    blockedReason: null,
                    failureReason: null,
                    reminderCount: 0,
                    turnId: null,
                  }
                : {
                    ...currentStage,
                    status: "active",
                    startedAt: currentStage.startedAt ?? now,
                    completedAt: null,
                    blockedReason: null,
                    failureReason: null,
                    reminderCount: 0,
                    turnId: null,
                  };
          const stages = current.stages.map((stage, index) =>
            index === current.currentStageIndex ? nextStage : stage,
          );
          const next: OperationRun = {
            ...current,
            status: "running",
            statusReason: null,
            stages,
            pendingStatus: null,
            awaitingTurnAt: now,
            turnStartedAt: null,
            completedAt: null,
            updatedAt: now,
            revision: mode === "retry" ? current.revision + 1 : current.revision,
          };
          const resumeEvents: OperationEventDraft[] = [
            makeEvent(mode === "start" ? "run.gate.continued" : "run.resumed", "user", now, {
              payload: { mode, stageId: nextStage.stageId },
            }),
            ...(mode === "start" || mode === "retry"
              ? [
                  makeEvent("stage.started", "supervisor", now, {
                    payload: { stageId: nextStage.stageId },
                  }),
                ]
              : []),
          ];
          return { run: next, events: resumeEvents, result: next };
        })
        .pipe(Effect.mapError(mapStoreError("resumeRun")));
      if (!mutated) {
        return yield* failure(
          "resumeRun",
          "invalid-state",
          "The operation changed while resuming.",
        );
      }
      const nextRun = mutated.result;
      yield* appendRunActivity(
        nextRun,
        "operations.run.resumed",
        mode === "start"
          ? `gate continued — stage ${stageIndex + 1}/${nextRun.definition.stages.length} started`
          : mode === "retry"
            ? `stage ${stageIndex + 1}/${nextRun.definition.stages.length} retried`
            : "resumed by user",
        now,
        { payload: { mode, stageId: stageState.stageId } },
      );
      const prompt =
        mode === "resume" || mode === "retry" || mode === "blocked"
          ? buildStageContinuationPrompt({ run: nextRun, mode })
          : buildStageStartPrompt(nextRun);
      const started = yield* requestTurn(nextRun, prompt, now);
      if (!started) {
        const paused = yield* pauseForTurnFailure(
          nextRun.id,
          "The operation turn could not be started.",
        );
        return paused ?? nextRun;
      }
      return nextRun;
    });

  const restoreRuntimeModeIfNeeded = (run: OperationRun, now: string) =>
    run.priorRuntimeMode && run.priorRuntimeMode !== run.policy.runtimeMode
      ? dispatchIgnoringFailure(
          "runtimeMode.restore",
          setThreadRuntimeMode(run.threadId, run.priorRuntimeMode, now),
        ).pipe(Effect.asVoid)
      : Effect.void;

  const abortRun: OperationsService["Service"]["abortRun"] = (input) =>
    Effect.gen(function* () {
      const run = yield* getRunOrFail(input.runId, "abortRun");
      if (run.status === "aborted" || run.status === "completed") return run;
      const now = yield* nowIso;
      const mutated = yield* store
        .mutateRun(run.id, (current) => {
          if (current.status === "aborted" || current.status === "completed") return null;
          const next: OperationRun = {
            ...current,
            status: "aborted",
            statusReason: "user",
            pendingStatus: null,
            awaitingTurnAt: null,
            turnStartedAt: null,
            completedAt: now,
            updatedAt: now,
          };
          return {
            run: next,
            events: [
              ...(current.pendingStatus
                ? [
                    makeEvent("stage.delivery.discarded", "supervisor", now, {
                      payload: { reason: "aborted", pendingStatus: current.pendingStatus },
                    }),
                  ]
                : []),
              makeEvent("run.aborted", "user", now, { payload: { reason: "user" } }),
            ],
            result: next,
          };
        })
        .pipe(Effect.mapError(mapStoreError("abortRun")));
      if (!mutated) return run;
      yield* appendRunActivity(mutated.run, "operations.run.aborted", "aborted by user", now);
      yield* restoreRuntimeModeIfNeeded(mutated.run, now);
      const shell = yield* projections.getThreadShellById(run.threadId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.catch((cause) =>
          Effect.logWarning("Operations could not read the thread shell while aborting", {
            runId: run.id,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
      );
      if (shell && threadIsBusy(shell)) {
        yield* dispatchIgnoringFailure("interrupt", interruptThreadTurn(run.threadId, now));
      }
      return mutated.run;
    });

  const updateRun: OperationsService["Service"]["updateRun"] = (input) =>
    Effect.gen(function* () {
      const run = yield* getRunOrFail(input.runId, "updateRun");
      if (!liveStatuses.has(run.status)) {
        return yield* failure(
          "updateRun",
          "invalid-state",
          `A ${run.status} operation cannot be edited.`,
        );
      }
      if (input.gates && input.gates.length > 0) {
        for (const gate of input.gates) {
          const stageIndex = run.stages.findIndex((stage) => stage.stageId === gate.stageId);
          if (stageIndex < 0) {
            return yield* failure(
              "updateRun",
              "invalid-definition",
              `Unknown stage id '${gate.stageId}'.`,
            );
          }
          if (run.stages[stageIndex]!.status !== "pending") {
            return yield* failure(
              "updateRun",
              "invalid-state",
              "Gates can only be changed on pending stages; the current stage's gate is already settled.",
            );
          }
        }
      }
      if (input.editStage) {
        const stageIndex = run.stages.findIndex(
          (stage) => stage.stageId === input.editStage!.stageId,
        );
        if (stageIndex < 0) {
          return yield* failure(
            "updateRun",
            "invalid-definition",
            `Unknown stage id '${input.editStage.stageId}'.`,
          );
        }
        if (stageIndex <= run.currentStageIndex || run.stages[stageIndex]!.status !== "pending") {
          return yield* failure(
            "updateRun",
            "invalid-state",
            "Only pending stages after the current stage can be edited.",
          );
        }
      }
      const now = yield* nowIso;
      let nextRuntimeMode: OperationRun["policy"]["runtimeMode"] | null = null;
      const mutated = yield* store
        .mutateRun(run.id, (current) => {
          if (!liveStatuses.has(current.status)) return null;
          let definition = current.definition;
          let policy = current.policy;
          let operatorNote = current.operatorNote;
          let stages = current.stages;
          let changed = false;
          const changedFields: Array<string> = [];

          if (input.gates && input.gates.length > 0) {
            for (const gate of input.gates) {
              const stageIndex = current.stages.findIndex(
                (stage) => stage.stageId === gate.stageId,
              );
              if (stageIndex < 0) return null;
              stages = stages.map((candidate, index) =>
                index === stageIndex ? { ...candidate, gate: gate.gate } : candidate,
              );
            }
            changed = true;
            changedFields.push("gates");
          }
          if (input.editStage) {
            const edit = input.editStage;
            const stageIndex = current.stages.findIndex((stage) => stage.stageId === edit.stageId);
            if (stageIndex < 0) return null;
            definition = {
              ...definition,
              stages: definition.stages.map((stage, index) =>
                index === stageIndex ? { ...stage, ...edit, id: stage.id } : stage,
              ),
            };
            changed = true;
            changedFields.push("editStage");
          }
          if (input.operatorNote !== undefined) {
            operatorNote = input.operatorNote;
            changed = true;
            changedFields.push("operatorNote");
          }
          if (input.objective !== undefined) {
            definition = { ...definition, objective: input.objective };
            changed = true;
            changedFields.push("objective");
          }
          if (input.heuristics !== undefined) {
            definition = { ...definition, heuristics: input.heuristics };
            changed = true;
            changedFields.push("heuristics");
          }
          if (input.strategy !== undefined) {
            definition = { ...definition, strategy: input.strategy };
            changed = true;
            changedFields.push("strategy");
          }
          if (input.resources !== undefined) {
            definition = { ...definition, resources: input.resources };
            policy = input.resources;
            nextRuntimeMode = input.resources.runtimeMode;
            changed = true;
            changedFields.push("resources");
          }
          if (!changed) return null;
          const next: OperationRun = {
            ...current,
            definition,
            policy,
            stages,
            operatorNote,
            revision: current.revision + 1,
            updatedAt: now,
          };
          return {
            run: next,
            events: [
              makeEvent("run.updated", "user", now, {
                payload: { changedFields, revision: next.revision },
              }),
            ],
            result: next,
          };
        })
        .pipe(Effect.mapError(mapStoreError("updateRun")));
      if (!mutated) return run;
      const updated = mutated.result;
      if (nextRuntimeMode !== null && nextRuntimeMode !== run.policy.runtimeMode) {
        yield* dispatchIgnoringFailure(
          "runtimeMode",
          setThreadRuntimeMode(updated.threadId, nextRuntimeMode, now),
        );
      }
      return updated;
    });

  const snapshot: OperationsService["Service"]["snapshot"] = () =>
    Effect.all({
      presets: store.listPresets().pipe(Effect.mapError(mapStoreError("snapshot"))),
      runs: store.listRuns().pipe(Effect.mapError(mapStoreError("snapshot"))),
    }).pipe(
      Effect.map(
        ({ presets, runs }): OperationsSnapshot => ({
          presets,
          runs,
        }),
      ),
    );

  const stream: OperationsService["Service"]["stream"] = () =>
    Stream.unwrap(
      snapshot().pipe(
        Effect.map((initial) =>
          Stream.concat(
            Stream.make(initial),
            store.changes.pipe(Stream.mapEffect(() => snapshot())),
          ),
        ),
      ),
    );

  const reconcileStartup: OperationsService["Service"]["reconcileStartup"] = () =>
    Effect.gen(function* () {
      const runs = yield* store.listRuns().pipe(Effect.mapError(mapStoreError("reconcileStartup")));
      for (const run of runs) {
        if (run.status !== "running") continue;
        const now = yield* nowIso;
        const mutated = yield* store
          .mutateRun(run.id, (current) => {
            if (current.status !== "running") return null;
            const next: OperationRun = {
              ...current,
              status: "paused",
              statusReason: "server_restart",

              pendingStatus: null,
              awaitingTurnAt: null,
              turnStartedAt: null,
              updatedAt: now,
            };
            return {
              run: next,
              events: [
                makeEvent("run.reconciled", "system", now, {
                  payload: { reason: "server_restart" },
                }),
                makeEvent("run.paused", "system", now, {
                  payload: { reason: "server_restart" },
                }),
              ],
              result: next,
            };
          })
          .pipe(Effect.mapError(mapStoreError("reconcileStartup")));
        if (mutated) {
          yield* appendRunActivity(
            mutated.run,
            "operations.run.paused",
            "paused after server restart",
            now,
            { tone: "error", payload: { reason: "server_restart" } },
          ).pipe(Effect.ignore);
        }
      }
    });

  const handleSessionSet: OperationsService["Service"]["handleSessionSet"] = (input) =>
    Effect.gen(function* () {
      const session = input.session;
      const live = yield* store
        .findLiveRunByThread(input.threadId)
        .pipe(Effect.mapError(mapStoreError("handleSessionSet")));
      if (!live) return;

      const isActive =
        session.status === "starting" ||
        session.status === "running" ||
        session.activeTurnId !== null;
      if (isActive) {
        if (live.status !== "running") return;
        if (
          live.turnStartedAt !== null &&
          (session.activeTurnId === null || live.stages[live.currentStageIndex]?.turnId !== null)
        ) {
          return;
        }
        const now = yield* nowIso;
        yield* store
          .mutateRun(live.id, (current) => {
            if (current.status !== "running") return null;
            const stage = current.stages[current.currentStageIndex];
            if (!stage) return null;
            const turnStartedAt = current.turnStartedAt ?? session.updatedAt;
            const turnId = session.activeTurnId ?? stage.turnId ?? null;
            if (current.turnStartedAt === turnStartedAt && stage.turnId === turnId) return null;
            const next = updateStage(
              {
                ...current,
                turnStartedAt,
                updatedAt: now,
              },
              current.currentStageIndex,
              { turnId },
            );
            return { run: next, events: [], result: next };
          })
          .pipe(Effect.mapError(mapStoreError("handleSessionSet")));
        return;
      }

      if (input.threadId !== live.threadId) return;
      if (live.status !== "running") return;
      if (live.lastSettledAt !== null && session.updatedAt <= live.lastSettledAt) return;
      if (live.awaitingTurnAt !== null && session.updatedAt < live.awaitingTurnAt) return;
      if (
        live.turnStartedAt === null &&
        live.awaitingTurnAt === null &&
        live.pendingStatus === null
      ) {
        return;
      }

      const now = yield* nowIso;
      const activeStageIndex = live.currentStageIndex;
      const activeDefinition = live.definition.stages[activeStageIndex];
      const activeState = live.stages[activeStageIndex];
      if (!activeDefinition || !activeState) return;

      if (session.status === "interrupted" || session.status === "stopped") {
        const mutated = yield* store
          .mutateRun(live.id, (current) => {
            if (current.status !== "running") return null;
            const next: OperationRun = {
              ...current,
              status: "paused",
              statusReason: "thread_stopped",
              pendingStatus: null,
              awaitingTurnAt: null,
              turnStartedAt: null,
              lastSettledAt: session.updatedAt,
              updatedAt: now,
            };
            return {
              run: next,
              events: [
                ...(current.pendingStatus
                  ? [
                      makeEvent("stage.delivery.discarded", "supervisor", now, {
                        payload: { reason: "thread_stopped", pendingStatus: current.pendingStatus },
                      }),
                    ]
                  : []),
                makeEvent("run.paused", "supervisor", now, {
                  payload: { reason: "thread_stopped", sessionStatus: session.status },
                }),
              ],
              result: next,
            };
          })
          .pipe(Effect.mapError(mapStoreError("handleSessionSet")));
        if (mutated) {
          yield* appendRunActivity(
            mutated.run,
            "operations.run.paused",
            "paused — thread stopped",
            now,
            { tone: "error", payload: { reason: "thread_stopped", sessionStatus: session.status } },
          );
        }
        return;
      }

      if (session.status === "error") {
        const mutated = yield* store
          .mutateRun(live.id, (current) => {
            if (current.status !== "running") return null;
            const next: OperationRun = {
              ...current,
              status: "paused",
              statusReason: "thread_crashed",
              pendingStatus: null,
              awaitingTurnAt: null,
              turnStartedAt: null,
              lastSettledAt: session.updatedAt,
              updatedAt: now,
            };
            return {
              run: next,
              events: [
                ...(current.pendingStatus
                  ? [
                      makeEvent("stage.delivery.discarded", "supervisor", now, {
                        payload: { reason: "thread_crashed", pendingStatus: current.pendingStatus },
                      }),
                    ]
                  : []),
                makeEvent("run.paused", "supervisor", now, {
                  payload: {
                    reason: "thread_crashed",
                    sessionStatus: session.status,
                    error: session.lastError,
                  },
                }),
              ],
              result: next,
            };
          })
          .pipe(Effect.mapError(mapStoreError("handleSessionSet")));
        if (mutated) {
          yield* appendRunActivity(
            mutated.run,
            "operations.run.paused",
            "paused — thread crashed",
            now,
            { tone: "error", payload: { reason: "thread_crashed", error: session.lastError } },
          );
        }
        return;
      }

      if (session.status !== "ready" && session.status !== "idle") return;

      // Normal turn settlement.
      type Settlement = {
        readonly run: OperationRun;
        readonly action:
          | "complete"
          | "gate"
          | "advance"
          | "blocked"
          | "failed"
          | "remind"
          | "pause_missing";
        readonly stageIndex: number;
        readonly deliverySummary?: string;
        readonly reason?: string;
      };

      const settlement = yield* store
        .mutateRun<Pick<Settlement, "action" | "stageIndex" | "deliverySummary" | "reason">>(
          live.id,
          (current) => {
            if (current.status !== "running") return null;
            const stageIndex = current.currentStageIndex;
            const stageState = current.stages[stageIndex];
            if (!stageState) return null;
            const pending = current.pendingStatus;
            const matchesPending = pending !== null && pending.stageId === stageState.stageId;

            if (matchesPending && pending.kind === "delivered") {
              const delivery = {
                id: uuid(),
                stageId: stageState.stageId,
                summary: pending.summary,
                evidence: [...pending.evidence],
                createdAt: now,
              };
              let next: OperationRun = updateStage(
                {
                  ...current,
                  pendingStatus: null,
                  awaitingTurnAt: null,
                  turnStartedAt: null,
                  lastSettledAt: session.updatedAt,
                  updatedAt: now,
                },
                stageIndex,
                {
                  status: "delivered",
                  deliveries: [...stageState.deliveries, delivery],
                  completedAt: now,
                  blockedReason: null,
                  failureReason: null,
                },
              );
              const events: OperationEventDraft[] = [
                makeEvent("stage.delivered", "agent", now, {
                  turnId: stageState.turnId ?? null,
                  payload: { stageId: stageState.stageId, delivery },
                }),
              ];
              const isLast = stageIndex >= current.stages.length - 1;
              if (isLast) {
                next = {
                  ...next,
                  status: "completed",
                  statusReason: null,
                  completedAt: now,
                };
                events.push(
                  makeEvent("run.completed", "supervisor", now, {
                    payload: { stageCount: current.stages.length },
                  }),
                );
                return {
                  run: next,
                  events,
                  result: {
                    action: "complete" as const,
                    stageIndex,
                    deliverySummary: pending.summary,
                  },
                };
              }
              const nextIndex = stageIndex + 1;
              const nextState = current.stages[nextIndex]!;
              const nextDefinition = current.definition.stages[nextIndex];
              if (nextState.gate) {
                next = {
                  ...next,
                  currentStageIndex: nextIndex,
                  status: "blocked",
                  statusReason: "stage_gate",
                  awaitingTurnAt: null,
                  turnStartedAt: null,
                };
                next = updateStage(next, nextIndex, {
                  status: "blocked",
                  blockedReason: "Gate enabled before stage start.",
                });
                events.push(
                  makeEvent("run.gate.blocked", "supervisor", now, {
                    payload: {
                      stageId: nextState.stageId,
                      previousStageId: stageState.stageId,
                      previousDeliverySummary: pending.summary,
                    },
                  }),
                );
                return {
                  run: next,
                  events,
                  result: {
                    action: "gate" as const,
                    stageIndex: nextIndex,
                    deliverySummary: pending.summary,
                  },
                };
              }
              next = {
                ...next,
                currentStageIndex: nextIndex,
                status: "running",
                statusReason: null,
                awaitingTurnAt: now,
                turnStartedAt: null,
                pendingStatus: null,
              };
              next = updateStage(next, nextIndex, {
                status: "active",
                startedAt: now,
                completedAt: null,
                blockedReason: null,
                failureReason: null,
                reminderCount: 0,
                turnId: null,
              });
              events.push(
                makeEvent("stage.started", "supervisor", now, {
                  payload: {
                    stageId: nextState.stageId,
                    stageIndex: nextIndex,
                    previousDeliverySummary: pending.summary,
                    nextStageTitle: nextDefinition?.title,
                  },
                }),
              );
              return {
                run: next,
                events,
                result: {
                  action: "advance" as const,
                  stageIndex: nextIndex,
                  deliverySummary: pending.summary,
                },
              };
            }

            if (matchesPending && pending.kind === "blocked") {
              const reason = pending.reason ?? pending.summary;
              let next: OperationRun = updateStage(
                {
                  ...current,
                  status: "blocked",
                  statusReason: "agent_blocked",
                  pendingStatus: null,
                  awaitingTurnAt: null,
                  turnStartedAt: null,
                  lastSettledAt: session.updatedAt,
                  updatedAt: now,
                },
                stageIndex,
                { status: "blocked", blockedReason: reason },
              );
              next = { ...next };
              return {
                run: next,
                events: [
                  makeEvent("stage.blocked", "agent", now, {
                    turnId: stageState.turnId ?? null,
                    payload: { stageId: stageState.stageId, reason },
                  }),
                ],
                result: { action: "blocked" as const, stageIndex, reason },
              };
            }

            if (matchesPending && pending.kind === "failed") {
              const reason = pending.reason ?? pending.summary;
              let next: OperationRun = updateStage(
                {
                  ...current,
                  status: "failed",
                  statusReason: "stage_failed",
                  pendingStatus: null,
                  awaitingTurnAt: null,
                  turnStartedAt: null,
                  lastSettledAt: session.updatedAt,
                  completedAt: now,
                  updatedAt: now,
                },
                stageIndex,
                { status: "failed", failureReason: reason, completedAt: now },
              );
              next = { ...next };
              return {
                run: next,
                events: [
                  makeEvent("stage.failed", "agent", now, {
                    turnId: stageState.turnId ?? null,
                    payload: { stageId: stageState.stageId, reason },
                  }),
                  makeEvent("run.failed", "supervisor", now, {
                    payload: { stageId: stageState.stageId, reason },
                  }),
                ],
                result: { action: "failed" as const, stageIndex, reason },
              };
            }

            if (stageState.reminderCount < 1) {
              const next: OperationRun = updateStage(
                {
                  ...current,
                  pendingStatus: null,
                  awaitingTurnAt: now,
                  turnStartedAt: null,
                  lastSettledAt: session.updatedAt,
                  updatedAt: now,
                },
                stageIndex,
                { reminderCount: stageState.reminderCount + 1, turnId: null },
              );
              return {
                run: next,
                events: [
                  makeEvent("stage.reminder.sent", "supervisor", now, {
                    turnId: stageState.turnId ?? null,
                    payload: {
                      stageId: stageState.stageId,
                      reminderCount: stageState.reminderCount + 1,
                    },
                  }),
                ],
                result: { action: "remind" as const, stageIndex },
              };
            }

            const next: OperationRun = {
              ...current,
              status: "paused",
              statusReason: "delivery_missing",
              pendingStatus: null,
              awaitingTurnAt: null,
              turnStartedAt: null,
              lastSettledAt: session.updatedAt,
              updatedAt: now,
            };
            return {
              run: next,
              events: [
                makeEvent("run.paused", "supervisor", now, {
                  payload: { reason: "delivery_missing", stageId: stageState.stageId },
                }),
              ],
              result: { action: "pause_missing" as const, stageIndex },
            };
          },
        )
        .pipe(
          Effect.map((mutated) =>
            mutated
              ? {
                  run: mutated.run,
                  ...mutated.result,
                }
              : null,
          ),
          Effect.mapError(mapStoreError("handleSessionSet")),
        );

      if (!settlement) return;
      const run = settlement.run;
      const stageNumber = settlement.stageIndex + 1;
      const stageCount = run.definition.stages.length;
      const currentStage = run.definition.stages[settlement.stageIndex];

      switch (settlement.action) {
        case "complete": {
          yield* appendRunActivity(run, "operations.run.completed", "completed", now, {
            payload: { stageCount },
          });
          yield* restoreRuntimeModeIfNeeded(run, now);
          return;
        }
        case "gate": {
          yield* appendRunActivity(
            run,
            "operations.run.blocked",
            `blocked before stage ${stageNumber}/${stageCount} — ${currentStage?.title ?? "stage"}`,
            now,
            { payload: { reason: "stage_gate", stageId: currentStage?.id } },
          );
          return;
        }
        case "advance": {
          yield* appendRunActivity(
            run,
            "operations.stage.started",
            `stage ${stageNumber}/${stageCount} started — ${currentStage?.title ?? "stage"}`,
            now,
            { payload: { stageId: currentStage?.id, stageIndex: settlement.stageIndex } },
          );
          const prompt = buildStageStartPrompt(run);
          const started = yield* requestTurn(run, prompt, now);
          if (!started) {
            yield* pauseForTurnFailure(run.id, "The operation turn could not be started.");
          }
          return;
        }
        case "blocked": {
          yield* appendRunActivity(
            run,
            "operations.run.blocked",
            `stage ${stageNumber}/${stageCount} blocked — ${settlement.reason ?? "needs attention"}`,
            now,
            { tone: "error", payload: { reason: "agent_blocked", stageId: currentStage?.id } },
          );
          return;
        }
        case "failed": {
          yield* appendRunActivity(
            run,
            "operations.run.failed",
            `stage ${stageNumber}/${stageCount} failed — ${settlement.reason ?? "stage failed"}`,
            now,
            { tone: "error", payload: { reason: "stage_failed", stageId: currentStage?.id } },
          );
          yield* restoreRuntimeModeIfNeeded(run, now);
          return;
        }
        case "remind": {
          yield* appendRunActivity(
            run,
            "operations.stage.reminder",
            `stage ${stageNumber}/${stageCount} turn ended without explicit status; correction requested`,
            now,
            { payload: { stageId: currentStage?.id } },
          );
          const prompt = buildMissingStatusPrompt(run);
          const started = yield* requestTurn(run, prompt, now);
          if (!started) {
            yield* pauseForTurnFailure(
              run.id,
              "The operation correction turn could not be started.",
            );
          }
          return;
        }
        case "pause_missing": {
          yield* appendRunActivity(
            run,
            "operations.run.paused",
            `paused — stage ${stageNumber}/${stageCount} ended without explicit status after reminder`,
            now,
            { tone: "error", payload: { reason: "delivery_missing", stageId: currentStage?.id } },
          );
          return;
        }
      }
    });

  const handleThreadInterrupt: OperationsService["Service"]["handleThreadInterrupt"] = (input) =>
    Effect.gen(function* () {
      const live = yield* store
        .findLiveRunByThread(input.threadId)
        .pipe(Effect.mapError(mapStoreError("handleThreadInterrupt")));
      if (!live || live.status !== "running") return;
      const now = yield* nowIso;
      const mutated = yield* store
        .mutateRun(live.id, (current) => {
          if (current.status !== "running") return null;
          // An operation-initiated interrupt (pause/abort) may land after the
          // user already resumed into a newer turn. Only an interrupt requested
          // during the current turn pauses it.
          if (current.awaitingTurnAt !== null && input.createdAt <= current.awaitingTurnAt) {
            return null;
          }
          const stage = current.stages[current.currentStageIndex];
          const next: OperationRun = {
            ...current,
            status: "paused",
            statusReason: "thread_interrupted",
            pendingStatus: null,
            awaitingTurnAt: null,
            turnStartedAt: null,
            updatedAt: now,
          };
          return {
            run: next,
            events: [
              ...(current.pendingStatus
                ? [
                    makeEvent("stage.delivery.discarded", "supervisor", now, {
                      payload: {
                        reason: "thread_interrupted",
                        pendingStatus: current.pendingStatus,
                      },
                    }),
                  ]
                : []),
              makeEvent("run.paused", "supervisor", now, {
                payload: {
                  reason: "thread_interrupted",
                  stageId: stage?.stageId ?? null,
                },
              }),
            ],
            result: next,
          };
        })
        .pipe(Effect.mapError(mapStoreError("handleThreadInterrupt")));
      if (!mutated) return;
      yield* appendRunActivity(
        mutated.run,
        "operations.run.paused",
        "paused — turn interrupted",
        now,
        {
          payload: {
            reason: "thread_interrupted",
            stageId: mutated.run.stages[mutated.run.currentStageIndex]?.stageId ?? null,
          },
        },
      );
    });

  return OperationsService.of({
    createPreset,
    updatePreset,
    deletePreset,
    duplicatePreset,
    startRun,
    pauseRun,
    resumeRun,
    abortRun,
    updateRun,
    snapshot,
    stream,
    handleSessionSet,
    handleThreadInterrupt,
    reconcileStartup,
  });
});

export const OperationsServiceLive = Layer.effect(OperationsService, make);
