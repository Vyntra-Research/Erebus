import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/** Make a project's machine-local workspace an optional attachment. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`DROP TABLE IF EXISTS projection_projects_optional_workspace_migration`;
  yield* sql`
    CREATE TABLE projection_projects_optional_workspace_migration (
      project_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      workspace_root TEXT,
      scripts_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      default_model_selection_json TEXT,
      default_thread_env_mode TEXT,
      favicon_path TEXT
    )
  `;

  yield* sql`
    INSERT INTO projection_projects_optional_workspace_migration (
      project_id, title, workspace_root, scripts_json, created_at, updated_at,
      deleted_at, default_model_selection_json, default_thread_env_mode, favicon_path
    )
    SELECT
      project_id, title, workspace_root, scripts_json, created_at, updated_at,
      deleted_at, default_model_selection_json, default_thread_env_mode, favicon_path
    FROM projection_projects
  `;

  yield* sql`DROP TABLE projection_projects`;
  yield* sql`
    ALTER TABLE projection_projects_optional_workspace_migration
    RENAME TO projection_projects
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_projection_projects_updated_at
    ON projection_projects(updated_at)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_projection_projects_workspace_root_deleted_at
    ON projection_projects(workspace_root, deleted_at)
  `;
});
