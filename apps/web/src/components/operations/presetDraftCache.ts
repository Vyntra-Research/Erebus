import type { PipelinePresetDraft } from "@t3tools/contracts";

export const NEW_PRESET_DRAFT_KEY = "new";

const drafts = new Map<string, PipelinePresetDraft>();

const cloneDraft = (draft: PipelinePresetDraft): PipelinePresetDraft =>
  JSON.parse(JSON.stringify(draft)) as PipelinePresetDraft;

/** Unsaved preset edits kept across route changes for one browser session. */
export function readPresetDraft(key: string): PipelinePresetDraft | null {
  const draft = drafts.get(key);
  return draft ? cloneDraft(draft) : null;
}

export function writePresetDraft(key: string, draft: PipelinePresetDraft): void {
  drafts.set(key, cloneDraft(draft));
}

export function clearPresetDraft(key: string): void {
  drafts.delete(key);
}

export function presetDraftsEqual(left: PipelinePresetDraft, right: PipelinePresetDraft): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
