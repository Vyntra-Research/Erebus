import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnId,
  type OperationRun,
  type OrchestrationSession,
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
import { OperationsService } from "../Services/OperationsService.ts";
import { OperationsToolController } from "../Services/OperationsToolController.ts";
import { OperationsServiceLive } from "./OperationsService.ts";
import { OperationsStoreLive } from "./OperationsStore.ts";
import { OperationsSupervisorLive } from "./OperationsSupervisor.ts";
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
    ServerConfig.layerTest(process.cwd(), { prefix: "erebus-operations-supervisor-test-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  ),
);
const storeLayer = OperationsStoreLive;
const serviceLayer = OperationsServiceLive.pipe(Layer.provide(storeLayer));
const toolLayer = OperationsToolControllerLive.pipe(Layer.provide(storeLayer));
const supervisorLayer = OperationsSupervisorLive.pipe(Layer.provide(serviceLayer));
const layer = it.layer(
  Layer.mergeAll(storeLayer, serviceLayer, toolLayer, supervisorLayer).pipe(
    Layer.provideMerge(baseDependencies),
  ),
);

const now = "2026-12-16T13:00:00.000Z";
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.6-sol",
  options: [{ id: "reasoningEffort", value: "high" }],
} as const;

const seedThread = (suffix: string) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make(`operations-supervisor-project-${suffix}`);
    const threadId = ThreadId.make(`operations-supervisor-thread-${suffix}`);
    const engine = yield* OrchestrationEngineService;
    yield* engine.dispatch({
      type: "project.create",
      commandId: CommandId.make(`create-supervisor-project-${suffix}`),
      projectId,
      title: "Operations supervisor project",
      workspaceRoot: `C:\\workspace\\operations-supervisor-${suffix}`,
      defaultModelSelection: modelSelection,
      createdAt: now,
    });
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create-supervisor-thread-${suffix}`),
      threadId,
      projectId,
      title: "Operations supervisor thread",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "main",
      worktreePath: `C:\\workspace\\operations-supervisor-${suffix}`,
      createdAt: now,
    });
    const projections = yield* ProjectionSnapshotQuery;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (Option.isSome(yield* projections.getThreadDetailById(threadId))) break;
      yield* Effect.yieldNow;
    }
    return {
      projectId,
      threadId,
      cwd: `C:\\workspace\\operations-supervisor-${suffix}`,
    } as const;
  });

const setSession = (threadId: ThreadId, session: OrchestrationSession, suffix: string) =>
  Effect.gen(function* () {
    const engine = yield* OrchestrationEngineService;
    yield* engine.dispatch({
      type: "thread.session.set",
      commandId: CommandId.make(`operations-supervisor-session-${suffix}`),
      threadId,
      session,
      createdAt: session.updatedAt,
    });
  });

const awaitRun = (
  service: OperationsService["Service"],
  threadId: ThreadId,
  predicate: (run: OperationRun) => boolean,
) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const snapshot = yield* service.snapshot();
      const run = snapshot.runs.find((candidate) => candidate.threadId === threadId);
      if (run && predicate(run)) return run;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Operation run did not reach the expected state: ${threadId}`);
  });

const decodeUnknownJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const parseResponse = (value: { readonly contentItems: ReadonlyArray<unknown> }) => {
  const first = value.contentItems[0] as { readonly text: string };
  return decodeUnknownJson(first.text) as Record<string, unknown>;
};

layer("OperationsSupervisor", (it) => {
  it.effect("settles turns from the orchestration event stream and advances the run", () =>
    Effect.gen(function* () {
      const context = yield* seedThread("stream");
      const service = yield* OperationsService;
      const controller = yield* OperationsToolController;
      const preset = yield* service.createPreset({
        draft: {
          name: "Streamed operation",
          description: "",
          objective: "Prove the supervisor settles sessions.",
          heuristics: "",
          strategy: "",
          resources: { runtimeMode: "full-access", allowedSurfaces: ["web"], notes: "" },
          stages: [
            {
              id: "stream-stage-1",
              title: "First",
              goal: "Deliver the first stage.",
              instructions: "Do the first stage.",
              heuristics: "",
              exitCriteria: [],
              blockBeforeStart: false,
            },
            {
              id: "stream-stage-2",
              title: "Second",
              goal: "Deliver the second stage.",
              instructions: "Do the second stage.",
              heuristics: "",
              exitCriteria: [],
              blockBeforeStart: true,
            },
          ],
        },
      });
      const started = yield* service.startRun({
        threadId: context.threadId,
        presetId: preset.id,
      });

      yield* setSession(
        context.threadId,
        {
          threadId: context.threadId,
          status: "running",
          providerName: "codex",
          runtimeMode: "full-access",
          activeTurnId: TurnId.make("supervisor-turn-1"),
          lastError: null,
          updatedAt: "2026-12-16T13:01:00.000Z",
        },
        "running-1",
      );
      yield* awaitRun(service, context.threadId, (run) => run.turnStartedAt !== null);

      const delivered = yield* controller.handle(context, {
        namespace: "operations",
        tool: "deliver",
        arguments: {
          stageId: "stream-stage-1",
          summary: "First stage delivered through the tool.",
          evidence: ["artifact.txt"],
        },
        callId: "supervisor-deliver",
        threadId: context.threadId,
        turnId: "supervisor-turn-1",
      });
      assert.isTrue(delivered.success);
      assert.isTrue(parseResponse(delivered).accepted);

      yield* setSession(
        context.threadId,
        {
          threadId: context.threadId,
          status: "ready",
          providerName: "codex",
          runtimeMode: "full-access",
          activeTurnId: null,
          lastError: null,
          updatedAt: "2026-12-16T13:02:00.000Z",
        },
        "ready-1",
      );

      const blocked = yield* awaitRun(
        service,
        context.threadId,
        (run) => run.status === "blocked" && run.statusReason === "stage_gate",
      );
      assert.strictEqual(blocked.currentStageIndex, 1);
      assert.strictEqual(blocked.stages[0]?.status, "delivered");
      assert.strictEqual(blocked.stages[1]?.gate, true);
      assert.strictEqual(blocked.id, started.id);

      yield* service.abortRun({ runId: started.id });
    }),
  );
});
