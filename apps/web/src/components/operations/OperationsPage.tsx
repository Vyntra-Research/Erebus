import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  OperationRun,
  OperationStageStatus,
  PipelinePreset,
  PipelinePresetDraft,
  PipelineResourcePolicy,
  PipelineStageDefinition,
  PipelineSurface,
} from "@t3tools/contracts";
import {
  CopyIcon,
  LoaderCircleIcon,
  NetworkIcon,
  PlusIcon,
  SaveIcon,
  TerminalIcon,
  Trash2Icon,
  WorkflowIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { isElectron } from "../../env";
import { useOperationsSnapshot } from "../../hooks/useOperations";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { operationsEnvironment } from "../../state/operations";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { operationStatusDotClass, operationStatusLabel, operationStatusTone } from "./OperationBar";
import { OperationsCanvas } from "./OperationsCanvas";
import { OperationsInspector, type OperationsInspectorView } from "./OperationsInspector";
import { OperationsSidebar } from "./OperationsSidebar";
import { defaultDraft, draftFromPreset, newStage, validateDraft } from "./presetModel";
import {
  NEW_PRESET_DRAFT_KEY,
  clearPresetDraft,
  presetDraftsEqual,
  readPresetDraft,
  writePresetDraft,
} from "./presetDraftCache";

const LIVE_RUN_STATUSES = new Set<OperationRun["status"]>(["running", "paused", "blocked"]);
const ERROR_FALLBACK = "The operation command failed.";

const errorMessage = (cause: unknown): string => {
  if (cause && typeof cause === "object" && "message" in cause) {
    const message = (cause as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) return message;
  }
  return cause instanceof Error ? cause.message : ERROR_FALLBACK;
};

function ToolbarIconButton({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            aria-label={label}
            className={cn(
              "inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
              className,
            )}
            disabled={disabled}
            onClick={onClick}
            type="button"
          >
            {children}
          </button>
        }
      />
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}

export function OperationsPage() {
  const environmentId = usePrimaryEnvironmentId();
  const snapshot = useOperationsSnapshot(environmentId);
  const presets = snapshot?.presets ?? [];
  const runs = snapshot?.runs ?? [];

  const [selectedPresetId, setSelectedPresetId] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<PipelinePresetDraft | null>(null);
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [inspectorView, setInspectorView] = useState<OperationsInspectorView>("operation");
  const [arrangeNonce, setArrangeNonce] = useState(0);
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
    setDraft(readPresetDraft(preset.id) ?? draftFromPreset(preset));
    setSelectedStageId(null);
    setInspectorView("operation");
  }, []);

  const startNewPreset = useCallback(() => {
    setSelectedPresetId("new");
    setDraft(readPresetDraft(NEW_PRESET_DRAFT_KEY) ?? defaultDraft());
    setSelectedStageId(null);
    setSelectedRunId(null);
    setInspectorView("operation");
  }, []);

  const openPreset = useCallback(
    (preset: PipelinePreset) => {
      loadPreset(preset);
      const presetRuns = runs.filter((run) => run.presetId === preset.id);
      const nextRun =
        presetRuns.find((run) => LIVE_RUN_STATUSES.has(run.status)) ?? presetRuns[0] ?? null;
      setSelectedRunId(nextRun?.id ?? null);
    },
    [loadPreset, runs],
  );

  useEffect(() => {
    if (initializedRef.current || snapshot === null) return;
    initializedRef.current = true;
    const first = snapshot.presets[0];
    if (first) {
      openPreset(first);
    } else {
      startNewPreset();
    }
  }, [openPreset, snapshot, startNewPreset]);

  useEffect(() => {
    if (!draft || !selectedStageId) return;
    if (!draft.stages.some((stage) => stage.id === selectedStageId)) {
      setSelectedStageId(null);
    }
  }, [draft, selectedStageId]);

  useEffect(() => {
    if (selectedRunId && !runs.some((run) => run.id === selectedRunId)) {
      setSelectedRunId(null);
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    if (!draft || selectedPresetId === null) return;
    if (selectedPresetId === "new") {
      writePresetDraft(NEW_PRESET_DRAFT_KEY, draft);
      return;
    }
    const saved = presets.find((preset) => preset.id === selectedPresetId);
    if (!saved) return;
    if (presetDraftsEqual(draft, draftFromPreset(saved))) {
      clearPresetDraft(selectedPresetId);
    } else {
      writePresetDraft(selectedPresetId, draft);
    }
  }, [draft, presets, selectedPresetId]);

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
    if (!draft || draft.stages.length >= 30) return;
    const stage = newStage();
    setDraft({ ...draft, stages: [...draft.stages, stage] });
    setSelectedStageId(stage.id);
    setInspectorView("stage");
  }, [draft]);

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
      clearPresetDraft(NEW_PRESET_DRAFT_KEY);
      clearPresetDraft(saved.id);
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
        clearPresetDraft(copy.id);
        loadPreset(copy);
        setSelectedRunId(null);
      }
    }
  };

  const deleteSelected = async () => {
    if (!environmentId || !selectedPresetId || selectedPresetId === "new") return;
    const result = await reportCommand("delete preset", () =>
      deletePreset({ environmentId, input: { id: selectedPresetId } }),
    );
    if (result?._tag === "Success") {
      clearPresetDraft(selectedPresetId);
      const nextPreset = presets.find((preset) => preset.id !== selectedPresetId);
      if (nextPreset) openPreset(nextPreset);
      else startNewPreset();
    }
  };

  const copyOperationCommand = useCallback(async (slug: string) => {
    const command = `/op ${slug}`;
    try {
      await navigator.clipboard.writeText(command);
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: "Copied launch command",
          description: command,
        }),
      );
    } catch {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Could not copy command",
          description: command,
        }),
      );
    }
  }, []);

  const handleViewChange = useCallback(
    (view: OperationsInspectorView) => {
      if (view === "stage") {
        setSelectedStageId((current) => {
          if (current && draft?.stages.some((stage) => stage.id === current)) return current;
          return draft?.stages[0]?.id ?? null;
        });
      } else if (view === "run") {
        setSelectedRunId((current) => {
          if (current && runs.some((run) => run.id === current)) return current;
          const active = runs.find((run) => LIVE_RUN_STATUSES.has(run.status));
          return active?.id ?? runs[0]?.id ?? null;
        });
      }
      setInspectorView(view);
    },
    [draft?.stages, runs],
  );

  const selectRun = useCallback(
    (run: OperationRun) => {
      setSelectedRunId(run.id);
      setInspectorView("run");
      if (selectedPresetId !== run.presetId) {
        const preset = presets.find((candidate) => candidate.id === run.presetId);
        if (preset) {
          setSelectedPresetId(preset.id);
          setDraft(readPresetDraft(preset.id) ?? draftFromPreset(preset));
          setSelectedStageId(null);
        }
      }
    },
    [presets, selectedPresetId],
  );

  const selectStageFromCanvas = useCallback((stageId: string | null) => {
    setSelectedStageId(stageId);
    if (stageId !== null) {
      setInspectorView("stage");
    }
  }, []);

  const runAction = useCallback(
    (
      label: string,
      action: (
        environmentId: EnvironmentId,
        runId: string,
      ) => Promise<AtomCommandResult<unknown, unknown>>,
      run: OperationRun,
    ) => {
      if (!environmentId) return;
      void reportCommand(label, () => action(environmentId, run.id));
    },
    [environmentId, reportCommand],
  );

  const handleRunControl = (action: "pause" | "resume" | "abort", run: OperationRun) => {
    if (action === "pause") {
      runAction(
        "pause operation",
        (env, runId) => pauseRun({ environmentId: env, input: { runId } }),
        run,
      );
      return;
    }
    if (action === "resume") {
      runAction(
        "resume operation",
        (env, runId) => resumeRun({ environmentId: env, input: { runId } }),
        run,
      );
      return;
    }
    runAction(
      "abort operation",
      (env, runId) => abortRun({ environmentId: env, input: { runId } }),
      run,
    );
  };

  const activeRuns = useMemo(() => runs.filter((run) => LIVE_RUN_STATUSES.has(run.status)), [runs]);

  const savedPreset = useMemo(
    () =>
      selectedPresetId && selectedPresetId !== "new"
        ? (presets.find((preset) => preset.id === selectedPresetId) ?? null)
        : null,
    [presets, selectedPresetId],
  );

  const selectedStage = useMemo(
    () =>
      draft && selectedStageId
        ? (draft.stages.find((stage) => stage.id === selectedStageId) ?? null)
        : null,
    [draft, selectedStageId],
  );
  const selectedStageIndex =
    draft && selectedStage ? draft.stages.findIndex((stage) => stage.id === selectedStage.id) : -1;
  const selectedRun = useMemo(
    () => (selectedRunId ? (runs.find((run) => run.id === selectedRunId) ?? null) : null),
    [runs, selectedRunId],
  );

  const runForPreset = useMemo(() => {
    if (!selectedPresetId || selectedPresetId === "new") return null;
    const presetRuns = runs.filter((run) => run.presetId === selectedPresetId);
    return presetRuns.find((run) => LIVE_RUN_STATUSES.has(run.status)) ?? presetRuns[0] ?? null;
  }, [runs, selectedPresetId]);

  const canvasRun =
    selectedRun && selectedPresetId !== "new" && selectedRun.presetId === selectedPresetId
      ? selectedRun
      : runForPreset;

  const stageStatuses = useMemo<Readonly<Record<string, OperationStageStatus>> | null>(() => {
    if (!canvasRun) return null;
    const entries: Record<string, OperationStageStatus> = {};
    for (const state of canvasRun.stages) {
      entries[state.stageId] = state.status;
    }
    return entries;
  }, [canvasRun]);

  const hasUnsavedChanges =
    draft !== null &&
    (savedPreset === null || !presetDraftsEqual(draft, draftFromPreset(savedPreset)));
  const displayRun = canvasRun ?? activeRuns[0] ?? runs[0] ?? null;
  const isNew = selectedPresetId === "new" || selectedPresetId === null;
  const canvasKey = selectedPresetId ?? "new";

  return (
    <SidebarInset className="isolate h-dvh min-h-0 overflow-hidden overscroll-y-none bg-background text-foreground">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader className="gap-2 border-b border-border/60" electron={isElectron}>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <WorkflowIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-sm font-semibold">Operations</span>
            <span aria-hidden="true" className="hidden text-muted-foreground/50 sm:inline">
              /
            </span>
            {draft ? (
              <Input
                aria-label="Preset name"
                className="h-7 w-36 min-w-0 border-transparent bg-transparent px-1.5 text-sm font-semibold shadow-none hover:border-border/60 focus-visible:border-input dark:bg-transparent sm:w-52 xl:w-64"
                maxLength={120}
                onChange={(event) => updateDraft({ name: event.currentTarget.value })}
                placeholder="Untitled operation"
                value={draft.name}
              />
            ) : null}
            {draft ? (
              savedPreset && !hasUnsavedChanges ? (
                <Badge className="hidden shrink-0 md:inline-flex" size="sm" variant="secondary">
                  /op {savedPreset.slug}
                </Badge>
              ) : (
                <Badge className="hidden shrink-0 md:inline-flex" size="sm" variant="outline">
                  Unsaved
                </Badge>
              )
            ) : null}
          </div>
          {environmentId !== null && draft ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="surface-glass flex h-8 items-center gap-0.5 rounded-full border border-border/70 px-1 shadow-sm">
                <ToolbarIconButton label="New preset" onClick={startNewPreset}>
                  <PlusIcon className="size-3.5" />
                </ToolbarIconButton>
                <ToolbarIconButton
                  disabled={isNew || busy !== null}
                  label="Duplicate preset"
                  onClick={() => void duplicateSelected()}
                >
                  <CopyIcon className="size-3.5" />
                </ToolbarIconButton>
                <ToolbarIconButton
                  className="hover:text-destructive-foreground"
                  disabled={isNew || busy !== null}
                  label="Delete preset"
                  onClick={() => void deleteSelected()}
                >
                  <Trash2Icon className="size-3.5" />
                </ToolbarIconButton>
              </div>
              <Button
                aria-label="Add stage"
                disabled={busy !== null || draft.stages.length >= 30}
                onClick={addStage}
                size="sm"
                type="button"
                variant="glass"
              >
                <PlusIcon className="size-3.5" />
                <span className="hidden lg:inline">Add stage</span>
              </Button>
              <Button
                aria-label="Arrange canvas"
                disabled={busy !== null}
                onClick={() => setArrangeNonce((value) => value + 1)}
                size="sm"
                type="button"
                variant="glass"
              >
                <NetworkIcon className="size-3.5" />
                <span className="hidden lg:inline">Arrange</span>
              </Button>
              <Button
                aria-label="Save preset"
                disabled={busy !== null}
                onClick={() => void save()}
                size="sm"
                type="button"
              >
                {busy === "save preset" ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin" />
                ) : (
                  <SaveIcon className="size-3.5" />
                )}
                <span className="hidden sm:inline">Save preset</span>
              </Button>
            </div>
          ) : null}
        </WorkspacePageHeader>

        {environmentId === null ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="max-w-md rounded-xl border border-border bg-card/60 p-6 text-sm text-muted-foreground">
              Connect to an Erebus server to manage operations pipelines.
            </div>
          </div>
        ) : snapshot === null || draft === null ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" />
            Loading operations...
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1">
            <OperationsSidebar
              onNewPreset={startNewPreset}
              onSelectPreset={openPreset}
              onSelectRun={selectRun}
              presets={presets}
              runs={runs}
              selectedPresetId={selectedPresetId}
              selectedRunId={selectedRunId}
            />
            <div className="relative min-h-0 min-w-0 flex-1">
              <OperationsCanvas
                arrangeNonce={arrangeNonce}
                key={canvasKey}
                onSelectStage={selectStageFromCanvas}
                selectedStageId={selectedStageId}
                stageStatuses={stageStatuses}
                stages={draft.stages}
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
                {displayRun ? (
                  <button
                    className="pointer-events-auto inline-flex h-9 max-w-[min(100%,30rem)] items-center gap-2 rounded-full border border-border/70 bg-card/85 px-3.5 text-xs shadow-2xl backdrop-blur-2xl transition-colors hover:border-border hover:bg-card/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={() => selectRun(displayRun)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        operationStatusDotClass(displayRun),
                      )}
                    />
                    <span className={cn("shrink-0 font-medium", operationStatusTone(displayRun))}>
                      {operationStatusLabel(displayRun)}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="truncate text-foreground">{displayRun.presetName}</span>
                    <span className="shrink-0 text-muted-foreground">
                      · stage {displayRun.currentStageIndex + 1}/
                      {displayRun.definition.stages.length}
                    </span>
                  </button>
                ) : savedPreset ? (
                  <button
                    className="pointer-events-auto inline-flex h-9 items-center gap-2 rounded-full border border-border/70 bg-card/85 px-3.5 text-xs text-muted-foreground shadow-2xl backdrop-blur-2xl transition-colors hover:border-border hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={() => void copyOperationCommand(savedPreset.slug)}
                    type="button"
                  >
                    <TerminalIcon className="size-3.5 shrink-0" />
                    <span className="truncate">Launch from any thread with</span>
                    <code className="shrink-0 rounded bg-foreground/8 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      /op {savedPreset.slug}
                    </code>
                    <CopyIcon className="size-3 shrink-0" />
                  </button>
                ) : (
                  <div className="pointer-events-none inline-flex h-9 items-center gap-2 rounded-full border border-border/70 bg-card/75 px-3.5 text-[11px] text-muted-foreground shadow-xl backdrop-blur-2xl">
                    Build a preset here, then launch it from any thread with
                    <code className="rounded bg-foreground/8 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                      /op &lt;preset&gt;
                    </code>
                  </div>
                )}
              </div>
            </div>
            <OperationsInspector
              busy={busy}
              draft={draft}
              environmentId={environmentId}
              onAddStage={addStage}
              onCopyOperationCommand={(slug) => void copyOperationCommand(slug)}
              onMoveStage={moveStage}
              onRemoveStage={removeStage}
              onRunControl={handleRunControl}
              onSelectRun={selectRun}
              onSelectStage={(stageId) => {
                setSelectedStageId(stageId);
                setInspectorView("stage");
              }}
              onToggleSurface={toggleSurface}
              onUpdateDraft={updateDraft}
              onUpdateResources={updateResources}
              onUpdateStage={updateStage}
              onViewChange={handleViewChange}
              runs={runs}
              savedPreset={savedPreset}
              selectedRun={selectedRun}
              selectedStage={selectedStage}
              selectedStageIndex={selectedStageIndex}
              view={inspectorView}
            />
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
