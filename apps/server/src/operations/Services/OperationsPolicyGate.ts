import type { PipelineSurface, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface OperationsPolicyGateShape {
  /**
   * Returns null when the thread may use the surface. Otherwise returns a
   * concise denial reason that the caller can hand back to the agent.
   */
  readonly check: (threadId: ThreadId, surface: PipelineSurface) => Effect.Effect<string | null>;
}

export class OperationsPolicyGate extends Context.Service<
  OperationsPolicyGate,
  OperationsPolicyGateShape
>()("erebus/operations/Services/OperationsPolicyGate") {}
