import type { PipelineSurface } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { OperationsStore } from "../Services/OperationsStore.ts";
import { OperationsPolicyGate } from "../Services/OperationsPolicyGate.ts";

const make = Effect.gen(function* () {
  const store = yield* OperationsStore;

  return OperationsPolicyGate.of({
    check: (threadId, surface: PipelineSurface) =>
      store.findLiveRunByThread(threadId).pipe(
        Effect.map((run) => {
          if (!run) return null;
          if (run.policy.allowedSurfaces.includes(surface)) return null;
          return `Operation policy for "${run.presetName}" does not allow the ${surface} surface.`;
        }),
        Effect.catch((cause) =>
          Effect.logWarning("Failed to evaluate operations policy gate", {
            threadId,
            surface,
            cause,
          }).pipe(Effect.as(null)),
        ),
      ),
  });
});

export const OperationsPolicyGateLive = Layer.effect(OperationsPolicyGate, make);
