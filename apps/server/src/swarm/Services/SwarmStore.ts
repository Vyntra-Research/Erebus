import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ProjectionRepositoryError } from "../../persistence/Errors.ts";

export const SwarmTaskStatus = Schema.Literals([
  "pending",
  "assigned",
  "completed",
  "failed",
  "blocked",
  "interrupted",
]);
export type SwarmTaskStatus = typeof SwarmTaskStatus.Type;

export const SwarmAgentStatus = Schema.Literals([
  "preparing",
  "running",
  "idle",
  "delivered",
  "crashed",
  "blocked",
  "released",
]);
export type SwarmAgentStatus = typeof SwarmAgentStatus.Type;

export const SwarmDeliveryStatus = Schema.Literals(["completed", "failed", "blocked"]);
export type SwarmDeliveryStatus = typeof SwarmDeliveryStatus.Type;

export interface SwarmDelivery {
  readonly status: SwarmDeliveryStatus;
  readonly summary: string;
  readonly evidence: string | null;
  readonly artifacts: ReadonlyArray<string>;
  readonly deliveredAt: IsoDateTime;
}

export interface SwarmTaskState {
  readonly id: string;
  readonly sequence: number;
  readonly title: string;
  readonly description: string;
  readonly status: SwarmTaskStatus;
  readonly assignedAgentId: string | null;
  readonly result: SwarmDelivery | null;
  readonly collectedAt: IsoDateTime | null;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SwarmAgentState {
  readonly childThreadId: ThreadId;
  readonly name: string;
  readonly taskId: string | null;
  readonly status: SwarmAgentStatus;
  readonly delivery: SwarmDelivery | null;
  readonly collectedAt: IsoDateTime | null;
  readonly signaledAt: IsoDateTime | null;
  readonly lastError: string | null;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SwarmBatchState {
  readonly id: string;
  readonly parentThreadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly instruction: string;
  /**
   * Absolute read-only root for the explorers. Null means the parent's
   * workspace. It is used as the child thread's worktreePath so file reads are
   * scoped to it, and it also scopes the child's workspace-bound MCP runtimes.
   */
  readonly workspace: string | null;
  readonly status: "active" | "closed";
  readonly tasks: ReadonlyArray<SwarmTaskState>;
  readonly agents: ReadonlyArray<SwarmAgentState>;
  readonly createdAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SwarmAgentIndexEntry {
  readonly childThreadId: ThreadId;
  readonly batchId: string;
  readonly parentThreadId: ThreadId;
  readonly name: string;
  readonly createdAt: IsoDateTime;
}

export interface SwarmStoreShape {
  readonly create: (batch: SwarmBatchState) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly get: (
    batchId: string,
  ) => Effect.Effect<SwarmBatchState | null, ProjectionRepositoryError>;
  readonly listByParent: (
    parentThreadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<SwarmBatchState>, ProjectionRepositoryError>;
  readonly findByChild: (
    childThreadId: ThreadId,
  ) => Effect.Effect<SwarmAgentIndexEntry | null, ProjectionRepositoryError>;
  /**
   * Serialized read-modify-write of one batch document. The updater runs
   * inside the transaction and returns the next batch plus a result that is
   * handed back to the caller.
   */
  readonly mutate: <A>(
    batchId: string,
    updater: (batch: SwarmBatchState) => { readonly batch: SwarmBatchState; readonly result: A },
  ) => Effect.Effect<
    { readonly batch: SwarmBatchState; readonly result: A } | null,
    ProjectionRepositoryError
  >;
}

export class SwarmStore extends Context.Service<SwarmStore, SwarmStoreShape>()(
  "erebus/swarm/Services/SwarmStore",
) {}
