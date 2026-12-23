import { assert, it } from "@effect/vitest";
import type {
  ModelSelection,
  OrchestrationCommand,
  OrchestrationThreadShell,
  ProviderInstanceId,
  ResearchFindingId,
  ResearchFindingReviewRecord,
  ResearchEvaluationId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";

import { ServerConfig } from "../../config.ts";
import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import {
  ProjectionSnapshotQuery,
  type ProjectionSnapshotQueryShape,
} from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import {
  FindingReviewStore,
  type FindingReviewStoreShape,
} from "../Services/FindingReviewStore.ts";
import { ResearchEvaluator } from "../Services/ResearchEvaluator.ts";
import { ResearchSupervisorLive } from "./ResearchSupervisor.ts";

it.effect("delivers Judge follow-ups with the thread model selection", () =>
  Effect.gen(function* () {
    const threadId = "thread-judge-follow-up" as ThreadId;
    const evaluationId = "evaluation-judge-follow-up" as ResearchEvaluationId;
    const findingId = "finding-judge-follow-up" as ResearchFindingId;
    const modelSelection = {
      instanceId: "codex" as ProviderInstanceId,
      model: "gpt-6-astra",
      options: [
        { id: "reasoningEffort", value: "xhigh" },
        { id: "cyberAccessProgram", value: "daybreakBlue" },
      ],
    } satisfies ModelSelection;

    const dispatched =
      yield* Deferred.make<Extract<OrchestrationCommand, { readonly type: "thread.turn.start" }>>();
    const delivered = yield* Deferred.make<void>();

    const record = {
      projectId: null,
      threadId,
      submission: { findingId, revision: 1 },
      evaluations: [
        {
          evaluationId,
          findingId,
          findingRevision: 1,
          verdict: "accepted",
          confidence: 1,
          gates: [],
          summary: "The finding is accepted.",
          nextAction: null,
          evaluatedAt: "2026-12-23T04:19:00.000Z",
        },
      ],
    } as unknown as ResearchFindingReviewRecord;

    const reviews = {
      reviewRequests: Stream.empty,
      submit: () => Effect.die("unused"),
      get: () => Effect.succeed(record),
      listByThread: () => Effect.succeed([record]),
      listUnreviewed: () => Effect.succeed([]),
      listPendingDelivery: () => Effect.succeed([record]),
      recordEvaluation: () => Effect.die("unused"),
      markDelivered: () => Deferred.succeed(delivered, undefined).pipe(Effect.asVoid),
    } as unknown as FindingReviewStoreShape;

    const engine = {
      readEvents: () => Stream.empty,
      readLatestAggregateEventType: () => Effect.succeed(null),
      dispatch: (command: OrchestrationCommand) =>
        command.type === "thread.turn.start"
          ? Deferred.succeed(dispatched, command).pipe(Effect.as({ sequence: 1 }))
          : Effect.succeed({ sequence: 1 }),
      streamDomainEvents: Stream.empty,
      latestSequence: Effect.succeed(0),
    } as unknown as typeof OrchestrationEngineService.Service;

    const threadShell = {
      id: threadId,
      title: "Judge follow-up",
      projectId: null,
      worktreePath: "/tmp/erebus-judge-follow-up",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
    } as unknown as OrchestrationThreadShell;

    const snapshots = {
      getThreadShellById: () => Effect.succeed(Option.some(threadShell)),
      getProjectShellById: () => Effect.succeed(Option.none()),
    } as unknown as ProjectionSnapshotQueryShape;

    const deps = Layer.mergeAll(
      Layer.succeed(OrchestrationEngineService, engine),
      Layer.succeed(ProjectionSnapshotQuery, snapshots),
      Layer.succeed(FindingReviewStore, reviews),
      Layer.succeed(ResearchEvaluator, { evaluateJudge: () => Effect.die("unused") } as never),
      Layer.succeed(ServerSettingsService, {} as never),
      Layer.succeed(ServerConfig, { stateDir: "/tmp/erebus-judge-follow-up-state" } as never),
      NodeServices.layer,
    );

    yield* Effect.gen(function* () {
      const command = yield* Deferred.await(dispatched);
      assert.deepStrictEqual(command.modelSelection, modelSelection);
      assert.equal(command.runtimeMode, "full-access");
      assert.include(command.message.text, 'source="judge"');
      yield* Deferred.await(delivered);
    }).pipe(Effect.provide(ResearchSupervisorLive.pipe(Layer.provide(deps))));
  }),
);
