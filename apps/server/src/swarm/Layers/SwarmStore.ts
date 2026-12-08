import { IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import * as SqlSchema from "effect/unstable/sql/SqlSchema";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { SwarmStore, type SwarmBatchState } from "../Services/SwarmStore.ts";

const SwarmBatchRow = Schema.Struct({
  id: Schema.String,
  parentThreadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  instruction: Schema.String,
  status: Schema.Literals(["active", "closed"]),
  stateJson: Schema.String,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});

const SwarmAgentIndexRow = Schema.Struct({
  childThreadId: ThreadId,
  batchId: Schema.String,
  parentThreadId: ThreadId,
  name: Schema.String,
  createdAt: IsoDateTime,
});

const parseBatch = (row: typeof SwarmBatchRow.Type): SwarmBatchState => {
  const state = JSON.parse(row.stateJson) as {
    tasks?: SwarmBatchState["tasks"];
    agents?: SwarmBatchState["agents"];
    workspace?: unknown;
  };
  return {
    id: row.id,
    parentThreadId: row.parentThreadId,
    projectId: row.projectId,
    instruction: row.instruction,
    workspace:
      typeof state.workspace === "string" && state.workspace.length > 0 ? state.workspace : null,
    status: row.status,
    tasks: state.tasks ?? [],
    agents: state.agents ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

const encodeState = (batch: SwarmBatchState): string =>
  JSON.stringify({ workspace: batch.workspace, tasks: batch.tasks, agents: batch.agents });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const mutationPermit = yield* Semaphore.make(1);

  const createRow = SqlSchema.void({
    Request: SwarmBatchRow,
    execute: (row) => sql`
      INSERT INTO swarm_batches (
        id,
        parent_thread_id,
        project_id,
        instruction,
        status,
        state_json,
        created_at,
        updated_at
      ) VALUES (
        ${row.id},
        ${row.parentThreadId},
        ${row.projectId},
        ${row.instruction},
        ${row.status},
        ${row.stateJson},
        ${row.createdAt},
        ${row.updatedAt}
      )
    `,
  });

  const insertAgentIndexRow = SqlSchema.void({
    Request: SwarmAgentIndexRow,
    execute: (row) => sql`
      INSERT INTO swarm_agent_index (
        child_thread_id,
        batch_id,
        parent_thread_id,
        name,
        created_at
      ) VALUES (
        ${row.childThreadId},
        ${row.batchId},
        ${row.parentThreadId},
        ${row.name},
        ${row.createdAt}
      )
    `,
  });

  const getRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ id: Schema.String }),
    Result: SwarmBatchRow,
    execute: ({ id }) => sql`
      SELECT
        id,
        parent_thread_id AS "parentThreadId",
        project_id AS "projectId",
        instruction,
        status,
        state_json AS "stateJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM swarm_batches
      WHERE id = ${id}
      LIMIT 1
    `,
  });

  const listByParentRows = SqlSchema.findAll({
    Request: Schema.Struct({ parentThreadId: ThreadId }),
    Result: SwarmBatchRow,
    execute: ({ parentThreadId }) => sql`
      SELECT
        id,
        parent_thread_id AS "parentThreadId",
        project_id AS "projectId",
        instruction,
        status,
        state_json AS "stateJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM swarm_batches
      WHERE parent_thread_id = ${parentThreadId}
      ORDER BY created_at DESC, id DESC
    `,
  });

  const findByChildRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ childThreadId: ThreadId }),
    Result: SwarmAgentIndexRow,
    execute: ({ childThreadId }) => sql`
      SELECT
        child_thread_id AS "childThreadId",
        batch_id AS "batchId",
        parent_thread_id AS "parentThreadId",
        name,
        created_at AS "createdAt"
      FROM swarm_agent_index
      WHERE child_thread_id = ${childThreadId}
      LIMIT 1
    `,
  });

  const updateRow = SqlSchema.void({
    Request: SwarmBatchRow,
    execute: (row) => sql`
      UPDATE swarm_batches
      SET
        instruction = ${row.instruction},
        status = ${row.status},
        state_json = ${row.stateJson},
        updated_at = ${row.updatedAt}
      WHERE id = ${row.id}
    `,
  });

  return SwarmStore.of({
    create: (batch) =>
      mutationPermit
        .withPermits(1)(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* createRow({
                id: batch.id,
                parentThreadId: batch.parentThreadId,
                projectId: batch.projectId,
                instruction: batch.instruction,
                status: batch.status,
                stateJson: encodeState(batch),
                createdAt: batch.createdAt,
                updatedAt: batch.updatedAt,
              });
              for (const agent of batch.agents) {
                yield* insertAgentIndexRow({
                  childThreadId: agent.childThreadId,
                  batchId: batch.id,
                  parentThreadId: batch.parentThreadId,
                  name: agent.name,
                  createdAt: agent.createdAt,
                });
              }
            }),
          ),
        )
        .pipe(Effect.mapError(toPersistenceSqlError("SwarmStore.create"))),
    get: (batchId) =>
      getRow({ id: batchId }).pipe(
        Effect.map(Option.map(parseBatch)),
        Effect.map(Option.getOrNull),
        Effect.mapError(toPersistenceSqlError("SwarmStore.get")),
      ),
    listByParent: (parentThreadId) =>
      listByParentRows({ parentThreadId }).pipe(
        Effect.map((rows) => rows.map(parseBatch)),
        Effect.mapError(toPersistenceSqlError("SwarmStore.listByParent")),
      ),
    findByChild: (childThreadId) =>
      findByChildRow({ childThreadId }).pipe(
        Effect.map(Option.getOrNull),
        Effect.mapError(toPersistenceSqlError("SwarmStore.findByChild")),
      ),
    mutate: (batchId, updater) =>
      mutationPermit
        .withPermits(1)(
          sql.withTransaction(
            Effect.gen(function* () {
              const current = yield* getRow({ id: batchId });
              if (Option.isNone(current)) return null;
              const batch = parseBatch(current.value);
              const next = updater(batch);
              const row = {
                id: batch.id,
                parentThreadId: batch.parentThreadId,
                projectId: batch.projectId,
                instruction: next.batch.instruction,
                status: next.batch.status,
                stateJson: encodeState(next.batch),
                createdAt: batch.createdAt,
                updatedAt: next.batch.updatedAt,
              };
              yield* updateRow(row);
              return next;
            }),
          ),
        )
        .pipe(Effect.mapError(toPersistenceSqlError("SwarmStore.mutate"))),
  });
});

export const SwarmStoreLive = Layer.effect(SwarmStore, make);
