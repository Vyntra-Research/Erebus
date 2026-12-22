import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/**
 * Operations pipelines: reusable presets, one durable run document per
 * operation attached to a thread, and an append-only transition log.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS pipeline_presets (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      preset_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_pipeline_presets_updated
    ON pipeline_presets(updated_at DESC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS operation_runs (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      status TEXT NOT NULL,
      run_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_operation_runs_thread
    ON operation_runs(thread_id, updated_at DESC)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_operation_runs_status
    ON operation_runs(status, updated_at DESC)
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_operation_runs_one_live_per_thread
    ON operation_runs(thread_id)
    WHERE status IN ('running', 'paused', 'blocked')
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS operation_events (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      type TEXT NOT NULL,
      actor TEXT NOT NULL,
      turn_id TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_operation_events_run
    ON operation_events(run_id, seq ASC)
  `;
});
