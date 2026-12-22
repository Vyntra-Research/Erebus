import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  OperationsError,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnId,
  type OperationRun,
  type OrchestrationSession,
  type PipelinePresetDraft,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { OrchestrationLayerLive } from "../../orchestration/runtimeLayer.ts";
import { SqlitePersistenceMemory } from "../../persistence/Layers/Sqlite.ts";
import { RepositoryIdentityResolver } from "../../project/RepositoryIdentityResolver.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { OperationsPolicyGate } from "../Services/OperationsPolicyGate.ts";
import { OperationsService } from "../Services/OperationsService.ts";
import { OperationsToolController } from "../Services/OperationsToolController.ts";
import { OperationsPolicyGateLive } from "./OperationsPolicyGate.ts";
import { OperationsServiceLive } from "./OperationsService.ts";
import { OperationsStoreLive } from "./OperationsStore.ts";
import { OperationsToolControllerLive } from "./OperationsToolController.ts";

const persistence = SqlitePersistenceMemory.pipe(Layer.provideMerge(NodeServices.layer));
const baseDependencies = Layer.mergeAll(
  OrchestrationLayerLive,
  ServerSettingsService.layerTest(),
).pipe(
  Layer.provideMerge(persistence),
  Layer.provideMerge(
    Layer.succeed(
      RepositoryIdentityResolver,
      RepositoryIdentityResolver.of({ resolve: () => Effect.succeed(null) }),
    ),
  ),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "erebus-operations-test-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  ),
);
const storeLayer = OperationsStoreLive;
const operationsRuntime = Layer.mergeAll(
  storeLayer,
  OperationsServiceLive.pipe(Layer.provide(storeLayer)),
  OperationsToolControllerLive.pipe(Layer.provide(storeLayer)),
  OperationsPolicyGateLive.pipe(Layer.provide(storeLayer)),
).pipe(Layer.provideMerge(baseDependencies));
const layer = it.layer(operationsRuntime);

const now = "2026-12-16T12:00:00.000Z";
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.6-sol",
  options: [{ id: "reasoningEffort", value: "high" }],
} as const;
const decodeUnknownJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const isOperationsError = Schema.is(OperationsError);

const parseResponse = (value: { readonly contentItems: ReadonlyArray<unknown> }) => {
  const first = value.contentItems[0] as { readonly text: string };
  return decodeUnknownJson(first.text) as Record<string, unknown>;
};

const awaitThread = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const projections = yield* ProjectionSnapshotQuery;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const thread = Option.getOrUndefined(yield* projections.getThreadDetailById(threadId));
      if (thread) return thread;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Thread projection did not appear: ${threadId}`);
  });

const awaitMessage = (threadId: ThreadId, pattern: RegExp) =>
  Effect.gen(function* () {
    const projections = yield* ProjectionSnapshotQuery;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const thread = Option.getOrUndefined(yield* projections.getThreadDetailById(threadId));
      const message = thread?.messages.find((entry) => pattern.test(entry.text));
      if (message) return message;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Matching message did not appear on thread: ${threadId}`);
  });

const awaitActivity = (threadId: ThreadId, kind: string) =>
  Effect.gen(function* () {
    const projections = yield* ProjectionSnapshotQuery;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const thread = Option.getOrUndefined(yield* projections.getThreadDetailById(threadId));
      const activity = thread?.activities.find((entry) => entry.kind === kind);
      if (activity) return activity;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Activity ${kind} did not appear on thread: ${threadId}`);
  });

const awaitThreadRuntimeMode = (threadId: ThreadId, runtimeMode: "full-access" | "read-only") =>
  Effect.gen(function* () {
    const projections = yield* ProjectionSnapshotQuery;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const thread = Option.getOrUndefined(yield* projections.getThreadShellById(threadId));
      if (thread?.runtimeMode === runtimeMode) return;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Thread runtime mode did not become ${runtimeMode}: ${threadId}`);
  });

const seedThread = (suffix: string) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make(`operations-project-${suffix}`);
    const threadId = ThreadId.make(`operations-thread-${suffix}`);
    const engine = yield* OrchestrationEngineService;
    yield* engine.dispatch({
      type: "project.create",
      commandId: CommandId.make(`create-operations-project-${suffix}`),
      projectId,
      title: "Operations project",
      workspaceRoot: `C:\\workspace\\operations-${suffix}`,
      defaultModelSelection: modelSelection,
      createdAt: now,
    });
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create-operations-thread-${suffix}`),
      threadId,
      projectId,
      title: "Operations thread",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "main",
      worktreePath: `C:\\workspace\\operations-${suffix}`,
      createdAt: now,
    });
    yield* awaitThread(threadId);
    return {
      projectId,
      threadId,
      cwd: `C:\\workspace\\operations-${suffix}`,
    } as const;
  });

const draft = (overrides: Partial<PipelinePresetDraft> = {}): PipelinePresetDraft => ({
  name: "Recon pipeline",
  description: "Maps the surface before probing.",
  objective: "Deliver an evidence-backed surface map.",
  heuristics: "Prefer observed evidence.",
  strategy: "Recon first, then probe.",
  resources: {
    runtimeMode: "read-only",
    allowedSurfaces: ["web", "swarm"],
    notes: "Only the assigned target.",
  },
  stages: [
    {
      id: "stage-recon",
      title: "Recon",
      goal: "Map the target surface.",
      instructions: "Enumerate the surface and record exact evidence.",
      heuristics: "Read-only observation.",
      exitCriteria: ["Exact surface map"],
      blockBeforeStart: false,
    },
    {
      id: "stage-probe",
      title: "Probe",
      goal: "Validate one candidate with evidence.",
      instructions: "Probe the strongest candidate and capture evidence.",
      heuristics: "Smallest decisive probe.",
      exitCriteria: ["Raw request/response evidence"],
      blockBeforeStart: true,
    },
  ],
  ...overrides,
});

const session = (input: {
  readonly threadId: ThreadId;
  readonly status: OrchestrationSession["status"];
  readonly activeTurnId?: string;
  readonly updatedAt: string;
  readonly runtimeMode?: OrchestrationSession["runtimeMode"];
  readonly lastError?: string | null;
}): OrchestrationSession => ({
  threadId: input.threadId,
  status: input.status,
  providerName: "codex",
  runtimeMode: input.runtimeMode ?? "full-access",
  activeTurnId: input.activeTurnId ? TurnId.make(input.activeTurnId) : null,
  lastError: input.lastError ?? null,
  updatedAt: input.updatedAt,
});

const deliver = (
  controller: OperationsToolController["Service"],
  context: {
    readonly projectId: ProjectId | null;
    readonly threadId: ThreadId;
    readonly cwd: string;
  },
  stageId: string,
  summary = "Delivered exact evidence for the stage.",
  evidence: ReadonlyArray<string> = ["artifact.txt"],
) =>
  controller.handle(context, {
    namespace: "operations",
    tool: "deliver",
    arguments: { stageId, summary, evidence },
    callId: `deliver-${stageId}`,
    threadId: context.threadId,
    turnId: "test-turn",
  });

const latestRunForThread = (runs: ReadonlyArray<OperationRun>, threadId: ThreadId) =>
  runs.find((run) => run.threadId === threadId) ?? null;

layer("OperationsService", (it) => {
  it.effect("creates, updates, duplicates, and deletes presets", () =>
    Effect.gen(function* () {
      const service = yield* OperationsService;
      const created = yield* service.createPreset({
        draft: draft({ name: "CRUD preset", description: "First description" }),
      });
      assert.strictEqual(created.slug, "crud-preset");

      const updated = yield* service.updatePreset({
        id: created.id,
        draft: draft({
          name: "CRUD preset renamed",
          description: "Second description",
          objective: "Updated objective.",
        }),
      });
      assert.strictEqual(updated.id, created.id);
      assert.strictEqual(updated.slug, "crud-preset");
      assert.strictEqual(updated.name, "CRUD preset renamed");
      assert.strictEqual(updated.objective, "Updated objective.");

      const copy = yield* service.duplicatePreset({ id: created.id });
      assert.notStrictEqual(copy.id, created.id);
      assert.strictEqual(copy.name, "CRUD preset renamed (copy)");
      assert.strictEqual(copy.slug, "crud-preset-renamed-copy");

      const removed = yield* service.deletePreset({ id: copy.id });
      assert.isTrue(removed.deleted);
      const missing = yield* service.deletePreset({ id: copy.id });
      assert.isFalse(missing.deleted);

      const snapshot = yield* service.snapshot();
      assert.isTrue(snapshot.presets.some((preset) => preset.id === created.id));
      assert.isFalse(snapshot.presets.some((preset) => preset.id === copy.id));
    }),
  );

  it.effect("advances only on explicit delivery, gates the next stage, and completes", () =>
    Effect.gen(function* () {
      const context = yield* seedThread("lifecycle");
      const service = yield* OperationsService;
      const controller = yield* OperationsToolController;
      const preset = yield* service.createPreset({ draft: draft() });

      const started = yield* service.startRun({
        threadId: context.threadId,
        presetId: preset.id,
        brief: "Only example.com is in scope.",
      });
      assert.strictEqual(started.status, "running");
      assert.strictEqual(started.currentStageIndex, 0);
      assert.strictEqual(started.stages[0]?.status, "active");
      assert.match(started.presetDigest, /^[a-f0-9]{64}$/);

      yield* awaitMessage(context.threadId, /<erebus_operation_stage[\s\S]*stage="1\/2"/);
      yield* awaitActivity(context.threadId, "operations.stage.started");
      yield* awaitThreadRuntimeMode(context.threadId, "read-only");

      const instructions = yield* controller.instructions(context);
      assert.match(instructions, /erebus_operations_contract/);
      assert.match(instructions, /Map the target surface/);
      assert.match(instructions, /Only example.com is in scope/);

      yield* service.handleSessionSet({
        threadId: context.threadId,
        session: session({
          threadId: context.threadId,
          status: "running",
          activeTurnId: "turn-1",
          updatedAt: "2026-12-16T12:01:00.000Z",
          runtimeMode: "read-only",
        }),
      });
      let snapshot = yield* service.snapshot();
      let run = latestRunForThread(snapshot.runs, context.threadId);
      assert.strictEqual(run?.turnStartedAt, "2026-12-16T12:01:00.000Z");
      assert.strictEqual(run?.stages[0]?.turnId, "turn-1");

      const wrongStage = yield* deliver(controller, context, "stage-probe");
      assert.isFalse(wrongStage.success);

      const delivered = yield* deliver(controller, context, "stage-recon");
      assert.isTrue(delivered.success);
      const deliveredPayload = parseResponse(delivered);
      assert.isTrue(deliveredPayload.accepted);
      assert.strictEqual(deliveredPayload.kind, "delivered");

      const duplicate = yield* deliver(controller, context, "stage-recon");
      assert.isFalse(duplicate.success);

      snapshot = yield* service.snapshot();
      run = latestRunForThread(snapshot.runs, context.threadId);
      assert.strictEqual(run?.pendingStatus?.kind, "delivered");
      assert.strictEqual(run?.currentStageIndex, 0);

      yield* service.handleSessionSet({
        threadId: context.threadId,
        session: session({
          threadId: context.threadId,
          status: "ready",
          updatedAt: "2026-12-16T12:02:00.000Z",
        }),
      });

      snapshot = yield* service.snapshot();
      run = latestRunForThread(snapshot.runs, context.threadId);
      assert.strictEqual(run?.status, "blocked");
      assert.strictEqual(run?.statusReason, "stage_gate");
      assert.strictEqual(run?.currentStageIndex, 1);
      assert.strictEqual(run?.stages[0]?.status, "delivered");
      assert.strictEqual(run?.stages[0]?.deliveries.length, 1);
      assert.strictEqual(run?.stages[1]?.status, "blocked");
      yield* awaitActivity(context.threadId, "operations.run.blocked");

      const resumed = yield* service.resumeRun({ runId: run!.id });
      assert.strictEqual(resumed.status, "running");
      assert.strictEqual(resumed.currentStageIndex, 1);
      assert.strictEqual(resumed.stages[1]?.status, "active");
      yield* awaitMessage(context.threadId, /<erebus_operation_stage[\s\S]*stage="2\/2"/);

      yield* service.handleSessionSet({
        threadId: context.threadId,
        session: session({
          threadId: context.threadId,
          status: "running",
          activeTurnId: "turn-2",
          updatedAt: "2026-12-16T12:03:00.000Z",
          runtimeMode: "read-only",
        }),
      });
      const finalDelivery = yield* deliver(
        controller,
        context,
        "stage-probe",
        "Validated candidate with raw exchange.",
        ["evidence/response.har", "evidence/request.txt"],
      );
      assert.isTrue(finalDelivery.success);

      yield* service.handleSessionSet({
        threadId: context.threadId,
        session: session({
          threadId: context.threadId,
          status: "ready",
          updatedAt: "2026-12-16T12:04:00.000Z",
        }),
      });

      snapshot = yield* service.snapshot();
      run = latestRunForThread(snapshot.runs, context.threadId);
      assert.strictEqual(run?.status, "completed");
      assert.strictEqual(run?.statusReason, null);
      assert.strictEqual(run?.stages[1]?.status, "delivered");
      assert.strictEqual(run?.stages[1]?.deliveries[0]?.evidence.length, 2);
      assert.isString(run?.completedAt);
      yield* awaitActivity(context.threadId, "operations.run.completed");
      yield* awaitThreadRuntimeMode(context.threadId, "full-access");

      const noActiveInstructions = yield* controller.instructions(context);
      assert.strictEqual(noActiveInstructions, "");

      const status = yield* controller.handle(context, {
        namespace: "operations",
        tool: "status",
        arguments: {},
        callId: "status-after-complete",
        threadId: context.threadId,
        turnId: "test-turn",
      });
      assert.isTrue(status.success);
      assert.strictEqual(parseResponse(status).active, false);
    }),
  );

  it.effect(
    "reminds once for a missing status, pauses on stop/crash, and rejects deliveries while paused",
    () =>
      Effect.gen(function* () {
        const context = yield* seedThread("pause");
        const service = yield* OperationsService;
        const controller = yield* OperationsToolController;
        const preset = yield* service.createPreset({
          draft: draft({
            name: "Single stage",
            stages: [
              {
                id: "stage-one",
                title: "Survey",
                goal: "Survey the target.",
                instructions: "Collect the survey evidence.",
                heuristics: "",
                exitCriteria: ["Survey notes"],
                blockBeforeStart: false,
              },
            ],
          }),
        });
        yield* service.startRun({
          threadId: context.threadId,
          presetId: preset.id,
        });

        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "running",
            activeTurnId: "turn-1",
            updatedAt: "2026-12-16T12:10:00.000Z",
            runtimeMode: "read-only",
          }),
        });
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "ready",
            updatedAt: "2026-12-16T12:11:00.000Z",
          }),
        });

        let snapshot = yield* service.snapshot();
        let run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "running");
        assert.strictEqual(run?.stages[0]?.reminderCount, 1);
        yield* awaitMessage(context.threadId, /<erebus_operation_status_required/);
        yield* awaitActivity(context.threadId, "operations.stage.reminder");

        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "running",
            activeTurnId: "turn-2",
            updatedAt: "2026-12-16T12:12:00.000Z",
            runtimeMode: "read-only",
          }),
        });
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "ready",
            updatedAt: "2026-12-16T12:13:00.000Z",
          }),
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "paused");
        assert.strictEqual(run?.statusReason, "delivery_missing");

        const rejected = yield* deliver(controller, context, "stage-one");
        assert.isFalse(rejected.success);

        const resumed = yield* service.resumeRun({ runId: run!.id });
        assert.strictEqual(resumed.status, "running");
        assert.strictEqual(resumed.stages[0]?.reminderCount, 0);
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "running",
            activeTurnId: "turn-3",
            updatedAt: "2026-12-16T12:14:00.000Z",
            runtimeMode: "read-only",
          }),
        });
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "interrupted",
            updatedAt: "2026-12-16T12:15:00.000Z",
          }),
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "paused");
        assert.strictEqual(run?.statusReason, "thread_stopped");

        yield* service.resumeRun({ runId: run!.id });
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "running",
            activeTurnId: "turn-4",
            updatedAt: "2026-12-16T12:16:00.000Z",
            runtimeMode: "read-only",
          }),
        });
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "error",
            updatedAt: "2026-12-16T12:17:00.000Z",
            lastError: "provider crashed",
          }),
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "paused");
        assert.strictEqual(run?.statusReason, "thread_crashed");

        const aborted = yield* service.abortRun({ runId: run!.id });
        assert.strictEqual(aborted.status, "aborted");
      }),
  );

  it.effect(
    "pauses on a manual turn interrupt without a reminder and ignores stale operation interrupts",
    () =>
      Effect.gen(function* () {
        const context = yield* seedThread("interrupt");
        const service = yield* OperationsService;
        const controller = yield* OperationsToolController;
        const preset = yield* service.createPreset({
          draft: draft({
            name: "Interruptible operation",
            stages: [
              {
                id: "stage-one",
                title: "Survey",
                goal: "Survey the target.",
                instructions: "Collect the survey evidence.",
                heuristics: "",
                exitCriteria: ["Survey notes"],
                blockBeforeStart: false,
              },
            ],
          }),
        });
        yield* service.startRun({
          threadId: context.threadId,
          presetId: preset.id,
        });
        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "running",
            activeTurnId: "turn-1",
            updatedAt: "2026-12-16T12:20:00.000Z",
            runtimeMode: "full-access",
          }),
        });
        const delivered = yield* deliver(controller, context, "stage-one");
        assert.isTrue(delivered.success);

        const interruptAt = "2099-01-01T00:00:00.000Z";
        yield* service.handleThreadInterrupt({
          threadId: context.threadId,
          createdAt: interruptAt,
        });
        let snapshot = yield* service.snapshot();
        let run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "paused");
        assert.strictEqual(run?.statusReason, "thread_interrupted");
        assert.strictEqual(run?.pendingStatus, null);

        yield* service.handleSessionSet({
          threadId: context.threadId,
          session: session({
            threadId: context.threadId,
            status: "ready",
            updatedAt: "2026-12-16T12:21:00.000Z",
          }),
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "paused");
        assert.strictEqual(run?.statusReason, "thread_interrupted");
        const thread = yield* awaitThread(context.threadId);
        assert.isFalse(
          thread.messages.some((message) =>
            message.text.includes("<erebus_operation_status_required"),
          ),
        );

        const resumed = yield* service.resumeRun({ runId: run!.id });
        assert.strictEqual(resumed.status, "running");
        yield* service.handleThreadInterrupt({
          threadId: context.threadId,
          createdAt: "1970-01-01T00:00:00.000Z",
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "running");

        yield* service.pauseRun({ runId: run!.id });
        yield* service.handleThreadInterrupt({
          threadId: context.threadId,
          createdAt: "2099-01-01T00:00:00.000Z",
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "paused");
        assert.strictEqual(run?.statusReason, "user");

        const aborted = yield* service.abortRun({ runId: run!.id });
        assert.strictEqual(aborted.status, "aborted");
        yield* service.handleThreadInterrupt({
          threadId: context.threadId,
          createdAt: "2099-01-01T00:00:00.000Z",
        });
        snapshot = yield* service.snapshot();
        run = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(run?.status, "aborted");
      }),
  );

  it.effect(
    "keeps one live run per thread, edits pending stages, enforces policy, and reconciles startup",
    () =>
      Effect.gen(function* () {
        const context = yield* seedThread("edit");
        const service = yield* OperationsService;
        const gate = yield* OperationsPolicyGate;
        const preset = yield* service.createPreset({ draft: draft() });

        const started = yield* service.startRun({
          threadId: context.threadId,
          presetId: preset.slug,
        });

        const second = yield* Effect.flip(
          service.startRun({ threadId: context.threadId, presetId: preset.id }),
        );
        assert.isTrue(isOperationsError(second));
        assert.strictEqual(second.code, "run-active");

        const denied = yield* gate.check(context.threadId, "coagents");
        assert.isString(denied);
        const allowed = yield* gate.check(context.threadId, "web");
        assert.isNull(allowed);

        const updated = yield* service.updateRun({
          runId: started.id,
          gates: [{ stageId: "stage-probe", gate: false }],
          editStage: {
            stageId: "stage-probe",
            title: "Probe revised",
            goal: "Validate the revised candidate.",
            instructions: "Use the revised probe instructions.",
            heuristics: "",
            exitCriteria: ["Revised evidence"],
          },
          operatorNote: "Focus on the login flow.",
        });
        assert.strictEqual(updated.revision, 2);
        assert.strictEqual(updated.stages[1]?.gate, false);
        assert.strictEqual(updated.definition.stages[1]?.title, "Probe revised");
        assert.strictEqual(updated.operatorNote, "Focus on the login flow.");

        const locked = yield* Effect.flip(
          service.updateRun({
            runId: started.id,
            editStage: {
              stageId: "stage-recon",
              title: "Changed active stage",
              goal: "x",
              instructions: "x",
              heuristics: "",
              exitCriteria: [],
            },
          }),
        );
        assert.isTrue(isOperationsError(locked));
        assert.strictEqual(locked.code, "invalid-state");

        yield* service.reconcileStartup();
        const snapshot = yield* service.snapshot();
        const reconciled = latestRunForThread(snapshot.runs, context.threadId);
        assert.strictEqual(reconciled?.status, "paused");
        assert.strictEqual(reconciled?.statusReason, "server_restart");

        const afterPauseDenied = yield* gate.check(context.threadId, "coagents");
        assert.isString(afterPauseDenied);

        const aborted = yield* service.abortRun({ runId: started.id });
        assert.strictEqual(aborted.status, "aborted");
        const afterAbort = yield* gate.check(context.threadId, "coagents");
        assert.isNull(afterAbort);
      }),
  );
});
