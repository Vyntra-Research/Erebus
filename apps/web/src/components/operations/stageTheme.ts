const STAGE_ACCENTS = [
  "#22c55e",
  "#60a5fa",
  "#f59e0b",
  "#a78bfa",
  "#f472b6",
  "#2dd4bf",
  "#fb7185",
  "#38bdf8",
] as const;

export function operationStageAccent(index: number): string {
  return STAGE_ACCENTS[index % STAGE_ACCENTS.length] ?? STAGE_ACCENTS[0];
}

export function presetAccentColor(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return operationStageAccent(hash);
}
