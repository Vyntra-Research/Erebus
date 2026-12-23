import type { OperationEvent, OperationRun, PipelinePreset } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import * as SqlSchema from "effect/unstable/sql/SqlSchema";
import * as Stream from "effect/Stream";
import { ThreadId as ThreadIdSchema } from "@t3tools/contracts";

import { type ProjectionRepositoryError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { OperationsStore, type OperationEventDraft } from "../Services/OperationsStore.ts";

const PresetRow = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  presetJson: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const RunRow = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  status: Schema.String,
  runJson: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const EventRow = Schema.Struct({
  id: Schema.String,
  runId: Schema.String,
  seq: Schema.Int,
  type: Schema.String,
  actor: Schema.String,
  turnId: Schema.NullOr(Schema.String),
  payloadJson: Schema.String,
  createdAt: Schema.String,
});

const MaxSeqRow = Schema.Struct({ maxSeq: Schema.NullOr(Schema.Int) });

const parsePreset = (row: typeof PresetRow.Type): PipelinePreset => JSON.parse(row.presetJson);
const parseRun = (row: typeof RunRow.Type): OperationRun => {
  const run = JSON.parse(row.runJson) as OperationRun;
  return { ...run, threadId: ThreadIdSchema.make(row.threadId) };
};
const parseEvent = (row: typeof EventRow.Type): OperationEvent =>
  ({
    id: row.id,
    runId: row.runId,
    seq: row.seq,
    type: row.type,
    actor: row.actor,
    turnId: row.turnId as OperationEvent["turnId"],
    payload: JSON.parse(row.payloadJson),
    createdAt: row.createdAt,
  }) as OperationEvent;

const encodeEvent = (event: OperationEventDraft) => ({
  id: event.id,
  type: event.type,
  actor: event.actor,
  turnId: event.turnId,
  payloadJson: JSON.stringify(event.payload ?? null),
  createdAt: event.createdAt,
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const mutationPermit = yield* Semaphore.make(1);
  const changesPubSub = yield* PubSub.unbounded<void>();

  const listPresetRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: PresetRow,
    execute: () => sql`
      SELECT
        id,
        slug,
        name,
        preset_json AS "presetJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM pipeline_presets
      ORDER BY updated_at DESC, id DESC
    `,
  });

  const getPresetRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ id: Schema.String }),
    Result: PresetRow,
    execute: ({ id }) => sql`
      SELECT
        id,
        slug,
        name,
        preset_json AS "presetJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM pipeline_presets
      WHERE id = ${id}
      LIMIT 1
    `,
  });

  const insertPresetRow = SqlSchema.void({
    Request: PresetRow,
    execute: (row) => sql`
      INSERT INTO pipeline_presets (id, slug, name, preset_json, created_at, updated_at)
      VALUES (${row.id}, ${row.slug}, ${row.name}, ${row.presetJson}, ${row.createdAt}, ${row.updatedAt})
    `,
  });

  const updatePresetRow = SqlSchema.void({
    Request: PresetRow,
    execute: (row) => sql`
      UPDATE pipeline_presets
      SET slug = ${row.slug}, name = ${row.name}, preset_json = ${row.presetJson}, updated_at = ${row.updatedAt}
      WHERE id = ${row.id}
    `,
  });

  const deletePresetRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ id: Schema.String }),
    Result: Schema.Struct({ id: Schema.String }),
    execute: ({ id }) => sql`
      DELETE FROM pipeline_presets WHERE id = ${id} RETURNING id
    `,
  });

  const presetRow = (preset: PipelinePreset): typeof PresetRow.Type => ({
    id: preset.id,
    slug: preset.slug,
    name: preset.name,
    presetJson: JSON.stringify(preset),
    createdAt: preset.createdAt,
    updatedAt: preset.updatedAt,
  });

  const listRunRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RunRow,
    execute: () => sql`
      SELECT
        id,
        thread_id AS "threadId",
        status,
        run_json AS "runJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM operation_runs
      ORDER BY updated_at DESC, id DESC
    `,
  });

  const getRunRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ id: Schema.String }),
    Result: RunRow,
    execute: ({ id }) => sql`
      SELECT
        id,
        thread_id AS "threadId",
        status,
        run_json AS "runJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM operation_runs
      WHERE id = ${id}
      LIMIT 1
    `,
  });

  const getLiveRunRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ threadId: Schema.String }),
    Result: RunRow,
    execute: ({ threadId }) => sql`
      SELECT
        id,
        thread_id AS "threadId",
        status,
        run_json AS "runJson",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM operation_runs
      WHERE thread_id = ${threadId}
        AND status IN ('running', 'paused', 'blocked')
      ORDER BY updated_at DESC
      LIMIT 1
    `,
  });

  const insertRunRow = SqlSchema.void({
    Request: RunRow,
    execute: (row) => sql`
      INSERT INTO operation_runs (id, thread_id, status, run_json, created_at, updated_at)
      VALUES (${row.id}, ${row.threadId}, ${row.status}, ${row.runJson}, ${row.createdAt}, ${row.updatedAt})
    `,
  });

  const updateRunRow = SqlSchema.void({
    Request: RunRow,
    execute: (row) => sql`
      UPDATE operation_runs
      SET status = ${row.status}, run_json = ${row.runJson}, updated_at = ${row.updatedAt}
      WHERE id = ${row.id}
    `,
  });

  const eventRows = SqlSchema.findAll({
    Request: Schema.Struct({ runId: Schema.String }),
    Result: EventRow,
    execute: ({ runId }) => sql`
      SELECT
        id,
        run_id AS "runId",
        seq,
        type,
        actor,
        turn_id AS "turnId",
        payload_json AS "payloadJson",
        created_at AS "createdAt"
      FROM operation_events
      WHERE run_id = ${runId}
      ORDER BY seq ASC
    `,
  });

  const maxSeqRow = SqlSchema.findOneOption({
    Request: Schema.Struct({ runId: Schema.String }),
    Result: MaxSeqRow,
    execute: ({ runId }) => sql`
      SELECT MAX(seq) AS "maxSeq" FROM operation_events WHERE run_id = ${runId}
    `,
  });

  const insertEventRow = SqlSchema.void({
    Request: Schema.Struct({
      id: Schema.String,
      runId: Schema.String,
      seq: Schema.Int,
      type: Schema.String,
      actor: Schema.String,
      turnId: Schema.NullOr(Schema.String),
      payloadJson: Schema.String,
      createdAt: Schema.String,
    }),
    execute: (row) => sql`
      INSERT INTO operation_events (id, run_id, seq, type, actor, turn_id, payload_json, created_at)
      VALUES (${row.id}, ${row.runId}, ${row.seq}, ${row.type}, ${row.actor}, ${row.turnId}, ${row.payloadJson}, ${row.createdAt})
    `,
  });

  const runRow = (run: OperationRun): typeof RunRow.Type => ({
    id: run.id,
    threadId: String(run.threadId),
    status: run.status,
    runJson: JSON.stringify(run),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  });

  const appendEvents = (
    runId: string,
    events: ReadonlyArray<OperationEventDraft>,
  ): Effect.Effect<void, ProjectionRepositoryError> =>
    Effect.gen(function* () {
      if (events.length === 0) return;
      const maxRow = yield* maxSeqRow({ runId });
      let seq = Option.isSome(maxRow) ? (maxRow.value.maxSeq ?? 0) : 0;
      for (const event of events) {
        seq += 1;
        const encoded = encodeEvent(event);
        yield* insertEventRow({ ...encoded, runId, seq });
      }
    }).pipe(Effect.mapError(toPersistenceSqlError("OperationsStore.appendEvents")));

  const publishChange = PubSub.publish(changesPubSub, undefined).pipe(Effect.asVoid);

  return OperationsStore.of({
    listPresets: () =>
      listPresetRows().pipe(
        Effect.map((rows) => rows.map(parsePreset)),
        Effect.mapError(toPersistenceSqlError("OperationsStore.listPresets")),
      ),
    getPreset: (presetId) =>
      getPresetRow({ id: presetId }).pipe(
        Effect.map(Option.map(parsePreset)),
        Effect.map(Option.getOrNull),
        Effect.mapError(toPersistenceSqlError("OperationsStore.getPreset")),
      ),
    createPreset: (preset) =>
      insertPresetRow(presetRow(preset)).pipe(
        Effect.tap(() => publishChange),
        Effect.mapError(toPersistenceSqlError("OperationsStore.createPreset")),
      ),
    updatePreset: (preset) =>
      updatePresetRow(presetRow(preset)).pipe(
        Effect.tap(() => publishChange),
        Effect.mapError(toPersistenceSqlError("OperationsStore.updatePreset")),
      ),
    deletePreset: (presetId) =>
      mutationPermit
        .withPermits(1)(
          sql.withTransaction(
            Effect.gen(function* () {
              const deleted = yield* deletePresetRow({ id: presetId });
              if (Option.isSome(deleted)) {
                yield* publishChange;
                return true;
              }
              return false;
            }),
          ),
        )
        .pipe(Effect.mapError(toPersistenceSqlError("OperationsStore.deletePreset"))),
    createRun: (run, events) =>
      mutationPermit
        .withPermits(1)(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* insertRunRow(runRow(run));
              yield* appendEvents(run.id, events);
              yield* publishChange;
            }),
          ),
        )
        .pipe(Effect.mapError(toPersistenceSqlError("OperationsStore.createRun"))),
    getRun: (runId) =>
      getRunRow({ id: runId }).pipe(
        Effect.map(Option.map(parseRun)),
        Effect.map(Option.getOrNull),
        Effect.mapError(toPersistenceSqlError("OperationsStore.getRun")),
      ),
    findLiveRunByThread: (threadId) =>
      getLiveRunRow({ threadId: String(threadId) }).pipe(
        Effect.map(Option.map(parseRun)),
        Effect.map(Option.getOrNull),
        Effect.mapError(toPersistenceSqlError("OperationsStore.findLiveRunByThread")),
      ),
    listRuns: () =>
      listRunRows().pipe(
        Effect.map((rows) => rows.map(parseRun)),
        Effect.mapError(toPersistenceSqlError("OperationsStore.listRuns")),
      ),
    mutateRun: (runId, updater) =>
      mutationPermit
        .withPermits(1)(
          sql.withTransaction(
            Effect.gen(function* () {
              const currentRow = yield* getRunRow({ id: runId });
              if (Option.isNone(currentRow)) return null;
              const current = parseRun(currentRow.value);
              const next = updater(current);
              if (next === null) return null;
              yield* updateRunRow(runRow(next.run));
              yield* appendEvents(runId, next.events);
              yield* publishChange;
              return { run: next.run, result: next.result };
            }),
          ),
        )
        .pipe(Effect.mapError(toPersistenceSqlError("OperationsStore.mutateRun"))),
    listEvents: (runId) =>
      eventRows({ runId }).pipe(
        Effect.map((rows) => rows.map(parseEvent)),
        Effect.mapError(toPersistenceSqlError("OperationsStore.listEvents")),
      ),
    changes: Stream.fromPubSub(changesPubSub),
  });
});

export const OperationsStoreLive = Layer.effect(OperationsStore, make);
