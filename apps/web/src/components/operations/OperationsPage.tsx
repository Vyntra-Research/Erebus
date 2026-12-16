import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  OperationRun,
  PipelinePreset,
  PipelinePresetDraft,
  PipelineResourcePolicy,
  PipelineStageDefinition,
  PipelineSurface,
  RuntimeMode,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import {
  CopyIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
  Trash2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOperationsSnapshot } from "../../hooks/useOperations";
import { isElectron } from "../../env";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { operationsEnvironment } from "../../state/operations";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { operationStatusLabel, operationStatusTone } from "./OperationBar";
import { cn, randomUUID } from "~/lib/utils";

const RUNTIME_MODES: ReadonlyArray<RuntimeMode> = [
  "read-only",
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

const SURFACES: ReadonlyArray<{ readonly id: PipelineSurface; readonly label: string }> = [
  { id: "web", label: "Web capture" },
  { id: "browser", label: "Browser preview" },
  { id: "microVms", label: "MicroVMs" },
  { id: "computerUse", label: "Computer Use" },
  { id: "modules", label: "Pentest modules" },
  { id: "swarm", label: "Swarm" },
  { id: "coagents", label: "Co-agents" },
  { id: "argos", label: "Argos" },
  { id: "research", label: "Research / Judge" },
];

const ERROR_FALLBACK = "The operation command failed.";

const errorMessage = (cause: unknown): string => {
  if (cause && typeof cause === "object" && "message" in cause) {
    const message = (cause as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) return message;
  }
  return cause instanceof Error ? cause.message : ERROR_FALLBACK;
};

const newStage = (): PipelineStageDefinition => ({
  id: `stage-${randomUUID()}`,
  title: "",
  goal: "",
  instructions: "",
  heuristics: "",
  exitCriteria: [],
  blockBeforeStart: false,
});

const defaultDraft = (): PipelinePresetDraft => ({
  name: "",
  description: "",
  objective: "",
  heuristics: "",
  strategy: "",
  resources: {
    runtimeMode: "full-access",
    allowedSurfaces: SURFACES.map((surface) => surface.id),
    notes: "",
  },
  stages: [newStage()],
});

const draftFromPreset = (preset: PipelinePreset): PipelinePresetDraft => ({
  name: preset.name,
  description: preset.description,
  objective: preset.objective,
  heuristics: preset.heuristics,
  strategy: preset.strategy,
  resources: {
    runtimeMode: preset.resources.runtimeMode,
    allowedSurfaces: [...preset.resources.allowedSurfaces],
    notes: preset.resources.notes,
  },
  stages: preset.stages.map((stage) => ({
    ...stage,
    exitCriteria: [...stage.exitCriteria],
  })),
});

const formatUpdated = (value: string): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

function validateDraft(draft: PipelinePresetDraft): string | null {
  if (draft.name.trim().length === 0) return "Give the preset a name.";
  if (draft.objective.trim().length === 0) return "Describe the operation objective.";
  if (draft.stages.length === 0) return "Add at least one stage.";
  for (const [index, stage] of draft.stages.entries()) {
    if (stage.title.trim().length === 0) return `Stage ${index + 1} needs a title.`;
    if (stage.goal.trim().length === 0) return `Stage ${index + 1} needs a goal.`;
    if (stage.instructions.trim().length === 0) return `Stage ${index + 1} needs instructions.`;
  }
  return null;
}

export function OperationsPage() {
  const environmentId = usePrimaryEnvironmentId();
  const snapshot = useOperationsSnapshot(environmentId);
  const presets = snapshot?.presets ?? [];
  const runs = snapshot?.runs ?? [];
  const [selectedPresetId, setSelectedPresetId] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<PipelinePresetDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const initializedRef = useRef(false);
  const createPreset = useAtomCommand(operationsEnvironment.createPreset, { reportFailure: false });
  const updatePreset = useAtomCommand(operationsEnvironment.updatePreset, { reportFailure: false });
  const deletePreset = useAtomCommand(operationsEnvironment.deletePreset, { reportFailure: false });
  const duplicatePreset = useAtomCommand(operationsEnvironment.duplicatePreset, {
    reportFailure: false,
  });
  const pauseRun = useAtomCommand(operationsEnvironment.pauseRun, { reportFailure: false });
  const resumeRun = useAtomCommand(operationsEnvironment.resumeRun, { reportFailure: false });
  const abortRun = useAtomCommand(operationsEnvironment.abortRun, { reportFailure: false });

  const reportCommand = useCallback(
    async (
      label: string,
      action: () => Promise<AtomCommandResult<unknown, unknown>>,
    ): Promise<AtomCommandResult<unknown, unknown> | null> => {
      if (!environmentId) return null;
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
    [busy, environmentId],
  );

  const loadPreset = useCallback((preset: PipelinePreset) => {
    setSelectedPresetId(preset.id);
    setDraft(draftFromPreset(preset));
  }, []);

  const startNewPreset = useCallback(() => {
    setSelectedPresetId("new");
    setDraft(defaultDraft());
  }, []);

  useEffect(() => {
    if (initializedRef.current || snapshot === null) return;
    initializedRef.current = true;
    const first = snapshot.presets[0];
    if (first) {
      loadPreset(first);
    } else {
      startNewPreset();
    }
  }, [snapshot, loadPreset, startNewPreset]);

  const updateDraft = useCallback((patch: Partial<PipelinePresetDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const updateResources = useCallback((patch: Partial<PipelineResourcePolicy>) => {
    setDraft((current) =>
      current ? { ...current, resources: { ...current.resources, ...patch } } : current,
    );
  }, []);

  const toggleSurface = useCallback((surface: PipelineSurface) => {
    setDraft((current) => {
      if (!current) return current;
      const exists = current.resources.allowedSurfaces.includes(surface);
      return {
        ...current,
        resources: {
          ...current.resources,
          allowedSurfaces: exists
            ? current.resources.allowedSurfaces.filter((candidate) => candidate !== surface)
            : [...current.resources.allowedSurfaces, surface],
        },
      };
    });
  }, []);

  const updateStage = useCallback((index: number, patch: Partial<PipelineStageDefinition>) => {
    setDraft((current) =>
      current
        ? {
            ...current,
            stages: current.stages.map((stage, stageIndex) =>
              stageIndex === index ? { ...stage, ...patch } : stage,
            ),
          }
        : current,
    );
  }, []);

  const moveStage = useCallback((index: number, direction: -1 | 1) => {
    setDraft((current) => {
      if (!current) return current;
      const target = index + direction;
      if (target < 0 || target >= current.stages.length) return current;
      const stages = [...current.stages];
      const [moved] = stages.splice(index, 1);
      if (!moved) return current;
      stages.splice(target, 0, moved);
      return { ...current, stages };
    });
  }, []);

  const removeStage = useCallback((index: number) => {
    setDraft((current) => {
      if (!current || current.stages.length <= 1) return current;
      return { ...current, stages: current.stages.filter((_, stageIndex) => stageIndex !== index) };
    });
  }, []);

  const addStage = useCallback(() => {
    setDraft((current) =>
      current && current.stages.length < 30
        ? { ...current, stages: [...current.stages, newStage()] }
        : current,
    );
  }, []);

  const save = async () => {
    if (!environmentId || !draft) return;
    const validation = validateDraft(draft);
    if (validation) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Preset is incomplete",
          description: validation,
        }),
      );
      return;
    }
    const normalized: PipelinePresetDraft = {
      ...draft,
      stages: draft.stages.map((stage) => ({
        ...stage,
        exitCriteria: stage.exitCriteria
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
      })),
    };
    const result =
      selectedPresetId === "new" || selectedPresetId === null
        ? await reportCommand("create preset", () =>
            createPreset({ environmentId, input: { draft: normalized } }),
          )
        : await reportCommand("save preset", () =>
            updatePreset({ environmentId, input: { id: selectedPresetId, draft: normalized } }),
          );
    if (
      result?._tag === "Success" &&
      result.value &&
      typeof result.value === "object" &&
      "id" in result.value
    ) {
      const saved = result.value as PipelinePreset;
      setSelectedPresetId(saved.id);
      setDraft(draftFromPreset(saved));
      toastManager.add(
        stackedThreadToast({ type: "success", title: "Preset saved", description: saved.name }),
      );
    }
  };

  const duplicateSelected = async () => {
    if (!environmentId || !selectedPresetId || selectedPresetId === "new") return;
    const result = await reportCommand("duplicate preset", () =>
      duplicatePreset({ environmentId, input: { id: selectedPresetId } }),
    );
    if (result?._tag === "Success") {
      const copy = result.value as PipelinePreset;
      if (copy && typeof copy === "object" && "id" in copy) {
        loadPreset(copy);
      }
    }
  };

  const deleteSelected = async () => {
    if (!environmentId || !selectedPresetId || selectedPresetId === "new") return;
    const result = await reportCommand("delete preset", () =>
      deletePreset({ environmentId, input: { id: selectedPresetId } }),
    );
    if (result?._tag === "Success") {
      const nextPreset = presets.find((preset) => preset.id !== selectedPresetId);
      if (nextPreset) loadPreset(nextPreset);
      else startNewPreset();
    }
  };

  const activeRuns = useMemo(
    () => runs.filter((run) => run.status !== "completed" && run.status !== "aborted"),
    [runs],
  );
  const recentRuns = useMemo(() => runs.slice(0, 12), [runs]);
  const isNew = selectedPresetId === "new" || selectedPresetId === null;

  const runAction = (
    label: string,
    action: (
      environmentId: EnvironmentId,
      runId: string,
    ) => Promise<AtomCommandResult<unknown, unknown>>,
    run: OperationRun,
  ) => {
    if (!environmentId) return;
    void reportCommand(label, () => action(environmentId, run.id));
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none bg-background text-foreground isolate">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron}>
          <div className="flex items-center gap-2">
            <WorkflowIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            <h1 className="text-sm font-semibold">Operations Pipeline</h1>
          </div>
        </WorkspacePageHeader>
        <ScrollArea className="min-h-0 flex-1">
          <WorkspacePageContainer width="expanded">
            {environmentId === null ? (
              <div className="rounded-lg border border-border p-6 text-sm text-muted-foreground">
                Connect to an Erebus server to manage operations pipelines.
              </div>
            ) : (
              <>
                <p className="max-w-3xl text-sm text-muted-foreground">
                  Build durable operation presets with ordered stage goals, heuristics, strategy,
                  and allowed resources. Start one in any thread with{" "}
                  <code className="rounded bg-muted px-1 py-0.5 text-xs">/op &lt;preset&gt;</code>;
                  the coordinator receives the active stage contract on every turn and must end
                  turns with explicit delivery or status.
                </p>

                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-medium">Operations</h2>
                    <span className="text-xs text-muted-foreground">
                      {activeRuns.length} active · {runs.length} total
                    </span>
                  </div>
                  {recentRuns.length === 0 ? (
                    <div className="rounded-lg border border-border bg-muted/10 p-4 text-sm text-muted-foreground">
                      No operations have been launched yet.
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-lg border border-border">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-muted/30 text-xs text-muted-foreground">
                          <tr>
                            <th className="px-3 py-2 font-medium">Operation</th>
                            <th className="px-3 py-2 font-medium">Status</th>
                            <th className="px-3 py-2 font-medium">Stage</th>
                            <th className="px-3 py-2 font-medium">Updated</th>
                            <th className="px-3 py-2 text-right font-medium">Controls</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentRuns.map((run) => {
                            const stage = run.definition.stages[run.currentStageIndex];
                            const canPause = run.status === "running";
                            const canResume =
                              run.status === "paused" ||
                              run.status === "blocked" ||
                              run.status === "failed";
                            const canAbort = run.status !== "completed" && run.status !== "aborted";
                            return (
                              <tr key={run.id} className="border-t border-border/60 align-middle">
                                <td className="px-3 py-2">
                                  <div className="font-medium text-foreground">
                                    {run.presetName}
                                  </div>
                                  <div className="text-xs text-muted-foreground">
                                    Thread {String(run.threadId).slice(0, 8)}
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  <span
                                    className={cn("text-xs font-medium", operationStatusTone(run))}
                                  >
                                    {operationStatusLabel(run)}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-xs text-muted-foreground">
                                  {run.currentStageIndex + 1}/{run.definition.stages.length}
                                  {stage ? ` · ${stage.title}` : ""}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                                  {formatUpdated(run.updatedAt)}
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-wrap items-center justify-end gap-1">
                                    {canPause ? (
                                      <Button
                                        size="xs"
                                        variant="outline"
                                        disabled={busy !== null}
                                        onClick={() =>
                                          runAction(
                                            "pause operation",
                                            (env, runId) =>
                                              pauseRun({ environmentId: env, input: { runId } }),
                                            run,
                                          )
                                        }
                                      >
                                        <PauseIcon className="size-3" /> Pause
                                      </Button>
                                    ) : null}
                                    {canResume ? (
                                      <Button
                                        size="xs"
                                        variant="outline"
                                        disabled={busy !== null}
                                        onClick={() =>
                                          runAction(
                                            "resume operation",
                                            (env, runId) =>
                                              resumeRun({ environmentId: env, input: { runId } }),
                                            run,
                                          )
                                        }
                                      >
                                        <PlayIcon className="size-3" />{" "}
                                        {run.status === "failed"
                                          ? "Retry"
                                          : run.statusReason === "stage_gate"
                                            ? "Continue"
                                            : "Resume"}
                                      </Button>
                                    ) : null}
                                    {canAbort ? (
                                      <Button
                                        size="xs"
                                        variant="destructive-outline"
                                        disabled={busy !== null}
                                        onClick={() =>
                                          runAction(
                                            "abort operation",
                                            (env, runId) =>
                                              abortRun({ environmentId: env, input: { runId } }),
                                            run,
                                          )
                                        }
                                      >
                                        <XIcon className="size-3" /> Abort
                                      </Button>
                                    ) : null}
                                    <Link
                                      to="/$environmentId/$threadId"
                                      params={{
                                        environmentId,
                                        threadId: run.threadId,
                                      }}
                                      className="inline-flex h-7 items-center rounded-md border border-input px-2 text-xs font-medium hover:bg-accent"
                                    >
                                      Open thread
                                    </Link>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="grid gap-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-medium">Presets</h2>
                      <Button size="xs" variant="outline" onClick={startNewPreset}>
                        <PlusIcon className="size-3" /> New
                      </Button>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-border">
                      {presets.length === 0 ? (
                        <p className="p-3 text-xs text-muted-foreground">
                          No presets yet. Use the builder to create one.
                        </p>
                      ) : (
                        <ul className="divide-y divide-border/60">
                          {presets.map((preset) => (
                            <li key={preset.id}>
                              <button
                                type="button"
                                onClick={() => loadPreset(preset)}
                                className={cn(
                                  "flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted/40",
                                  selectedPresetId === preset.id && "bg-primary/10",
                                )}
                              >
                                <span className="truncate font-medium text-foreground">
                                  {preset.name}
                                </span>
                                <span className="truncate text-xs text-muted-foreground">
                                  /op {preset.slug} · {preset.stages.length} stage
                                  {preset.stages.length === 1 ? "" : "s"}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 rounded-lg border border-border p-4">
                    {draft === null ? (
                      <p className="text-sm text-muted-foreground">Loading presets…</p>
                    ) : (
                      <div className="space-y-6">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="text-base font-semibold text-foreground">
                              {isNew ? "New preset" : draft.name || "Untitled preset"}
                            </h2>
                            <p className="text-xs text-muted-foreground">
                              {isNew
                                ? "Define the pipeline map and resources, then save."
                                : "Edits apply to future runs; existing runs keep their snapshot."}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {!isNew ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy !== null}
                                  onClick={() => void duplicateSelected()}
                                >
                                  <CopyIcon className="size-3.5" /> Duplicate
                                </Button>
                                <Button
                                  size="sm"
                                  variant="destructive-outline"
                                  disabled={busy !== null}
                                  onClick={() => void deleteSelected()}
                                >
                                  <Trash2Icon className="size-3.5" /> Delete
                                </Button>
                              </>
                            ) : null}
                            <Button size="sm" disabled={busy !== null} onClick={() => void save()}>
                              <SaveIcon className="size-3.5" /> Save preset
                            </Button>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                            <span>Name</span>
                            <Input
                              value={draft.name}
                              onChange={(event) => updateDraft({ name: event.currentTarget.value })}
                              placeholder="Web app assessment"
                            />
                          </label>
                          <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                            <span>Description</span>
                            <Input
                              value={draft.description}
                              onChange={(event) =>
                                updateDraft({ description: event.currentTarget.value })
                              }
                              placeholder="When to use this operation"
                            />
                          </label>
                          <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                            <span>Objective</span>
                            <Textarea
                              value={draft.objective}
                              onChange={(event) =>
                                updateDraft({ objective: event.currentTarget.value })
                              }
                              placeholder="The overall goal the coordinator must deliver"
                              size="sm"
                            />
                          </label>
                          <label className="space-y-1 text-xs text-muted-foreground">
                            <span>Heuristics</span>
                            <Textarea
                              value={draft.heuristics}
                              onChange={(event) =>
                                updateDraft({ heuristics: event.currentTarget.value })
                              }
                              placeholder="Decision principles and defaults"
                              size="sm"
                            />
                          </label>
                          <label className="space-y-1 text-xs text-muted-foreground">
                            <span>Strategy</span>
                            <Textarea
                              value={draft.strategy}
                              onChange={(event) =>
                                updateDraft({ strategy: event.currentTarget.value })
                              }
                              placeholder="Approach and sequencing guidance"
                              size="sm"
                            />
                          </label>
                        </div>

                        <div className="space-y-3 rounded-lg border border-border/60 bg-muted/10 p-3">
                          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                            Resources
                          </h3>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1 text-xs text-muted-foreground">
                              <span>Runtime mode</span>
                              <select
                                className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
                                value={draft.resources.runtimeMode}
                                onChange={(event) =>
                                  updateResources({
                                    runtimeMode: event.currentTarget.value as RuntimeMode,
                                  })
                                }
                              >
                                {RUNTIME_MODES.map((mode) => (
                                  <option key={mode} value={mode}>
                                    {mode}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="space-y-1 text-xs text-muted-foreground sm:col-span-1">
                              <span>Resource notes</span>
                              <Input
                                value={draft.resources.notes}
                                onChange={(event) =>
                                  updateResources({ notes: event.currentTarget.value })
                                }
                                placeholder="Scope, targets, credentials, constraints"
                              />
                            </label>
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-2">
                            {SURFACES.map((surface) => {
                              const checked = draft.resources.allowedSurfaces.includes(surface.id);
                              return (
                                <label
                                  key={surface.id}
                                  className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground/90"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSurface(surface.id)}
                                  />
                                  {surface.label}
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              Pipeline map · stages
                            </h3>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={draft.stages.length >= 30}
                              onClick={addStage}
                            >
                              <PlusIcon className="size-3" /> Add stage
                            </Button>
                          </div>
                          <ol className="space-y-3">
                            {draft.stages.map((stage, index) => (
                              <li
                                key={stage.id}
                                className="space-y-3 rounded-lg border border-border/70 bg-background/60 p-3"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge variant="secondary">{index + 1}</Badge>
                                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                                    {stage.title.trim() || "Untitled stage"}
                                  </span>
                                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                    <input
                                      type="checkbox"
                                      checked={stage.blockBeforeStart}
                                      onChange={(event) =>
                                        updateStage(index, {
                                          blockBeforeStart: event.currentTarget.checked,
                                        })
                                      }
                                    />
                                    Block before start
                                  </label>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={index === 0}
                                    onClick={() => moveStage(index, -1)}
                                    aria-label="Move stage up"
                                  >
                                    ↑
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={index === draft.stages.length - 1}
                                    onClick={() => moveStage(index, 1)}
                                    aria-label="Move stage down"
                                  >
                                    ↓
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost-muted"
                                    disabled={draft.stages.length <= 1}
                                    onClick={() => removeStage(index)}
                                    aria-label="Remove stage"
                                  >
                                    <Trash2Icon className="size-3" />
                                  </Button>
                                </div>
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                                    <span>Title</span>
                                    <Input
                                      value={stage.title}
                                      onChange={(event) =>
                                        updateStage(index, { title: event.currentTarget.value })
                                      }
                                      placeholder="Reconnaissance"
                                    />
                                  </label>
                                  <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                                    <span>Goal</span>
                                    <Textarea
                                      value={stage.goal}
                                      onChange={(event) =>
                                        updateStage(index, { goal: event.currentTarget.value })
                                      }
                                      placeholder="What must be delivered to complete this stage"
                                      size="sm"
                                    />
                                  </label>
                                  <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                                    <span>Instructions</span>
                                    <Textarea
                                      value={stage.instructions}
                                      onChange={(event) =>
                                        updateStage(index, {
                                          instructions: event.currentTarget.value,
                                        })
                                      }
                                      placeholder="How the coordinator should work this stage"
                                      size="sm"
                                    />
                                  </label>
                                  <label className="space-y-1 text-xs text-muted-foreground">
                                    <span>Heuristics</span>
                                    <Textarea
                                      value={stage.heuristics}
                                      onChange={(event) =>
                                        updateStage(index, {
                                          heuristics: event.currentTarget.value,
                                        })
                                      }
                                      placeholder="Optional stage-specific heuristics"
                                      size="sm"
                                    />
                                  </label>
                                  <label className="space-y-1 text-xs text-muted-foreground">
                                    <span>Exit criteria (one per line)</span>
                                    <Textarea
                                      value={stage.exitCriteria.join("\n")}
                                      onChange={(event) =>
                                        updateStage(index, {
                                          exitCriteria: event.currentTarget.value
                                            .split("\n")
                                            .map((line) => line.trim())
                                            .filter((line) => line.length > 0),
                                        })
                                      }
                                      placeholder="Evidence required before delivery"
                                      size="sm"
                                    />
                                  </label>
                                </div>
                              </li>
                            ))}
                          </ol>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}
