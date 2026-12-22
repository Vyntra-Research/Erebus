import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as CodexSchema from "effect-codex-app-server/schema";

export interface OperationsToolContext {
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId;
  readonly cwd: string;
}

export interface OperationsToolControllerShape {
  readonly handle: (
    context: OperationsToolContext,
    params: CodexSchema.DynamicToolCallParams,
  ) => Effect.Effect<CodexSchema.DynamicToolCallResponse>;
  readonly instructions: (context: OperationsToolContext) => Effect.Effect<string>;
}

export class OperationsToolController extends Context.Service<
  OperationsToolController,
  OperationsToolControllerShape
>()("erebus/operations/Services/OperationsToolController") {}
