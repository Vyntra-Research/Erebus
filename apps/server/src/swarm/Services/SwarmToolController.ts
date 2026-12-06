import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as CodexSchema from "effect-codex-app-server/schema";

export interface SwarmToolContext {
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId;
  readonly cwd: string;
}

export interface SwarmToolControllerShape {
  readonly handle: (
    context: SwarmToolContext,
    params: CodexSchema.DynamicToolCallParams,
  ) => Effect.Effect<CodexSchema.DynamicToolCallResponse>;
  readonly instructions: (isChild: boolean) => Effect.Effect<string>;
}

export class SwarmToolController extends Context.Service<
  SwarmToolController,
  SwarmToolControllerShape
>()("erebus/swarm/Services/SwarmToolController") {}
