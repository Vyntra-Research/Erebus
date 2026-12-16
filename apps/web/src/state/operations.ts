import { createOperationsEnvironmentAtoms } from "@t3tools/client-runtime/state/operations";
import type { OperationRun, OperationsSnapshot } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const operationsEnvironment = createOperationsEnvironmentAtoms(connectionAtomRuntime);

const LIVE_STATUSES = new Set<OperationRun["status"]>(["running", "paused", "blocked"]);

/** Most relevant operation attached to one thread: live first, then failed, else the newest run. */
export function selectOperationRunForThread(
  snapshot: OperationsSnapshot | null,
  threadId: string | null,
): OperationRun | null {
  if (!snapshot || !threadId) return null;
  const runs = snapshot.runs.filter((run) => String(run.threadId) === threadId);
  if (runs.length === 0) return null;
  const live = runs.find((run) => LIVE_STATUSES.has(run.status));
  if (live) return live;
  const failed = runs.find((run) => run.status === "failed");
  if (failed) return failed;
  return runs[0] ?? null;
}

export function selectActiveOperationRunForThread(
  snapshot: OperationsSnapshot | null,
  threadId: string | null,
): OperationRun | null {
  const run = selectOperationRunForThread(snapshot, threadId);
  return run && run.status !== "completed" && run.status !== "aborted" ? run : null;
}
