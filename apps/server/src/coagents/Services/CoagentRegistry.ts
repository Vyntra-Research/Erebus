import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ProjectionRepositoryError } from "../../persistence/Errors.ts";

export const CoagentThreadLink = Schema.Struct({
  childThreadId: ThreadId,
  parentThreadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  assignment: Schema.String,
  creationMode: Schema.Literals(["blank", "fork"]),
  kind: Schema.optionalKey(Schema.Literals(["coagent", "swarm"])),
  status: Schema.Literals(["preparing", "ready", "failed", "released"]),
  error: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type CoagentThreadLink = typeof CoagentThreadLink.Type;

export interface CoagentRegistryShape {
  readonly reserve: (
    link: CoagentThreadLink,
    maxActiveChildren: number,
  ) => Effect.Effect<boolean, ProjectionRepositoryError>;
  readonly upsert: (link: CoagentThreadLink) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly getByChild: (
    childThreadId: ThreadId,
  ) => Effect.Effect<Option.Option<CoagentThreadLink>, ProjectionRepositoryError>;
  readonly listByParent: (
    parentThreadId: ThreadId,
    kind?: "coagent" | "swarm",
  ) => Effect.Effect<ReadonlyArray<CoagentThreadLink>, ProjectionRepositoryError>;
  readonly listDeletedPendingHistoryCleanup: () => Effect.Effect<
    ReadonlyArray<ThreadId>,
    ProjectionRepositoryError
  >;
  readonly listDeletedForPermanentCleanup: () => Effect.Effect<
    ReadonlyArray<ThreadId>,
    ProjectionRepositoryError
  >;
  readonly isDeletedPendingHistoryCleanup: (
    childThreadId: ThreadId,
  ) => Effect.Effect<boolean, ProjectionRepositoryError>;
  readonly markProviderHistoryDeleted: (
    childThreadId: ThreadId,
    deletedAt: string,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
  readonly isProviderHistoryDeleted: (
    childThreadId: ThreadId,
  ) => Effect.Effect<boolean, ProjectionRepositoryError>;
  readonly purgeDeleted: (
    childThreadId: ThreadId,
  ) => Effect.Effect<void, ProjectionRepositoryError>;
}

export class CoagentRegistry extends Context.Service<CoagentRegistry, CoagentRegistryShape>()(
  "erebus/coagents/Services/CoagentRegistry",
) {}
