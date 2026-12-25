import type { ModelSelection } from "@t3tools/contracts";
import {
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
} from "@t3tools/shared/model";

export function getCodexServiceTierOptionValue(
  modelSelection: ModelSelection | null | undefined,
): string | undefined {
  return (
    getModelSelectionStringOptionValue(modelSelection, "serviceTier") ??
    (getModelSelectionBooleanOptionValue(modelSelection, "fastMode") === true ? "fast" : undefined)
  );
}

export function getCodexCyberAccessProgramOptionValue(
  modelSelection: ModelSelection | null | undefined,
): "standard" | "daybreakBlue" | undefined {
  const value = getModelSelectionStringOptionValue(modelSelection, "cyberAccessProgram");
  return value === "standard" || value === "daybreakBlue" ? value : undefined;
}

export function getCodexCyberAccessProgramCliValue(
  modelSelection: ModelSelection | null | undefined,
): "standard" | "daybreak_blue" | undefined {
  const value = getCodexCyberAccessProgramOptionValue(modelSelection);
  return value === "daybreakBlue" ? "daybreak_blue" : value;
}
