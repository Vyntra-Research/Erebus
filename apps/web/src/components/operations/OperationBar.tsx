import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, OperationRun, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import {
  PanelRightOpenIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useState } from "react";

import { useOperationsSnapshot } from "../../hooks/useOperations";
import { useRightPanelStore } from "../../rightPanelStore";
import { operationsEnvironment, selectActiveOperationRunForThread } from "../../state/operations";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { cn } from "~/lib/utils";

const errorMessage = (cause: unknown): string => {
  if (cause && typeof cause === "object" && "message" in cause) {
    const message = (cause as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) return message;
  }
  return cause instanceof Error ? cause.message : "The operation command failed.";
};

export function operationStatusLabel(run: OperationRun): string {
  if (run.status === "running") return "running";
  if (run.status === "paused") {
    switch (run.statusReason) {
      case "thread_stopped":
        return "paused · thread stopped";
      case "thread_interrupted":
        return "paused · turn interrupted";
      case "thread_crashed":
        return "paused · thread crashed";
      case "server_restart":
        return "paused · server restarted";
      case "delivery_missing":
        return "paused · status missing";
      default:
        return "paused";
    }
  }
  if (run.status === "blocked") {
    return run.statusReason === "stage_gate" ? "blocked at stage gate" : "blocked";
  }
  if (run.status === "completed") return "completed";
  if (run.status === "failed") return "failed";
  return "aborted";
}

export function operationStatusTone(run: OperationRun): string {
  switch (run.status) {
    case "running":
      return "text-amber-600 dark:text-amber-300";
    case "paused":
      return "text-orange-600 dark:text-orange-300";
    case "blocked":
      return "text-orange-600 dark:text-orange-300";
    case "failed":
      return "text-destructive";
    case "completed":
      return "text-emerald-600 dark:text-emerald-300";
    case "aborted":
      return "text-muted-foreground";
  }
}

export function operationStatusDotClass(run: OperationRun): string {
  switch (run.status) {
    case "running":
      return "bg-amber-500";
    case "paused":
    case "blocked":
      return "bg-orange-500";
    case "failed":
      return "bg-destructive";
    case "completed":
      return "bg-emerald-500";
    case "aborted":
      return "bg-muted-foreground/50";
  }
}

export function OperationBar(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadRef: ScopedThreadRef;
}) {
  const snapshot = useOperationsSnapshot(props.environmentId);
  const run = selectActiveOperationRunForThread(snapshot, String(props.threadId));
  const [busy, setBusy] = useState<string | null>(null);
  const pauseRun = useAtomCommand(operationsEnvironment.pauseRun, { reportFailure: false });
  const resumeRun = useAtomCommand(operationsEnvironment.resumeRun, { reportFailure: false });
  const abortRun = useAtomCommand(operationsEnvironment.abortRun, { reportFailure: false });

  const execute = useCallback(
    async (label: string, action: () => Promise<AtomCommandResult<unknown, unknown>>) => {
      if (busy !== null) return;
      setBusy(label);
      try {
        const result = await action();
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: `Could not ${label} operation`,
              description: errorMessage(squashAtomCommandFailure(result)),
            }),
          );
        }
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );

  if (!run) return null;
  const definitionStage = run.definition.stages[run.currentStageIndex];
  const stageNumber = run.currentStageIndex + 1;
  const stageCount = run.definition.stages.length;
  const canPause = run.status === "running";
  const canResume = run.status === "paused" || run.status === "blocked" || run.status === "failed";
  const canAbort = run.status !== "completed" && run.status !== "aborted";

  return (
    <div className="chat-composer-top-drawer" data-thread-operation>
      <div className="flex min-w-0 items-center gap-2 px-3 py-1.5 text-xs sm:px-4">
        <WorkflowIcon
          className={cn("size-3.5 shrink-0", operationStatusTone(run))}
          aria-hidden="true"
        />
        <span className="shrink-0 font-medium text-foreground">Operation</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {run.presetName} · stage {stageNumber}/{stageCount}
          {definitionStage ? ` · ${definitionStage.title}` : ""} · {operationStatusLabel(run)}
        </span>
        {canPause ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            className="size-6 shrink-0 rounded-full"
            aria-label="Pause operation"
            disabled={busy !== null}
            onClick={() =>
              void execute("pause", () =>
                pauseRun({ environmentId: props.environmentId, input: { runId: run.id } }),
              )
            }
          >
            <PauseIcon className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
        {canResume ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            className="size-6 shrink-0 rounded-full"
            aria-label={
              run.status === "failed"
                ? "Retry operation stage"
                : run.statusReason === "stage_gate"
                  ? "Continue operation"
                  : "Resume operation"
            }
            disabled={busy !== null}
            onClick={() =>
              void execute("resume", () =>
                resumeRun({ environmentId: props.environmentId, input: { runId: run.id } }),
              )
            }
          >
            {run.status === "failed" ? (
              <RotateCcwIcon className="size-3.5" aria-hidden="true" />
            ) : (
              <PlayIcon className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        ) : null}
        {canAbort ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            className="size-6 shrink-0 rounded-full"
            aria-label="Abort operation"
            disabled={busy !== null}
            onClick={() =>
              void execute("abort", () =>
                abortRun({ environmentId: props.environmentId, input: { runId: run.id } }),
              )
            }
          >
            <XIcon className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          className="size-6 shrink-0 rounded-full"
          aria-label="Open operation panel"
          onClick={() => useRightPanelStore.getState().open(props.threadRef, "operation")}
        >
          <PanelRightOpenIcon className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
