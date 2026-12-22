import { ThreadId, ThreadSessionSetPayload } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine.ts";
import { OperationsService } from "../Services/OperationsService.ts";

const decodeSession = Schema.decodeUnknownEffect(ThreadSessionSetPayload);

const make = Effect.gen(function* () {
  const service = yield* OperationsService;
  const engine = yield* OrchestrationEngineService;

  yield* service
    .reconcileStartup()
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Operations startup reconciliation failed", { cause }),
      ),
    );

  yield* Effect.forkScoped(
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      if (event.aggregateKind !== "thread") {
        return Effect.void;
      }
      const threadId = ThreadId.make(event.aggregateId);
      if (event.type === "thread.turn-interrupt-requested") {
        return service.handleThreadInterrupt({ threadId, createdAt: event.occurredAt }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Operations interrupt supervisor event failed", {
              eventId: event.eventId,
              threadId: event.aggregateId,
              cause,
            }),
          ),
        );
      }
      if (event.type !== "thread.session-set") {
        return Effect.void;
      }
      return decodeSession(event.payload).pipe(
        Effect.flatMap((payload) =>
          service.handleSessionSet({
            threadId,
            session: payload.session,
          }),
        ),
        Effect.catch((cause) =>
          Effect.logWarning("Operations supervisor event failed", {
            eventId: event.eventId,
            threadId: event.aggregateId,
            cause,
          }),
        ),
      );
    }),
  );
});

export const OperationsSupervisorLive = Layer.effectDiscard(make);
