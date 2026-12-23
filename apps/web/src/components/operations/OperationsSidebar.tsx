import type { OperationRun, PipelinePreset } from "@t3tools/contracts";
import { PlusIcon, SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { operationStatusDotClass, operationStatusLabel } from "./OperationBar";
import { presetAccentColor } from "./stageTheme";

const ACTIVE_RUN_STATUSES = new Set<OperationRun["status"]>(["running", "paused", "blocked"]);

function SectionLabel({ children }: { readonly children: string }) {
  return (
    <h2 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h2>
  );
}

export interface OperationsSidebarProps {
  readonly presets: readonly PipelinePreset[];
  readonly runs: readonly OperationRun[];
  readonly selectedPresetId: string | "new" | null;
  readonly selectedRunId: string | null;
  readonly onSelectPreset: (preset: PipelinePreset) => void;
  readonly onNewPreset: () => void;
  readonly onSelectRun: (run: OperationRun) => void;
}

export function OperationsSidebar({
  presets,
  runs,
  selectedPresetId,
  selectedRunId,
  onSelectPreset,
  onNewPreset,
  onSelectRun,
}: OperationsSidebarProps) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const filteredPresets = useMemo(
    () =>
      normalizedQuery.length === 0
        ? presets
        : presets.filter(
            (preset) =>
              preset.name.toLowerCase().includes(normalizedQuery) ||
              preset.slug.toLowerCase().includes(normalizedQuery),
          ),
    [normalizedQuery, presets],
  );
  const activeRunCount = runs.filter((run) => ACTIVE_RUN_STATUSES.has(run.status)).length;

  return (
    <aside
      aria-label="Operations library"
      className="flex w-[204px] shrink-0 flex-col border-r border-border/60 bg-card/45 backdrop-blur-xl 2xl:w-[228px]"
    >
      <div className="flex h-11 shrink-0 items-center justify-between px-3">
        <SectionLabel>Presets</SectionLabel>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                aria-label="New preset"
                className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={onNewPreset}
                type="button"
              >
                <PlusIcon className="size-3.5" />
              </button>
            }
          />
          <TooltipPopup side="right">New preset</TooltipPopup>
        </Tooltip>
      </div>

      <div className="px-2.5 pb-2">
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/80"
          />
          <input
            aria-label="Search presets"
            className="h-7 w-full rounded-lg border border-border/60 bg-background/35 pl-7 pr-2 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-ring/60 focus:ring-2 focus:ring-ring/20"
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search presets..."
            value={query}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {selectedPresetId === "new" ? (
          <div className="mb-1 flex items-start gap-2 rounded-lg bg-foreground/7 px-2 py-2 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-medium leading-4 text-foreground">
                New preset
              </span>
              <span className="mt-0.5 block truncate text-[10px] leading-3 text-muted-foreground">
                Draft · unsaved
              </span>
            </span>
          </div>
        ) : null}

        {filteredPresets.length === 0 ? (
          <p className="px-1.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
            {presets.length === 0
              ? "No presets yet. Create one to map an operation."
              : "No presets match this search."}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {filteredPresets.map((preset) => {
              const selected = selectedPresetId === preset.id;
              const accent = presetAccentColor(preset.slug);
              return (
                <li key={preset.id}>
                  <button
                    className={cn(
                      "group flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                      selected &&
                        "bg-foreground/7 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]",
                    )}
                    onClick={() => onSelectPreset(preset)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: accent, opacity: selected ? 1 : 0.65 }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium leading-4 text-foreground">
                        {preset.name}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[10px] leading-3 text-muted-foreground">
                        /op {preset.slug} · {preset.stages.length} stage
                        {preset.stages.length === 1 ? "" : "s"}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="my-3 h-px bg-border/60" />

        <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
          <SectionLabel>Operations</SectionLabel>
          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
            {activeRunCount} active · {runs.length}
          </span>
        </div>

        {runs.length === 0 ? (
          <p className="px-1 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
            No operations launched yet.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {runs.map((run) => {
              const selected = selectedRunId === run.id;
              return (
                <li key={run.id}>
                  <button
                    className={cn(
                      "flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                      selected &&
                        "bg-foreground/7 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]",
                    )}
                    onClick={() => onSelectRun(run)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full",
                        operationStatusDotClass(run),
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium leading-4 text-foreground">
                        {run.presetName}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] leading-3 text-muted-foreground">
                        {operationStatusLabel(run)} · {run.currentStageIndex + 1}/
                        {run.definition.stages.length}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
