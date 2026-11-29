import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layerMemory()));

layer("060_OptionalProjectWorkspace", (it) => {
  it.effect("preserves existing projects and accepts organizational projects without a path", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      yield* runMigrations({ toMigrationInclusive: 59 });
      yield* sql`
        INSERT INTO projection_projects (
          project_id, title, workspace_root, scripts_json, created_at, updated_at
        ) VALUES (
          'linked-project', 'Linked project', '/work/linked', '[]',
          '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'
        )
      `;

      yield* runMigrations({ toMigrationInclusive: 60 });

      const columns = yield* sql<{ readonly name: string; readonly notnull: number }>`
        PRAGMA table_info(projection_projects)
      `;
      assert.equal(columns.find((column) => column.name === "workspace_root")?.notnull, 0);

      yield* sql`
        INSERT INTO projection_projects (
          project_id, title, workspace_root, scripts_json, created_at, updated_at
        ) VALUES (
          'portable-folder', 'Portable folder', NULL, '[]',
          '2026-11-29T01:00:00.000Z', '2026-11-29T01:00:00.000Z'
        )
      `;
      const rows = yield* sql<{
        readonly projectId: string;
        readonly workspaceRoot: string | null;
      }>`
        SELECT project_id AS projectId, workspace_root AS workspaceRoot
        FROM projection_projects
        ORDER BY project_id
      `;

      assert.deepStrictEqual(rows, [
        { projectId: "linked-project", workspaceRoot: "/work/linked" },
        { projectId: "portable-folder", workspaceRoot: null },
      ]);
    }),
  );
});
