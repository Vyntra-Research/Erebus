import type {
  PipelinePreset,
  PipelinePresetDraft,
  PipelineStageDefinition,
  PipelineSurface,
  RuntimeMode,
} from "@t3tools/contracts";

import { randomUUID } from "~/lib/utils";

export const RUNTIME_MODES: ReadonlyArray<RuntimeMode> = [
  "read-only",
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export const SURFACES: ReadonlyArray<{ readonly id: PipelineSurface; readonly label: string }> = [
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

export function newStage(): PipelineStageDefinition {
  return {
    id: `stage-${randomUUID()}`,
    title: "",
    goal: "",
    instructions: "",
    heuristics: "",
    exitCriteria: [],
    blockBeforeStart: false,
  };
}

export function defaultDraft(): PipelinePresetDraft {
  return {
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
  };
}

export function draftFromPreset(preset: PipelinePreset): PipelinePresetDraft {
  return {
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
  };
}

export function validateDraft(draft: PipelinePresetDraft): string | null {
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
