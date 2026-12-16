import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, OperationRun, ThreadId } from "@t3tools/contracts";
import {
  CheckCircle2Icon,
  CircleIcon,
  ClockIcon,
  LockIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  RotateCcwIcon,
  WorkflowIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useOperationsSnapshot } from "../../hooks/useOperations";
import { operationsEnvironment, selectOperationRunForThread } from "../../state/operations";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { cn } from "~/lib/utils";
import { operationStatusLabel, operationStatusTone } from "./OperationBar";

const errorMessage = (cause: unknown): string => {
  if (cause && typeof cause === "object" && "message" in cause) {
    const message = (cause as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) return message;
  }
  return cause instanceof Error ? cause.message : "The operation command failed.";
};

const STATUS_LABEL: Record<OperationRun["stages"][number]["status"], string> = {
  pending: "pending",
  active: "active",
  blocked: "blocked",
  delivered: "delivered",
  failed: "failed",
  skipped: "skipped",
};

function StageStatusIcon({
  status,
}: {
  readonly status: OperationRun["stages"][number]["status"];
}) {
  switch (status) {
    case "delivered":
      return <CheckCircle2Icon className="size-3.5 text-emerald-600 dark:text-emerald-300" />;
    case "active":
      return <ClockIcon className="size-3.5 text-amber-600 dark:text-amber-300" />;
    case "blocked":
    case "failed":
      return <XCircleIcon className="size-3.5 text-destructive" />;
    default:
      return <CircleIcon className="size-3.5 text-muted-foreground" />;
  }
}

interface StageEditDraft {
  readonly stageId: string;
  readonly title: string;
  readonly goal: string;
  readonly instructions: string;
  readonly heuristics: string;
  readonly exitCriteria: string;
}

export function OperationPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const snapshot = useOperationsSnapshot(props.environmentId);
  const run = selectOperationRunForThread(snapshot, String(props.threadId));
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [edit, setEdit] = useState<StageEditDraft | null>(null);
  const pauseRun = useAtomCommand(operationsEnvironment.pauseRun, { reportFailure: false });
  const resumeRun = useAtomCommand(operationsEnvironment.resumeRun, { reportFailure: false });
  const abortRun = useAtomCommand(operationsEnvironment.abortRun, { reportFailure: false });
  const updateRun = useAtomCommand(operationsEnvironment.updateRun, { reportFailure: false });

  useEffect(() => {
    setNote(run?.operatorNote ?? "");
  }, [run?.id, run?.operatorNote]);

  const execute = useCallback(
    async (
      label: string,
      action: () => Promise<AtomCommandResult<unknown, unknown>>,
    ): Promise<AtomCommandResult<unknown, unknown> | null> => {
      if (busy !== null) return null;
      setBusy(label);
      try {
        const result = await action();
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: `Could not ${label}`,
              description: errorMessage(squashAtomCommandFailure(result)),
            }),
          );
        }
        return result;
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );

  if (!run) {
    const presets = snapshot?.presets ?? [];
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <WorkflowIcon className="size-7 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium text-foreground">No operation in this thread</p>
          <p className="text-muted-foreground">
            {presets.length > 0
              ? `Type /op <preset> in the composer to start one: ${presets.map((preset) => `/${preset.slug}`).join(", ")}.`
              : "Create a pipeline preset in the Operations dashboard, then run /op <preset> here."}
          </p>
        </div>
      </div>
    );
  }

  const terminal = run.status === "completed" || run.status === "aborted";
  const stageNumber = run.currentStageIndex + 1;
  const stageCount = run.definition.stages.length;

  const saveEdit = async () => {
    if (!edit) return;
    const exitCriteria = edit.exitCriteria
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const result = await execute("save stage", () =>
      updateRun({
        environmentId: props.environmentId,
        input: {
          runId: run.id,
          editStage: {
            stageId: edit.stageId,
            title: edit.title,
            goal: edit.goal,
            instructions: edit.instructions,
            heuristics: edit.heuristics,
            exitCriteria,
          },
        },
      }),
    );
    if (result?._tag === "Success") setEdit(null);
  };

  const saveNote = async () => {
    const result = await execute("save note", () =>
      updateRun({
        environmentId: props.environmentId,
        input: { runId: run.id, operatorNote: note },
      }),
    );
    if (result?._tag === "Success") {
      toastManager.add(stackedThreadToast({ type: "success", title: "Operator note saved" }));
    }
  };

  const toggleGate = (stageId: string, gate: boolean) => {
    void execute("update gate", () =>
      updateRun({
        environmentId: props.environmentId,
        input: { runId: run.id, gates: [{ stageId, gate }] },
      }),
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 text-sm">
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <WorkflowIcon className={cn("size-4 shrink-0", operationStatusTone(run))} />
              <h2 className="truncate font-semibold text-foreground">{run.presetName}</h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Stage {stageNumber}/{stageCount} · {operationStatusLabel(run)} · revision{" "}
              {run.revision}
            </p>
          </div>
          <Badge variant={run.status === "failed" ? "error" : "secondary"}>{run.status}</Badge>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {run.status === "running" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() =>
                void execute("pause operation", () =>
                  pauseRun({ environmentId: props.environmentId, input: { runId: run.id } }),
                )
              }
            >
              <PauseIcon className="size-3.5" /> Pause
            </Button>
          ) : null}
          {run.status === "paused" || run.status === "blocked" || run.status === "failed" ? (
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() =>
                void execute("resume operation", () =>
                  resumeRun({ environmentId: props.environmentId, input: { runId: run.id } }),
                )
              }
            >
              {run.status === "failed" ? (
                <>
                  <RotateCcwIcon className="size-3.5" /> Retry stage
                </>
              ) : run.statusReason === "stage_gate" ? (
                <>
                  <PlayIcon className="size-3.5" /> Continue
                </>
              ) : (
                <>
                  <PlayIcon className="size-3.5" /> Resume
                </>
              )}
            </Button>
          ) : null}
          {!terminal ? (
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={busy !== null}
              onClick={() =>
                void execute("abort operation", () =>
                  abortRun({ environmentId: props.environmentId, input: { runId: run.id } }),
                )
              }
            >
              <XIcon className="size-3.5" /> Abort
            </Button>
          ) : null}
          {run.pendingStatus ? (
            <Badge variant="secondary">
              status recorded: {run.pendingStatus.kind} · waiting for turn end
            </Badge>
          ) : null}
        </div>
      </header>

      <section className="space-y-1.5 rounded-lg border border-border/60 bg-muted/20 p-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Objective
        </p>
        <p className="whitespace-pre-wrap text-foreground">{run.definition.objective}</p>
        {run.brief.trim().length > 0 ? (
          <div className="pt-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/80">Operator brief: </span>
            {run.brief}
          </div>
        ) : null}
        {run.statusReason ? (
          <p className="pt-1 text-xs text-muted-foreground">
            Reason: <span className="text-foreground/80">{run.statusReason}</span>
          </p>
        ) : null}
        <p className="pt-1 text-xs text-muted-foreground">
          Resources: runtime mode {run.policy.runtimeMode}; surfaces{" "}
          {run.policy.allowedSurfaces.length > 0 ? run.policy.allowedSurfaces.join(", ") : "none"}
          {run.policy.notes.trim().length > 0 ? ` · ${run.policy.notes}` : ""}
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Pipeline map
        </h3>
        <ol className="space-y-2">
          {run.stages.map((stageState, index) => {
            const stage = run.definition.stages[index];
            if (!stage) return null;
            const isCurrent = index === run.currentStageIndex;
            const editable = stageState.status === "pending" && index > run.currentStageIndex;
            const editing = edit?.stageId === stage.id;
            return (
              <li
                key={stage.id}
                className={cn(
                  "rounded-lg border p-2.5",
                  isCurrent
                    ? "border-primary/40 bg-primary/5"
                    : "border-border/60 bg-background/40",
                )}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium tabular-nums text-muted-foreground">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                        {stage.title}
                      </span>
                      <StageStatusIcon status={stageState.status} />
                      <span className="text-[11px] text-muted-foreground">
                        {STATUS_LABEL[stageState.status]}
                      </span>
                      {stageState.gate ? (
                        <LockIcon
                          className="size-3 text-orange-600 dark:text-orange-300"
                          aria-label="Stage gate enabled"
                        />
                      ) : null}
                    </div>
                    {isCurrent ||
                    stageState.status === "delivered" ||
                    stageState.status === "failed" ? (
                      <div className="mt-1.5 space-y-1 text-xs">
                        {isCurrent ? (
                          <>
                            <p className="whitespace-pre-wrap text-foreground/90">{stage.goal}</p>
                            <p className="whitespace-pre-wrap text-muted-foreground">
                              {stage.instructions}
                            </p>
                            {stage.exitCriteria.length > 0 ? (
                              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                                {stage.exitCriteria.map((criterion) => (
                                  <li key={criterion}>{criterion}</li>
                                ))}
                              </ul>
                            ) : null}
                          </>
                        ) : null}
                        {stageState.blockedReason ? (
                          <p className="text-orange-600 dark:text-orange-300">
                            Blocked: {stageState.blockedReason}
                          </p>
                        ) : null}
                        {stageState.failureReason ? (
                          <p className="text-destructive">Failed: {stageState.failureReason}</p>
                        ) : null}
                        {stageState.deliveries.map((delivery) => (
                          <div
                            key={delivery.id}
                            className="rounded-md border border-border/50 bg-muted/20 p-2"
                          >
                            <p className="whitespace-pre-wrap text-foreground/90">
                              {delivery.summary}
                            </p>
                            {delivery.evidence.length > 0 ? (
                              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                                {delivery.evidence.map((item) => (
                                  <li key={item} className="break-all">
                                    {item}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {editable || stageState.gate ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {editable ? (
                          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={stageState.gate}
                              disabled={busy !== null}
                              onChange={(event) =>
                                toggleGate(stage.id, event.currentTarget.checked)
                              }
                            />
                            Block before this stage
                          </label>
                        ) : null}
                        {editable ? (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy !== null}
                            onClick={() =>
                              setEdit(
                                editing
                                  ? null
                                  : {
                                      stageId: stage.id,
                                      title: stage.title,
                                      goal: stage.goal,
                                      instructions: stage.instructions,
                                      heuristics: stage.heuristics,
                                      exitCriteria: stage.exitCriteria.join("\n"),
                                    },
                              )
                            }
                          >
                            <PencilIcon className="size-3" /> {editing ? "Close" : "Edit stage"}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                    {editing && edit ? (
                      <div className="mt-2 space-y-2 rounded-md border border-border/60 bg-muted/10 p-2.5">
                        <Input
                          value={edit.title}
                          onChange={(event) =>
                            setEdit({ ...edit, title: event.currentTarget.value })
                          }
                          placeholder="Title"
                        />
                        <Textarea
                          value={edit.goal}
                          onChange={(event) =>
                            setEdit({ ...edit, goal: event.currentTarget.value })
                          }
                          placeholder="Goal"
                          size="sm"
                        />
                        <Textarea
                          value={edit.instructions}
                          onChange={(event) =>
                            setEdit({ ...edit, instructions: event.currentTarget.value })
                          }
                          placeholder="Instructions"
                          size="sm"
                        />
                        <Textarea
                          value={edit.heuristics}
                          onChange={(event) =>
                            setEdit({ ...edit, heuristics: event.currentTarget.value })
                          }
                          placeholder="Stage heuristics"
                          size="sm"
                        />
                        <Textarea
                          value={edit.exitCriteria}
                          onChange={(event) =>
                            setEdit({ ...edit, exitCriteria: event.currentTarget.value })
                          }
                          placeholder="Exit criteria (one per line)"
                          size="sm"
                        />
                        <div className="flex gap-2">
                          <Button
                            size="xs"
                            disabled={
                              busy !== null ||
                              edit.title.trim().length === 0 ||
                              edit.goal.trim().length === 0 ||
                              edit.instructions.trim().length === 0
                            }
                            onClick={() => void saveEdit()}
                          >
                            Save stage
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => setEdit(null)}>
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {!terminal ? (
        <section className="space-y-2">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Operator note
          </h3>
          <Textarea
            value={note}
            onChange={(event) => setNote(event.currentTarget.value)}
            placeholder="Guidance included in the coordinator's next turn."
            size="sm"
          />
          <Button
            size="xs"
            variant="outline"
            disabled={busy !== null || note === run.operatorNote}
            onClick={() => void saveNote()}
          >
            Save note
          </Button>
        </section>
      ) : null}
    </div>
  );
}
