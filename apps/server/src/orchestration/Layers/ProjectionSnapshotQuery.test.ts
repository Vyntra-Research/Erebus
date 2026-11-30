import {
  CommandId,
  CheckpointRef,
  EventId,
  MessageId,
  OrchestrationProposedPlanId,
  OrchestrationThreadDetailSnapshot,
  type OrchestrationThread,
  ProjectId,
  ThreadId,
  TurnId,
  ProviderInstanceId,
  ThreadSyncImportStageId,
} from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { SqlitePersistenceMemory } from "../../persistence/Layers/Sqlite.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import { ORCHESTRATION_PROJECTOR_NAMES } from "./ProjectionPipeline.ts";
import { OrchestrationProjectionSnapshotQueryLive } from "./ProjectionSnapshotQuery.ts";
import * as ThreadBackgroundLiveness from "../ThreadBackgroundLiveness.ts";
import * as ThreadPlanProgress from "../ThreadPlanProgress.ts";
import { ProjectionSnapshotQuery } from "../Services/ProjectionSnapshotQuery.ts";
import { decideOrchestrationCommand } from "../decider.ts";
import { encodeThreadDetailPageCursor } from "../threadDetailCursor.ts";

const asProjectId = (value: string): ProjectId => ProjectId.make(value);
const asTurnId = (value: string): TurnId => TurnId.make(value);
const asMessageId = (value: string): MessageId => MessageId.make(value);
const asEventId = (value: string): EventId => EventId.make(value);
const asCheckpointRef = (value: string): CheckpointRef => CheckpointRef.make(value);
const asPlanId = (value: string): OrchestrationProposedPlanId =>
  OrchestrationProposedPlanId.make(value);

const projectionSnapshotLayer = it.layer(
  OrchestrationProjectionSnapshotQueryLive.pipe(
    Layer.provide(ThreadBackgroundLiveness.layer),
    Layer.provide(ThreadPlanProgress.layer),
    Layer.provideMerge(RepositoryIdentityResolver.layer),
    Layer.provideMerge(SqlitePersistenceMemory),
    Layer.provideMerge(NodeServices.layer),
  ),
);

projectionSnapshotLayer("ProjectionSnapshotQuery", (it) => {
  it.effect("hydrates read model from projection tables and computes snapshot sequence", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_state`;
      yield* sql`DELETE FROM projection_thread_proposed_plans`;
      yield* sql`DELETE FROM projection_turns`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-1',
          'Project 1',
          '/tmp/project-1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[{"id":"script-1","name":"Build","command":"bun run build","icon":"build","runOnWorktreeCreate":false}]',
          '2026-02-24T00:00:00.000Z',
          '2026-02-24T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          linked_pull_request_json,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          pinned_at,
          pin_order_key,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'thread-1',
          'project-1',
          'Thread 1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          NULL,
          NULL,
          '{"projectId":"project-1","repository":"pingdotgg/t3code","number":42,"url":"https://github.com/pingdotgg/t3code/pull/42"}',
          'turn-1',
          '2026-02-24T00:00:04.000Z',
          1,
          0,
          0,
          '2026-02-24T00:00:01.000Z',
          'gm',
          '2026-02-24T00:00:02.000Z',
          '2026-02-24T00:00:03.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id,
          thread_id,
          turn_id,
          role,
          text,
          is_streaming,
          created_at,
          updated_at
        )
        VALUES (
          'message-1',
          'thread-1',
          'turn-1',
          'assistant',
          'hello from projection',
          0,
          '2026-02-24T00:00:04.000Z',
          '2026-02-24T00:00:05.000Z'
        )
      `;

      yield* sql`
        INSERT INTO projection_thread_proposed_plans (
          plan_id,
          thread_id,
          turn_id,
          plan_markdown,
          implemented_at,
          implementation_thread_id,
          created_at,
          updated_at
        )
        VALUES (
          'plan-1',
          'thread-1',
          'turn-1',
          '# Ship it',
          '2026-02-24T00:00:05.500Z',
          'thread-2',
          '2026-02-24T00:00:05.000Z',
          '2026-02-24T00:00:05.500Z'
        )
      `;

      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id,
          thread_id,
          turn_id,
          tone,
          kind,
          summary,
          payload_json,
          created_at
        )
        VALUES (
          'activity-1',
          'thread-1',
          'turn-1',
          'info',
          'runtime.note',
          'provider started',
          '{"stage":"start"}',
          '2026-02-24T00:00:06.000Z'
        )
      `;

      yield* sql`
        INSERT INTO projection_thread_sessions (
          thread_id,
          status,
          provider_name,
          provider_session_id,
          provider_thread_id,
          runtime_mode,
          active_turn_id,
          last_error,
          updated_at
        )
        VALUES (
          'thread-1',
          'running',
          'codex',
          'provider-session-1',
          'provider-thread-1',
          'approval-required',
          'turn-1',
          NULL,
          '2026-02-24T00:00:07.000Z'
        )
      `;

      yield* sql`
        INSERT INTO projection_turns (
          thread_id,
          turn_id,
          pending_message_id,
          source_proposed_plan_thread_id,
          source_proposed_plan_id,
          assistant_message_id,
          state,
          requested_at,
          started_at,
          completed_at,
          checkpoint_turn_count,
          checkpoint_ref,
          checkpoint_status,
          checkpoint_files_json
        )
        VALUES (
          'thread-1',
          'turn-1',
          NULL,
          'thread-1',
          'plan-1',
          'message-1',
          'completed',
          '2026-02-24T00:00:08.000Z',
          '2026-02-24T00:00:08.000Z',
          '2026-02-24T00:00:08.000Z',
          1,
          'checkpoint-1',
          'ready',
          '[{"path":"README.md","kind":"modified","additions":2,"deletions":1}]'
        )
      `;

      let sequence = 5;
      for (const projector of Object.values(ORCHESTRATION_PROJECTOR_NAMES)) {
        yield* sql`
          INSERT INTO projection_state (
            projector,
            last_applied_sequence,
            updated_at
          )
          VALUES (
            ${projector},
            ${sequence},
            '2026-02-24T00:00:09.000Z'
          )
        `;
        sequence += 1;
      }

      const snapshot = yield* snapshotQuery.getSnapshot();

      // The import projector is intentionally excluded from read-model
      // consistency, so the first required projector now starts at 6.
      assert.equal(snapshot.snapshotSequence, 6);
      assert.equal(snapshot.updatedAt, "2026-02-24T00:00:09.000Z");
      assert.deepEqual(snapshot.projects, [
        {
          id: asProjectId("project-1"),
          title: "Project 1",
          workspaceRoot: "/tmp/project-1",
          repositoryIdentity: null,
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5-codex",
          },
          faviconPath: null,
          scripts: [
            {
              id: "script-1",
              name: "Build",
              command: "bun run build",
              icon: "build",
              runOnWorktreeCreate: false,
            },
          ],
          defaultThreadEnvMode: null,
          createdAt: "2026-02-24T00:00:00.000Z",
          updatedAt: "2026-02-24T00:00:01.000Z",
          deletedAt: null,
        },
      ]);
      assert.deepEqual(snapshot.threads, [
        {
          id: ThreadId.make("thread-1"),
          projectId: asProjectId("project-1"),
          title: "Thread 1",
          coagent: null,
          modelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5-codex",
          },
          interactionMode: "default",
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
          linkedPullRequest: {
            projectId: asProjectId("project-1"),
            repository: "pingdotgg/t3code",
            number: 42,
            url: "https://github.com/pingdotgg/t3code/pull/42",
          },
          latestTurn: {
            turnId: asTurnId("turn-1"),
            state: "completed",
            requestedAt: "2026-02-24T00:00:08.000Z",
            startedAt: "2026-02-24T00:00:08.000Z",
            completedAt: "2026-02-24T00:00:08.000Z",
            assistantMessageId: asMessageId("message-1"),
            sourceProposedPlan: {
              threadId: ThreadId.make("thread-1"),
              planId: "plan-1",
            },
          },
          createdAt: "2026-02-24T00:00:02.000Z",
          updatedAt: "2026-02-24T00:00:03.000Z",
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          unsettledAt: null,
          snoozedUntil: null,
          snoozedAt: null,
          pinnedAt: "2026-02-24T00:00:01.000Z",
          pinOrderKey: "gm",
          titleRegeneration: null,
          deletedAt: null,
          messages: [
            {
              id: asMessageId("message-1"),
              role: "assistant",
              text: "hello from projection",
              turnId: asTurnId("turn-1"),
              streaming: false,
              createdAt: "2026-02-24T00:00:04.000Z",
              updatedAt: "2026-02-24T00:00:05.000Z",
            },
          ],
          proposedPlans: [
            {
              id: "plan-1",
              turnId: asTurnId("turn-1"),
              planMarkdown: "# Ship it",
              implementedAt: "2026-02-24T00:00:05.500Z",
              implementationThreadId: ThreadId.make("thread-2"),
              createdAt: "2026-02-24T00:00:05.000Z",
              updatedAt: "2026-02-24T00:00:05.500Z",
            },
          ],
          activities: [
            {
              id: asEventId("activity-1"),
              tone: "info",
              kind: "runtime.note",
              summary: "provider started",
              payload: { stage: "start" },
              turnId: asTurnId("turn-1"),
              createdAt: "2026-02-24T00:00:06.000Z",
            },
          ],
          checkpoints: [
            {
              turnId: asTurnId("turn-1"),
              checkpointTurnCount: 1,
              checkpointRef: asCheckpointRef("checkpoint-1"),
              status: "ready",
              files: [{ path: "README.md", kind: "modified", additions: 2, deletions: 1 }],
              assistantMessageId: asMessageId("message-1"),
              completedAt: "2026-02-24T00:00:08.000Z",
            },
          ],
          session: {
            threadId: ThreadId.make("thread-1"),
            status: "running",
            providerName: "codex",
            runtimeMode: "approval-required",
            activeTurnId: asTurnId("turn-1"),
            lastError: null,
            updatedAt: "2026-02-24T00:00:07.000Z",
          },
        },
      ]);

      const shellSnapshot = yield* snapshotQuery.getShellSnapshot();
      assert.equal(shellSnapshot.snapshotSequence, 6);
      assert.deepEqual(shellSnapshot.projects, [
        {
          id: asProjectId("project-1"),
          title: "Project 1",
          workspaceRoot: "/tmp/project-1",
          repositoryIdentity: null,
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5-codex",
          },
          faviconPath: null,
          scripts: [
            {
              id: "script-1",
              name: "Build",
              command: "bun run build",
              icon: "build",
              runOnWorktreeCreate: false,
            },
          ],
          defaultThreadEnvMode: null,
          createdAt: "2026-02-24T00:00:00.000Z",
          updatedAt: "2026-02-24T00:00:01.000Z",
        },
      ]);
      assert.deepEqual(shellSnapshot.threads, [
        {
          id: ThreadId.make("thread-1"),
          projectId: asProjectId("project-1"),
          title: "Thread 1",
          modelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5-codex",
          },
          interactionMode: "default",
          runtimeMode: "full-access",
          branch: null,
          coagent: null,
          worktreePath: null,
          linkedPullRequest: {
            projectId: asProjectId("project-1"),
            repository: "pingdotgg/t3code",
            number: 42,
            url: "https://github.com/pingdotgg/t3code/pull/42",
          },
          latestTurn: {
            turnId: asTurnId("turn-1"),
            state: "completed",
            requestedAt: "2026-02-24T00:00:08.000Z",
            startedAt: "2026-02-24T00:00:08.000Z",
            completedAt: "2026-02-24T00:00:08.000Z",
            assistantMessageId: asMessageId("message-1"),
            sourceProposedPlan: {
              threadId: ThreadId.make("thread-1"),
              planId: "plan-1",
            },
          },
          createdAt: "2026-02-24T00:00:02.000Z",
          updatedAt: "2026-02-24T00:00:03.000Z",
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          unsettledAt: null,
          snoozedUntil: null,
          snoozedAt: null,
          pinnedAt: "2026-02-24T00:00:01.000Z",
          pinOrderKey: "gm",
          titleRegeneration: null,
          session: {
            threadId: ThreadId.make("thread-1"),
            status: "running",
            providerName: "codex",
            runtimeMode: "approval-required",
            activeTurnId: asTurnId("turn-1"),
            lastError: null,
            updatedAt: "2026-02-24T00:00:07.000Z",
          },
          latestUserMessageAt: "2026-02-24T00:00:04.000Z",
          hasPendingApprovals: true,
          hasPendingUserInput: false,
          hasActionableProposedPlan: false,
          backgroundLiveness: null,
          planProgress: null,
        },
      ]);

      const threadDetail = yield* snapshotQuery.getThreadDetailById(ThreadId.make("thread-1"));
      assert.equal(threadDetail._tag, "Some");
      if (threadDetail._tag === "Some") {
        assert.deepEqual(threadDetail.value, snapshot.threads[0]);
      }
    }),
  );

  it.effect("keeps archived threads out of the main shell snapshot", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-archive-test',
          'Archive Test',
          '/tmp/archive-test',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-04-06T00:00:00.000Z',
          '2026-04-06T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES
          (
            'thread-active',
            'project-archive-test',
            'Active Thread',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            NULL,
            0,
            0,
            0,
            '2026-04-06T00:00:02.000Z',
            '2026-04-06T00:00:03.000Z',
            NULL,
            NULL
          ),
          (
            'thread-archived',
            'project-archive-test',
            'Archived Thread',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            NULL,
            0,
            0,
            0,
            '2026-04-06T00:00:04.000Z',
            '2026-04-06T00:00:05.000Z',
            '2026-04-06T00:00:06.000Z',
            NULL
          )
      `;

      yield* sql`
        INSERT INTO projection_state (projector, last_applied_sequence, updated_at)
        VALUES
          (${ORCHESTRATION_PROJECTOR_NAMES.projects}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threads}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadMessages}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadProposedPlans}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadActivities}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadSessions}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.checkpoints}, 4, '2026-04-06T00:00:07.000Z')
      `;

      const shellSnapshot = yield* snapshotQuery.getShellSnapshot();
      assert.deepEqual(
        shellSnapshot.threads.map((thread) => thread.id),
        [ThreadId.make("thread-active")],
      );

      const archivedShellSnapshot = yield* snapshotQuery.getArchivedShellSnapshot();
      assert.deepEqual(
        archivedShellSnapshot.threads.map((thread) => thread.id),
        [ThreadId.make("thread-archived")],
      );
      assert.equal(archivedShellSnapshot.threads[0]?.archivedAt, "2026-04-06T00:00:06.000Z");
    }),
  );

  it.effect("keeps settled threads in the shell snapshot with non-null settlement fields", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-settled-test',
          'Settled Test',
          '/tmp/settled-test',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-04-06T00:00:00.000Z',
          '2026-04-06T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          archived_at,
          settled_override,
          settled_at,
          deleted_at
        )
        VALUES (
          'thread-settled',
          'project-settled-test',
          'Settled Thread',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          NULL,
          NULL,
          NULL,
          NULL,
          0,
          0,
          0,
          '2026-04-06T00:00:02.000Z',
          '2026-04-06T00:00:05.000Z',
          NULL,
          'settled',
          '2026-04-06T00:00:04.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_state (projector, last_applied_sequence, updated_at)
        VALUES
          (${ORCHESTRATION_PROJECTOR_NAMES.projects}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threads}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadMessages}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadProposedPlans}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadActivities}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadSessions}, 4, '2026-04-06T00:00:07.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.checkpoints}, 4, '2026-04-06T00:00:07.000Z')
      `;

      // Settled ≠ archived: the thread must appear in the LIVE shell
      // snapshot, carrying its settlement fields through the row aliases.
      const shellSnapshot = yield* snapshotQuery.getShellSnapshot();
      assert.deepEqual(
        shellSnapshot.threads.map((thread) => thread.id),
        [ThreadId.make("thread-settled")],
      );
      assert.equal(shellSnapshot.threads[0]?.settledOverride, "settled");
      assert.equal(shellSnapshot.threads[0]?.settledAt, "2026-04-06T00:00:04.000Z");

      // And the full command read model carries them too.
      const readModel = yield* snapshotQuery.getCommandReadModel();
      const thread = readModel.threads.find(
        (candidate) => candidate.id === ThreadId.make("thread-settled"),
      );
      assert.equal(thread?.settledOverride, "settled");
      assert.equal(thread?.settledAt, "2026-04-06T00:00:04.000Z");
    }),
  );

  it.effect(
    "reads targeted project, thread, and count queries without hydrating the full snapshot",
    () =>
      Effect.gen(function* () {
        const snapshotQuery = yield* ProjectionSnapshotQuery;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`DELETE FROM projection_projects`;
        yield* sql`DELETE FROM projection_threads`;
        yield* sql`DELETE FROM projection_turns`;

        yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES
          (
            'project-active',
            'Active Project',
            '/tmp/workspace',
            '{"provider":"codex","model":"gpt-5-codex"}',
            '[]',
            '2026-03-01T00:00:00.000Z',
            '2026-03-01T00:00:01.000Z',
            NULL
          ),
          (
            'project-deleted',
            'Deleted Project',
            '/tmp/deleted',
            NULL,
            '[]',
            '2026-03-01T00:00:02.000Z',
            '2026-03-01T00:00:03.000Z',
            '2026-03-01T00:00:04.000Z'
          )
      `;

        yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES
          (
            'thread-first',
            'project-active',
            'First Thread',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            '2026-03-01T00:00:05.000Z',
            '2026-03-01T00:00:06.000Z',
            NULL,
            NULL
          ),
          (
            'thread-second',
            'project-active',
            'Second Thread',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            '2026-03-01T00:00:07.000Z',
            '2026-03-01T00:00:08.000Z',
            NULL,
            NULL
          ),
          (
            'thread-deleted',
            'project-active',
            'Deleted Thread',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            '2026-03-01T00:00:09.000Z',
            '2026-03-01T00:00:10.000Z',
            NULL,
            '2026-03-01T00:00:11.000Z'
          )
      `;

        const counts = yield* snapshotQuery.getCounts();
        assert.deepEqual(counts, {
          projectCount: 2,
          threadCount: 3,
        });

        const project = yield* snapshotQuery.getActiveProjectByWorkspaceRoot("/tmp/workspace");
        assert.equal(project._tag, "Some");
        if (project._tag === "Some") {
          assert.equal(project.value.id, asProjectId("project-active"));
        }

        const missingProject = yield* snapshotQuery.getActiveProjectByWorkspaceRoot("/tmp/missing");
        assert.equal(missingProject._tag, "None");

        const firstThreadId = yield* snapshotQuery.getFirstActiveThreadIdByProjectId(
          asProjectId("project-active"),
        );
        assert.equal(firstThreadId._tag, "Some");
        if (firstThreadId._tag === "Some") {
          assert.equal(firstThreadId.value, ThreadId.make("thread-first"));
        }
      }),
  );

  it.effect("reads single-thread checkpoint context without hydrating unrelated threads", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_turns`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-context',
          'Context Project',
          '/tmp/context-workspace',
          NULL,
          '[]',
          '2026-03-02T00:00:00.000Z',
          '2026-03-02T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES (
          'thread-context',
          'project-context',
          'Context Thread',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          'feature/perf',
          '/tmp/context-worktree',
          NULL,
          '2026-03-02T00:00:02.000Z',
          '2026-03-02T00:00:03.000Z',
          NULL,
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_turns (
          thread_id,
          turn_id,
          pending_message_id,
          source_proposed_plan_thread_id,
          source_proposed_plan_id,
          assistant_message_id,
          state,
          requested_at,
          started_at,
          completed_at,
          checkpoint_turn_count,
          checkpoint_ref,
          checkpoint_status,
          checkpoint_files_json
        )
        VALUES
          (
            'thread-context',
            'turn-1',
            NULL,
            NULL,
            NULL,
            NULL,
            'completed',
            '2026-03-02T00:00:04.000Z',
            '2026-03-02T00:00:04.000Z',
            '2026-03-02T00:00:04.000Z',
            1,
            'checkpoint-a',
            'ready',
            '[]'
          ),
          (
            'thread-context',
            'turn-2',
            NULL,
            NULL,
            NULL,
            NULL,
            'completed',
            '2026-03-02T00:00:05.000Z',
            '2026-03-02T00:00:05.000Z',
            '2026-03-02T00:00:05.000Z',
            2,
            'checkpoint-b',
            'ready',
            '[]'
          )
      `;

      const context = yield* snapshotQuery.getThreadCheckpointContext(
        ThreadId.make("thread-context"),
      );
      assert.equal(context._tag, "Some");
      if (context._tag === "Some") {
        assert.deepEqual(context.value, {
          threadId: ThreadId.make("thread-context"),
          projectId: asProjectId("project-context"),
          workspaceRoot: "/tmp/context-workspace",
          worktreePath: "/tmp/context-worktree",
          checkpoints: [
            {
              turnId: asTurnId("turn-1"),
              checkpointTurnCount: 1,
              checkpointRef: asCheckpointRef("checkpoint-a"),
              status: "ready",
              files: [],
              assistantMessageId: null,
              completedAt: "2026-03-02T00:00:04.000Z",
            },
            {
              turnId: asTurnId("turn-2"),
              checkpointTurnCount: 2,
              checkpointRef: asCheckpointRef("checkpoint-b"),
              status: "ready",
              files: [],
              assistantMessageId: null,
              completedAt: "2026-03-02T00:00:05.000Z",
            },
          ],
        });
      }
    }),
  );

  it.effect("keeps thread detail activity ordering consistent with shell snapshot ordering", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_thread_activities`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-1',
          'Project 1',
          '/tmp/project-1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-04-01T00:00:00.000Z',
          '2026-04-01T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'thread-1',
          'project-1',
          'Thread 1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          NULL,
          NULL,
          NULL,
          NULL,
          0,
          0,
          0,
          '2026-04-01T00:00:02.000Z',
          '2026-04-01T00:00:03.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id,
          thread_id,
          turn_id,
          tone,
          kind,
          summary,
          payload_json,
          sequence,
          created_at
        )
        VALUES
          (
            'activity-unsequenced',
            'thread-1',
            NULL,
            'info',
            'runtime.note',
            'unsequenced first',
            '{"source":"unsequenced"}',
            NULL,
            '2026-04-01T00:00:06.000Z'
          ),
          (
            'activity-sequence-2',
            'thread-1',
            NULL,
            'info',
            'runtime.note',
            'sequence two',
            '{"source":"sequence-2"}',
            2,
            '2026-04-01T00:00:04.000Z'
          ),
          (
            'activity-sequence-1',
            'thread-1',
            NULL,
            'info',
            'runtime.note',
            'sequence one',
            '{"source":"sequence-1"}',
            1,
            '2026-04-01T00:00:05.000Z'
          )
      `;

      const snapshot = yield* snapshotQuery.getSnapshot();
      const threadDetail = yield* snapshotQuery.getThreadDetailById(ThreadId.make("thread-1"));

      assert.equal(threadDetail._tag, "Some");
      if (threadDetail._tag === "Some") {
        assert.deepEqual(threadDetail.value.activities, snapshot.threads[0]?.activities ?? []);
      }

      assert.deepEqual(snapshot.threads[0]?.activities ?? [], [
        {
          id: asEventId("activity-unsequenced"),
          tone: "info",
          kind: "runtime.note",
          summary: "unsequenced first",
          payload: { source: "unsequenced" },
          turnId: null,
          createdAt: "2026-04-01T00:00:06.000Z",
        },
        {
          id: asEventId("activity-sequence-1"),
          tone: "info",
          kind: "runtime.note",
          summary: "sequence one",
          payload: { source: "sequence-1" },
          turnId: null,
          sequence: 1,
          createdAt: "2026-04-01T00:00:05.000Z",
        },
        {
          id: asEventId("activity-sequence-2"),
          tone: "info",
          kind: "runtime.note",
          summary: "sequence two",
          payload: { source: "sequence-2" },
          turnId: null,
          sequence: 2,
          createdAt: "2026-04-01T00:00:04.000Z",
        },
      ]);
    }),
  );

  it.effect("uses projection_threads.latest_turn_id for targeted thread latest turn queries", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_turns`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-1',
          'Project 1',
          '/tmp/project-1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-04-02T00:00:00.000Z',
          '2026-04-02T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES (
          'thread-1',
          'project-1',
          'Thread 1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          NULL,
          NULL,
          'turn-running',
          '2026-04-02T00:00:04.000Z',
          0,
          0,
          0,
          '2026-04-02T00:00:02.000Z',
          '2026-04-02T00:00:03.000Z',
          NULL,
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_turns (
          thread_id,
          turn_id,
          pending_message_id,
          source_proposed_plan_thread_id,
          source_proposed_plan_id,
          assistant_message_id,
          state,
          requested_at,
          started_at,
          completed_at,
          checkpoint_turn_count,
          checkpoint_ref,
          checkpoint_status,
          checkpoint_files_json
        )
        VALUES
          (
            'thread-1',
            'turn-completed',
            'message-user-1',
            NULL,
            NULL,
            'message-assistant-1',
            'completed',
            '2026-04-02T00:00:05.000Z',
            '2026-04-02T00:00:06.000Z',
            '2026-04-02T00:00:20.000Z',
            5,
            'checkpoint-5',
            'ready',
            '[]'
          ),
          (
            'thread-1',
            'turn-running',
            'message-user-2',
            NULL,
            NULL,
            NULL,
            'running',
            '2026-04-02T00:00:30.000Z',
            '2026-04-02T00:00:30.000Z',
            NULL,
            NULL,
            NULL,
            NULL,
            '[]'
          )
      `;

      const threadShell = yield* snapshotQuery.getThreadShellById(ThreadId.make("thread-1"));
      assert.equal(threadShell._tag, "Some");
      if (threadShell._tag === "Some") {
        assert.equal(threadShell.value.latestTurn?.turnId, asTurnId("turn-running"));
        assert.equal(threadShell.value.latestTurn?.state, "running");
        assert.equal(threadShell.value.latestTurn?.startedAt, "2026-04-02T00:00:30.000Z");
      }

      const threadDetail = yield* snapshotQuery.getThreadDetailById(ThreadId.make("thread-1"));
      assert.equal(threadDetail._tag, "Some");
      if (threadDetail._tag === "Some") {
        assert.equal(threadDetail.value.latestTurn?.turnId, asTurnId("turn-running"));
        assert.equal(threadDetail.value.latestTurn?.state, "running");
        assert.equal(threadDetail.value.latestTurn?.startedAt, "2026-04-02T00:00:30.000Z");
      }
    }),
  );

  it.effect("uses projection_threads.latest_turn_id for bulk command and shell snapshots", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_turns`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-1',
          'Project 1',
          '/tmp/project-1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-04-03T00:00:00.000Z',
          '2026-04-03T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES (
          'thread-1',
          'project-1',
          'Thread 1',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          NULL,
          NULL,
          'turn-running',
          '2026-04-03T00:00:04.000Z',
          0,
          0,
          0,
          '2026-04-03T00:00:02.000Z',
          '2026-04-03T00:00:03.000Z',
          NULL,
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_turns (
          thread_id,
          turn_id,
          pending_message_id,
          source_proposed_plan_thread_id,
          source_proposed_plan_id,
          assistant_message_id,
          state,
          requested_at,
          started_at,
          completed_at,
          checkpoint_turn_count,
          checkpoint_ref,
          checkpoint_status,
          checkpoint_files_json
        )
        VALUES
          (
            'thread-1',
            'turn-running',
            'message-user-2',
            NULL,
            NULL,
            NULL,
            'running',
            '2026-04-03T00:00:30.000Z',
            '2026-04-03T00:00:30.000Z',
            NULL,
            NULL,
            NULL,
            NULL,
            '[]'
          ),
          (
            'thread-1',
            'turn-completed',
            'message-user-1',
            NULL,
            NULL,
            'message-assistant-1',
            'completed',
            '2026-04-03T00:00:05.000Z',
            '2026-04-03T00:00:06.000Z',
            '2026-04-03T00:00:20.000Z',
            NULL,
            NULL,
            NULL,
            '[]'
          )
      `;

      yield* sql`
        INSERT INTO projection_state (projector, last_applied_sequence, updated_at)
        VALUES
          (${ORCHESTRATION_PROJECTOR_NAMES.projects}, 3, '2026-04-03T00:00:40.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threads}, 3, '2026-04-03T00:00:40.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadMessages}, 3, '2026-04-03T00:00:40.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadProposedPlans}, 3, '2026-04-03T00:00:40.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadActivities}, 3, '2026-04-03T00:00:40.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.threadSessions}, 3, '2026-04-03T00:00:40.000Z'),
          (${ORCHESTRATION_PROJECTOR_NAMES.checkpoints}, 3, '2026-04-03T00:00:40.000Z')
      `;

      const commandReadModel = yield* snapshotQuery.getCommandReadModel();
      assert.equal(commandReadModel.threads[0]?.latestTurn?.turnId, asTurnId("turn-running"));
      assert.equal(commandReadModel.threads[0]?.latestTurn?.state, "running");

      const shellSnapshot = yield* snapshotQuery.getShellSnapshot();
      assert.equal(shellSnapshot.threads[0]?.latestTurn?.turnId, asTurnId("turn-running"));
      assert.equal(shellSnapshot.threads[0]?.latestTurn?.state, "running");

      const fullSnapshot = yield* snapshotQuery.getSnapshot();
      assert.equal(fullSnapshot.threads[0]?.latestTurn?.turnId, asTurnId("turn-running"));
      assert.equal(fullSnapshot.threads[0]?.latestTurn?.state, "running");
    }),
  );

  it.effect("keeps deleted project and thread tombstones in the command read model", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_turns`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-deleted',
          'Deleted Project',
          '/tmp/deleted-project',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-04-05T00:00:00.000Z',
          '2026-04-05T00:00:01.000Z',
          '2026-04-05T00:00:02.000Z'
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES (
          'thread-deleted',
          'project-deleted',
          'Deleted Thread',
          '{"provider":"codex","model":"gpt-5-codex"}',
          'full-access',
          'default',
          NULL,
          NULL,
          'turn-deleted',
          NULL,
          0,
          0,
          0,
          '2026-04-05T00:00:03.000Z',
          '2026-04-05T00:00:04.000Z',
          NULL,
          '2026-04-05T00:00:05.000Z'
        )
      `;

      yield* sql`
        INSERT INTO projection_turns (
          thread_id,
          turn_id,
          pending_message_id,
          source_proposed_plan_thread_id,
          source_proposed_plan_id,
          assistant_message_id,
          state,
          requested_at,
          started_at,
          completed_at,
          checkpoint_turn_count,
          checkpoint_ref,
          checkpoint_status,
          checkpoint_files_json
        )
        VALUES (
          'thread-deleted',
          'turn-deleted',
          'message-deleted-user',
          NULL,
          NULL,
          'message-deleted-assistant',
          'completed',
          '2026-04-05T00:00:04.100Z',
          '2026-04-05T00:00:04.200Z',
          '2026-04-05T00:00:04.300Z',
          NULL,
          NULL,
          NULL,
          '[]'
        )
      `;

      const commandReadModel = yield* snapshotQuery.getCommandReadModel();
      assert.equal(commandReadModel.projects[0]?.id, asProjectId("project-deleted"));
      assert.equal(commandReadModel.projects[0]?.deletedAt, "2026-04-05T00:00:02.000Z");
      assert.equal(commandReadModel.threads[0]?.id, ThreadId.make("thread-deleted"));
      assert.equal(commandReadModel.threads[0]?.deletedAt, "2026-04-05T00:00:05.000Z");
      assert.equal(commandReadModel.threads[0]?.latestTurn?.turnId, asTurnId("turn-deleted"));
      assert.equal(commandReadModel.threads[0]?.latestTurn?.state, "completed");

      const fullSnapshot = yield* snapshotQuery.getSnapshot();
      assert.equal(fullSnapshot.threads[0]?.id, ThreadId.make("thread-deleted"));
      assert.equal(fullSnapshot.threads[0]?.latestTurn?.turnId, asTurnId("turn-deleted"));
      assert.equal(fullSnapshot.threads[0]?.latestTurn?.state, "completed");

      const shellSnapshot = yield* snapshotQuery.getShellSnapshot();
      assert.equal(shellSnapshot.projects.length, 0);
      assert.equal(shellSnapshot.threads.length, 0);
    }),
  );

  it.effect("searches active user messages and canonical assistant outputs", () =>
    Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_thread_messages`;
      yield* sql`DELETE FROM projection_turns`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_projects`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          'project-search',
          'Project Needle',
          '/tmp/project-search',
          '{"provider":"codex","model":"gpt-5-codex"}',
          '[]',
          '2026-05-01T00:00:00.000Z',
          '2026-05-01T00:00:01.000Z',
          NULL
        )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          branch,
          worktree_path,
          latest_turn_id,
          latest_user_message_at,
          pending_approval_count,
          pending_user_input_count,
          has_actionable_proposed_plan,
          created_at,
          updated_at,
          archived_at,
          deleted_at
        )
        VALUES
          (
            'thread-active',
            'project-search',
            'Literal 100% fix',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            'search-branch',
            NULL,
            'turn-active',
            '2026-05-01T00:00:02.000Z',
            0,
            0,
            0,
            '2026-05-01T00:00:02.000Z',
            '2026-05-01T00:00:03.000Z',
            NULL,
            NULL
          ),
          (
            'thread-percent-decoy',
            'project-search',
            'Literal 100x fix',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            NULL,
            0,
            0,
            0,
            '2026-05-01T00:00:04.000Z',
            '2026-05-01T00:00:05.000Z',
            NULL,
            NULL
          ),
          (
            'thread-hidden',
            'project-search',
            'Archived search',
            '{"provider":"codex","model":"gpt-5-codex"}',
            'full-access',
            'default',
            NULL,
            NULL,
            NULL,
            NULL,
            0,
            0,
            0,
            '2026-05-01T00:00:06.000Z',
            '2026-05-01T00:00:07.000Z',
            '2026-05-01T00:00:08.000Z',
            NULL
          )
      `;

      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id,
          thread_id,
          turn_id,
          role,
          text,
          is_streaming,
          created_at,
          updated_at
        )
        VALUES
          (
            'message-user',
            'thread-active',
            'turn-active',
            'user',
            'Please find this USER needle in an old prompt.',
            0,
            '2026-05-01T00:00:12.000Z',
            '2026-05-01T00:00:12.000Z'
          ),
          (
            'message-percent',
            'thread-active',
            NULL,
            'user',
            'Literal 100% fix in a prompt.',
            0,
            '2026-05-01T00:00:11.000Z',
            '2026-05-01T00:00:11.000Z'
          ),
          (
            'message-percent-decoy',
            'thread-percent-decoy',
            NULL,
            'user',
            'Literal 100x fix in a prompt.',
            0,
            '2026-05-01T00:00:11.000Z',
            '2026-05-01T00:00:11.000Z'
          ),
          (
            'message-final',
            'thread-active',
            'turn-active',
            'assistant',
            'The canonical final needle appears in this completed answer.',
            0,
            '2026-05-01T00:00:13.000Z',
            '2026-05-01T00:00:13.000Z'
          ),
          (
            'message-interim',
            'thread-active',
            'turn-active',
            'assistant',
            'Interim needle must not be searchable.',
            0,
            '2026-05-01T00:00:14.000Z',
            '2026-05-01T00:00:14.000Z'
          ),
          (
            'message-system',
            'thread-active',
            NULL,
            'system',
            'System needle must not be searchable.',
            0,
            '2026-05-01T00:00:15.000Z',
            '2026-05-01T00:00:15.000Z'
          ),
          (
            'message-hidden',
            'thread-hidden',
            NULL,
            'user',
            'Hidden needle in archive.',
            0,
            '2026-05-01T00:00:16.000Z',
            '2026-05-01T00:00:16.000Z'
          )
      `;

      yield* sql`
        INSERT INTO projection_turns (
          thread_id,
          turn_id,
          pending_message_id,
          assistant_message_id,
          state,
          requested_at,
          started_at,
          completed_at,
          checkpoint_files_json
        )
        VALUES (
          'thread-active',
          'turn-active',
          'message-user',
          'message-final',
          'completed',
          '2026-05-01T00:00:12.000Z',
          '2026-05-01T00:00:12.000Z',
          '2026-05-01T00:00:13.000Z',
          '[]'
        )
      `;

      const literalPercent = yield* snapshotQuery.searchThreads({ query: "100%" });
      assert.deepStrictEqual(
        literalPercent.matches.map((match) => [match.threadId, match.source]),
        [[ThreadId.make("thread-active"), "user"]],
      );

      const user = yield* snapshotQuery.searchThreads({ query: "user needle" });
      assert.equal(user.matches[0]?.source, "user");
      assert.match(user.matches[0]?.snippet ?? "", /USER needle/);

      const assistant = yield* snapshotQuery.searchThreads({ query: "FINAL NEEDLE" });
      assert.equal(assistant.matches[0]?.source, "assistant");

      const deduped = yield* snapshotQuery.searchThreads({ query: "needle" });
      assert.deepStrictEqual(
        deduped.matches.map((match) => [match.threadId, match.source]),
        [[ThreadId.make("thread-active"), "user"]],
      );

      assert.deepStrictEqual(
        (yield* snapshotQuery.searchThreads({ query: "interim needle" })).matches,
        [],
      );
      assert.deepStrictEqual(
        (yield* snapshotQuery.searchThreads({ query: "system needle" })).matches,
        [],
      );
      assert.deepStrictEqual(
        (yield* snapshotQuery.searchThreads({ query: "hidden needle" })).matches,
        [],
      );
      yield* sql`
        UPDATE projection_threads
        SET deleted_at = '2026-05-01T00:00:20.000Z'
        WHERE thread_id = 'thread-active'
      `;
      assert.deepStrictEqual(
        (yield* snapshotQuery.searchThreads({ query: "user needle" })).matches,
        [],
      );
    }),
  );
});

it.effect(
  "ProjectionSnapshotQuery dedupes repository identity resolution by workspace root and skips deleted projects for shell snapshots",
  () => {
    const resolveCalls: string[] = [];
    const layer = OrchestrationProjectionSnapshotQueryLive.pipe(
      Layer.provide(ThreadBackgroundLiveness.layer),
      Layer.provide(ThreadPlanProgress.layer),
      Layer.provideMerge(
        Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
          resolve: (cwd: string) =>
            Effect.sync(() => {
              resolveCalls.push(cwd);
              return {
                canonicalKey: `github.com/acme${cwd}`,
                locator: {
                  source: "git-remote" as const,
                  remoteName: "origin",
                  remoteUrl: `https://github.com/acme${cwd}.git`,
                },
                rootPath: cwd,
              };
            }),
        }),
      ),
      Layer.provideMerge(SqlitePersistenceMemory),
    );

    return Effect.gen(function* () {
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_turns`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES
          (
            'project-1',
            'Shared Project 1',
            '/tmp/shared-root',
            '{"provider":"codex","model":"gpt-5-codex"}',
            '[]',
            '2026-04-04T00:00:00.000Z',
            '2026-04-04T00:00:01.000Z',
            NULL
          ),
          (
            'project-2',
            'Shared Project 2',
            '/tmp/shared-root',
            '{"provider":"codex","model":"gpt-5-codex"}',
            '[]',
            '2026-04-04T00:00:02.000Z',
            '2026-04-04T00:00:03.000Z',
            NULL
          ),
          (
            'project-3',
            'Deleted Project',
            '/tmp/deleted-root',
            '{"provider":"codex","model":"gpt-5-codex"}',
            '[]',
            '2026-04-04T00:00:04.000Z',
            '2026-04-04T00:00:05.000Z',
            '2026-04-04T00:00:06.000Z'
          )
      `;

      const shellSnapshot = yield* snapshotQuery.getShellSnapshot();
      assert.deepStrictEqual(resolveCalls.toSorted(), ["/tmp/shared-root"]);
      assert.equal(shellSnapshot.projects.length, 2);
      assert.equal(shellSnapshot.projects[0]?.repositoryIdentity?.rootPath, "/tmp/shared-root");
      assert.equal(shellSnapshot.projects[1]?.repositoryIdentity?.rootPath, "/tmp/shared-root");

      resolveCalls.length = 0;

      const fullSnapshot = yield* snapshotQuery.getSnapshot();
      assert.deepStrictEqual(resolveCalls.toSorted(), ["/tmp/deleted-root", "/tmp/shared-root"]);
      assert.equal(fullSnapshot.projects.length, 3);
      assert.equal(fullSnapshot.projects[2]?.repositoryIdentity?.rootPath, "/tmp/deleted-root");
    }).pipe(Effect.provide(layer));
  },
);

projectionSnapshotLayer("ProjectionSnapshotQuery windowed thread detail", (it) => {
  // A thread shaped like real fan-out usage: user turns interleaved with
  // subagent turns (no user pending message), plus a turnless straggler user
  // message and a turnless activity anchored between turns.
  //
  //   row  turn      pending msg        anchor (requested_at)
  //   1    turn-1    user-msg-1         T00
  //   2    turn-2    (subagent)         T01
  //   3    turn-3    (subagent)         T02
  //   4    turn-4    user-msg-4         T03
  //   5    turn-5    user-msg-5         T04
  //
  // Straggler user message at T03.5 (turn_id NULL, not any pending_message_id)
  // and a turnless activity at T03.6 — both belong to the page containing T03+.
  const seedFanOutThread = Effect.fnUntraced(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Tests in this block share one in-memory database; reset before seeding.
    yield* sql`DELETE FROM projection_projects`;
    yield* sql`DELETE FROM projection_threads`;
    yield* sql`DELETE FROM projection_turns`;
    yield* sql`DELETE FROM projection_thread_messages`;
    yield* sql`DELETE FROM projection_thread_activities`;
    yield* sql`DELETE FROM projection_thread_proposed_plans`;
    yield* sql`DELETE FROM projection_state`;

    yield* sql`
      INSERT INTO projection_projects (
        project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
      )
      VALUES ('project-w', 'Windowed', '/tmp/project-w', '[]',
        '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z', NULL)
    `;
    yield* sql`
      INSERT INTO projection_threads (
        thread_id, project_id, title, model_selection_json, runtime_mode, interaction_mode,
        latest_turn_id, pending_approval_count, pending_user_input_count,
        has_actionable_proposed_plan, created_at, updated_at, deleted_at
      )
      VALUES ('thread-w', 'project-w', 'Windowed thread',
        '{"provider":"codex","model":"gpt-5-codex"}', 'full-access', 'default',
        'turn-5', 0, 0, 0, '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:10.000Z', NULL)
    `;

    const turns: ReadonlyArray<{
      turn: string;
      pendingMessage: string | null;
      at: string;
    }> = [
      { turn: "turn-1", pendingMessage: "user-msg-1", at: "2026-03-01T00:00:00.000Z" },
      { turn: "turn-2", pendingMessage: null, at: "2026-03-01T00:01:00.000Z" },
      { turn: "turn-3", pendingMessage: null, at: "2026-03-01T00:02:00.000Z" },
      { turn: "turn-4", pendingMessage: "user-msg-4", at: "2026-03-01T00:03:00.000Z" },
      { turn: "turn-5", pendingMessage: "user-msg-5", at: "2026-03-01T00:04:00.000Z" },
    ];
    for (const { turn, pendingMessage, at } of turns) {
      yield* sql`
        INSERT INTO projection_turns (
          thread_id, turn_id, pending_message_id, state, requested_at, started_at, completed_at,
          checkpoint_files_json
        )
        VALUES ('thread-w', ${turn}, ${pendingMessage}, 'completed', ${at}, ${at}, ${at}, '[]')
      `;
      if (pendingMessage !== null) {
        yield* sql`
          INSERT INTO projection_thread_messages (
            message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
          )
          VALUES (${pendingMessage}, 'thread-w', NULL, 'user', ${"prompt for " + turn}, 0, ${at}, ${at})
        `;
      }
      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
        )
        VALUES (${turn + "-reply"}, 'thread-w', ${turn}, 'assistant', ${"reply from " + turn}, 0, ${at}, ${at})
      `;
      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json, created_at
        )
        VALUES (${turn + "-activity"}, 'thread-w', ${turn}, 'tool', 'tool.completed',
          'ran tool', '{"ok":true}', ${at})
      `;
    }

    // Straggler user message sent while turn-4 ran: turn_id NULL and not any
    // turn's pending_message_id.
    yield* sql`
      INSERT INTO projection_thread_messages (
        message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
      )
      VALUES ('user-msg-straggler', 'thread-w', NULL, 'user', 'while you are at it',
        0, '2026-03-01T00:03:30.000Z', '2026-03-01T00:03:30.000Z')
    `;
    // Turnless activity in the same time range.
    yield* sql`
      INSERT INTO projection_thread_activities (
        activity_id, thread_id, turn_id, tone, kind, summary, payload_json, created_at
      )
      VALUES ('turnless-activity', 'thread-w', NULL, 'info', 'context-window.updated',
        'usage', '{"usedTokens":1}', '2026-03-01T00:03:36.000Z')
    `;

    for (const projector of Object.values(ORCHESTRATION_PROJECTOR_NAMES)) {
      yield* sql`
        INSERT INTO projection_state (projector, last_applied_sequence, updated_at)
        VALUES (${projector}, 42, '2026-03-01T00:00:10.000Z')
      `;
    }
  });

  const seedPlanOnlyThread = Effect.fnUntraced(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`DELETE FROM projection_projects`;
    yield* sql`DELETE FROM projection_threads`;
    yield* sql`DELETE FROM projection_turns`;
    yield* sql`DELETE FROM projection_thread_messages`;
    yield* sql`DELETE FROM projection_thread_activities`;
    yield* sql`DELETE FROM projection_thread_proposed_plans`;
    yield* sql`DELETE FROM projection_state`;

    yield* sql`
      INSERT INTO projection_projects (
        project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
      )
      VALUES ('project-plans', 'Plan only', '/tmp/project-plans', '[]',
        '2026-03-02T00:00:00.000Z', '2026-03-02T00:00:00.000Z', NULL)
    `;
    yield* sql`
      INSERT INTO projection_threads (
        thread_id, project_id, title, model_selection_json, runtime_mode, interaction_mode,
        latest_turn_id, pending_approval_count, pending_user_input_count,
        has_actionable_proposed_plan, created_at, updated_at, deleted_at
      )
      VALUES ('thread-plans', 'project-plans', 'Plan-only thread',
        '{"provider":"codex","model":"gpt-5-codex"}', 'full-access', 'default',
        NULL, 0, 0, 1, '2026-03-02T00:00:00.000Z', '2026-03-02T00:00:10.000Z', NULL)
    `;

    for (const projector of Object.values(ORCHESTRATION_PROJECTOR_NAMES)) {
      yield* sql`
        INSERT INTO projection_state (projector, last_applied_sequence, updated_at)
        VALUES (${projector}, 43, '2026-03-02T00:00:10.000Z')
      `;
    }
  });

  const threadW = ThreadId.make("thread-w");
  const threadPlans = ThreadId.make("thread-plans");
  const messageIds = (snapshot: { thread: { messages: ReadonlyArray<{ id: string }> } }) =>
    snapshot.thread.messages.map((message) => message.id).toSorted();
  const activityIds = (snapshot: { thread: { activities: ReadonlyArray<{ id: string }> } }) =>
    snapshot.thread.activities.map((activity) => activity.id).toSorted();

  it.effect("returns the full thread with no page metadata when no window is requested", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW);
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.equal(snapshot.value.page, undefined);
        assert.equal(snapshot.value.thread.messages.length, 9);
        assert.equal(snapshot.value.thread.activities.length, 6);
        assert.equal(snapshot.value.snapshotSequence, 42);
      }
    }),
  );

  it.effect("returns a plan-only legacy thread through the windowed detail API", () =>
    Effect.gen(function* () {
      yield* seedPlanOnlyThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        ) VALUES (
          'only-plan', 'thread-plans', NULL, '# Still actionable', NULL, NULL,
          '2026-03-02T00:00:01.000Z', '2026-03-02T00:00:01.000Z'
        )
      `;

      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadPlans, {
        turnLimit: 5,
      });
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.deepEqual(
          snapshot.value.thread.proposedPlans.map((plan) => plan.id),
          [asPlanId("only-plan")],
        );
        assert.equal(snapshot.value.page?.hasMore, false);
        assert.equal(snapshot.value.page?.beforeCursor, null);
      }
    }),
  );

  it.effect("pages every plan-only row without truncation or duplication", () =>
    Effect.gen(function* () {
      yield* seedPlanOnlyThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        WITH RECURSIVE plan_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM plan_rows WHERE value < 451
        )
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        )
        SELECT
          printf('plan-%04d', value),
          'thread-plans',
          NULL,
          printf('# Plan %04d', value),
          CASE WHEN value <= 251 THEN NULL ELSE '2026-03-02T00:00:02.000Z' END,
          NULL,
          '2026-03-02T00:00:01.000Z',
          '2026-03-02T00:00:02.000Z'
        FROM plan_rows
      `;

      const delivered: Array<{ readonly id: string; readonly actionable: boolean }> = [];
      const cursors = new Set<string>();
      let beforeCursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 30; pageIndex += 1) {
        const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadPlans, {
          turnLimit: 37,
          ...(beforeCursor === undefined ? {} : { beforeCursor }),
        });
        assert.equal(snapshot._tag, "Some");
        if (snapshot._tag === "None") break;
        assert.ok(snapshot.value.thread.proposedPlans.length <= 37);
        delivered.push(
          ...snapshot.value.thread.proposedPlans.map((plan) => ({
            id: plan.id,
            actionable: plan.implementedAt === null,
          })),
        );
        if (snapshot.value.page?.hasMore !== true) break;
        const next = snapshot.value.page.beforeCursor;
        assert.equal(typeof next, "string");
        if (next === null || next === undefined) break;
        assert.equal(cursors.has(next), false);
        cursors.add(next);
        beforeCursor = next;
      }

      assert.equal(delivered.length, 451);
      assert.equal(new Set(delivered.map((plan) => plan.id)).size, 451);
      assert.equal(delivered.filter((plan) => plan.actionable).length, 251);
    }),
  );

  it.effect("pins actionable plans once before walking older turnless history", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        ) VALUES
          (
            'pinned-old-plan', 'thread-w', NULL, '# Actionable', NULL, NULL,
            '2026-02-28T23:59:00.000Z', '2026-03-01T00:05:00.000Z'
          ),
          (
            'implemented-old-plan', 'thread-w', NULL, '# Done',
            '2026-03-01T00:05:00.000Z', NULL,
            '2026-02-28T23:58:00.000Z', '2026-03-01T00:05:00.000Z'
          )
      `;

      const deliveredPlans: string[] = [];
      let beforeCursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
        const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
          turnLimit: 1,
          ...(beforeCursor === undefined ? {} : { beforeCursor }),
        });
        assert.equal(snapshot._tag, "Some");
        if (snapshot._tag === "None") break;
        deliveredPlans.push(...snapshot.value.thread.proposedPlans.map((plan) => plan.id));
        if (snapshot.value.page?.hasMore !== true) break;
        const next = snapshot.value.page.beforeCursor;
        assert.equal(typeof next, "string");
        if (next === null || next === undefined) break;
        beforeCursor = next;
      }

      assert.deepEqual(deliveredPlans.toSorted(), ["implemented-old-plan", "pinned-old-plan"]);
    }),
  );

  it.effect("windows to the last N user-anchored turns with subagent turns riding along", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      // turnLimit 2 walks back: turn-5 (user), turn-4 (user) -> window is
      // rows 4..5. Subagent turns 2-3 are older than the 2nd user turn and
      // stay out; the straggler message and turnless activity (T03.5/T03.6,
      // after turn-4's anchor) ride along.
      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, { turnLimit: 2 });
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.deepEqual(messageIds(snapshot.value), [
          "turn-4-reply",
          "turn-5-reply",
          "user-msg-4",
          "user-msg-5",
          "user-msg-straggler",
        ]);
        assert.deepEqual(activityIds(snapshot.value), [
          "turn-4-activity",
          "turn-5-activity",
          "turnless-activity",
        ]);
        assert.equal(snapshot.value.page?.hasMore, true);
        assert.notEqual(snapshot.value.page?.beforeCursor, null);
        assert.equal(snapshot.value.page?.snapshotSequence, 42);
      }
    }),
  );

  it.effect("losslessly pages orphan-linked rows interleaved between live turns", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
        )
        VALUES (
          'orphan-message', 'thread-w', 'missing-turn', 'assistant', 'legacy reply', 0,
          '2026-03-01T00:01:30.000Z', '2026-03-01T00:01:30.000Z'
        )
      `;
      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json,
          sequence, created_at
        )
        VALUES (
          'orphan-activity', 'thread-w', 'missing-turn', 'tool', 'tool.completed',
          'legacy activity', '{}', 99, '2026-03-01T00:03:40.000Z'
        )
      `;

      const deliveredMessages: string[] = [];
      const deliveredActivities: string[] = [];
      const cursors = new Set<string>();
      let beforeCursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
        const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
          turnLimit: 1,
          ...(beforeCursor === undefined ? {} : { beforeCursor }),
        });
        assert.equal(snapshot._tag, "Some");
        if (snapshot._tag === "None") break;
        deliveredMessages.push(...snapshot.value.thread.messages.map((message) => message.id));
        deliveredActivities.push(
          ...snapshot.value.thread.activities.map((activity) => activity.id),
        );
        if (snapshot.value.page?.hasMore !== true) break;
        const next = snapshot.value.page.beforeCursor;
        assert.equal(typeof next, "string");
        if (next === null || next === undefined) break;
        assert.equal(cursors.has(next), false);
        cursors.add(next);
        beforeCursor = next;
      }

      assert.equal(deliveredMessages.length, 10);
      assert.equal(new Set(deliveredMessages).size, 10);
      assert.equal(deliveredMessages.includes("orphan-message"), true);
      assert.equal(deliveredActivities.length, 7);
      assert.equal(new Set(deliveredActivities).size, 7);
      assert.equal(deliveredActivities.includes("orphan-activity"), true);
    }),
  );

  it.effect("bounds startup plans to recent actionable rows on live threads", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        WITH RECURSIVE plan_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM plan_rows WHERE value < 1000
        )
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        )
        SELECT
          printf('historical-plan-%04d', value),
          'thread-w',
          NULL,
          printf('%.*c', 4096, 'x'),
          '2026-03-01T00:05:00.000Z',
          NULL,
          '2026-03-01T00:04:59.000Z',
          '2026-03-01T00:05:00.000Z'
        FROM plan_rows
      `;
      yield* sql`
        WITH RECURSIVE actionable_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM actionable_rows WHERE value < 251
        )
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        )
        SELECT
          printf('actionable-plan-%04d', value),
          'thread-w',
          NULL,
          printf('# Current plan %04d', value),
          NULL,
          NULL,
          '2026-03-01T00:05:01.000Z',
          '2026-03-01T00:05:01.000Z'
        FROM actionable_rows
      `;
      yield* sql`
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        ) VALUES (
          'orphan-actionable-plan', 'missing-thread', NULL, '# Orphan plan', NULL, NULL,
          '2026-03-01T00:05:02.000Z', '2026-03-01T00:05:02.000Z'
        )
      `;

      const commandReadModel = yield* snapshotQuery.getCommandReadModel();
      const thread = commandReadModel.threads.find((entry) => entry.id === threadW);
      assert.equal(thread?.proposedPlans.length, 200);
      assert.equal(thread?.proposedPlans[0]?.id, "actionable-plan-0052");
      assert.equal(thread?.proposedPlans.at(-1)?.id, "actionable-plan-0251");
      assert.equal(thread?.proposedPlans[0]?.planMarkdown, "# Current plan 0052");

      const olderExactPlan = yield* snapshotQuery.getThreadProposedPlanById!(
        threadW,
        asPlanId("actionable-plan-0001"),
      );
      assert.equal(olderExactPlan?._tag, "Some");

      yield* sql`
        UPDATE projection_threads
        SET archived_at = '2026-03-01T00:06:00.000Z'
        WHERE thread_id = 'thread-w'
      `;
      const archivedReadModel = yield* snapshotQuery.getCommandReadModel();
      assert.deepEqual(
        archivedReadModel.threads.find((entry) => entry.id === threadW)?.proposedPlans,
        [],
      );

      yield* sql`
        UPDATE projection_threads
        SET archived_at = NULL, deleted_at = '2026-03-01T00:06:01.000Z'
        WHERE thread_id = 'thread-w'
      `;
      const deletedReadModel = yield* snapshotQuery.getCommandReadModel();
      assert.deepEqual(
        deletedReadModel.threads.find((entry) => entry.id === threadW)?.proposedPlans,
        [],
      );
    }),
  );

  it.effect("restores every bounded sync-import safety fact in the command model", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, attachments_json,
          is_streaming, created_at, updated_at
        ) VALUES
          (
            'streaming-one', 'thread-w', 'turn-5', 'assistant',
            ${"x".repeat(64 * 1024)}, NULL, 1,
            '2026-03-01T00:05:00.000Z', '2026-03-01T00:05:00.000Z'
          ),
          (
            'streaming-two', 'thread-w', 'turn-5', 'assistant',
            ${"y".repeat(64 * 1024)}, NULL, 1,
            '2026-03-01T00:05:01.000Z', '2026-03-01T00:05:01.000Z'
          )
      `;
      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json, sequence, created_at
        ) VALUES
          (
            'approval-request-one', 'thread-w', 'turn-5', 'approval', 'approval.requested',
            ${"a".repeat(64 * 1024)}, '{"requestId":"approval-one"}', NULL,
            '2026-03-01T00:05:02.000Z'
          ),
          (
            'approval-request-two', 'thread-w', 'turn-5', 'approval', 'approval.requested',
            ${"b".repeat(64 * 1024)}, '{"requestId":"approval-two"}', NULL,
            '2026-03-01T00:05:03.000Z'
          ),
          (
            'input-request-one', 'thread-w', 'turn-5', 'approval', 'user-input.requested',
            ${"c".repeat(64 * 1024)}, '{"requestId":"input-one"}', NULL,
            '2026-03-01T00:05:04.000Z'
          ),
          (
            'input-request-two', 'thread-w', 'turn-5', 'approval', 'user-input.requested',
            ${"d".repeat(64 * 1024)}, '{"requestId":"input-two"}', NULL,
            '2026-03-01T00:05:05.000Z'
          )
      `;
      yield* sql`
        INSERT INTO projection_pending_approvals (
          request_id, thread_id, turn_id, status, decision, created_at, resolved_at
        ) VALUES
          (
            'approval-one', 'thread-w', 'turn-5', 'pending', NULL,
            '2026-03-01T00:05:02.000Z', NULL
          ),
          (
            'approval-two', 'thread-w', 'turn-5', 'pending', NULL,
            '2026-03-01T00:05:03.000Z', NULL
          )
      `;
      yield* sql`
        UPDATE projection_threads
        SET latest_user_message_at = '2026-03-01T00:03:30.000Z',
            pending_approval_count = 2,
            pending_user_input_count = 2
        WHERE thread_id = 'thread-w'
      `;

      const readModel = yield* snapshotQuery.getCommandReadModel();
      const thread = readModel.threads.find((candidate) => candidate.id === threadW);
      assert.equal(thread?.messages.filter((message) => message.streaming).length, 2);
      assert.equal(thread?.messages.filter((message) => message.role === "user").length, 1);
      assert.equal(
        thread?.messages.every((message) => message.text === ""),
        true,
      );
      assert.deepEqual(thread?.activities.map((activity) => activity.id).toSorted(), [
        "approval-request-one",
        "approval-request-two",
        "input-request-one",
        "input-request-two",
      ]);
      assert.equal(
        thread?.activities.every((activity) => activity.summary === "Pending request"),
        true,
      );

      const importCommand = {
        type: "thread.sync.import-v2.start" as const,
        commandId: CommandId.make("command-model-import-safety"),
        descriptor: {
          stageId: ThreadSyncImportStageId.make("command-model-import-stage"),
          mode: "replace" as const,
          threadId: threadW,
          projectId: asProjectId("project-w"),
          expectedLocalUpdatedAt: "2026-03-01T00:00:10.000Z",
          header: {
            title: "Remote thread",
            coagent: null,
            latestTurnId: null,
            lifecycle: {
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              deletedAt: null,
            },
            createdAt: "2026-03-01T00:00:00.000Z",
            updatedAt: "2026-03-01T00:10:00.000Z",
          },
          sourceRevision: "command-model-source-revision",
          sourceHash: "command-model-source-hash",
          recordCount: 0,
          bindingUpdates: [
            {
              syncThreadId: threadW,
              localThreadId: threadW,
              syncProjectId: "command-model-project",
              localProjectId: asProjectId("project-w"),
              baseRevision: "command-model-source-revision",
            },
          ],
        },
        startedAt: "2026-03-01T00:10:30.000Z",
      };
      const rejection = yield* decideOrchestrationCommand({
        command: importCommand,
        readModel,
      }).pipe(Effect.flip);
      assert.match(String(rejection), /active and cannot be replaced by sync/);

      if (thread === undefined) return;
      const streamingMessages = thread.messages.filter((message) => message.streaming);
      const latestUser = thread.messages.find((message) => message.role === "user");
      const approvalActivities = thread.activities.filter(
        (activity) => activity.kind === "approval.requested",
      );
      const userInputActivities = thread.activities.filter(
        (activity) => activity.kind === "user-input.requested",
      );
      assert.notEqual(latestUser, undefined);
      if (latestUser === undefined) return;
      const variants: ReadonlyArray<OrchestrationThread> = [
        { ...thread, messages: streamingMessages, activities: [] },
        {
          ...thread,
          messages: [
            {
              ...latestUser,
              createdAt: "2026-03-01T00:10:00.000Z",
              updatedAt: "2026-03-01T00:10:00.000Z",
            },
          ],
          activities: [],
        },
        { ...thread, messages: [], activities: approvalActivities },
        { ...thread, messages: [], activities: userInputActivities },
      ];
      for (const variant of variants) {
        const variantReadModel = {
          ...readModel,
          threads: readModel.threads.map((candidate) =>
            candidate.id === variant.id ? variant : candidate,
          ),
        };
        const variantRejection = yield* decideOrchestrationCommand({
          command: importCommand,
          readModel: variantReadModel,
        }).pipe(Effect.flip);
        assert.match(String(variantRejection), /active and cannot be replaced by sync/);
      }
    }),
  );

  it.effect("hard-bounds plans and checkpoints in a windowed detail page", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        WITH RECURSIVE plan_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM plan_rows WHERE value < 750
        )
        INSERT INTO projection_thread_proposed_plans (
          plan_id, thread_id, turn_id, plan_markdown, implemented_at,
          implementation_thread_id, created_at, updated_at
        )
        SELECT
          printf('bulk-plan-%04d', value),
          'thread-w',
          NULL,
          printf('# Plan %d', value),
          NULL,
          NULL,
          '2026-03-01T00:04:31.000Z',
          '2026-03-01T00:04:31.000Z'
        FROM plan_rows
      `;
      yield* sql`
        WITH RECURSIVE checkpoint_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM checkpoint_rows WHERE value < 750
        )
        INSERT INTO projection_turns (
          thread_id, turn_id, pending_message_id, assistant_message_id, state,
          requested_at, started_at, completed_at, checkpoint_turn_count,
          checkpoint_ref, checkpoint_status, checkpoint_files_json
        )
        SELECT
          'thread-w',
          printf('checkpoint-turn-%04d', value),
          NULL,
          NULL,
          'completed',
          printf('2026-03-01T00:04:30.%03dZ', value),
          printf('2026-03-01T00:04:30.%03dZ', value),
          printf('2026-03-01T00:04:30.%03dZ', value),
          value,
          printf('checkpoint-ref-%04d', value),
          'ready',
          '[]'
        FROM checkpoint_rows
      `;

      const exactOldPlan = yield* snapshotQuery.getThreadProposedPlanById!(
        threadW,
        asPlanId("bulk-plan-0001"),
      );
      assert.equal(exactOldPlan._tag, "Some");
      if (exactOldPlan._tag === "Some") {
        assert.equal(exactOldPlan.value.planMarkdown, "# Plan 1");
      }
      const foreignThreadPlan = yield* snapshotQuery.getThreadProposedPlanById!(
        ThreadId.make("foreign-thread"),
        asPlanId("bulk-plan-0001"),
      );
      assert.equal(foreignThreadPlan._tag, "None");
      yield* sql`
        WITH RECURSIVE activity_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM activity_rows WHERE value < 750
        )
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json,
          sequence, created_at
        )
        SELECT
          printf('bulk-activity-%04d', value),
          'thread-w',
          'checkpoint-turn-0750',
          'tool',
          'tool.completed',
          printf('activity %d', value),
          '{}',
          value,
          printf('2026-03-01T00:04:30.%03dZ', value)
        FROM activity_rows
      `;
      yield* sql`
        UPDATE projection_turns
        SET checkpoint_files_json = 'not-json'
        WHERE thread_id = 'thread-w'
          AND turn_id IN ('checkpoint-turn-0420', 'checkpoint-turn-0750')
      `;

      const checkpointHead = yield* snapshotQuery.getThreadCheckpointHeadContext!(
        threadW,
        TurnId.make("checkpoint-turn-0420"),
      );
      assert.equal(checkpointHead._tag, "Some");
      if (checkpointHead._tag === "Some") {
        assert.equal(checkpointHead.value.latestCheckpoint?.checkpointTurnCount, 750);
        assert.equal(checkpointHead.value.turnCheckpoint?.checkpointTurnCount, 420);
        assert.equal(checkpointHead.value.latestCheckpoint?.checkpointRef, "checkpoint-ref-0750");
        assert.equal(checkpointHead.value.turnCheckpoint?.checkpointRef, "checkpoint-ref-0420");
      }
      yield* sql`
        UPDATE projection_turns
        SET checkpoint_files_json = '[]'
        WHERE thread_id = 'thread-w'
          AND turn_id IN ('checkpoint-turn-0420', 'checkpoint-turn-0750')
      `;

      const firstRefPage = yield* snapshotQuery.listThreadCheckpointRefsAfter!({
        threadId: threadW,
        afterCheckpointTurnCount: 500,
        limit: 128,
      });
      assert.equal(firstRefPage.checkpointRefs.length, 128);
      assert.equal(firstRefPage.nextCursor?.checkpointTurnCount, 628);
      const secondRefPage = yield* snapshotQuery.listThreadCheckpointRefsAfter!({
        threadId: threadW,
        afterCheckpointTurnCount: 500,
        ...(firstRefPage.nextCursor === null ? {} : { cursor: firstRefPage.nextCursor }),
        limit: 128,
      });
      assert.equal(secondRefPage.checkpointRefs.length, 122);
      assert.equal(secondRefPage.nextCursor, null);

      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, { turnLimit: 2 });
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.equal(snapshot.value.thread.proposedPlans.length, 200);
        assert.equal(snapshot.value.thread.activities.length, 500);
        assert.equal(snapshot.value.thread.checkpoints.length <= 200, true);
        assert.equal(snapshot.value.thread.checkpoints.length > 0, true);
        assert.equal(
          snapshot.value.thread.checkpoints.some(
            (checkpoint) => checkpoint.checkpointTurnCount === 750,
          ),
          true,
        );

        const planIds = new Set(
          snapshot.value.thread.proposedPlans
            .map((plan) => plan.id)
            .filter((id) => id.startsWith("bulk-plan-")),
        );
        const deliveredPlanIds = snapshot.value.thread.proposedPlans
          .map((plan) => plan.id)
          .filter((id) => id.startsWith("bulk-plan-"));
        const activityIds = new Set(
          snapshot.value.thread.activities
            .map((activity) => activity.id)
            .filter((id) => id.startsWith("bulk-activity-")),
        );
        let cursor = snapshot.value.page?.beforeCursor ?? null;
        for (let pageIndex = 0; cursor !== null && pageIndex < 20; pageIndex += 1) {
          const page = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
            turnLimit: 2,
            beforeCursor: cursor,
          });
          assert.equal(page._tag, "Some");
          if (page._tag !== "Some") break;
          assert.equal(page.value.thread.proposedPlans.length <= 200, true);
          assert.equal(page.value.thread.activities.length <= 500, true);
          for (const plan of page.value.thread.proposedPlans) {
            if (plan.id.startsWith("bulk-plan-")) {
              planIds.add(plan.id);
              deliveredPlanIds.push(plan.id);
            }
          }
          for (const activity of page.value.thread.activities) {
            if (activity.id.startsWith("bulk-activity-")) activityIds.add(activity.id);
          }
          cursor = page.value.page?.beforeCursor ?? null;
        }
        assert.equal(planIds.size, 750);
        assert.equal(deliveredPlanIds.length, 750);
        assert.equal(activityIds.size, 750);
      }
    }),
  );

  it.effect("bounds and losslessly pages messages from one large turn", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`
        WITH RECURSIVE message_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM message_rows WHERE value < 650
        )
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
        )
        SELECT
          printf('dense-message-%04d', value),
          'thread-w',
          'turn-5',
          'assistant',
          printf('message %d', value),
          0,
          '2026-03-01T00:04:30.000Z',
          '2026-03-01T00:04:30.000Z'
        FROM message_rows
      `;

      const deliveredIds: string[] = [];
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
        const page = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
          turnLimit: 1,
          ...(cursor === undefined ? {} : { beforeCursor: cursor }),
        });
        assert.equal(page._tag, "Some");
        if (page._tag !== "Some") break;
        assert.equal(page.value.thread.messages.length <= 200, true);
        deliveredIds.push(
          ...page.value.thread.messages
            .map((message) => message.id)
            .filter((id) => id.startsWith("dense-message-")),
        );
        const next = page.value.page?.beforeCursor;
        if (next === null || next === undefined) break;
        cursor = next;
      }

      assert.equal(deliveredIds.length, 650);
      assert.equal(new Set(deliveredIds).size, 650);
    }),
  );

  it.effect("subagent turns between user turns ride along inside the window", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      // turnLimit 3 reaches user turn-1, dragging subagent turns 2-3 along:
      // the full thread, so no further pages.
      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, { turnLimit: 3 });
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.equal(snapshot.value.thread.messages.length, 9);
        assert.equal(snapshot.value.thread.activities.length, 6);
        assert.equal(snapshot.value.page?.hasMore, false);
        assert.equal(snapshot.value.page?.beforeCursor, null);
      }
    }),
  );

  it.effect("cursors survive a projection rewrite that reassigns turn row ids", () =>
    Effect.gen(function* () {
      // The revert projector (and any projection rebuild) deletes and
      // re-upserts projection_turns, assigning fresh autoincrement row ids.
      // The keyset cursor is derived from event content, so a page cursor
      // minted before the rewrite must keep working after it.
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      const firstPage = yield* snapshotQuery.getThreadDetailSnapshot(threadW, { turnLimit: 2 });
      assert.equal(firstPage._tag, "Some");
      if (firstPage._tag !== "Some") return;
      const cursor = firstPage.value.page?.beforeCursor;
      assert.notEqual(cursor, null);
      if (cursor === null || cursor === undefined) return;

      // Simulate the rewrite: delete and re-insert every turn row with the
      // same content, which reassigns all row ids.
      const turnRows = yield* sql`
        SELECT thread_id, turn_id, pending_message_id, state, requested_at, started_at,
          completed_at, checkpoint_files_json
        FROM projection_turns WHERE thread_id = 'thread-w' ORDER BY row_id
      `;
      yield* sql`DELETE FROM projection_turns WHERE thread_id = 'thread-w'`;
      for (const row of turnRows) {
        yield* sql`
          INSERT INTO projection_turns (
            thread_id, turn_id, pending_message_id, state, requested_at, started_at,
            completed_at, checkpoint_files_json
          )
          VALUES (${row.thread_id as string}, ${row.turn_id as string},
            ${row.pending_message_id as string | null}, ${row.state as string},
            ${row.requested_at as string}, ${row.started_at as string},
            ${row.completed_at as string}, ${row.checkpoint_files_json as string})
        `;
      }

      const olderPage = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
        turnLimit: 1,
        beforeCursor: cursor,
      });
      assert.equal(olderPage._tag, "Some");
      if (olderPage._tag === "Some") {
        // Identical older slice to what the pre-rewrite cursor would return.
        assert.deepEqual(messageIds(olderPage.value), [
          "turn-1-reply",
          "turn-2-reply",
          "turn-3-reply",
          "user-msg-1",
        ]);
        assert.equal(olderPage.value.page?.hasMore, false);
      }
    }),
  );

  it.effect("beforeCursor returns the disjoint adjacent older slice", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      const firstPage = yield* snapshotQuery.getThreadDetailSnapshot(threadW, { turnLimit: 2 });
      assert.equal(firstPage._tag, "Some");
      if (firstPage._tag !== "Some") return;
      const cursor = firstPage.value.page?.beforeCursor;
      assert.notEqual(cursor, null);
      assert.notEqual(cursor, undefined);
      if (cursor === null || cursor === undefined) return;

      // Older page: user turn-1 plus subagent turns 2-3 riding along. Disjoint
      // from the first page: no turn-4/5 rows, no straggler.
      const olderPage = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
        turnLimit: 1,
        beforeCursor: cursor,
      });
      assert.equal(olderPage._tag, "Some");
      if (olderPage._tag === "Some") {
        assert.deepEqual(messageIds(olderPage.value), [
          "turn-1-reply",
          "turn-2-reply",
          "turn-3-reply",
          "user-msg-1",
        ]);
        assert.deepEqual(activityIds(olderPage.value), [
          "turn-1-activity",
          "turn-2-activity",
          "turn-3-activity",
        ]);
        assert.equal(olderPage.value.page?.hasMore, false);
        assert.equal(olderPage.value.page?.beforeCursor, null);
      }
    }),
  );

  it.effect("transitions from turn pages into older turnless history", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
        ) VALUES (
          'legacy-old-message', 'thread-w', NULL, 'user', 'older than all turns', 0,
          '2025-12-31T23:59:00.000Z', '2025-12-31T23:59:00.000Z'
        )
      `;
      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json, created_at
        ) VALUES (
          'legacy-old-activity', 'thread-w', NULL, 'info', 'legacy', 'older activity', '{}',
          '2025-12-31T23:59:01.000Z'
        )
      `;

      const seenMessages = new Set<string>();
      const seenActivities = new Set<string>();
      let cursor: string | null = null;
      for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
        const page: Option.Option<OrchestrationThreadDetailSnapshot> =
          yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
            turnLimit: 1,
            ...(cursor === null ? {} : { beforeCursor: cursor }),
          });
        assert.equal(page._tag, "Some");
        if (page._tag !== "Some") break;
        for (const message of page.value.thread.messages) seenMessages.add(message.id);
        for (const activity of page.value.thread.activities) seenActivities.add(activity.id);
        cursor = page.value.page?.beforeCursor ?? null;
        if (cursor === null) break;
      }
      assert.equal(seenMessages.has("legacy-old-message"), true);
      assert.equal(seenActivities.has("legacy-old-activity"), true);
    }),
  );

  it.effect("a cursor for a different thread degrades to the first page", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      const firstPage = yield* snapshotQuery.getThreadDetailSnapshot(threadW, { turnLimit: 2 });
      assert.equal(firstPage._tag, "Some");
      if (firstPage._tag !== "Some") return;

      const foreign = encodeThreadDetailPageCursor({
        threadId: ThreadId.make("thread-other"),
        beforeAnchorAt: "2026-03-01T00:01:00.000Z",
        beforeTurnId: "turn-2",
      });
      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
        turnLimit: 2,
        beforeCursor: foreign,
      });
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.deepEqual(messageIds(snapshot.value), messageIds(firstPage.value));
      }
    }),
  );

  it.effect("a malformed cursor degrades to the first page instead of failing", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
        turnLimit: 2,
        beforeCursor: "not-a-cursor",
      });
      assert.equal(snapshot._tag, "Some");
      if (snapshot._tag === "Some") {
        assert.equal(snapshot.value.page?.hasMore, true);
        assert.equal(snapshot.value.thread.messages.length, 5);
      }
    }),
  );

  it.effect("windows never split below the raw-turn ceiling boundary contiguously", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      // Page repeatedly with turnLimit 1 and assert the union of all pages is
      // exactly the full thread with no duplicates (disjointness + coverage).
      const seenMessages: string[] = [];
      const seenActivities: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
          turnLimit: 1,
          ...(cursor !== undefined ? { beforeCursor: cursor } : {}),
        });
        assert.equal(snapshot._tag, "Some");
        if (snapshot._tag !== "Some") return;
        seenMessages.push(...snapshot.value.thread.messages.map((message) => message.id));
        seenActivities.push(...snapshot.value.thread.activities.map((activity) => activity.id));
        const next = snapshot.value.page?.beforeCursor;
        if (next === null || next === undefined) break;
        cursor = next;
      }
      assert.equal(new Set(seenMessages).size, seenMessages.length);
      assert.equal(new Set(seenActivities).size, seenActivities.length);
      assert.equal(seenMessages.length, 9);
      assert.equal(seenActivities.length, 6);
    }),
  );

  it.effect("bounds activity hydration and preserves unresolved requests", () =>
    Effect.gen(function* () {
      yield* seedFanOutThread();
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`DELETE FROM projection_thread_activities`;
      yield* sql`
        WITH RECURSIVE activity_rows(sequence) AS (
          SELECT 1
          UNION ALL
          SELECT sequence + 1 FROM activity_rows WHERE sequence < 501
        )
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json, sequence, created_at
        )
        SELECT
          printf('activity-%04d', sequence),
          'thread-w',
          'turn-5',
          'tool',
          'tool.completed',
          'ran tool',
          printf('{"sequence":%d}', sequence),
          sequence,
          '2026-03-01T00:04:00.000Z'
        FROM activity_rows
      `;

      const fullDetail = yield* snapshotQuery.getThreadDetailById(threadW);
      assert.equal(fullDetail._tag, "Some");
      if (fullDetail._tag === "Some") {
        assert.equal(fullDetail.value.activities.length, 500);
        assert.equal(fullDetail.value.activities[0]?.id, asEventId("activity-0002"));
        assert.equal(fullDetail.value.activities.at(-1)?.id, asEventId("activity-0501"));
      }

      const windowedDetail = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
        turnLimit: 2,
      });
      assert.equal(windowedDetail._tag, "Some");
      if (windowedDetail._tag === "Some") {
        assert.equal(windowedDetail.value.thread.activities.length, 500);
        assert.equal(windowedDetail.value.thread.activities[0]?.id, asEventId("activity-0002"));
        assert.equal(windowedDetail.value.thread.activities.at(-1)?.id, asEventId("activity-0501"));
      }

      yield* sql`
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json, sequence, created_at
        )
        VALUES
          (
            'approval-old', 'thread-w', NULL, 'approval', 'approval.requested',
            'Approve old command', '{"requestId":"approval-1"}', NULL,
            '2026-03-01T00:00:01.000Z'
          ),
          (
            'user-input-old', 'thread-w', NULL, 'approval', 'user-input.requested',
            'Answer old question', '{"requestId":"input-1"}', NULL,
            '2026-03-01T00:00:02.000Z'
          ),
          (
            'user-input-closed', 'thread-w', NULL, 'approval', 'user-input.requested',
            'Closed question', '{"requestId":"input-closed"}', NULL,
            '2026-03-01T00:00:03.000Z'
          ),
          (
            'user-input-closed-resolution', 'thread-w', NULL, 'info', 'user-input.resolved',
            'Closed question', '{"requestId":"input-closed"}', NULL,
            '2026-03-01T00:00:04.000Z'
          ),
          (
            'user-input-tied-z-request', 'thread-w', NULL, 'approval', 'user-input.requested',
            'Tied open question', '{"requestId":"input-tied-open"}', NULL,
            '2026-03-01T00:00:05.000Z'
          ),
          (
            'user-input-tied-a-resolution', 'thread-w', NULL, 'info', 'user-input.resolved',
            'Tied open question', '{"requestId":"input-tied-open"}', NULL,
            '2026-03-01T00:00:05.000Z'
          )
      `;
      yield* sql`
        INSERT INTO projection_pending_approvals (
          request_id, thread_id, turn_id, status, decision, created_at, resolved_at
        )
        VALUES (
          'approval-1', 'thread-w', NULL, 'pending', NULL,
          '2026-03-01T00:00:01.000Z', NULL
        )
      `;
      yield* sql`
        UPDATE projection_threads
        SET pending_approval_count = 1, pending_user_input_count = 1
        WHERE thread_id = 'thread-w'
      `;

      const detailWithPinnedRequests = yield* snapshotQuery.getThreadDetailById(threadW);
      assert.equal(detailWithPinnedRequests._tag, "Some");
      if (detailWithPinnedRequests._tag === "Some") {
        const ids = new Set(
          detailWithPinnedRequests.value.activities.map((activity) => activity.id),
        );
        assert.equal(detailWithPinnedRequests.value.activities.length, 503);
        assert.equal(ids.has(asEventId("approval-old")), true);
        assert.equal(ids.has(asEventId("user-input-old")), true);
        assert.equal(ids.has(asEventId("user-input-closed")), false);
        assert.equal(ids.has(asEventId("user-input-tied-z-request")), true);
      }

      const windowWithPinnedRequests = yield* snapshotQuery.getThreadDetailSnapshot(threadW, {
        turnLimit: 2,
      });
      assert.equal(windowWithPinnedRequests._tag, "Some");
      if (windowWithPinnedRequests._tag === "Some") {
        const ids = new Set(
          windowWithPinnedRequests.value.thread.activities.map((activity) => activity.id),
        );
        assert.equal(windowWithPinnedRequests.value.thread.activities.length, 503);
        assert.equal(ids.has(asEventId("approval-old")), true);
        assert.equal(ids.has(asEventId("user-input-old")), true);
        assert.equal(ids.has(asEventId("user-input-closed")), false);
        assert.equal(ids.has(asEventId("user-input-tied-z-request")), true);
      }
    }),
  );

  it.effect("keyset-pages a large thread with content but no turn rows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`DELETE FROM projection_projects`;
      yield* sql`DELETE FROM projection_threads`;
      yield* sql`DELETE FROM projection_turns`;
      yield* sql`DELETE FROM projection_thread_messages`;
      yield* sql`DELETE FROM projection_thread_activities`;
      yield* sql`DELETE FROM projection_state`;

      yield* sql`
        INSERT INTO projection_projects (
          project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
        )
        VALUES ('project-e', 'Empty', '/tmp/project-e', '[]',
          '2026-03-02T00:00:00.000Z', '2026-03-02T00:00:00.000Z', NULL)
      `;
      yield* sql`
        INSERT INTO projection_threads (
          thread_id, project_id, title, model_selection_json, runtime_mode, interaction_mode,
          pending_approval_count, pending_user_input_count, has_actionable_proposed_plan,
          created_at, updated_at, deleted_at
        )
        VALUES ('thread-e', 'project-e', 'Turnless thread',
          '{"provider":"codex","model":"gpt-5-codex"}', 'full-access', 'default',
          0, 0, 0, '2026-03-02T00:00:00.000Z', '2026-03-02T00:00:00.000Z', NULL)
      `;
      yield* sql`
        WITH RECURSIVE message_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM message_rows WHERE value < 12
        )
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
        )
        SELECT
          printf('pre-turn-msg-%02d', value),
          'thread-e',
          NULL,
          'user',
          printf('prompt %d', value),
          0,
          printf('2026-03-02T00:00:%02d.000Z', value),
          printf('2026-03-02T00:00:%02d.000Z', value)
        FROM message_rows
      `;
      yield* sql`
        WITH RECURSIVE activity_rows(value) AS (
          SELECT 13
          UNION ALL
          SELECT value + 1 FROM activity_rows WHERE value < 24
        )
        INSERT INTO projection_thread_activities (
          activity_id, thread_id, turn_id, tone, kind, summary, payload_json,
          sequence, created_at
        )
        SELECT
          printf('pre-turn-activity-%02d', value),
          'thread-e',
          NULL,
          'info',
          'tool.completed',
          printf('activity %d', value),
          '{}',
          value,
          printf('2026-03-02T00:00:%02d.000Z', value)
        FROM activity_rows
      `;
      for (const projector of Object.values(ORCHESTRATION_PROJECTOR_NAMES)) {
        yield* sql`
          INSERT INTO projection_state (projector, last_applied_sequence, updated_at)
          VALUES (${projector}, 7, '2026-03-02T00:00:01.000Z')
        `;
      }

      const seen = new Set<string>();
      let beforeCursor: string | undefined;
      let pageCount = 0;
      while (true) {
        const snapshot = yield* snapshotQuery.getThreadDetailSnapshot(ThreadId.make("thread-e"), {
          turnLimit: 5,
          ...(beforeCursor === undefined ? {} : { beforeCursor }),
        });
        assert.equal(snapshot._tag, "Some");
        if (snapshot._tag === "None") break;
        const pageItems = [
          ...snapshot.value.thread.messages.map((message) => `m:${message.id}`),
          ...snapshot.value.thread.activities.map((activity) => `a:${activity.id}`),
        ];
        assert.equal(pageItems.length <= 5, true);
        for (const item of pageItems) {
          assert.equal(seen.has(item), false);
          seen.add(item);
        }
        pageCount += 1;
        if (snapshot.value.page?.hasMore !== true) {
          assert.equal(snapshot.value.page?.beforeCursor, null);
          break;
        }
        assert.equal(typeof snapshot.value.page.beforeCursor, "string");
        beforeCursor = snapshot.value.page.beforeCursor ?? undefined;
      }
      assert.equal(pageCount, 5);
      assert.equal(seen.size, 24);
    }),
  );

  it.effect("bounds continuation history before decoding a large message set", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;

      yield* sql`DELETE FROM projection_thread_messages`;
      yield* sql`
        WITH RECURSIVE message_rows(value) AS (
          SELECT 1
          UNION ALL
          SELECT value + 1 FROM message_rows WHERE value < 2500
        )
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, attachments_json,
          is_streaming, created_at, updated_at
        )
        SELECT
          printf('continuation-%04d', value),
          'thread-continuation',
          NULL,
          CASE WHEN value % 2 = 0 THEN 'assistant' ELSE 'user' END,
          printf('%080d', value),
          NULL,
          0,
          printf('2026-05-01T00:%02d:%02d.000Z', (value / 60) % 60, value % 60),
          printf('2026-05-01T00:%02d:%02d.000Z', (value / 60) % 60, value % 60)
        FROM message_rows
      `;
      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, attachments_json,
          is_streaming, created_at, updated_at
        )
        VALUES (
          'continuation-current', 'thread-continuation', NULL, 'user',
          'current message', NULL, 0,
          '2026-05-02T00:00:00.000Z', '2026-05-02T00:00:00.000Z'
        )
      `;

      const seed = yield* snapshotQuery.getThreadContinuationSeedById!({
        threadId: ThreadId.make("thread-continuation"),
        currentMessageId: MessageId.make("continuation-current"),
        maxChars: 50,
      });

      assert.equal(seed._tag, "Some");
      if (seed._tag === "Some") {
        assert.equal(seed.value.currentMessage.text, "current message");
        assert.equal(seed.value.priorMessagesNewestFirst.length, 1);
        assert.equal(seed.value.priorMessagesNewestFirst[0]?.text.length, 50);
        assert.equal(seed.value.priorMessagesNewestFirst[0]?.textTruncated, true);
        assert.equal(seed.value.hasEarlier, true);
      }

      const firstUserMessage = yield* snapshotQuery.getFirstUserMessageByThreadId!(
        ThreadId.make("thread-continuation"),
      );
      assert.equal(firstUserMessage._tag, "Some");
      if (firstUserMessage._tag === "Some") {
        assert.equal(firstUserMessage.value.id, MessageId.make("continuation-0001"));
        assert.equal(firstUserMessage.value.text.length, 80);
      }

      const exactMessage = yield* snapshotQuery.getThreadMessageById!(
        ThreadId.make("thread-continuation"),
        MessageId.make("continuation-0001"),
      );
      assert.equal(exactMessage._tag, "Some");
      if (exactMessage._tag === "Some") {
        assert.equal(exactMessage.value.id, MessageId.make("continuation-0001"));
      }

      const cappedSeed = yield* snapshotQuery.getThreadContinuationSeedById!({
        threadId: ThreadId.make("thread-continuation"),
        currentMessageId: MessageId.make("continuation-current"),
        maxChars: 5_000_000,
      });
      assert.equal(cappedSeed._tag, "Some");
      if (cappedSeed._tag === "Some") {
        assert.equal(cappedSeed.value.priorMessagesNewestFirst.length, 2000);
        assert.equal(cappedSeed.value.hasEarlier, true);
      }

      const hydrationStats = yield* snapshotQuery.getThreadSyncV1HydrationStats!();
      assert.equal(hydrationStats.rowCount >= 2501, true);
      assert.equal(hydrationStats.estimatedBytes > 250_000, true);
    }),
  );

  it.effect("returns the latest durable sync import watermark for each thread", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const threadId = ThreadId.make("thread-sync-import-watermark");

      yield* sql`
        INSERT INTO orchestration_events (
          event_id,
          aggregate_kind,
          stream_id,
          stream_version,
          event_type,
          occurred_at,
          command_id,
          causation_event_id,
          correlation_id,
          actor_kind,
          payload_json,
          metadata_json
        )
        VALUES
          (
            ${EventId.make("event-sync-import-watermark-1")},
            ${"thread"},
            ${threadId},
            ${0},
            ${"thread.sync-imported"},
            ${"2026-10-18T00:00:00.000Z"},
            ${CommandId.make("command-sync-import-watermark-1")},
            ${null},
            ${null},
            ${"server"},
            ${'{"sourceRevision":"revision-1"}'},
            ${"{}"}
          ),
          (
            ${EventId.make("event-sync-import-watermark-2")},
            ${"thread"},
            ${threadId},
            ${1},
            ${"thread.sync-imported"},
            ${"2026-10-18T00:00:01.000Z"},
            ${CommandId.make("command-sync-import-watermark-2")},
            ${null},
            ${null},
            ${"server"},
            ${'{"sourceRevision":"revision-2"}'},
            ${"{}"}
          )
      `;

      const expectedRows = yield* sql<{ readonly sequence: number }>`
        SELECT sequence AS "sequence"
        FROM orchestration_events
        WHERE event_id = ${EventId.make("event-sync-import-watermark-2")}
      `;
      const watermarks = yield* snapshotQuery.listThreadSyncImportWatermarks!();
      const watermark = watermarks.find((candidate) => candidate.threadId === threadId);

      assert.deepEqual(watermark, {
        threadId,
        threadSequence: expectedRows[0]?.sequence,
        sourceRevision: "revision-2",
      });
    }),
  );

  it.effect("keeps project moves and title updates in bounded sync exports", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const projectId = ProjectId.make("thread-sync-local-project");
      const threadId = ThreadId.make("thread-sync-local-link");
      const createdAt = "2026-10-18T01:00:00.000Z";
      const linkedAt = "2026-10-18T01:01:00.000Z";

      yield* sql`
        INSERT INTO projection_projects (
          project_id, title, workspace_root, default_model_selection_json,
          scripts_json, created_at, updated_at, deleted_at
        ) VALUES (
          ${projectId}, ${"Local project"}, ${"/tmp/thread-sync-local-project"},
          ${null}, ${"[]"}, ${createdAt}, ${linkedAt}, ${null}
        )
      `;
      yield* sql`
        INSERT INTO projection_threads (
          thread_id, project_id, title, model_selection_json, runtime_mode,
          interaction_mode, branch, worktree_path, linked_pull_request_json,
          latest_turn_id, latest_user_message_at, pending_approval_count,
          pending_user_input_count, has_actionable_proposed_plan, pinned_at,
          pin_order_key, created_at, updated_at, deleted_at
        ) VALUES (
          ${threadId}, ${projectId}, ${"Thread"},
          ${'{"instanceId":"codex","model":"gpt-6.1-sol"}'}, ${"full-access"},
          ${"default"}, ${null}, ${null}, ${null}, ${null}, ${null}, 0, 0, 0,
          ${null}, ${null}, ${createdAt}, ${linkedAt}, ${null}
        )
      `;
      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, command_id, causation_event_id, correlation_id,
          actor_kind, payload_json, metadata_json
        ) VALUES
          (
            ${EventId.make("event-thread-sync-local-link-created")}, ${"thread"}, ${threadId}, 0,
            ${"thread.created"}, ${createdAt},
            ${CommandId.make("command-thread-sync-local-link-created")},
            ${null}, ${null}, ${"server"}, ${"{}"}, ${"{}"}
          ),
          (
            ${EventId.make("event-thread-sync-local-link-moved")}, ${"thread"}, ${threadId}, 1,
            ${"thread.meta-updated"}, ${linkedAt},
            ${CommandId.make("command-thread-sync-local-link-moved")},
            ${null}, ${null}, ${"server"},
            ${'{"projectId":"thread-sync-local-project","branch":null,"worktreePath":null,"linkedPullRequest":null,"updatedAt":"2026-10-18T01:00:00.000Z"}'},
            ${"{}"}
          )
      `;

      const movedSequence = yield* sql<{ readonly sequence: number }>`
        SELECT sequence AS "sequence"
        FROM orchestration_events
        WHERE event_id = ${EventId.make("event-thread-sync-local-link-moved")}
      `;
      const index = yield* snapshotQuery.getThreadSyncExportIndex!();
      const thread = index.threads.find((candidate) => candidate.id === threadId);

      assert.equal(thread?.threadSequence, movedSequence[0]?.sequence);
      assert.equal(thread?.updatedAt, createdAt);
      assert.equal(thread?.localUpdatedAt, linkedAt);

      const pageAfterLocalMove = yield* snapshotQuery.listThreadSyncExportTurnsPage!({
        threadId,
        threadSequence: movedSequence[0]?.sequence ?? 0,
        after: null,
        limit: 1,
      });
      assert.deepEqual(pageAfterLocalMove, { rows: [], next: null });
      const plansAfterLocalMove = yield* snapshotQuery.listThreadSyncExportPlansPage!({
        threadId,
        threadSequence: movedSequence[0]?.sequence ?? 0,
        after: null,
        limit: 1,
      });
      assert.deepEqual(plansAfterLocalMove, { rows: [], next: null });

      const renamedAt = "2026-10-18T01:02:00.000Z";
      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, command_id, causation_event_id, correlation_id,
          actor_kind, payload_json, metadata_json
        ) VALUES (
          ${EventId.make("event-thread-sync-local-link-renamed")}, ${"thread"}, ${threadId}, 2,
          ${"thread.meta-updated"}, ${renamedAt},
          ${CommandId.make("command-thread-sync-local-link-renamed")},
          ${null}, ${null}, ${"server"},
          ${'{"title":"Renamed thread","updatedAt":"2026-10-18T01:02:00.000Z"}'},
          ${"{}"}
        )
      `;
      const renamedSequence = yield* sql<{ readonly sequence: number }>`
        SELECT sequence AS "sequence"
        FROM orchestration_events
        WHERE event_id = ${EventId.make("event-thread-sync-local-link-renamed")}
      `;
      const renamedIndex = yield* snapshotQuery.getThreadSyncExportIndex!();
      const renamedThread = renamedIndex.threads.find((candidate) => candidate.id === threadId);

      assert.equal(renamedThread?.threadSequence, renamedSequence[0]?.sequence);
      assert.equal(renamedThread?.updatedAt, renamedAt);

      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, command_id, causation_event_id, correlation_id,
          actor_kind, payload_json, metadata_json
        ) VALUES (
          ${EventId.make("event-thread-sync-local-link-cleared")}, ${"thread"}, ${threadId}, 3,
          ${"thread.meta-updated"}, ${"2026-10-18T01:03:00.000Z"},
          ${CommandId.make("command-thread-sync-local-link-cleared")},
          ${null}, ${null}, ${"server"},
          ${'{"projectId":null,"branch":null,"worktreePath":null,"linkedPullRequest":null,"updatedAt":"2026-10-18T01:03:00.000Z"}'},
          ${"{}"}
        )
      `;
      const indexAfterLocalMove = yield* snapshotQuery.getThreadSyncExportIndex!();
      const threadAfterLocalMove = indexAfterLocalMove.threads.find(
        (candidate) => candidate.id === threadId,
      );
      const clearedSequence = yield* sql<{ readonly sequence: number }>`
        SELECT sequence AS "sequence"
        FROM orchestration_events
        WHERE event_id = ${EventId.make("event-thread-sync-local-link-cleared")}
      `;
      const pageAfterRenameAndLocalMove = yield* snapshotQuery.listThreadSyncExportTurnsPage!({
        threadId,
        threadSequence: clearedSequence[0]?.sequence ?? 0,
        after: null,
        limit: 1,
      });

      assert.equal(threadAfterLocalMove?.threadSequence, clearedSequence[0]?.sequence);
      assert.equal(threadAfterLocalMove?.updatedAt, renamedAt);
      assert.equal(threadAfterLocalMove?.localUpdatedAt, linkedAt);
      assert.deepEqual(pageAfterRenameAndLocalMove, { rows: [], next: null });
    }),
  );

  it.effect("keeps an imported thread's local timestamp separate from its portable watermark", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const threadId = ThreadId.make("thread-sync-import-timestamp");
      const localUpdatedAt = "2026-11-28T21:15:20.736Z";
      const importedAt = "2026-11-29T01:17:53.894Z";

      yield* sql`
        INSERT INTO projection_threads (
          thread_id, title, model_selection_json, created_at, updated_at
        ) VALUES (
          ${threadId}, ${"Imported thread"},
          ${'{"instanceId":"codex","model":"gpt-6.1-sol"}'},
          ${"2026-10-22T05:08:54.118Z"}, ${localUpdatedAt}
        )
      `;
      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, command_id, causation_event_id, correlation_id,
          actor_kind, payload_json, metadata_json
        ) VALUES (
          ${EventId.make("event-thread-sync-import-timestamp")}, ${"thread"}, ${threadId}, 0,
          ${"thread.sync-imported"}, ${importedAt},
          ${CommandId.make("command-thread-sync-import-timestamp")},
          ${null}, ${null}, ${"server"}, ${"{}"}, ${"{}"}
        )
      `;

      const index = yield* snapshotQuery.getThreadSyncExportIndex!();
      const thread = index.threads.find((candidate) => candidate.id === threadId);
      assert.equal(thread?.updatedAt, importedAt);
      assert.equal(thread?.localUpdatedAt, localUpdatedAt);
    }),
  );

  it.effect("does not treat a pending turn superseded by a completed turn as active", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const threadId = ThreadId.make("thread-sync-stale-pending-turn");
      const completedTurnId = TurnId.make("turn-sync-completed-after-pending");
      yield* sql`
        INSERT INTO projection_threads (
          thread_id, title, model_selection_json, latest_turn_id, created_at, updated_at
        ) VALUES (
          ${threadId}, ${"Completed thread"},
          ${'{"instanceId":"codex","model":"gpt-6.1-sol"}'}, ${completedTurnId},
          ${"2026-11-27T23:00:00.000Z"}, ${"2026-11-27T23:15:00.000Z"}
        )
      `;
      yield* sql`
        INSERT INTO projection_turns (
          thread_id, turn_id, pending_message_id, state, requested_at,
          started_at, completed_at, checkpoint_files_json
        ) VALUES
          (
            ${threadId}, ${null}, ${"orphan-message"}, ${"pending"},
            ${"2026-11-27T23:05:00.000Z"}, ${null}, ${null}, ${"[]"}
          ),
          (
            ${threadId}, ${completedTurnId}, ${"completed-message"}, ${"completed"},
            ${"2026-11-27T23:10:00.000Z"}, ${"2026-11-27T23:10:01.000Z"},
            ${"2026-11-27T23:15:00.000Z"}, ${"[]"}
          )
      `;

      const settledIndex = yield* snapshotQuery.getThreadSyncExportIndex!();
      assert.equal(settledIndex.threads.find((thread) => thread.id === threadId)?.active, false);

      yield* sql`
        INSERT INTO projection_turns (
          thread_id, turn_id, pending_message_id, state, requested_at,
          started_at, completed_at, checkpoint_files_json
        ) VALUES (
          ${threadId}, ${null}, ${"new-pending-message"}, ${"pending"},
          ${"2026-11-27T23:16:00.000Z"}, ${null}, ${null}, ${"[]"}
        )
      `;
      const activeIndex = yield* snapshotQuery.getThreadSyncExportIndex!();
      assert.equal(activeIndex.threads.find((thread) => thread.id === threadId)?.active, true);
    }),
  );

  it.effect("detaches missing turn messages from bounded sync exports", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const threadId = ThreadId.make("thread-sync-orphan-turn-message");
      const turnId = TurnId.make("turn-sync-orphan-turn-message");
      const occurredAt = "2026-10-18T02:00:00.000Z";

      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, command_id, causation_event_id, correlation_id,
          actor_kind, payload_json, metadata_json
        ) VALUES (
          ${EventId.make("event-thread-sync-orphan-turn-message")}, ${"thread"}, ${threadId}, 0,
          ${"thread.created"}, ${occurredAt},
          ${CommandId.make("command-thread-sync-orphan-turn-message")},
          ${null}, ${null}, ${"server"}, ${"{}"}, ${"{}"}
        )
      `;
      yield* sql`
        INSERT INTO projection_turns (
          thread_id, turn_id, pending_message_id,
          source_proposed_plan_thread_id, source_proposed_plan_id,
          assistant_message_id, state, requested_at, started_at, completed_at,
          checkpoint_turn_count, checkpoint_ref, checkpoint_status,
          checkpoint_files_json
        ) VALUES (
          ${threadId}, ${turnId}, ${"missing-user-message"},
          ${null}, ${null}, ${"assistant:missing-message"}, ${"error"},
          ${occurredAt}, ${occurredAt}, ${occurredAt},
          ${null}, ${null}, ${null}, ${"[]"}
        )
      `;
      const sequences = yield* sql<{ readonly sequence: number }>`
        SELECT sequence
        FROM orchestration_events
        WHERE event_id = ${EventId.make("event-thread-sync-orphan-turn-message")}
      `;

      const page = yield* snapshotQuery.listThreadSyncExportTurnsPage!({
        threadId,
        threadSequence: sequences[0]?.sequence ?? 0,
        after: null,
        limit: 1,
      });

      assert.equal(page.rows[0]?.value.pendingMessageId, null);
      assert.equal(page.rows[0]?.value.assistantMessageId, null);
    }),
  );

  it.effect("exports a durable message whose turn no longer exists", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapshotQuery = yield* ProjectionSnapshotQuery;
      const threadId = ThreadId.make("thread-sync-message-without-turn");
      const occurredAt = "2026-10-18T02:10:00.000Z";

      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, command_id, causation_event_id, correlation_id,
          actor_kind, payload_json, metadata_json
        ) VALUES (
          ${EventId.make("event-thread-sync-message-without-turn")}, ${"thread"}, ${threadId}, 0,
          ${"thread.created"}, ${occurredAt},
          ${CommandId.make("command-thread-sync-message-without-turn")},
          ${null}, ${null}, ${"server"}, ${"{}"}, ${"{}"}
        )
      `;
      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at
        ) VALUES (
          ${"assistant:missing-turn"}, ${threadId}, ${"turn-never-projected"},
          ${"assistant"}, ${"durable text"}, ${0}, ${occurredAt}, ${occurredAt}
        )
      `;
      const sequences = yield* sql<{ readonly sequence: number }>`
        SELECT sequence
        FROM orchestration_events
        WHERE event_id = ${EventId.make("event-thread-sync-message-without-turn")}
      `;

      const page = yield* snapshotQuery.listThreadSyncExportMessagesPage!({
        threadId,
        threadSequence: sequences[0]?.sequence ?? 0,
        after: null,
        limit: 10,
      });

      assert.equal(page.rows.length, 1);
      assert.equal(page.rows[0]?.value.turnId, null);
    }),
  );
});
