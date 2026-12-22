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
import { Link } from "@tanstack/react-router";
import {
  ActivityIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  FlagIcon,
  LockIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button, buttonVariants } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { operationStatusDotClass, operationStatusLabel, operationStatusTone } from "./OperationBar";
import { RUNTIME_MODES, SURFACES } from "./presetModel";

export type OperationsInspectorView = "operation" | "stage" | "run";

const VIEW_TABS: ReadonlyArray<{
  readonly id: OperationsInspectorView;
  readonly label: string;
  readonly icon: typeof SlidersHorizontalIcon;
}> = [
  { id: "operation", label: "Operation", icon: SlidersHorizontalIcon },
  { id: "stage", label: "Stage", icon: FlagIcon },
  { id: "run", label: "Run", icon: ActivityIcon },
];

function SectionTitle({ children }: { readonly children: string }) {
  return (
    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h3>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        <span>{label}</span>
        {hint ? (
          <span className="font-normal normal-case tracking-normal text-muted-foreground/70">
            {hint}
          </span>
        ) : null}
      </span>
      {children}
    </label>
  );
}

function IconButton({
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
              "inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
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
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

function stageStatusDotClass(status: OperationStageStatus): string {
  switch (status) {
    case "active":
      return "bg-amber-500";
    case "delivered":
      return "bg-emerald-500";
    case "blocked":
      return "bg-orange-500";
    case "failed":
      return "bg-destructive";
    case "skipped":
      return "bg-muted-foreground/40";
    case "pending":
      return "bg-muted-foreground/25";
  }
}

export interface OperationsInspectorProps {
  readonly view: OperationsInspectorView;
  readonly onViewChange: (view: OperationsInspectorView) => void;
  readonly draft: PipelinePresetDraft;
  readonly savedPreset: PipelinePreset | null;
  readonly busy: string | null;
  readonly selectedStage: PipelineStageDefinition | null;
  readonly selectedStageIndex: number;
  readonly selectedRun: OperationRun | null;
  readonly runs: readonly OperationRun[];
  readonly environmentId: EnvironmentId;
  readonly onUpdateDraft: (patch: Partial<PipelinePresetDraft>) => void;
  readonly onUpdateResources: (patch: Partial<PipelineResourcePolicy>) => void;
  readonly onToggleSurface: (surface: PipelineSurface) => void;
  readonly onUpdateStage: (index: number, patch: Partial<PipelineStageDefinition>) => void;
  readonly onMoveStage: (index: number, direction: -1 | 1) => void;
  readonly onRemoveStage: (index: number) => void;
  readonly onAddStage: () => void;
  readonly onSelectStage: (stageId: string) => void;
  readonly onSelectRun: (run: OperationRun) => void;
  readonly onRunControl: (action: "pause" | "resume" | "abort", run: OperationRun) => void;
  readonly onCopyOperationCommand: (slug: string) => void;
}

export function OperationsInspector({
  view,
  onViewChange,
  draft,
  savedPreset,
  busy,
  selectedStage,
  selectedStageIndex,
  selectedRun,
  runs,
  environmentId,
  onUpdateDraft,
  onUpdateResources,
  onToggleSurface,
  onUpdateStage,
  onMoveStage,
  onRemoveStage,
  onAddStage,
  onSelectStage,
  onSelectRun,
  onRunControl,
  onCopyOperationCommand,
}: OperationsInspectorProps) {
  return (
    <aside
      aria-label="Operations inspector"
      className="flex w-[312px] shrink-0 flex-col border-l border-border/60 bg-card/45 backdrop-blur-xl 2xl:w-[352px]"
    >
      <div
        aria-label="Inspector sections"
        className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-2"
        role="tablist"
      >
        {VIEW_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = view === tab.id;
          return (
            <button
              aria-pressed={active}
              className={cn(
                "inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                active
                  ? "bg-foreground/8 text-foreground shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]"
                  : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
              )}
              key={tab.id}
              onClick={() => onViewChange(tab.id)}
              role="tab"
              type="button"
            >
              <Icon className="size-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {view === "operation" ? (
          <OperationForm
            draft={draft}
            onCopyOperationCommand={onCopyOperationCommand}
            onToggleSurface={onToggleSurface}
            onUpdateDraft={onUpdateDraft}
            onUpdateResources={onUpdateResources}
            savedPreset={savedPreset}
          />
        ) : null}
        {view === "stage" ? (
          <StageForm
            busy={busy}
            draft={draft}
            onAddStage={onAddStage}
            onMoveStage={onMoveStage}
            onRemoveStage={onRemoveStage}
            onSelectStage={onSelectStage}
            onUpdateStage={onUpdateStage}
            selectedStage={selectedStage}
            selectedStageIndex={selectedStageIndex}
          />
        ) : null}
        {view === "run" ? (
          <RunForm
            busy={busy}
            environmentId={environmentId}
            onRunControl={onRunControl}
            onSelectRun={onSelectRun}
            runs={runs}
            selectedRun={selectedRun}
          />
        ) : null}
      </div>
    </aside>
  );
}

function OperationForm({
  draft,
  savedPreset,
  onUpdateDraft,
  onUpdateResources,
  onToggleSurface,
  onCopyOperationCommand,
}: {
  readonly draft: PipelinePresetDraft;
  readonly savedPreset: PipelinePreset | null;
  readonly onUpdateDraft: (patch: Partial<PipelinePresetDraft>) => void;
  readonly onUpdateResources: (patch: Partial<PipelineResourcePolicy>) => void;
  readonly onToggleSurface: (surface: PipelineSurface) => void;
  readonly onCopyOperationCommand: (slug: string) => void;
}) {
  return (
    <div className="space-y-5">
      {savedPreset ? (
        <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-background/30 p-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Launch command
            </div>
            <code className="mt-1 block truncate font-mono text-xs text-foreground">
              /op {savedPreset.slug}
            </code>
          </div>
          <Button
            onClick={() => onCopyOperationCommand(savedPreset.slug)}
            size="xs"
            type="button"
            variant="outline"
          >
            <CopyIcon className="size-3" /> Copy
          </Button>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border/70 bg-background/20 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
          Save this preset to unlock its{" "}
          <code className="font-mono text-foreground">/op &lt;preset&gt;</code> launch command.
        </div>
      )}

      <div className="space-y-3">
        <SectionTitle>Operation doctrine</SectionTitle>
        <Field label="Name">
          <Input
            className="h-8 text-sm"
            maxLength={120}
            onChange={(event) => onUpdateDraft({ name: event.currentTarget.value })}
            placeholder="Web app assessment"
            value={draft.name}
          />
        </Field>
        <Field label="Description">
          <Input
            className="h-8 text-sm"
            onChange={(event) => onUpdateDraft({ description: event.currentTarget.value })}
            placeholder="When to use this operation"
            value={draft.description}
          />
        </Field>
        <Field label="Objective">
          <Textarea
            onChange={(event) => onUpdateDraft({ objective: event.currentTarget.value })}
            placeholder="The overall goal the coordinator must deliver"
            size="sm"
            value={draft.objective}
          />
        </Field>
        <Field label="Heuristics">
          <Textarea
            onChange={(event) => onUpdateDraft({ heuristics: event.currentTarget.value })}
            placeholder="Decision principles and defaults"
            size="sm"
            value={draft.heuristics}
          />
        </Field>
        <Field label="Strategy">
          <Textarea
            onChange={(event) => onUpdateDraft({ strategy: event.currentTarget.value })}
            placeholder="Approach and sequencing guidance"
            size="sm"
            value={draft.strategy}
          />
        </Field>
      </div>

      <div className="space-y-3 border-t border-border/60 pt-4">
        <SectionTitle>Resources</SectionTitle>
        <Field label="Runtime mode">
          <select
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/20 dark:bg-input/32"
            onChange={(event) =>
              onUpdateResources({
                runtimeMode: event.currentTarget.value as PipelineResourcePolicy["runtimeMode"],
              })
            }
            value={draft.resources.runtimeMode}
          >
            {RUNTIME_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Resource notes">
          <Input
            className="h-8 text-sm"
            onChange={(event) => onUpdateResources({ notes: event.currentTarget.value })}
            placeholder="Scope, targets, credentials, constraints"
            value={draft.resources.notes}
          />
        </Field>
        <div className="space-y-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Allowed surfaces
          </span>
          <div className="flex flex-wrap gap-1.5">
            {SURFACES.map((surface) => {
              const checked = draft.resources.allowedSurfaces.includes(surface.id);
              return (
                <button
                  aria-pressed={checked}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    checked
                      ? "border-primary/30 bg-primary/12 text-foreground"
                      : "border-border/60 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                  key={surface.id}
                  onClick={() => onToggleSurface(surface.id)}
                  type="button"
                >
                  {checked ? <CheckIcon className="size-2.5" strokeWidth={2.4} /> : null}
                  {surface.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function StageForm({
  draft,
  selectedStage,
  selectedStageIndex,
  busy,
  onUpdateStage,
  onMoveStage,
  onRemoveStage,
  onAddStage,
  onSelectStage,
}: {
  readonly draft: PipelinePresetDraft;
  readonly selectedStage: PipelineStageDefinition | null;
  readonly selectedStageIndex: number;
  readonly busy: string | null;
  readonly onUpdateStage: (index: number, patch: Partial<PipelineStageDefinition>) => void;
  readonly onMoveStage: (index: number, direction: -1 | 1) => void;
  readonly onRemoveStage: (index: number) => void;
  readonly onAddStage: () => void;
  readonly onSelectStage: (stageId: string) => void;
}) {
  const stageCount = draft.stages.length;

  if (!selectedStage) {
    const firstStage = draft.stages[0];
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center">
        <span className="flex size-9 items-center justify-center rounded-full bg-foreground/5 text-muted-foreground">
          <FlagIcon className="size-4" />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">No stage selected</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Click a stage card on the canvas to edit its contract.
          </p>
        </div>
        {firstStage ? (
          <Button
            onClick={() => onSelectStage(firstStage.id)}
            size="sm"
            type="button"
            variant="outline"
          >
            Edit stage 1
          </Button>
        ) : null}
      </div>
    );
  }

  const index = selectedStageIndex;
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Stage {index + 1} of {stageCount}
          </div>
          <div className="mt-0.5 truncate text-sm font-medium text-foreground">
            {selectedStage.title.trim() || "Untitled stage"}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            disabled={index <= 0 || busy !== null}
            label="Move stage up"
            onClick={() => onMoveStage(index, -1)}
          >
            <ChevronUpIcon className="size-3.5" />
          </IconButton>
          <IconButton
            disabled={index >= stageCount - 1 || busy !== null}
            label="Move stage down"
            onClick={() => onMoveStage(index, 1)}
          >
            <ChevronDownIcon className="size-3.5" />
          </IconButton>
          <IconButton
            className="hover:text-destructive-foreground"
            disabled={stageCount <= 1 || busy !== null}
            label="Remove stage"
            onClick={() => onRemoveStage(index)}
          >
            <Trash2Icon className="size-3.5" />
          </IconButton>
        </div>
      </div>

      <div className="space-y-3">
        <Field label="Title">
          <Input
            className="h-8 text-sm"
            maxLength={200}
            onChange={(event) => onUpdateStage(index, { title: event.currentTarget.value })}
            placeholder="Reconnaissance"
            value={selectedStage.title}
          />
        </Field>
        <Field label="Goal">
          <Textarea
            onChange={(event) => onUpdateStage(index, { goal: event.currentTarget.value })}
            placeholder="What must be delivered to complete this stage"
            size="sm"
            value={selectedStage.goal}
          />
        </Field>
        <Field label="Instructions">
          <Textarea
            onChange={(event) => onUpdateStage(index, { instructions: event.currentTarget.value })}
            placeholder="How the coordinator should work this stage"
            size="sm"
            value={selectedStage.instructions}
          />
        </Field>
        <Field label="Heuristics">
          <Textarea
            onChange={(event) => onUpdateStage(index, { heuristics: event.currentTarget.value })}
            placeholder="Optional stage-specific heuristics"
            size="sm"
            value={selectedStage.heuristics}
          />
        </Field>
        <Field hint="one per line" label="Exit criteria">
          <Textarea
            onChange={(event) =>
              onUpdateStage(index, { exitCriteria: event.currentTarget.value.split("\n") })
            }
            placeholder="Evidence required before delivery"
            size="sm"
            value={selectedStage.exitCriteria.join("\n")}
          />
        </Field>
      </div>

      <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-border/60 bg-background/30 p-2.5">
        <span className="flex items-start gap-2">
          <LockIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <span>
            <span className="block text-xs font-medium text-foreground">Block before start</span>
            <span className="mt-0.5 block text-[10px] leading-relaxed text-muted-foreground">
              Hold this stage at a gate until you explicitly continue it.
            </span>
          </span>
        </span>
        <input
          checked={selectedStage.blockBeforeStart}
          className="mt-0.5 size-3.5 shrink-0 accent-[var(--primary)]"
          onChange={(event) =>
            onUpdateStage(index, { blockBeforeStart: event.currentTarget.checked })
          }
          type="checkbox"
        />
      </label>

      <Button
        className="w-full"
        disabled={stageCount >= 30 || busy !== null}
        onClick={onAddStage}
        size="sm"
        type="button"
        variant="outline"
      >
        <PlusIcon className="size-3.5" /> Add stage
      </Button>
    </div>
  );
}

function RunForm({
  selectedRun,
  runs,
  environmentId,
  busy,
  onRunControl,
  onSelectRun,
}: {
  readonly selectedRun: OperationRun | null;
  readonly runs: readonly OperationRun[];
  readonly environmentId: EnvironmentId;
  readonly busy: string | null;
  readonly onRunControl: (action: "pause" | "resume" | "abort", run: OperationRun) => void;
  readonly onSelectRun: (run: OperationRun) => void;
}) {
  if (!selectedRun) {
    if (runs.length === 0) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-foreground/5 text-muted-foreground">
            <ActivityIcon className="size-4" />
          </span>
          <div>
            <p className="text-sm font-medium text-foreground">No operations yet</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Start one from any thread with{" "}
              <code className="font-mono text-foreground">/op &lt;preset&gt;</code>.
            </p>
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <SectionTitle>Recent operations</SectionTitle>
        <div className="space-y-1.5">
          {runs.map((run) => (
            <button
              className="flex w-full items-start gap-2 rounded-xl border border-border/60 bg-background/25 px-2.5 py-2 text-left transition-colors hover:border-border hover:bg-background/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              key={run.id}
              onClick={() => onSelectRun(run)}
              type="button"
            >
              <span
                className={cn(
                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                  operationStatusDotClass(run),
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">
                  {run.presetName}
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                  {operationStatusLabel(run)} · stage {run.currentStageIndex + 1}/
                  {run.definition.stages.length}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const totalStages = selectedRun.definition.stages.length;
  const canPause = selectedRun.status === "running";
  const canResume =
    selectedRun.status === "paused" ||
    selectedRun.status === "blocked" ||
    selectedRun.status === "failed";
  const canAbort = selectedRun.status !== "completed" && selectedRun.status !== "aborted";

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border/60 bg-background/30 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-foreground">
              {selectedRun.presetName}
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground">
              Thread {String(selectedRun.threadId).slice(0, 8)} · stage{" "}
              {selectedRun.currentStageIndex + 1}/{totalStages}
            </div>
          </div>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium",
              operationStatusTone(selectedRun),
            )}
          >
            <span className={cn("size-1.5 rounded-full", operationStatusDotClass(selectedRun))} />
            {operationStatusLabel(selectedRun)}
          </span>
        </div>

        {selectedRun.brief.trim().length > 0 ? (
          <div className="mt-3 border-t border-border/60 pt-2.5">
            <SectionTitle>Brief</SectionTitle>
            <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-foreground/85">
              {selectedRun.brief}
            </p>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
          {canPause ? (
            <Button
              disabled={busy !== null}
              onClick={() => onRunControl("pause", selectedRun)}
              size="xs"
              type="button"
              variant="outline"
            >
              <PauseIcon className="size-3" /> Pause
            </Button>
          ) : null}
          {canResume ? (
            <Button
              disabled={busy !== null}
              onClick={() => onRunControl("resume", selectedRun)}
              size="xs"
              type="button"
              variant="outline"
            >
              <PlayIcon className="size-3" />{" "}
              {selectedRun.status === "failed"
                ? "Retry"
                : selectedRun.statusReason === "stage_gate"
                  ? "Continue"
                  : "Resume"}
            </Button>
          ) : null}
          {canAbort ? (
            <Button
              disabled={busy !== null}
              onClick={() => onRunControl("abort", selectedRun)}
              size="xs"
              type="button"
              variant="destructive-outline"
            >
              <XIcon className="size-3" /> Abort
            </Button>
          ) : null}
          <Link
            className={cn(buttonVariants({ size: "xs", variant: "outline" }), "ml-auto")}
            params={{ environmentId, threadId: selectedRun.threadId }}
            to="/$environmentId/$threadId"
          >
            Open thread
          </Link>
        </div>
      </div>

      <div className="space-y-2">
        <SectionTitle>Stage progress</SectionTitle>
        <div className="space-y-1.5">
          {selectedRun.definition.stages.map((stage, index) => {
            const state = selectedRun.stages.find((candidate) => candidate.stageId === stage.id);
            const status = state?.status ?? "pending";
            const current = index === selectedRun.currentStageIndex;
            const reason = state?.failureReason ?? state?.blockedReason ?? null;
            return (
              <div
                className={cn(
                  "rounded-lg border border-border/60 bg-background/25 px-2.5 py-2",
                  current && "border-foreground/20 bg-background/40",
                )}
                key={stage.id}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={cn("size-1.5 shrink-0 rounded-full", stageStatusDotClass(status))}
                  />
                  <span className="w-4 shrink-0 text-[10px] tabular-nums text-muted-foreground">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
                    {stage.title}
                  </span>
                  <span className="shrink-0 text-[10px] capitalize text-muted-foreground">
                    {status}
                  </span>
                </div>
                {state && state.deliveries.length > 0 ? (
                  <p className="mt-1 pl-8 text-[10px] text-muted-foreground">
                    {state.deliveries.length} deliver
                    {state.deliveries.length === 1 ? "y" : "ies"}
                  </p>
                ) : null}
                {reason ? (
                  <p className="mt-1 pl-8 text-[10px] text-destructive-foreground">{reason}</p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
