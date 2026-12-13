import {
  CommandId,
  EventId,
  MessageId,
  ThreadSessionSetPayload,
  type OrchestrationSession,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { SwarmStore } from "../Services/SwarmStore.ts";

const nowIso = DateTime.now.pipe(Effect.map((value) => DateTime.formatIso(value)));
const decodeSession = Schema.decodeUnknownEffect(ThreadSessionSetPayload);

const deliveryReminder = (input: { readonly batchId: string; readonly taskTitle: string }) =>
  [
    "<erebus_swarm_delivery_required>",
    `Batch: ${input.batchId}`,
    `You ended your turn without calling the swarm deliver tool for: ${input.taskTitle}.`,
    "Call swarm.deliver (or swarm_deliver on the MCP fallback) now with status completed, failed, or blocked, including the bounded result and exact evidence. Do not end the turn without it.",
    "</erebus_swarm_delivery_required>",
  ].join("\n");

const appendParentActivity = Effect.fn("SwarmSupervisor.appendParentActivity")(function* (input: {
  readonly parentThreadId: ThreadId;
  readonly kind: string;
  readonly summary: string;
  readonly payload: unknown;
}) {
  const engine = yield* OrchestrationEngineService;
  const createdAt = yield* nowIso;
  yield* engine.dispatch({
    type: "thread.activity.append",
    commandId: CommandId.make(
      `swarm-supervisor:${EventId.make(`swarm-${createdAt}-${input.kind}`)}`,
    ),
    threadId: input.parentThreadId,
    activity: {
      id: EventId.make(
        `swarm-supervisor-activity:${EventId.make(`swarm-${createdAt}-${input.kind}`)}`,
      ),
      tone:
        input.kind === "swarm.agent.crashed" || input.kind === "swarm.agent.blocked"
          ? "error"
          : "info",
      kind: input.kind,
      summary: input.summary,
      payload: input.payload,
      turnId: null,
      createdAt,
    },
    createdAt,
  });
});

const make = Effect.gen(function* () {
  const store = yield* SwarmStore;
  const engine = yield* OrchestrationEngineService;
  const projections = yield* ProjectionSnapshotQuery;

  const startReminder = Effect.fn("SwarmSupervisor.startReminder")(function* (input: {
    readonly childThreadId: ThreadId;
    readonly batchId: string;
    readonly taskTitle: string;
  }) {
    const shell = Option.getOrUndefined(yield* projections.getThreadShellById(input.childThreadId));
    if (!shell) return;
    const createdAt = yield* nowIso;
    yield* engine.dispatch({
      type: "thread.turn.start",
      commandId: CommandId.make(
        `swarm-delivery-reminder:${MessageId.make(`swarm-reminder-${createdAt}`)}`,
      ),
      threadId: input.childThreadId,
      message: {
        messageId: MessageId.make(`swarm-reminder-message:${createdAt}`),
        role: "user",
        text: deliveryReminder({ batchId: input.batchId, taskTitle: input.taskTitle }),
        attachments: [],
      },
      modelSelection: shell.modelSelection,
      runtimeMode: "read-only",
      interactionMode: shell.interactionMode,
      createdAt,
    });
  });

  const onSessionSettled = Effect.fn("SwarmSupervisor.onSessionSettled")(function* (input: {
    readonly threadId: ThreadId;
    readonly session: OrchestrationSession;
  }) {
    if (
      input.session.status === "running" ||
      input.session.status === "starting" ||
      input.session.activeTurnId !== null
    ) {
      return;
    }
    const index = yield* store.findByChild(input.threadId);
    if (!index) return;
    const batch = yield* store.get(index.batchId);
    if (!batch) return;
    if (batch.status === "closed") return;
    const agent = batch.agents.find((candidate) => candidate.childThreadId === input.threadId);
    if (!agent) return;
    // A coordinator interrupt marks the agent blocked before the provider
    // session settles. Never turn that into a delivery reminder that starts a
    // new turn.
    if (agent.status === "blocked" || agent.status === "released") return;
    if (!agent.taskId) return;
    const task = batch.tasks.find((candidate) => candidate.id === agent.taskId);
    if (!task || task.result !== null) return;

    if (input.session.status === "interrupted" || input.session.status === "stopped") {
      const now = yield* nowIso;
      yield* store.mutate(batch.id, (current) => ({
        batch: {
          ...current,
          agents: current.agents.map((candidate) =>
            candidate.childThreadId === input.threadId
              ? {
                  ...candidate,
                  status: "blocked" as const,
                  lastError: "Explorer was interrupted before delivering.",
                  updatedAt: now,
                }
              : candidate,
          ),
          updatedAt: now,
        },
        result: null,
      }));
      return;
    }

    if (input.session.status === "error") {
      const now = yield* nowIso;
      yield* store.mutate(batch.id, (current) => ({
        batch: {
          ...current,
          agents: current.agents.map((candidate) =>
            candidate.childThreadId === input.threadId
              ? {
                  ...candidate,
                  status: "crashed" as const,
                  lastError: input.session.lastError ?? "Explorer session failed.",
                  updatedAt: now,
                }
              : candidate,
          ),
          updatedAt: now,
        },
        result: null,
      }));
      yield* appendParentActivity({
        parentThreadId: batch.parentThreadId,
        kind: "swarm.agent.crashed",
        summary: `Swarm · ${agent.name} crashed on ${task.title}`,
        payload: {
          batchId: batch.id,
          agentId: agent.childThreadId,
          agentName: agent.name,
          taskId: task.id,
          taskTitle: task.title,
          error: input.session.lastError,
        },
      }).pipe(Effect.ignore);
      return;
    }

    if (agent.lastError === "delivery missing") {
      const now = yield* nowIso;
      yield* store.mutate(batch.id, (current) => ({
        batch: {
          ...current,
          agents: current.agents.map((candidate) =>
            candidate.childThreadId === input.threadId
              ? { ...candidate, status: "blocked" as const, updatedAt: now }
              : candidate,
          ),
          updatedAt: now,
        },
        result: null,
      }));
      yield* appendParentActivity({
        parentThreadId: batch.parentThreadId,
        kind: "swarm.agent.blocked",
        summary: `Swarm · ${agent.name} still has no delivery for ${task.title}`,
        payload: {
          batchId: batch.id,
          agentId: agent.childThreadId,
          agentName: agent.name,
          taskId: task.id,
          taskTitle: task.title,
          error: "Turn ended without swarm.deliver after one reminder.",
        },
      }).pipe(Effect.ignore);
      return;
    }

    const now = yield* nowIso;
    yield* store.mutate(batch.id, (current) => ({
      batch: {
        ...current,
        agents: current.agents.map((candidate) =>
          candidate.childThreadId === input.threadId
            ? {
                ...candidate,
                status: "running" as const,
                lastError: "delivery missing",
                updatedAt: now,
              }
            : candidate,
        ),
        updatedAt: now,
      },
      result: null,
    }));
    yield* startReminder({
      childThreadId: input.threadId,
      batchId: batch.id,
      taskTitle: task.title,
    });
  });

  yield* Effect.forkScoped(
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      if (event.type !== "thread.session-set" || event.aggregateKind !== "thread") {
        return Effect.void;
      }
      return decodeSession(event.payload).pipe(
        Effect.flatMap((payload) =>
          onSessionSettled({
            threadId: ThreadId.make(event.aggregateId),
            session: payload.session,
          }),
        ),
        Effect.catch((cause) =>
          Effect.logWarning("Swarm delivery supervisor event failed", {
            eventId: event.eventId,
            cause,
          }),
        ),
      );
    }),
  );
});

export const SwarmSupervisorLive = Layer.effectDiscard(make);
