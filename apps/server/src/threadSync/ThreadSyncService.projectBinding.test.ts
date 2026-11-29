import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import {
  ProjectId,
  ThreadSyncProjectId,
  ThreadSyncProjectSnapshot,
  ThreadSyncRevision,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as OrchestrationEngine from "../orchestration/Services/OrchestrationEngine.ts";
import * as ProjectionSnapshotQuery from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import {
  ProjectionTurnRepository,
  type ProjectionTurnRepositoryShape,
} from "../persistence/Services/ProjectionTurns.ts";
import { ThreadSyncGit, type ThreadSyncGitShape } from "./ThreadSyncGit.ts";
import {
  type ThreadSyncV2RepositorySource,
  writeThreadSyncV2Repository,
} from "./ThreadSyncRepositoryV2.ts";
import { make } from "./ThreadSyncService.ts";
import {
  emptyThreadSyncLocalState,
  loadThreadSyncLocalState,
  saveThreadSyncLocalState,
} from "./ThreadSyncState.ts";

const platformLayer = Layer.merge(NodeFileSystem.layer, NodePath.layer);
const project = Schema.decodeUnknownSync(ThreadSyncProjectSnapshot)({
  formatVersion: 1,
  syncProjectId: "remote-project",
  title: "Research",
  repositoryIdentity: null,
  repositoryRelativePath: null,
  createdAt: "2026-10-17T18:00:00.000Z",
  updatedAt: "2026-10-17T18:00:00.000Z",
  deletedAt: null,
});

describe("ThreadSyncService project binding recovery", () => {
  it.effect("pulls into a materialized folder whose previous sync binding is orphaned", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "thread-sync-project-binding-",
        });
        const mirrorPath = path.join(directory, "mirror");
        yield* fileSystem.makeDirectory(mirrorPath, { recursive: true });
        const config = yield* ServerConfig.ServerConfig.pipe(
          Effect.provide(ServerConfig.layerTest(directory, directory)),
        );
        const statePath = path.join(config.stateDir, "thread-sync", "state.json");
        const localProjectId = ProjectId.make("project-5a53ad56-36fc-552e-894a-9e039c482374");
        const remoteRevision = "a".repeat(64) as ThreadSyncRevision;
        const state = {
          ...emptyThreadSyncLocalState(),
          configuration: {
            remoteUrl: "https://example.test/threads.git",
            branch: "main",
            fetchIntervalSeconds: 60,
          },
          remoteRevision,
          projectBindings: [
            {
              syncProjectId: ThreadSyncProjectId.make("old-sync-project"),
              projectId: localProjectId,
              linkedAt: project.createdAt,
            },
          ],
        };
        yield* saveThreadSyncLocalState(statePath, state);
        const source: ThreadSyncV2RepositorySource = {
          projects: new Map([[project.syncProjectId, project]]),
          threads: [],
          blobs: [],
          updatedAt: project.updatedAt,
        };
        yield* writeThreadSyncV2Repository({ mirrorPath, source });

        const git = ThreadSyncGit.of({
          fetch: () => Effect.succeed({ mirrorPath, remoteRevision }),
          checkoutRemote: () => Effect.succeed({ mirrorPath, remoteRevision }),
          commitAndPush: () => Effect.die("pull must not push"),
          removeMirror: () => Effect.void,
        } satisfies ThreadSyncGitShape);
        const snapshotQuery = ProjectionSnapshotQuery.ProjectionSnapshotQuery.of({
          getSnapshot: () => Effect.die("pull must not hydrate the full snapshot"),
          getThreadSyncExportIndex: () =>
            Effect.succeed({
              snapshotSequence: 1,
              updatedAt: project.updatedAt,
              projects: [
                {
                  id: localProjectId,
                  title: project.title,
                  workspaceRoot: null,
                  repositoryIdentity: null,
                  defaultModelSelection: null,
                  scripts: [],
                  createdAt: project.createdAt,
                  updatedAt: project.updatedAt,
                  deletedAt: null,
                },
              ],
              threads: [],
            }),
          listThreadSyncExportTurnsPage: () => Effect.die("no thread body"),
          listThreadSyncExportMessagesPage: () => Effect.die("no thread body"),
          listThreadSyncExportPlansPage: () => Effect.die("no thread body"),
          listThreadSyncExportActivitiesPage: () => Effect.die("no thread body"),
          readThreadSyncExportTextChunk: () => Effect.die("no text rows"),
        } as unknown as ProjectionSnapshotQuery.ProjectionSnapshotQueryShape);
        const turnRepository = ProjectionTurnRepository.of({
          listByThreadId: () => Effect.succeed([]),
        } as unknown as ProjectionTurnRepositoryShape);
        const engine = OrchestrationEngine.OrchestrationEngineService.of({
          readEvents: () => Stream.empty,
          readLatestAggregateEventType: () => Effect.die("unused"),
          dispatch: () => Effect.die("matching project needs no orchestration command"),
          streamDomainEvents: Stream.empty,
          latestSequence: Effect.succeed(0),
        } satisfies OrchestrationEngine.OrchestrationEngineShape);
        const service = yield* make.pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.provideService(ProjectionSnapshotQuery.ProjectionSnapshotQuery, snapshotQuery),
          Effect.provideService(ProjectionTurnRepository, turnRepository),
          Effect.provideService(OrchestrationEngine.OrchestrationEngineService, engine),
          Effect.provideService(ThreadSyncGit, git),
        );

        const result = yield* service.pull({
          expectedRemoteRevision: remoteRevision,
          strategies: [],
        });
        expect(result.appliedThreadIds).toEqual([]);
        const persisted = yield* loadThreadSyncLocalState(statePath);
        expect(persisted.projectBindings).toEqual([
          {
            syncProjectId: project.syncProjectId,
            projectId: localProjectId,
            linkedAt: project.createdAt,
          },
        ]);
      }),
    ).pipe(Effect.provide(platformLayer)),
  );
});
