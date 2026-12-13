import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  IsoDateTime,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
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
import { CoagentRegistryLive } from "../../coagents/Layers/CoagentRegistry.ts";
import { CoagentToolControllerLive } from "../../coagents/Layers/CoagentToolController.ts";
import { CoagentToolController } from "../../coagents/Services/CoagentToolController.ts";
import { SwarmToolController } from "../Services/SwarmToolController.ts";
import { SwarmToolControllerLive } from "./SwarmToolController.ts";

const persistence = SqlitePersistenceMemory.pipe(Layer.provideMerge(NodeServices.layer));
const dependencies = Layer.mergeAll(
  CoagentRegistryLive,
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
    ServerConfig.layerTest(process.cwd(), { prefix: "erebus-swarm-controller-test-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  ),
);
const controllers = CoagentToolControllerLive.pipe(Layer.provideMerge(SwarmToolControllerLive));
const layer = it.layer(controllers.pipe(Layer.provideMerge(dependencies)));

const now = IsoDateTime.make("2026-12-06T12:00:00.000Z");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.6-sol",
  options: [{ id: "reasoningEffort", value: "high" }],
} as const;
const decodeUnknownJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const parseResponse = (value: { readonly contentItems: ReadonlyArray<unknown> }) => {
  const first = value.contentItems[0] as { readonly text: string };
  return decodeUnknownJson(first.text) as Record<string, unknown>;
};

const call = (
  controller: SwarmToolController["Service"],
  context: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId | null;
    readonly cwd: string;
  },
  tool: string,
  args: unknown,
) =>
  controller.handle(context, {
    namespace: "swarm",
    tool,
    arguments: args,
    callId: `call-${tool}`,
    threadId: context.threadId,
    turnId: "test-turn",
  });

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
    for (let attempt = 0; attempt < 80; attempt += 1) {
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
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const thread = Option.getOrUndefined(yield* projections.getThreadDetailById(threadId));
      const activity = thread?.activities.find((entry) => entry.kind === kind);
      if (activity) return activity;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Activity ${kind} did not appear on thread: ${threadId}`);
  });

const markParentRunning = (threadId: ThreadId, turnId: string) =>
  Effect.gen(function* () {
    const engine = yield* OrchestrationEngineService;
    const projections = yield* ProjectionSnapshotQuery;
    yield* engine.dispatch({
      type: "thread.session.set",
      commandId: CommandId.make(`cmd-swarm-running-${turnId}`),
      threadId,
      session: {
        threadId,
        status: "running",
        providerName: "codex",
        runtimeMode: "full-access",
        activeTurnId: TurnId.make(turnId),
        lastError: null,
        updatedAt: "2026-12-06T12:00:01.000Z",
      },
      createdAt: "2026-12-06T12:00:01.000Z",
    });
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const thread = Option.getOrUndefined(yield* projections.getThreadShellById(threadId));
      if (thread?.session?.status === "running") return;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`Parent session did not become running: ${threadId}`);
  });

const seedParent = (suffix: string) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make(`swarm-project-${suffix}`);
    const parentThreadId = ThreadId.make(`swarm-parent-${suffix}`);
    const engine = yield* OrchestrationEngineService;
    yield* engine.dispatch({
      type: "project.create",
      commandId: CommandId.make(`create-swarm-project-${suffix}`),
      projectId,
      title: "Swarm project",
      workspaceRoot: `C:\\workspace\\swarm-${suffix}`,
      defaultModelSelection: modelSelection,
      createdAt: now,
    });
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create-swarm-parent-${suffix}`),
      threadId: parentThreadId,
      projectId,
      title: "Swarm parent",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "main",
      worktreePath: `C:\\workspace\\swarm-${suffix}`,
      createdAt: now,
    });
    yield* awaitThread(parentThreadId);
    return {
      projectId,
      parentThreadId,
      threadId: parentThreadId,
      cwd: `C:\\workspace\\swarm-${suffix}`,
    } as const;
  });

const seedStandaloneParent = (suffix: string) =>
  Effect.gen(function* () {
    const parentThreadId = ThreadId.make(`swarm-standalone-parent-${suffix}`);
    const engine = yield* OrchestrationEngineService;
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create-swarm-standalone-parent-${suffix}`),
      threadId: parentThreadId,
      projectId: null,
      title: "Swarm standalone parent",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdAt: now,
    });
    yield* awaitThread(parentThreadId);
    return {
      projectId: null,
      parentThreadId,
      threadId: parentThreadId,
      cwd: process.cwd(),
    } as const;
  });

layer("SwarmToolController", (it) => {
  it.effect("launches read-only explorers, assigns tasks atomically, and collects deliveries", () =>
    Effect.gen(function* () {
      const context = yield* seedParent("lifecycle");
      const controller = yield* SwarmToolController;

      const started = yield* call(controller, context, "start", {
        instruction: "Map the assigned read-only surface and return exact evidence.",
        tasks: [
          { title: "Task A", description: "Inspect surface A without mutating anything." },
          { title: "Task B", description: "Inspect surface B without mutating anything." },
          { title: "Task C", description: "Inspect surface C without mutating anything." },
        ],
        size: 2,
      });
      assert.isTrue(started.success);
      const startedPayload = parseResponse(started);
      const batch = startedPayload.batch as {
        readonly batchId: string;
        readonly agents: ReadonlyArray<{ readonly agentId: string; readonly taskTitle: string }>;
      };
      assert.strictEqual(batch.agents.length, 2);
      const assignedTitles = batch.agents.map((agent) => agent.taskTitle);
      assert.strictEqual(new Set(assignedTitles).size, 2);
      for (const title of assignedTitles) assert.match(title, /^Task [ABC]$/);

      for (const agent of batch.agents) {
        const child = yield* awaitThread(ThreadId.make(agent.agentId));
        assert.strictEqual(child.runtimeMode, "read-only");
        assert.match(child.title, /^Swarm · /);
      }

      const firstAgent = batch.agents[0]!;
      const coagentController = yield* CoagentToolController;
      assert(coagentController);
      const delivered = yield* coagentController.handle(
        {
          projectId: context.projectId,
          threadId: ThreadId.make(firstAgent.agentId),
          cwd: context.cwd,
        },
        {
          namespace: "swarm",
          tool: "deliver",
          arguments: {
            status: "completed",
            summary: "Found one bounded observation with exact evidence.",
            evidence: "GET /example returned 200.",
          },
          callId: "call-deliver-through-control",
          threadId: ThreadId.make(firstAgent.agentId),
          turnId: "test-turn",
        },
      );
      assert.isTrue(delivered.success);
      assert.strictEqual(parseResponse(delivered).status, "delivered");
      assert.isString(parseResponse(delivered).nextTask);

      yield* awaitActivity(context.parentThreadId, "swarm.batch.started");
      yield* awaitActivity(context.parentThreadId, "swarm.agent.delivered");
      yield* awaitMessage(context.parentThreadId, /<erebus_swarm_signal /);

      const collected = yield* call(controller, context, "collect", {
        batchId: batch.batchId,
      });
      assert.isTrue(collected.success);
      const results = parseResponse(collected).results as ReadonlyArray<{
        readonly status: string;
        readonly summary: string;
        readonly taskTitle: string;
      }>;
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0]?.status, "completed");
      assert.strictEqual(results[0]?.taskTitle, firstAgent.taskTitle);

      const secondCollect = yield* call(controller, context, "collect", {
        batchId: batch.batchId,
      });
      assert.deepEqual(parseResponse(secondCollect).results, []);

      yield* awaitActivity(context.parentThreadId, "swarm.agent.collected");
      const status = yield* call(controller, context, "status", { batchId: batch.batchId });
      const statusBatch = (
        parseResponse(status).batches as ReadonlyArray<{
          readonly pendingDeliveries: number;
          readonly agents: ReadonlyArray<{
            readonly agentId: string;
            readonly collected: boolean;
          }>;
        }>
      )[0]!;
      assert.strictEqual(statusBatch.pendingDeliveries, 0);
      assert.strictEqual(
        statusBatch.agents.find((agent) => agent.agentId === firstAgent.agentId)?.collected,
        true,
      );

      const secondAgent = batch.agents[1]!;
      const interrupted = yield* call(controller, context, "interrupt", {
        agentId: secondAgent.agentId,
      });
      assert.isTrue(interrupted.success);
      const released = yield* call(controller, context, "release", {
        agentId: secondAgent.agentId,
      });
      assert.isTrue(released.success);
    }),
  );

  it.effect("signals a running coordinator without waiting for its turn to end", () =>
    Effect.gen(function* () {
      const context = yield* seedParent("running-signal");
      const controller = yield* SwarmToolController;
      const started = yield* call(controller, context, "start", {
        instruction: "Return one bounded result.",
        tasks: [{ title: "Signaled task", description: "Inspect one surface." }],
        size: 1,
      });
      assert.isTrue(started.success);
      const agent = (
        parseResponse(started).batch as {
          readonly agents: ReadonlyArray<{ readonly agentId: string }>;
        }
      ).agents[0]!;

      yield* markParentRunning(context.parentThreadId, "turn-running-signal");
      const delivered = yield* call(
        controller,
        { projectId: context.projectId, threadId: ThreadId.make(agent.agentId), cwd: context.cwd },
        "deliver",
        { status: "completed", summary: "Bounded result while the parent runs." },
      );
      assert.isTrue(delivered.success);
      const signal = yield* awaitMessage(context.parentThreadId, /<erebus_swarm_signal /);
      assert.match(signal.text, /Swarm delivery signal/);

      const projections = yield* ProjectionSnapshotQuery;
      const parent = Option.getOrUndefined(
        yield* projections.getThreadShellById(context.parentThreadId),
      );
      assert.strictEqual(parent?.session?.status, "running");
    }),
  );

  it.effect("roots a standalone swarm in an explicit read workspace", () =>
    Effect.gen(function* () {
      const context = yield* seedStandaloneParent("workspace");
      const controller = yield* SwarmToolController;
      const fileSystem = yield* FileSystem.FileSystem;
      const workspace = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "swarm-read-workspace-",
      });

      const started = yield* call(controller, context, "start", {
        instruction: "Read the assigned local source.",
        tasks: [{ title: "Local source", description: "Read one file inside the workspace." }],
        size: 1,
        workspace,
      });
      assert.isTrue(started.success);
      const batch = parseResponse(started).batch as {
        readonly batchId: string;
        readonly workspace: string | null;
        readonly agents: ReadonlyArray<{ readonly agentId: string }>;
      };
      assert.strictEqual(batch.workspace, workspace);
      assert(batch.agents[0]);
      const child = yield* awaitThread(ThreadId.make(batch.agents[0].agentId));
      assert.strictEqual(child.worktreePath, workspace);

      const rejected = yield* call(controller, context, "start", {
        instruction: "Read the assigned local source.",
        tasks: [{ title: "Local source", description: "Read one file inside the workspace." }],
        size: 1,
        workspace: "relative/source",
      });
      assert.isFalse(rejected.success);
    }),
  );

  it.effect("requires confirmation before releasing an uncollected delivery", () =>
    Effect.gen(function* () {
      const context = yield* seedParent("release-confirmation");
      const controller = yield* SwarmToolController;
      const started = yield* call(controller, context, "start", {
        instruction: "Return one read-only result.",
        tasks: [{ title: "Only task", description: "Inspect one surface." }],
        size: 1,
      });
      assert.isTrue(started.success);
      const batchId = String(
        (parseResponse(started).batch as { readonly batchId: string }).batchId,
      );
      const agentId = String(
        (
          parseResponse(started).batch as {
            readonly agents: ReadonlyArray<{ readonly agentId: string }>;
          }
        ).agents[0]!.agentId,
      );

      const delivered = yield* call(
        controller,
        { projectId: context.projectId, threadId: ThreadId.make(agentId), cwd: context.cwd },
        "deliver",
        { status: "completed", summary: "Bounded result." },
      );
      assert.isTrue(delivered.success);

      const unconfirmed = yield* call(controller, context, "release", { agentId });
      assert.isFalse(unconfirmed.success);
      assert.strictEqual(parseResponse(unconfirmed).status, "confirmationRequired");

      const collected = yield* call(controller, context, "collect", { batchId });
      assert.isTrue(collected.success);
      const released = yield* call(controller, context, "release", { agentId });
      assert.isTrue(released.success);
    }),
  );

  it.effect("closes a batch only after uncollected results are handled", () =>
    Effect.gen(function* () {
      const context = yield* seedParent("close-confirmation");
      const controller = yield* SwarmToolController;
      const started = yield* call(controller, context, "start", {
        instruction: "Return one result and keep one task unfinished.",
        tasks: [
          { title: "Delivered task", description: "Inspect one surface." },
          { title: "Unfinished task", description: "Inspect another surface." },
        ],
        size: 1,
      });
      assert.isTrue(started.success);
      const batch = parseResponse(started).batch as {
        readonly batchId: string;
        readonly agents: ReadonlyArray<{ readonly agentId: string }>;
      };
      const agentId = batch.agents[0]!.agentId;

      const delivered = yield* call(
        controller,
        { projectId: context.projectId, threadId: ThreadId.make(agentId), cwd: context.cwd },
        "deliver",
        { status: "completed", summary: "Bounded result." },
      );
      assert.isTrue(delivered.success);

      const unconfirmed = yield* call(controller, context, "close", { batchId: batch.batchId });
      assert.isFalse(unconfirmed.success);
      assert.strictEqual(parseResponse(unconfirmed).status, "confirmationRequired");

      const closed = yield* call(controller, context, "close", {
        batchId: batch.batchId,
        discardResults: true,
      });
      assert.isTrue(closed.success);
      assert.strictEqual(parseResponse(closed).status, "closed");

      const status = yield* call(controller, context, "status", { batchId: batch.batchId });
      const statusBatch = (
        parseResponse(status).batches as ReadonlyArray<{
          readonly status: string;
          readonly pendingTasks: number;
          readonly pendingDeliveries: number;
          readonly agents: ReadonlyArray<unknown>;
        }>
      )[0]!;
      assert.strictEqual(statusBatch.status, "closed");
      assert.strictEqual(statusBatch.pendingTasks, 0);
      assert.strictEqual(statusBatch.pendingDeliveries, 0);
      assert.strictEqual(statusBatch.agents.length, 0);
    }),
  );

  it.effect("closes an abandoned batch whose explorers were already released", () =>
    Effect.gen(function* () {
      const context = yield* seedParent("close-abandoned");
      const controller = yield* SwarmToolController;
      const started = yield* call(controller, context, "start", {
        instruction: "Abandon this batch.",
        tasks: [
          { title: "First task", description: "Inspect one surface." },
          { title: "Second task", description: "Inspect another surface." },
        ],
        size: 1,
      });
      assert.isTrue(started.success);
      const batch = parseResponse(started).batch as {
        readonly batchId: string;
        readonly agents: ReadonlyArray<{ readonly agentId: string }>;
      };
      const agentId = batch.agents[0]!.agentId;

      const interrupted = yield* call(controller, context, "interrupt", { agentId });
      assert.isTrue(interrupted.success);
      const released = yield* call(controller, context, "release", { agentId });
      assert.isTrue(released.success);

      const closed = yield* call(controller, context, "close", { batchId: batch.batchId });
      assert.isTrue(closed.success);
      assert.strictEqual(parseResponse(closed).status, "closed");
      assert.strictEqual(parseResponse(closed).interruptedTasks, 2);

      const status = yield* call(controller, context, "status", { batchId: batch.batchId });
      const statusBatch = (
        parseResponse(status).batches as ReadonlyArray<{
          readonly status: string;
          readonly pendingTasks: number;
        }>
      )[0]!;
      assert.strictEqual(statusBatch.status, "closed");
      assert.strictEqual(statusBatch.pendingTasks, 0);
    }),
  );
});
