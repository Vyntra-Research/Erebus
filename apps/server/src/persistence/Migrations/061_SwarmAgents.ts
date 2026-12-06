import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/**
 * Swarm explorers are managed child threads like co-agents, but their batch,
 * task, and delivery state lives in a small JSON document per batch so task
 * assignment stays atomic without fanning every field into its own table.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS swarm_batches (
      id TEXT PRIMARY KEY,
      parent_thread_id TEXT NOT NULL,
      project_id TEXT,
      instruction TEXT NOT NULL,
      status TEXT NOT NULL,
      state_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_swarm_batches_parent
    ON swarm_batches(parent_thread_id, created_at DESC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS swarm_agent_index (
      child_thread_id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      parent_thread_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_swarm_agent_index_parent
    ON swarm_agent_index(parent_thread_id)
  `;

  yield* sql`
    ALTER TABLE coagent_threads
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'coagent'
  `;
});
