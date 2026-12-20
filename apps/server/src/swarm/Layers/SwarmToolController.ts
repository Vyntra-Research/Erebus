import * as NodeCrypto from "node:crypto";

import {
  CommandId,
  EventId,
  MessageId,
  ThreadId,
  type ModelSelection,
  type OrchestrationThreadShell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as CodexSchema from "effect-codex-app-server/schema";

import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import {
  CoagentRegistry,
  type CoagentThreadLink,
} from "../../coagents/Services/CoagentRegistry.ts";
import {
  SwarmStore,
  type SwarmAgentState,
  type SwarmBatchState,
  type SwarmDelivery,
  type SwarmDeliveryStatus,
  type SwarmTaskState,
} from "../Services/SwarmStore.ts";
import { SwarmToolController, type SwarmToolContext } from "../Services/SwarmToolController.ts";
import { SwarmStoreLive } from "./SwarmStore.ts";

const SWARM_AGENT_NAMES = [
  "Aster",
  "Boreal",
  "Cinder",
  "Drift",
  "Ember",
  "Fathom",
  "Glint",
  "Harbor",
  "Iris",
  "Juniper",
  "Kestrel",
  "Lumen",
  "Marlin",
  "Nova",
  "Onyx",
  "Pike",
  "Quartz",
  "Rook",
  "Sable",
  "Talon",
  "Umber",
  "Vale",
  "Wisp",
  "Zephyr",
] as const;

const nowIso = DateTime.now.pipe(Effect.map((value) => DateTime.formatIso(value)));
const uuid = (): string => NodeCrypto.randomUUID();
const readOnlyRuntimeMode = "read-only" as const;

const response = (value: unknown, success = true): CodexSchema.DynamicToolCallResponse => ({
  success,
  contentItems: [{ type: "inputText", text: JSON.stringify(value) }],
});

const failure = (message: string, issues: ReadonlyArray<string> = []) =>
  response({ accepted: false, status: "rejected", message, issues }, false);

const taskInput = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(12_000)),
});

const startInput = Schema.Struct({
  instruction: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  tasks: Schema.Array(taskInput).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  size: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)),
  ),
  workspace: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096))),
});
const statusInput = Schema.Struct({ batchId: Schema.optional(Schema.String) });
const collectInput = Schema.Struct({
  batchId: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
});
const addTasksInput = Schema.Struct({
  batchId: Schema.String,
  tasks: Schema.Array(taskInput).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
const addAgentsInput = Schema.Struct({
  batchId: Schema.String,
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)),
});
const reviseInput = Schema.Struct({
  batchId: Schema.String,
  instruction: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
});
const agentInput = Schema.Struct({ agentId: Schema.String });
const releaseIdleInput = Schema.Struct({ batchId: Schema.String });
const relaunchInput = Schema.Struct({ taskId: Schema.String });
const releaseInput = Schema.Struct({
  agentId: Schema.String,
  discardResult: Schema.optional(Schema.Boolean),
});
const closeInput = Schema.Struct({
  batchId: Schema.String,
  discardResults: Schema.optional(Schema.Boolean),
});
const deliverInput = Schema.Struct({
  status: Schema.Literals(["completed", "failed", "blocked"]),
  summary: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(12_000)),
  evidence: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
  artifacts: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMinLength(1))).check(Schema.isMaxLength(100)),
  ),
});

const randomAgentName = (used: ReadonlySet<string>): string => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const base = SWARM_AGENT_NAMES[NodeCrypto.randomInt(SWARM_AGENT_NAMES.length)]!;
    const suffix = NodeCrypto.randomBytes(2).toString("hex");
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return `Explorer-${NodeCrypto.randomBytes(4).toString("hex")}`;
};

const threadStatus = (thread: OrchestrationThreadShell) => {
  if (
    thread.session?.status === "starting" ||
    thread.session?.status === "running" ||
    thread.latestTurn?.state === "running"
  ) {
    return "running";
  }
  if (thread.session?.lastError || thread.latestTurn?.state === "error") return "error";
  return "ready";
};

const childAssignmentPrompt = (input: {
  readonly batchId: string;
  readonly agentName: string;
  readonly instruction: string;
  readonly task: SwarmTaskState;
  readonly workspace: string | null;
}) =>
  [
    "<erebus_swarm_assignment>",
    `Batch: ${input.batchId}`,
    `Explorer: ${input.agentName}`,
    "You are a read-only swarm explorer. Work only on the assigned task below and return a bounded, evidence-backed result.",
    `Your read scope is ${input.workspace ?? "the parent workspace"}. Reads outside it are denied. Do not substitute public sources for local-only evidence; if the assigned task needs a path outside the read scope, deliver blocked with the exact denied path.`,
    "You may read files, search, inspect, make authorized read-only HTTP requests through the available fetch/search tools, and query Argos read-only. Use Argos read tools proactively for prior context, dedupe, and historical intel before concluding. Use only Argos read tools (status, search, get, list, inspect, map, chains); never call argos_init, vocabulary_add, create, update, remove, merge, link add/remove/review, export, or sync. You must not create, modify, or delete any file, process, configuration, Argos node or relation, account state, or external system. Do not install, write, patch, or run mutating shell commands.",
    "Do not spawn Erebus co-agents or swarms. Do not submit findings to the Judge. Do not take ownership of synthesis or user communication.",
    "Before you end your turn you MUST call the swarm deliver tool (swarm.deliver, or swarm_deliver on the MCP fallback) with status completed, failed, or blocked. A turn that ends without a delivery is flagged to the coordinator. Include the exact evidence, killed paths, unresolved questions, and artifact paths in the delivery.",
    "<general_instruction>",
    input.instruction,
    "</general_instruction>",
    "<task>",
    input.task.title,
    input.task.description,
    "</task>",
    "</erebus_swarm_assignment>",
  ].join("\n");

const revisedInstructionPrompt = (input: {
  readonly batchId: string;
  readonly instruction: string;
}) =>
  [
    `<erebus_swarm_instruction_revision batch_id=${JSON.stringify(input.batchId)}>`,
    "This is a coordinator revision of the swarm's general instruction. It is authoritative for your remaining work in this batch.",
    input.instruction,
    "</erebus_swarm_instruction_revision>",
  ].join("\n");

const resumePrompt = (input: {
  readonly batchId: string;
  readonly agentName: string;
  readonly instruction: string;
  readonly task: SwarmTaskState;
}) =>
  [
    "<erebus_swarm_resume>",
    `Batch: ${input.batchId}`,
    `Explorer: ${input.agentName}`,
    "Your previous run was interrupted or crashed. Resume the same assigned task from the available evidence. Do not restart from scratch if prior work is recoverable.",
    "You remain read-only. Before ending the turn you MUST call the swarm deliver tool (swarm.deliver, or swarm_deliver on the MCP fallback) with the task outcome.",
    "<general_instruction>",
    input.instruction,
    "</general_instruction>",
    "<task>",
    input.task.title,
    input.task.description,
    "</task>",
    "</erebus_swarm_resume>",
  ].join("\n");

const signalMessage = (input: {
  readonly batchId: string;
  readonly deliveries: ReadonlyArray<{
    readonly agentName: string;
    readonly taskTitle: string;
    readonly status: SwarmDeliveryStatus;
  }>;
}) =>
  [
    `<erebus_swarm_signal batch_id=${JSON.stringify(input.batchId)} count="${input.deliveries.length}">`,
    "Swarm delivery signal. The full results are intentionally withheld to keep this context bounded. Call swarm.collect to retrieve them.",
    ...input.deliveries.map(
      (delivery) => `- ${delivery.agentName} -> ${delivery.taskTitle}: ${delivery.status}`,
    ),
    "</erebus_swarm_signal>",
  ].join("\n");

const make = Effect.gen(function* () {
  const store = yield* SwarmStore;
  const registry = yield* CoagentRegistry;
  const engine = yield* OrchestrationEngineService;
  const projections = yield* ProjectionSnapshotQuery;
  const serverSettings = yield* ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const getThreadShell = Effect.fn("SwarmToolController.getThreadShell")(function* (
    threadId: ThreadId,
  ) {
    return Option.getOrUndefined(yield* projections.getThreadShellById(threadId));
  });

  const getSettings = Effect.fn("SwarmToolController.getSettings")(function* () {
    return yield* serverSettings.getSettings;
  });

  const parentContext = Effect.fn("SwarmToolController.parentContext")(function* (
    context: SwarmToolContext,
  ) {
    const caller = yield* getThreadShell(context.threadId);
    if (!caller || caller.projectId !== context.projectId) return null;
    const coagent = Option.getOrUndefined(yield* registry.getByChild(context.threadId));
    if (coagent) return null;
    return caller;
  });

  const agentContext = Effect.fn("SwarmToolController.agentContext")(function* (
    context: SwarmToolContext,
  ) {
    const index = yield* store.findByChild(context.threadId);
    if (!index) return null;
    const batch = yield* store.get(index.batchId);
    if (!batch) return null;
    const agent = batch.agents.find((candidate) => candidate.childThreadId === context.threadId);
    if (!agent) return null;
    return { batch, agent };
  });

  const appendActivity = Effect.fn("SwarmToolController.appendActivity")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly kind: string;
    readonly summary: string;
    readonly payload: unknown;
  }) {
    const createdAt = yield* nowIso;
    yield* engine.dispatch({
      type: "thread.activity.append",
      commandId: CommandId.make(`swarm-activity:${uuid()}`),
      threadId: input.parentThreadId,
      activity: {
        id: EventId.make(`swarm-activity:${uuid()}`),
        tone: "info",
        kind: input.kind,
        summary: input.summary,
        payload: input.payload,
        turnId: null,
        createdAt,
      },
      createdAt,
    });
  });

  const startAgentTurn = Effect.fn("SwarmToolController.startAgentTurn")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly childThreadId: ThreadId;
    readonly modelSelection: ModelSelection;
    readonly prompt: string;
    readonly titleSeed: string;
  }) {
    const createdAt = yield* nowIso;
    yield* engine.dispatch({
      type: "thread.turn.start",
      commandId: CommandId.make(`swarm-start:${uuid()}`),
      threadId: input.childThreadId,
      message: {
        messageId: MessageId.make(`swarm-message:${uuid()}`),
        role: "user",
        text: input.prompt,
        attachments: [],
      },
      modelSelection: input.modelSelection,
      titleSeed: input.titleSeed,
      runtimeMode: readOnlyRuntimeMode,
      interactionMode: "default",
      createdAt,
    });
  });

  const createAgentThread = Effect.fn("SwarmToolController.createAgentThread")(function* (input: {
    readonly parent: OrchestrationThreadShell;
    readonly batchId: string;
    readonly instruction: string;
    readonly agent: SwarmAgentState;
    readonly modelSelection: ModelSelection;
    readonly task: SwarmTaskState | null;
    readonly workspace: string | null;
  }) {
    const createdAt = yield* nowIso;
    const title = `Swarm · ${input.agent.name}`;
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`swarm-create:${uuid()}`),
      threadId: input.agent.childThreadId,
      projectId: input.parent.projectId,
      title,
      modelSelection: input.modelSelection,
      runtimeMode: readOnlyRuntimeMode,
      interactionMode: input.parent.interactionMode,
      branch: input.parent.branch,
      worktreePath: input.workspace ?? input.parent.worktreePath,
      createdAt,
    });
    const link: CoagentThreadLink = {
      childThreadId: input.agent.childThreadId,
      parentThreadId: input.parent.id,
      projectId: input.parent.projectId,
      assignment: input.task ? `Swarm: ${input.task.title}` : "Swarm explorer",
      creationMode: "blank",
      kind: "swarm",
      status: "ready",
      error: null,
      createdAt,
      updatedAt: createdAt,
    };
    yield* registry.upsert(link);
    if (input.task === null) return;
    yield* startAgentTurn({
      parentThreadId: input.parent.id,
      childThreadId: input.agent.childThreadId,
      modelSelection: input.modelSelection,
      prompt: childAssignmentPrompt({
        batchId: input.batchId,
        agentName: input.agent.name,
        instruction: input.instruction,
        task: input.task,
        workspace: input.workspace,
      }),
      titleSeed: input.task.title,
    });
  });

  const modelSelection = Effect.fn("SwarmToolController.modelSelection")(function* (
    callerSelection: ModelSelection,
  ) {
    const settings = yield* getSettings();
    const defaults = settings.swarmDefaults;
    return defaults.inheritFromParent
      ? callerSelection
      : (defaults.modelSelection ?? callerSelection);
  });

  const findBatchForParent = Effect.fn("SwarmToolController.findBatchForParent")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly batchId?: string;
  }) {
    const batches = yield* store.listByParent(input.parentThreadId);
    return input.batchId === undefined
      ? batches
      : batches.filter((batch) => batch.id === input.batchId);
  });

  const signalCoordinator = Effect.fn("SwarmToolController.signalCoordinator")(function* (input: {
    readonly batchId: string;
  }) {
    const createdAt = yield* nowIso;
    // Claim only deliveries that have not been signaled yet. The provider
    // command below is a normal turn.start, so a running parent receives it
    // through the same live-follow-up path as a co-agent handback.
    const claimed = yield* store.mutate(input.batchId, (batch) => {
      const unsignaled = batch.tasks.filter((task) => {
        if (task.result === null || task.collectedAt !== null) return false;
        const agent = batch.agents.find(
          (candidate) => candidate.childThreadId === task.assignedAgentId,
        );
        return !agent || agent.signaledAt === null || agent.signaledAt < task.result.deliveredAt;
      });
      if (unsignaled.length === 0) return { batch, result: null };
      const signaledAgentIds = new Set(unsignaled.map((task) => task.assignedAgentId));
      const agents = batch.agents.map((agent) =>
        signaledAgentIds.has(agent.childThreadId) ? { ...agent, signaledAt: createdAt } : agent,
      );
      return {
        batch: { ...batch, agents, updatedAt: createdAt },
        result: unsignaled,
      };
    });
    if (!claimed?.result) return;
    const signaledAgentIds = new Set(claimed.result.map((task) => task.assignedAgentId));
    const parent = yield* getThreadShell(claimed.batch.parentThreadId);
    if (!parent) return;
    const deliveries = claimed.result.map((task) => {
      const agent = claimed.batch.agents.find(
        (candidate) => candidate.childThreadId === task.assignedAgentId,
      );
      return {
        agentName: agent?.name ?? "Explorer",
        taskTitle: task.title,
        status: task.result!.status,
      };
    });
    yield* engine
      .dispatch({
        type: "thread.turn.start",
        commandId: CommandId.make(`swarm-signal:${uuid()}`),
        threadId: claimed.batch.parentThreadId,
        message: {
          messageId: MessageId.make(`swarm-signal-message:${uuid()}`),
          role: "user",
          text: signalMessage({ batchId: claimed.batch.id, deliveries }),
          attachments: [],
        },
        modelSelection: parent.modelSelection,
        runtimeMode: parent.runtimeMode,
        interactionMode: parent.interactionMode,
        createdAt,
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("Swarm signal could not be delivered to the coordinator", {
              batchId: claimed.batch.id,
              cause: String(cause),
            });
            // The delivery itself is already stored and must stay accepted.
            // Clear the claim so a later delivery can retry the signal.
            yield* store
              .mutate(claimed.batch.id, (batch) => ({
                batch: {
                  ...batch,
                  agents: batch.agents.map((agent) =>
                    signaledAgentIds.has(agent.childThreadId) && agent.signaledAt === createdAt
                      ? { ...agent, signaledAt: null }
                      : agent,
                  ),
                },
                result: null,
              }))
              .pipe(Effect.ignore);
          }),
        ),
      );
  });

  const claimPending = (batch: SwarmBatchState, now: string) => {
    const pending = batch.tasks.filter((task) => task.status === "pending");
    for (let index = pending.length - 1; index > 0; index -= 1) {
      const swap = NodeCrypto.randomInt(index + 1);
      [pending[index], pending[swap]] = [pending[swap]!, pending[index]!];
    }
    const idle = batch.agents.filter(
      (agent) => (agent.status === "idle" || agent.status === "delivered") && agent.taskId === null,
    );
    const assignments: Array<{ agent: SwarmAgentState; task: SwarmTaskState }> = [];
    const tasks = batch.tasks.map((task) => ({ ...task }));
    const agents = batch.agents.map((agent) => ({ ...agent }));
    for (const agent of idle) {
      const task = pending.shift();
      if (!task) break;
      const taskIndex = tasks.findIndex((candidate) => candidate.id === task.id);
      const agentIndex = agents.findIndex(
        (candidate) => candidate.childThreadId === agent.childThreadId,
      );
      if (taskIndex < 0 || agentIndex < 0) continue;
      tasks[taskIndex] = {
        ...tasks[taskIndex]!,
        status: "assigned",
        assignedAgentId: agent.childThreadId,
        updatedAt: now,
      };
      agents[agentIndex] = {
        ...agents[agentIndex]!,
        taskId: task.id,
        status: "running",
        delivery: null,
        lastError: null,
        updatedAt: now,
      };
      assignments.push({ agent: agents[agentIndex]!, task: tasks[taskIndex]! });
    }
    return {
      batch: { ...batch, tasks, agents, updatedAt: now },
      assignments,
    };
  };

  const distribute = Effect.fn("SwarmToolController.distribute")(function* (input: {
    readonly batch: SwarmBatchState;
    readonly parent: OrchestrationThreadShell;
    readonly modelSelection: ModelSelection;
  }) {
    const now = yield* nowIso;
    const mutation = yield* store.mutate(input.batch.id, (batch) => {
      const next = claimPending(batch, now);
      return { batch: next.batch, result: next.assignments };
    });
    if (!mutation) return;
    for (const assignment of mutation.result) {
      yield* startAgentTurn({
        parentThreadId: input.parent.id,
        childThreadId: assignment.agent.childThreadId,
        modelSelection: input.modelSelection,
        prompt: childAssignmentPrompt({
          batchId: input.batch.id,
          agentName: assignment.agent.name,
          instruction: mutation.batch.instruction,
          task: assignment.task,
          workspace: mutation.batch.workspace,
        }),
        titleSeed: assignment.task.title,
      });
    }
  });

  const refreshBatch = Effect.fn("SwarmToolController.refreshBatch")(function* (
    batch: SwarmBatchState,
  ) {
    const now = yield* nowIso;
    const shells = yield* Effect.forEach(batch.agents, (agent) =>
      getThreadShell(agent.childThreadId),
    );
    const mutation = yield* store.mutate(batch.id, (current) => {
      const agents = current.agents.map((agent, index) => {
        if (agent.status === "released") return agent;
        const task = current.tasks.find((candidate) => candidate.id === agent.taskId);
        const shell = shells[index];
        if (!shell) {
          return agent.status === "preparing"
            ? agent
            : {
                ...agent,
                status: "crashed" as const,
                lastError: "Explorer thread is missing.",
                updatedAt: now,
              };
        }
        if (task?.result) {
          return agent.status === "idle" && agent.delivery !== null
            ? agent
            : {
                ...agent,
                status: "idle" as const,
                delivery: task.result,
                updatedAt: now,
              };
        }
        if (threadStatus(shell) === "running") {
          if (agent.taskId === null) {
            // Delivery clears the assignment before the provider session
            // settles. The tail of that turn must not turn an idle explorer
            // back into a running one.
            return agent.status === "running"
              ? { ...agent, status: "idle" as const, lastError: null, updatedAt: now }
              : agent;
          }
          return agent.status === "running"
            ? agent
            : { ...agent, status: "running" as const, lastError: null, updatedAt: now };
        }
        if (threadStatus(shell) === "error") {
          return {
            ...agent,
            status: "crashed" as const,
            lastError: shell.session?.lastError ?? "Explorer session failed.",
            updatedAt: now,
          };
        }
        const latestTurnState = shell.latestTurn?.state;
        if (
          agent.status === "running" &&
          agent.taskId !== null &&
          (latestTurnState === "completed" ||
            latestTurnState === "interrupted" ||
            latestTurnState === "error")
        ) {
          return {
            ...agent,
            status: "blocked" as const,
            lastError:
              latestTurnState === "interrupted"
                ? "Explorer was interrupted before delivering."
                : "Explorer turn ended without calling swarm.deliver.",
            updatedAt: now,
          };
        }
        return agent;
      });
      return {
        batch: { ...current, agents, updatedAt: now },
        result: agents,
      };
    });
    return mutation?.batch ?? batch;
  });

  const batchSummary = (batch: SwarmBatchState) => ({
    batchId: batch.id,
    instruction:
      batch.instruction.length <= 1_000
        ? batch.instruction
        : `${batch.instruction.slice(0, 1_000)}…`,
    workspace: batch.workspace,
    status: batch.status,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
    tasks: batch.tasks.length,
    pendingTasks: batch.tasks.filter((task) => task.status === "pending").length,
    pendingDeliveries: batch.tasks.filter(
      (task) => task.result !== null && task.collectedAt === null,
    ).length,
    agents: batch.agents.map((agent) => {
      const task = batch.tasks.find((candidate) => candidate.id === agent.taskId);
      const lastDelivery = batch.tasks.findLast(
        (candidate) =>
          candidate.assignedAgentId === agent.childThreadId && candidate.result !== null,
      );
      return {
        agentId: agent.childThreadId,
        name: agent.name,
        status: agent.status,
        taskId: agent.taskId,
        taskTitle: task?.title ?? null,
        taskStatus: task?.status ?? null,
        deliveryStatus: task?.result?.status ?? agent.delivery?.status ?? null,
        collected: lastDelivery?.collectedAt !== null && lastDelivery?.collectedAt !== undefined,
        lastError: agent.lastError,
      };
    }),
    tasksDetail: batch.tasks.map((task) => ({
      taskId: task.id,
      title: task.title,
      status: task.status,
      assignedAgentId: task.assignedAgentId,
    })),
  });

  const handleParentStart = Effect.fn("SwarmToolController.start")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(startInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can launch a swarm.");
    const requestedWorkspace = input.workspace?.trim();
    let workspace: string | null = null;
    if (requestedWorkspace !== undefined) {
      if (!path.isAbsolute(requestedWorkspace)) {
        return failure("Swarm workspace must be an absolute path.");
      }
      workspace = path.resolve(requestedWorkspace);
      const info = yield* fileSystem.stat(workspace).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "Directory") {
        return failure("Swarm workspace must be an existing directory.");
      }
    }
    const settings = yield* getSettings();
    const maxBatch = settings.swarmDefaults.maxBatchSize;
    const requested = input.size ?? settings.swarmDefaults.defaultBatchSize;
    const size = Math.min(Math.max(requested, 1), maxBatch);
    const selection = yield* modelSelection(parent.modelSelection);
    const createdAt = yield* nowIso;
    const batchId = uuid();
    const taskStates: SwarmTaskState[] = input.tasks.map((task, index) => ({
      id: uuid(),
      sequence: index,
      title: task.title.trim(),
      description: task.description.trim(),
      status: "pending",
      assignedAgentId: null,
      result: null,
      collectedAt: null,
      createdAt,
      updatedAt: createdAt,
    }));
    const usedNames = new Set<string>();
    const agents: SwarmAgentState[] = Array.from({ length: size }, () => {
      const name = randomAgentName(usedNames);
      usedNames.add(name);
      return {
        childThreadId: ThreadId.make(`swarm-${uuid()}`),
        name,
        taskId: null,
        status: "idle" as const,
        delivery: null,
        collectedAt: null,
        signaledAt: null,
        lastError: null,
        createdAt,
        updatedAt: createdAt,
      };
    });
    const claimed = claimPending(
      {
        id: batchId,
        parentThreadId: parent.id,
        projectId: parent.projectId,
        instruction: input.instruction.trim(),
        workspace,
        status: "active",
        tasks: taskStates,
        agents,
        createdAt,
        updatedAt: createdAt,
      },
      createdAt,
    );
    yield* store.create(claimed.batch);

    const assignmentsByAgent = new Map(
      claimed.assignments.map(
        (assignment) => [assignment.agent.childThreadId, assignment] as const,
      ),
    );
    const created: SwarmAgentState[] = [];
    for (const agent of claimed.batch.agents) {
      const assignment = assignmentsByAgent.get(agent.childThreadId);
      const result = yield* Effect.result(
        createAgentThread({
          parent,
          batchId,
          instruction: input.instruction.trim(),
          agent,
          modelSelection: selection,
          task: assignment?.task ?? null,
          workspace,
        }),
      );
      if (result._tag === "Failure") {
        const detail = String(result.failure);
        const failedTaskId = assignment?.task.id;
        yield* store.mutate(batchId, (batch) => ({
          batch: {
            ...batch,
            agents: batch.agents.map((candidate) =>
              candidate.childThreadId === agent.childThreadId
                ? {
                    ...candidate,
                    status: "crashed" as const,
                    lastError: detail,
                    updatedAt: createdAt,
                  }
                : candidate,
            ),
            tasks: batch.tasks.map((task) =>
              task.id === failedTaskId
                ? {
                    ...task,
                    status: "pending" as const,
                    assignedAgentId: null,
                    updatedAt: createdAt,
                  }
                : task,
            ),
            updatedAt: createdAt,
          },
          result: null,
        }));
      } else {
        created.push(agent);
      }
    }

    const batch = yield* store.get(batchId);
    if (!batch) return failure("The swarm batch could not be loaded after creation.");
    const taskPreview = batch.tasks
      .slice(0, 3)
      .map((task) => task.title)
      .join(", ");
    yield* appendActivity({
      parentThreadId: parent.id,
      kind: "swarm.batch.started",
      summary: `Launched swarm · ${size} explorers · ${batch.tasks.length} tasks${
        taskPreview
          ? `: ${taskPreview}${batch.tasks.length > 3 ? `, +${batch.tasks.length - 3}` : ""}`
          : ""
      }`,
      payload: batchSummary(batch),
    });
    return response({
      accepted: true,
      status: "started",
      batch: batchSummary(batch),
      created: created.map((agent) => agent.childThreadId),
    });
  });

  const handleStatus = Effect.fn("SwarmToolController.status")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(statusInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can inspect swarm batches.");
    const batches = yield* findBatchForParent({
      parentThreadId: parent.id,
      ...(input.batchId ? { batchId: input.batchId } : {}),
    });
    const refreshed = yield* Effect.forEach(batches, refreshBatch, { concurrency: 4 });
    return response({
      accepted: true,
      batches: refreshed.map(batchSummary),
    });
  });

  const handleCollect = Effect.fn("SwarmToolController.collect")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(collectInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can collect swarm results.");
    const batches = yield* findBatchForParent({
      parentThreadId: parent.id,
      ...(input.batchId ? { batchId: input.batchId } : {}),
    });
    const now = yield* nowIso;
    const results: Array<Record<string, unknown>> = [];
    for (const batch of batches) {
      const mutation = yield* store.mutate(batch.id, (current) => {
        const collected: Array<Record<string, unknown>> = [];
        const tasks = current.tasks.map((task) => {
          if (task.result === null || task.collectedAt !== null) return task;
          if (input.agentId !== undefined && task.assignedAgentId !== input.agentId) return task;
          const agent = current.agents.find(
            (candidate) => candidate.childThreadId === task.assignedAgentId,
          );
          collected.push({
            batchId: current.id,
            agentId: task.assignedAgentId,
            agentName: agent?.name ?? null,
            taskId: task.id,
            taskTitle: task.title,
            ...task.result,
          });
          return { ...task, collectedAt: now, updatedAt: now };
        });
        return { batch: { ...current, tasks, updatedAt: now }, result: collected };
      });
      if (mutation) {
        results.push(...mutation.result);
        for (const result of mutation.result) {
          yield* appendActivity({
            parentThreadId: parent.id,
            kind: "swarm.agent.collected",
            summary: `Swarm · ${
              typeof result.agentName === "string" ? result.agentName : "Explorer"
            } result collected`,
            payload: {
              batchId: batch.id,
              agentId: result.agentId,
              taskId: result.taskId,
            },
          });
        }
      }
    }
    if (results.length === 0) {
      return response({
        accepted: true,
        results: [],
        message: "No uncollected swarm deliveries match this request.",
      });
    }
    return response({ accepted: true, results });
  });

  const handleAddTasks = Effect.fn("SwarmToolController.addTasks")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(addTasksInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can add swarm tasks.");
    const batch = yield* store.get(input.batchId);
    if (!batch || batch.parentThreadId !== parent.id) {
      return failure("The swarm batch does not belong to this task.");
    }
    if (batch.status !== "active") return failure("The swarm batch is closed.");
    const selection = yield* modelSelection(parent.modelSelection);
    const now = yield* nowIso;
    const startSequence = batch.tasks.length;
    const mutation = yield* store.mutate(batch.id, (current) => {
      const added: SwarmTaskState[] = input.tasks.map((task, index) => ({
        id: uuid(),
        sequence: startSequence + index,
        title: task.title.trim(),
        description: task.description.trim(),
        status: "pending",
        assignedAgentId: null,
        result: null,
        collectedAt: null,
        createdAt: now,
        updatedAt: now,
      }));
      return {
        batch: { ...current, tasks: [...current.tasks, ...added], updatedAt: now },
        result: added,
      };
    });
    if (!mutation) return failure("The swarm batch could not be updated.");
    yield* distribute({ batch: mutation.batch, parent, modelSelection: selection });
    const updated = yield* store.get(batch.id);
    return response({
      accepted: true,
      batch: updated ? batchSummary(updated) : batchSummary(mutation.batch),
      added: mutation.result.map((task) => task.id),
    });
  });

  const handleAddAgents = Effect.fn("SwarmToolController.addAgents")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(addAgentsInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can add swarm explorers.");
    const batch = yield* store.get(input.batchId);
    if (!batch || batch.parentThreadId !== parent.id) {
      return failure("The swarm batch does not belong to this task.");
    }
    if (batch.status !== "active") return failure("The swarm batch is closed.");
    const settings = yield* getSettings();
    const room = Math.max(0, settings.swarmDefaults.maxBatchSize - batch.agents.length);
    const count = Math.min(input.count, room);
    if (count === 0) {
      return failure(
        `This batch already has the maximum ${settings.swarmDefaults.maxBatchSize} explorers.`,
      );
    }
    const selection = yield* modelSelection(parent.modelSelection);
    const now = yield* nowIso;
    const usedNames = new Set(batch.agents.map((agent) => agent.name));
    const added: SwarmAgentState[] = Array.from({ length: count }, () => {
      const name = randomAgentName(usedNames);
      usedNames.add(name);
      return {
        childThreadId: ThreadId.make(`swarm-${uuid()}`),
        name,
        taskId: null,
        status: "idle" as const,
        delivery: null,
        collectedAt: null,
        signaledAt: null,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
    });
    const mutation = yield* store.mutate(batch.id, (current) => ({
      batch: { ...current, agents: [...current.agents, ...added], updatedAt: now },
      result: added,
    }));
    if (!mutation) return failure("The swarm batch could not be updated.");
    for (const agent of mutation.result) {
      const claimed = yield* store.mutate(batch.id, (current) => {
        const target = current.tasks.find((candidate) => candidate.status === "pending");
        if (!target) {
          return { batch: current, result: { agent, task: null as SwarmTaskState | null } };
        }
        return {
          batch: {
            ...current,
            tasks: current.tasks.map((candidate) =>
              candidate.id === target.id
                ? {
                    ...candidate,
                    status: "assigned" as const,
                    assignedAgentId: agent.childThreadId,
                    updatedAt: now,
                  }
                : candidate,
            ),
            agents: current.agents.map((candidate) =>
              candidate.childThreadId === agent.childThreadId
                ? { ...candidate, taskId: target.id, status: "running" as const, updatedAt: now }
                : candidate,
            ),
            updatedAt: now,
          },
          result: { agent, task: target },
        };
      });
      const assignment = claimed?.result;
      if (!assignment) continue;
      yield* createAgentThread({
        parent,
        batchId: batch.id,
        instruction: batch.instruction,
        agent: assignment.agent,
        modelSelection: selection,
        task: assignment.task,
        workspace: batch.workspace,
      });
    }
    const updated = yield* store.get(batch.id);
    return response({
      accepted: true,
      batch: updated ? batchSummary(updated) : batchSummary(mutation.batch),
      added: mutation.result.map((agent) => agent.childThreadId),
    });
  });

  const handleRevise = Effect.fn("SwarmToolController.revise")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(reviseInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can revise a swarm.");
    const batch = yield* store.get(input.batchId);
    if (!batch || batch.parentThreadId !== parent.id) {
      return failure("The swarm batch does not belong to this task.");
    }
    const now = yield* nowIso;
    const mutation = yield* store.mutate(batch.id, (current) => ({
      batch: { ...current, instruction: input.instruction.trim(), updatedAt: now },
      result: null,
    }));
    if (!mutation) return failure("The swarm batch could not be updated.");
    let steered = 0;
    for (const agent of mutation.batch.agents) {
      if (agent.status !== "running") continue;
      const shell = yield* getThreadShell(agent.childThreadId);
      if (!shell) continue;
      const createdAt = yield* nowIso;
      yield* engine.dispatch({
        type: "thread.turn.start",
        commandId: CommandId.make(`swarm-revise:${uuid()}`),
        threadId: agent.childThreadId,
        message: {
          messageId: MessageId.make(`swarm-revise-message:${uuid()}`),
          role: "user",
          text: revisedInstructionPrompt({
            batchId: batch.id,
            instruction: mutation.batch.instruction,
          }),
          attachments: [],
        },
        modelSelection: shell.modelSelection,
        runtimeMode: readOnlyRuntimeMode,
        interactionMode: shell.interactionMode,
        createdAt,
      });
      steered += 1;
    }
    return response({ accepted: true, steered, batch: batchSummary(mutation.batch) });
  });

  const handleInterrupt = Effect.fn("SwarmToolController.interrupt")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(agentInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can interrupt a swarm explorer.");
    const batches = yield* store.listByParent(parent.id);
    const batch = batches.find((candidate) =>
      candidate.agents.some((agent) => agent.childThreadId === input.agentId),
    );
    if (!batch) return failure("The swarm explorer does not belong to this task.");
    const agentThreadId = ThreadId.make(input.agentId);
    const target = yield* getThreadShell(agentThreadId);
    if (!target) return failure("The swarm explorer thread is not active.");
    yield* engine.dispatch({
      type: "thread.turn.interrupt",
      commandId: CommandId.make(`swarm-interrupt:${uuid()}`),
      threadId: agentThreadId,
      ...(target.session?.activeTurnId ? { turnId: target.session.activeTurnId } : {}),
      createdAt: yield* nowIso,
    });
    const now = yield* nowIso;
    yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        agents: current.agents.map((agent) =>
          agent.childThreadId === input.agentId
            ? {
                ...agent,
                status: "blocked" as const,
                lastError: "Interrupted by the coordinator.",
                updatedAt: now,
              }
            : agent,
        ),
        updatedAt: now,
      },
      result: null,
    }));
    return response({ accepted: true, status: "interruptRequested", agentId: input.agentId });
  });

  const handleResume = Effect.fn("SwarmToolController.resume")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(agentInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can resume a swarm explorer.");
    const batches = yield* store.listByParent(parent.id);
    const batch = batches.find((candidate) =>
      candidate.agents.some((agent) => agent.childThreadId === input.agentId),
    );
    if (!batch) return failure("The swarm explorer does not belong to this task.");
    const agent = batch.agents.find((candidate) => candidate.childThreadId === input.agentId);
    if (!agent?.taskId) return failure("The swarm explorer has no assigned task to resume.");
    const task = batch.tasks.find((candidate) => candidate.id === agent.taskId);
    if (!task) return failure("The assigned swarm task could not be found.");
    const agentThreadId = ThreadId.make(input.agentId);
    const shell = yield* getThreadShell(agentThreadId);
    if (!shell) return failure("The swarm explorer thread is not active.");
    if (threadStatus(shell) === "running") {
      return failure("The swarm explorer is still running; interrupt it before resuming.");
    }
    const now = yield* nowIso;
    yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        agents: current.agents.map((candidate) =>
          candidate.childThreadId === input.agentId
            ? { ...candidate, status: "running" as const, lastError: null, updatedAt: now }
            : candidate,
        ),
        tasks: current.tasks.map((candidate) =>
          candidate.id === task.id
            ? { ...candidate, status: "assigned" as const, updatedAt: now }
            : candidate,
        ),
        updatedAt: now,
      },
      result: null,
    }));
    yield* startAgentTurn({
      parentThreadId: parent.id,
      childThreadId: agentThreadId,
      modelSelection: shell.modelSelection,
      prompt: resumePrompt({
        batchId: batch.id,
        agentName: agent.name,
        instruction: batch.instruction,
        task,
      }),
      titleSeed: task.title,
    });
    return response({ accepted: true, status: "resumed", agentId: input.agentId });
  });

  const handleRelaunch = Effect.fn("SwarmToolController.relaunch")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(relaunchInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can relaunch a swarm task.");
    const batches = yield* store.listByParent(parent.id);
    const batch = batches.find((candidate) =>
      candidate.tasks.some((task) => task.id === input.taskId),
    );
    if (!batch) return failure("The swarm task does not belong to this task.");
    const task = batch.tasks.find((candidate) => candidate.id === input.taskId);
    if (!task) return failure("The swarm task could not be found.");
    if (task.status === "pending") return failure("The swarm task is already pending.");
    const selection = yield* modelSelection(parent.modelSelection);
    const now = yield* nowIso;
    const mutation = yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        tasks: current.tasks.map((candidate) =>
          candidate.id === task.id
            ? {
                ...candidate,
                status: "pending" as const,
                assignedAgentId: null,
                result: null,
                collectedAt: null,
                updatedAt: now,
              }
            : candidate,
        ),
        agents: current.agents.map((agent) =>
          agent.taskId === task.id
            ? { ...agent, taskId: null, status: "idle" as const, delivery: null, updatedAt: now }
            : agent,
        ),
        updatedAt: now,
      },
      result: null,
    }));
    if (!mutation) return failure("The swarm task could not be requeued.");
    yield* distribute({ batch: mutation.batch, parent, modelSelection: selection });
    const updated = yield* store.get(batch.id);
    return response({
      accepted: true,
      status: "requeued",
      taskId: task.id,
      batch: updated ? batchSummary(updated) : batchSummary(mutation.batch),
    });
  });

  const handleRelease = Effect.fn("SwarmToolController.release")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(releaseInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can release a swarm explorer.");
    const batches = yield* store.listByParent(parent.id);
    const batch = batches.find((candidate) =>
      candidate.agents.some((agent) => agent.childThreadId === input.agentId),
    );
    if (!batch) return failure("The swarm explorer does not belong to this task.");
    const agent = batch.agents.find((candidate) => candidate.childThreadId === input.agentId);
    if (!agent) return failure("The swarm explorer could not be found.");
    if (agent.status === "running") {
      return failure("A running swarm explorer cannot be released. Interrupt it first.");
    }
    const uncollected = batch.tasks.find(
      (task) =>
        task.assignedAgentId === agent.childThreadId &&
        task.result !== null &&
        task.collectedAt === null,
    );
    if (uncollected && input.discardResult !== true) {
      return response(
        {
          accepted: false,
          status: "confirmationRequired",
          message:
            "This explorer has a delivered result that has not been collected. Call swarm.collect first, or repeat swarm.release with discardResult=true to discard it.",
          agentId: agent.childThreadId,
          taskId: uncollected.id,
          deliveryStatus: uncollected.result?.status ?? null,
        },
        false,
      );
    }
    const now = yield* nowIso;
    yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        agents: current.agents.filter((candidate) => candidate.childThreadId !== input.agentId),
        tasks: current.tasks.map((task) => {
          if (task.id !== agent.taskId) return task;
          if (task.status === "completed") {
            return input.discardResult === true && task.collectedAt === null
              ? { ...task, collectedAt: now, updatedAt: now }
              : task;
          }
          return { ...task, status: "pending" as const, assignedAgentId: null, updatedAt: now };
        }),
        updatedAt: now,
      },
      result: null,
    }));
    yield* engine
      .dispatch({
        type: "thread.delete",
        commandId: CommandId.make(`swarm-release:${uuid()}`),
        threadId: ThreadId.make(input.agentId),
      })
      .pipe(Effect.ignore);
    return response({
      accepted: true,
      status: "released",
      agentId: input.agentId,
      discardedResult: input.discardResult === true,
    });
  });

  const handleReleaseIdle = Effect.fn("SwarmToolController.releaseIdle")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(releaseIdleInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can release swarm explorers.");
    const batch = yield* store.get(input.batchId);
    if (!batch || batch.parentThreadId !== parent.id) {
      return failure("The swarm batch does not belong to this task.");
    }
    const uncollected = new Set(
      batch.tasks
        .filter((task) => task.result !== null && task.collectedAt === null)
        .map((task) => task.assignedAgentId)
        .filter((agentId): agentId is string => agentId !== null),
    );
    const releasable = batch.agents.filter(
      (agent) =>
        agent.status !== "running" &&
        agent.status !== "preparing" &&
        !uncollected.has(agent.childThreadId),
    );
    const pending = batch.agents.filter(
      (agent) =>
        agent.status !== "running" &&
        agent.status !== "preparing" &&
        uncollected.has(agent.childThreadId),
    );
    if (releasable.length === 0) {
      return response({
        accepted: true,
        status: "noneReleased",
        released: [],
        pendingConfirmation: pending.map((agent) => ({
          agentId: agent.childThreadId,
          name: agent.name,
        })),
      });
    }
    const now = yield* nowIso;
    const releasedIds = new Set<string>(releasable.map((agent) => agent.childThreadId));
    yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        agents: current.agents.filter((agent) => !releasedIds.has(agent.childThreadId)),
        tasks: current.tasks.map((task) =>
          task.assignedAgentId !== null &&
          releasedIds.has(task.assignedAgentId) &&
          task.status !== "completed"
            ? { ...task, status: "pending" as const, assignedAgentId: null, updatedAt: now }
            : task,
        ),
        updatedAt: now,
      },
      result: null,
    }));
    yield* Effect.forEach(
      releasable,
      (agent) =>
        engine
          .dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`swarm-release-idle:${uuid()}`),
            threadId: agent.childThreadId,
          })
          .pipe(Effect.ignore),
      { concurrency: 4 },
    );
    return response({
      accepted: true,
      status: "released",
      released: releasable.map((agent) => ({
        agentId: agent.childThreadId,
        name: agent.name,
      })),
      pendingConfirmation: pending.map((agent) => ({
        agentId: agent.childThreadId,
        name: agent.name,
      })),
    });
  });

  const handleClose = Effect.fn("SwarmToolController.close")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(closeInput)(params.arguments);
    const parent = yield* parentContext(context);
    if (!parent) return failure("Only a principal task can close a swarm batch.");
    const batch = yield* store.get(input.batchId);
    if (!batch || batch.parentThreadId !== parent.id) {
      return failure("The swarm batch does not belong to this task.");
    }
    if (batch.status === "closed") {
      return response({ accepted: true, status: "closed", batchId: batch.id });
    }
    const uncollected = batch.tasks.filter(
      (task) => task.result !== null && task.collectedAt === null,
    );
    if (uncollected.length > 0 && input.discardResults !== true) {
      return response(
        {
          accepted: false,
          status: "confirmationRequired",
          message:
            "This batch has delivered results that have not been collected. Call swarm.collect first, or repeat swarm.close with discardResults=true to discard them.",
          batchId: batch.id,
          pendingResults: uncollected.map((task) => ({
            taskId: task.id,
            title: task.title,
            agentId: task.assignedAgentId,
            status: task.result?.status ?? null,
          })),
        },
        false,
      );
    }
    const now = yield* nowIso;
    const interruptedTasks = batch.tasks.filter(
      (task) => task.status === "pending" || task.status === "assigned",
    ).length;
    yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        status: "closed" as const,
        agents: [],
        tasks: current.tasks.map((task) => {
          if (task.status === "pending" || task.status === "assigned") {
            return {
              ...task,
              status: "interrupted" as const,
              assignedAgentId: null,
              updatedAt: now,
            };
          }
          if (input.discardResults === true && task.result !== null && task.collectedAt === null) {
            return { ...task, collectedAt: now, updatedAt: now };
          }
          return task;
        }),
        updatedAt: now,
      },
      result: null,
    }));
    // Remove the agents from the batch before stopping their sessions. The
    // supervisor then ignores every late settle event for this closed batch
    // instead of sending a delivery reminder that would start a new turn.
    yield* Effect.forEach(
      batch.agents,
      (agent) =>
        agent.status === "running" || agent.status === "preparing"
          ? engine
              .dispatch({
                type: "thread.turn.interrupt",
                commandId: CommandId.make(`swarm-close-interrupt:${uuid()}`),
                threadId: agent.childThreadId,
                createdAt: now,
              })
              .pipe(Effect.ignore)
          : Effect.void,
      { concurrency: 4 },
    );
    yield* Effect.forEach(
      batch.agents,
      (agent) =>
        engine
          .dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`swarm-close:${uuid()}`),
            threadId: agent.childThreadId,
          })
          .pipe(Effect.ignore),
      { concurrency: 4 },
    );
    yield* appendActivity({
      parentThreadId: parent.id,
      kind: "swarm.batch.closed",
      summary: `Closed swarm · ${batch.agents.length} explorers · ${interruptedTasks} tasks interrupted`,
      payload: {
        batchId: batch.id,
        releasedAgents: batch.agents.length,
        interruptedTasks,
        discardedResults: input.discardResults === true ? uncollected.length : 0,
      },
    });
    return response({
      accepted: true,
      status: "closed",
      batchId: batch.id,
      releasedAgents: batch.agents.length,
      interruptedTasks,
    });
  });

  const handleDeliver = Effect.fn("SwarmToolController.deliver")(function* (
    context: SwarmToolContext,
    params: { readonly arguments: unknown },
  ) {
    const input = yield* Schema.decodeUnknownEffect(deliverInput)(params.arguments);
    const found = yield* agentContext(context);
    if (!found) return failure("Only an active swarm explorer may deliver a result.");
    const { batch, agent } = found;
    if (!agent.taskId) return failure("This swarm explorer has no assigned task.");
    const task = batch.tasks.find((candidate) => candidate.id === agent.taskId);
    if (!task) return failure("The assigned swarm task could not be found.");
    const deliveredAt = yield* nowIso;
    const delivery: SwarmDelivery = {
      status: input.status,
      summary: input.summary.trim(),
      evidence: input.evidence?.trim() || null,
      artifacts: input.artifacts ?? [],
      deliveredAt,
    };
    const now = deliveredAt;
    const mutation = yield* store.mutate(batch.id, (current) => {
      const nextTasks = current.tasks.map((candidate) =>
        candidate.id === task.id
          ? {
              ...candidate,
              status:
                input.status === "completed"
                  ? ("completed" as const)
                  : input.status === "blocked"
                    ? ("blocked" as const)
                    : ("failed" as const),
              result: delivery,
              updatedAt: now,
            }
          : candidate,
      );
      const nextAgents = current.agents.map((candidate) =>
        candidate.childThreadId === agent.childThreadId
          ? {
              ...candidate,
              status: "idle" as const,
              taskId: null,
              delivery,
              lastError: input.status === "completed" ? null : input.summary.trim(),
              updatedAt: now,
            }
          : candidate,
      );
      const next = claimPending({ ...current, tasks: nextTasks, agents: nextAgents }, now);
      return {
        batch: next.batch,
        result: { next, task: nextTasks.find((candidate) => candidate.id === task.id)!, delivery },
      };
    });
    if (!mutation) return failure("The swarm delivery could not be stored.");
    yield* appendActivity({
      parentThreadId: batch.parentThreadId,
      kind: "swarm.agent.delivered",
      summary: `Swarm · ${agent.name} delivered ${task.title}: ${input.status}`,
      payload: {
        batchId: batch.id,
        agentId: agent.childThreadId,
        agentName: agent.name,
        taskId: task.id,
        taskTitle: task.title,
        status: input.status,
        summary: input.summary.slice(0, 500),
      },
    });
    yield* signalCoordinator({ batchId: batch.id });
    return response({
      accepted: true,
      status: "delivered",
      taskId: task.id,
      nextTask:
        mutation.result.next.assignments.find(
          (assignment) => assignment.agent.childThreadId === agent.childThreadId,
        )?.task.id ?? null,
    });
  });

  const handle = (context: SwarmToolContext, params: CodexSchema.DynamicToolCallParams) =>
    Effect.gen(function* () {
      if (params.namespace !== "swarm") {
        return failure("Unknown Erebus swarm tool.");
      }
      const found = yield* agentContext(context);
      if (found) {
        if (params.tool !== "deliver") {
          return failure("A swarm explorer may only call swarm.deliver.");
        }
        return yield* handleDeliver(context, params);
      }
      const parent = yield* parentContext(context);
      if (!parent) {
        return failure("This task is not a swarm coordinator or explorer.");
      }
      switch (params.tool) {
        case "start":
          return yield* handleParentStart(context, params);
        case "status":
          return yield* handleStatus(context, params);
        case "collect":
          return yield* handleCollect(context, params);
        case "addTasks":
          return yield* handleAddTasks(context, params);
        case "addAgents":
          return yield* handleAddAgents(context, params);
        case "revise":
          return yield* handleRevise(context, params);
        case "interrupt":
          return yield* handleInterrupt(context, params);
        case "resume":
          return yield* handleResume(context, params);
        case "relaunch":
          return yield* handleRelaunch(context, params);
        case "release":
          return yield* handleRelease(context, params);
        case "releaseIdle":
          return yield* handleReleaseIdle(context, params);
        case "close":
          return yield* handleClose(context, params);
        case "deliver":
          return failure("Only an active swarm explorer may deliver a result.");
        default:
          return failure("Unknown Erebus swarm tool.", [params.tool]);
      }
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Erebus swarm tool failed", {
          tool: params.tool,
          threadId: context.threadId,
          cause,
        }).pipe(
          Effect.as(
            failure("The swarm command could not be accepted.", [
              cause instanceof Error ? cause.message : String(cause),
            ]),
          ),
        ),
      ),
    );

  return SwarmToolController.of({
    handle,
    instructions: (isChild) =>
      Effect.succeed(
        isChild
          ? "Erebus swarm explorer contract: read-only access only; deliver with swarm.deliver before ending the turn."
          : "Erebus swarm contract: use swarm.start for broad read-only coverage; collect delivered results before release.",
      ),
  });
});

export const SwarmToolControllerLive = Layer.effect(SwarmToolController, make).pipe(
  Layer.provide(SwarmStoreLive),
);
