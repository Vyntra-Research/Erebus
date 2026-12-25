import { useAtomValue } from "@effect/atom-react";
import {
  ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type SelectProviderOptionDescriptor,
} from "@t3tools/contracts";
import {
  DEFAULT_RESEARCH_EVALUATOR_CYBER_ACCESS_PROGRAM,
  DEFAULT_RESEARCH_EVALUATOR_INSTANCE_ID,
  DEFAULT_RESEARCH_EVALUATOR_MODEL,
  DEFAULT_RESEARCH_EVALUATOR_REASONING_EFFORT,
} from "@t3tools/contracts/settings";
import { ScaleIcon, UsersIcon } from "lucide-react";
import { useMemo } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "~/hooks/useSettings";
import { primaryServerProvidersAtom } from "~/state/server";

import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const MODEL_KEY_SEPARATOR = "\u001f";

function modelKey(instanceId: string, model: string): string {
  return `${instanceId}${MODEL_KEY_SEPARATOR}${model}`;
}

function coagentProviderLabel(driver: string): string {
  if (driver === "opencode") return "OpenCode";
  if (driver === "claudeAgent") return "Claude";
  return "Codex";
}

/** Providers whose text generation supports the isolated structured review the Judge runs. */
const JUDGE_PROVIDER_DRIVERS: ReadonlySet<string> = new Set(["codex", "opencode", "claudeAgent"]);
/** Reasoning option ids the Judge can set, by provider: Codex, Claude, and OpenCode. */
const JUDGE_OPTION_IDS: ReadonlySet<string> = new Set(["reasoningEffort", "effort", "variant"]);

function judgeOptionId(
  optionId: string | undefined,
): "reasoningEffort" | "effort" | "variant" | "default" {
  return optionId === "reasoningEffort" || optionId === "effort" || optionId === "variant"
    ? optionId
    : "default";
}

function judgeCyberAccessProgram(value: string | undefined): "standard" | "daybreakBlue" {
  return value === "daybreakBlue" ? "daybreakBlue" : "standard";
}

function splitModelKey(value: string): { instanceId: ProviderInstanceId; model: string } | null {
  const separator = value.indexOf(MODEL_KEY_SEPARATOR);
  if (separator < 1 || separator === value.length - 1) return null;
  return {
    instanceId: ProviderInstanceId.make(value.slice(0, separator)),
    model: value.slice(separator + 1),
  };
}

interface EvaluatorModelOption {
  readonly key: string;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly label: string;
  readonly providerLabel: string;
  readonly option: SelectProviderOptionDescriptor | undefined;
  readonly cyberAccessProgram: SelectProviderOptionDescriptor | undefined;
}

interface CoagentModelOption {
  readonly key: string;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly label: string;
  readonly providerLabel: string;
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
}

function defaultOptionSelections(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): ProviderOptionSelection[] {
  const selections: ProviderOptionSelection[] = [];
  for (const descriptor of descriptors) {
    if (descriptor.type === "select") {
      const value =
        descriptor.currentValue ??
        descriptor.options.find((option) => option.isDefault)?.id ??
        descriptor.options[0]?.id;
      if (value !== undefined) selections.push({ id: descriptor.id, value });
    } else if (descriptor.currentValue !== undefined) {
      selections.push({ id: descriptor.id, value: descriptor.currentValue });
    }
  }
  return selections;
}

export function ResearchSettings() {
  const research = usePrimarySettings((settings) => settings.researchSupervision);
  const coagentDefaults = usePrimarySettings((settings) => settings.coagentDefaults);
  const swarmDefaults = usePrimarySettings((settings) => settings.swarmDefaults);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const updateSettings = useUpdatePrimarySettings();
  const updateResearch = (patch: Partial<typeof research>) =>
    updateSettings({ researchSupervision: patch });
  const updateCoagents = (patch: Partial<typeof coagentDefaults>) =>
    updateSettings({ coagentDefaults: patch });
  const updateSwarm = (patch: Partial<typeof swarmDefaults>) =>
    updateSettings({ swarmDefaults: patch });
  const coagentModels = useMemo(() => {
    const models: CoagentModelOption[] = [];
    for (const provider of providers) {
      if (
        (provider.driver !== "codex" &&
          provider.driver !== "opencode" &&
          provider.driver !== "claudeAgent") ||
        !provider.enabled ||
        !provider.installed ||
        provider.availability === "unavailable"
      ) {
        continue;
      }
      for (const model of provider.models) {
        models.push({
          key: modelKey(provider.instanceId, model.slug),
          instanceId: provider.instanceId,
          model: model.slug,
          label: model.name,
          providerLabel: provider.displayName ?? coagentProviderLabel(provider.driver),
          descriptors: model.capabilities?.optionDescriptors ?? [],
        });
      }
    }
    const selected = coagentDefaults.modelSelection;
    if (
      selected !== undefined &&
      !models.some((model) => model.key === modelKey(selected.instanceId, selected.model))
    ) {
      models.push({
        key: modelKey(selected.instanceId, selected.model),
        instanceId: selected.instanceId,
        model: selected.model,
        label: selected.model,
        providerLabel: selected.instanceId,
        descriptors: [],
      });
    }
    return models;
  }, [coagentDefaults.modelSelection, providers]);
  const selectedCoagentKey =
    coagentDefaults.modelSelection === undefined
      ? ""
      : modelKey(coagentDefaults.modelSelection.instanceId, coagentDefaults.modelSelection.model);
  const selectedCoagentModel = coagentModels.find((model) => model.key === selectedCoagentKey);
  const coagentOptionDescriptors = selectedCoagentModel?.descriptors ?? [];
  const coagentSelection = coagentDefaults.modelSelection;
  const setCoagentOption = (id: string, value: string | boolean) => {
    if (!coagentSelection) return;
    const options = [
      ...(coagentSelection.options ?? []).filter((option) => option.id !== id),
      { id, value },
    ];
    updateCoagents({ modelSelection: { ...coagentSelection, options } });
  };
  const setCoagentModel = (key: string) => {
    const model = coagentModels.find((candidate) => candidate.key === key);
    if (!model) return;
    const options = defaultOptionSelections(model.descriptors);
    updateCoagents({
      inheritFromParent: false,
      modelSelection: {
        instanceId: model.instanceId,
        model: model.model,
        ...(options.length > 0 ? { options } : {}),
      },
    });
  };
  const setInheritCoagents = (checked: boolean) => {
    if (checked) {
      updateCoagents({ inheritFromParent: true });
      return;
    }
    if (coagentSelection !== undefined) {
      updateCoagents({ inheritFromParent: false });
      return;
    }
    const first = coagentModels[0];
    if (!first) {
      updateCoagents({ inheritFromParent: false });
      return;
    }
    const options = defaultOptionSelections(first.descriptors);
    updateCoagents({
      inheritFromParent: false,
      modelSelection: {
        instanceId: first.instanceId,
        model: first.model,
        ...(options.length > 0 ? { options } : {}),
      },
    });
  };

  const swarmModels = useMemo(() => {
    const models = [...coagentModels];
    const selected = swarmDefaults.modelSelection;
    if (
      selected !== undefined &&
      !models.some((model) => model.key === modelKey(selected.instanceId, selected.model))
    ) {
      models.push({
        key: modelKey(selected.instanceId, selected.model),
        instanceId: selected.instanceId,
        model: selected.model,
        label: selected.model,
        providerLabel: selected.instanceId,
        descriptors: [],
      });
    }
    return models;
  }, [coagentModels, swarmDefaults.modelSelection]);
  const selectedSwarmKey =
    swarmDefaults.modelSelection === undefined
      ? ""
      : modelKey(swarmDefaults.modelSelection.instanceId, swarmDefaults.modelSelection.model);
  const selectedSwarmModel = swarmModels.find((model) => model.key === selectedSwarmKey);
  const swarmOptionDescriptors = selectedSwarmModel?.descriptors ?? [];
  const swarmSelection = swarmDefaults.modelSelection;
  const setSwarmOption = (id: string, value: string | boolean) => {
    if (!swarmSelection) return;
    const options = [
      ...(swarmSelection.options ?? []).filter((option) => option.id !== id),
      { id, value },
    ];
    updateSwarm({ modelSelection: { ...swarmSelection, options } });
  };
  const setSwarmModel = (key: string) => {
    const model = swarmModels.find((candidate) => candidate.key === key);
    if (!model) return;
    const options = defaultOptionSelections(model.descriptors);
    updateSwarm({
      inheritFromParent: false,
      modelSelection: {
        instanceId: model.instanceId,
        model: model.model,
        ...(options.length > 0 ? { options } : {}),
      },
    });
  };
  const setInheritSwarm = (checked: boolean) => {
    if (checked) {
      updateSwarm({ inheritFromParent: true });
      return;
    }
    if (swarmSelection !== undefined) {
      updateSwarm({ inheritFromParent: false });
      return;
    }
    const first = swarmModels[0];
    if (!first) {
      updateSwarm({ inheritFromParent: false });
      return;
    }
    const options = defaultOptionSelections(first.descriptors);
    updateSwarm({
      inheritFromParent: false,
      modelSelection: {
        instanceId: first.instanceId,
        model: first.model,
        ...(options.length > 0 ? { options } : {}),
      },
    });
  };
  const evaluatorModels = useMemo(() => {
    const models: EvaluatorModelOption[] = [];
    for (const provider of providers) {
      if (
        !JUDGE_PROVIDER_DRIVERS.has(provider.driver) ||
        !provider.enabled ||
        !provider.installed ||
        provider.availability === "unavailable"
      ) {
        continue;
      }
      for (const model of provider.models) {
        const option = model.capabilities?.optionDescriptors?.find(
          (candidate): candidate is SelectProviderOptionDescriptor =>
            candidate.type === "select" && JUDGE_OPTION_IDS.has(candidate.id),
        );
        const cyberAccessProgram = model.capabilities?.optionDescriptors?.find(
          (candidate): candidate is SelectProviderOptionDescriptor =>
            candidate.type === "select" &&
            candidate.id === "cyberAccessProgram" &&
            candidate.options.some((choice) => choice.id === "daybreakBlue"),
        );
        models.push({
          key: modelKey(provider.instanceId, model.slug),
          instanceId: provider.instanceId,
          model: model.slug,
          label: model.name,
          providerLabel: provider.displayName ?? coagentProviderLabel(provider.driver),
          option,
          cyberAccessProgram,
        });
      }
    }
    const selectedKey = modelKey(research.evaluatorInstanceId, research.evaluatorModel);
    if (!models.some((model) => model.key === selectedKey)) {
      models.push({
        key: selectedKey,
        instanceId: research.evaluatorInstanceId,
        model: research.evaluatorModel,
        label: research.evaluatorModel,
        providerLabel: research.evaluatorInstanceId,
        option: undefined,
        cyberAccessProgram: undefined,
      });
    }
    return models;
  }, [providers, research.evaluatorInstanceId, research.evaluatorModel]);
  const selectedModelKey = modelKey(research.evaluatorInstanceId, research.evaluatorModel);
  const selectedModel = evaluatorModels.find((model) => model.key === selectedModelKey);
  const evaluatorModelLabel = selectedModel?.label ?? research.evaluatorModel;
  const effortOptions = selectedModel?.option?.options ?? [];
  const effortLabel =
    effortOptions.find((option) => option.id === research.evaluatorReasoningEffort)?.label ??
    research.evaluatorReasoningEffort;
  const defaultEffort =
    selectedModel?.option?.currentValue ??
    effortOptions.find((option) => option.isDefault)?.id ??
    effortOptions[0]?.id ??
    DEFAULT_RESEARCH_EVALUATOR_REASONING_EFFORT;
  const daybreakOptions = selectedModel?.cyberAccessProgram?.options ?? [];
  const defaultDaybreak =
    selectedModel?.cyberAccessProgram?.currentValue ??
    daybreakOptions.find((option) => option.isDefault)?.id ??
    DEFAULT_RESEARCH_EVALUATOR_CYBER_ACCESS_PROGRAM;
  const daybreakValue = daybreakOptions.some(
    (option) => option.id === research.evaluatorCyberAccessProgram,
  )
    ? research.evaluatorCyberAccessProgram
    : defaultDaybreak;
  const daybreakLabel =
    daybreakOptions.find((option) => option.id === daybreakValue)?.label ?? daybreakValue;

  return (
    <SettingsPageContainer>
      <SettingsSection title="Independent Judge" icon={<ScaleIcon className="size-4" />}>
        <SettingsRow
          {...searchableSetting("research-evaluator-model")}
          description="Model used for independent finding reviews. The Judge runs only after a finding is submitted."
          resetAction={
            research.evaluatorInstanceId !== DEFAULT_RESEARCH_EVALUATOR_INSTANCE_ID ||
            research.evaluatorModel !== DEFAULT_RESEARCH_EVALUATOR_MODEL ? (
              <SettingResetButton
                label="Judge model"
                onClick={() =>
                  updateResearch({
                    evaluatorInstanceId: DEFAULT_RESEARCH_EVALUATOR_INSTANCE_ID,
                    evaluatorModel: DEFAULT_RESEARCH_EVALUATOR_MODEL,
                    evaluatorOptionId: "reasoningEffort",
                    evaluatorReasoningEffort: DEFAULT_RESEARCH_EVALUATOR_REASONING_EFFORT,
                    evaluatorCyberAccessProgram: DEFAULT_RESEARCH_EVALUATOR_CYBER_ACCESS_PROGRAM,
                  })
                }
              />
            ) : null
          }
          control={
            <Select
              value={selectedModelKey}
              onValueChange={(value) => {
                if (!value) return;
                const selection = splitModelKey(value);
                const model = evaluatorModels.find((candidate) => candidate.key === value);
                if (!selection || !model) return;
                const optionId = judgeOptionId(model.option?.id);
                const optionValue =
                  model.option?.currentValue ??
                  model.option?.options.find((option) => option.isDefault)?.id ??
                  model.option?.options[0]?.id ??
                  (optionId === "reasoningEffort"
                    ? DEFAULT_RESEARCH_EVALUATOR_REASONING_EFFORT
                    : "default");
                updateResearch({
                  evaluatorInstanceId: selection.instanceId,
                  evaluatorModel: selection.model,
                  evaluatorOptionId: optionId,
                  evaluatorReasoningEffort: optionValue,
                  evaluatorCyberAccessProgram:
                    model.cyberAccessProgram?.options.some(
                      (option) => option.id === "daybreakBlue",
                    ) === true
                      ? research.evaluatorCyberAccessProgram === "daybreakBlue"
                        ? "daybreakBlue"
                        : judgeCyberAccessProgram(
                            model.cyberAccessProgram.currentValue ??
                              model.cyberAccessProgram.options.find((option) => option.isDefault)
                                ?.id,
                          )
                      : DEFAULT_RESEARCH_EVALUATOR_CYBER_ACCESS_PROGRAM,
                });
              }}
            >
              <SelectTrigger className="w-full sm:w-64" aria-label="Judge model">
                <SelectValue>{evaluatorModelLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {evaluatorModels.map((model) => (
                  <SelectItem hideIndicator key={model.key} value={model.key}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{model.label}</span>
                      <code className="truncate text-[10px] text-muted-foreground">
                        {model.providerLabel} · {model.model}
                      </code>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...searchableSetting("research-evaluator-effort")}
          description="Reasoning mode supported by the selected model and provider."
          resetAction={
            research.evaluatorReasoningEffort !== defaultEffort ? (
              <SettingResetButton
                label="Judge reasoning effort"
                onClick={() =>
                  updateResearch({
                    evaluatorReasoningEffort: defaultEffort,
                  })
                }
              />
            ) : null
          }
          control={
            effortOptions.length > 0 ? (
              <Select
                value={research.evaluatorReasoningEffort}
                onValueChange={(value) => {
                  if (value) updateResearch({ evaluatorReasoningEffort: value });
                }}
              >
                <SelectTrigger className="w-full sm:w-40" aria-label="Judge reasoning effort">
                  <SelectValue>{effortLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {effortOptions.map((option) => (
                    <SelectItem hideIndicator key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : (
              <span className="text-xs text-muted-foreground">Provider default</span>
            )
          }
        />
        {daybreakOptions.length > 0 ? (
          <SettingsRow
            {...searchableSetting("research-evaluator-daybreak")}
            description="Daybreak mode for independent Judge reviews when the selected model supports it."
            resetAction={
              research.evaluatorCyberAccessProgram !==
              DEFAULT_RESEARCH_EVALUATOR_CYBER_ACCESS_PROGRAM ? (
                <SettingResetButton
                  label="Judge Daybreak"
                  onClick={() =>
                    updateResearch({
                      evaluatorCyberAccessProgram: DEFAULT_RESEARCH_EVALUATOR_CYBER_ACCESS_PROGRAM,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={daybreakValue}
                onValueChange={(value) => {
                  if (value === "standard" || value === "daybreakBlue") {
                    updateResearch({ evaluatorCyberAccessProgram: value });
                  }
                }}
              >
                <SelectTrigger className="w-full sm:w-40" aria-label="Judge Daybreak">
                  <SelectValue>{daybreakLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {daybreakOptions.map((option) => (
                    <SelectItem hideIndicator key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        ) : null}
      </SettingsSection>
      <SettingsSection title="Co-agents" icon={<UsersIcon className="size-4" />}>
        <SettingsRow
          {...searchableSetting("coagent-max")}
          description="Maximum direct co-agent tasks one parent may keep active. Swarm explorers use their own batch limit."
          title="Maximum co-agents"
          control={
            <Input
              aria-label="Maximum co-agents"
              className="w-24"
              min={1}
              max={50}
              type="number"
              value={coagentDefaults.maxCoagents}
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                if (Number.isInteger(next) && next >= 1 && next <= 50) {
                  updateCoagents({ maxCoagents: next });
                }
              }}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("coagent-inherit")}
          description="New co-agents use the caller's model and options. Turn this off to choose a separate default."
          title="Inherit from main agent"
          control={
            <Switch
              aria-label="Inherit co-agent model from main agent"
              checked={coagentDefaults.inheritFromParent}
              onCheckedChange={setInheritCoagents}
            />
          }
        />
        {coagentDefaults.inheritFromParent ? (
          <p className="px-3 pb-3 text-xs text-muted-foreground">
            Co-agents use the main agent&apos;s model, reasoning effort, service tier, and Daybreak
            setting.
          </p>
        ) : (
          <>
            <SettingsRow
              {...searchableSetting("coagent-model")}
              description="Default model for new co-agents. Options below come from the selected model's provider."
              title="Default model"
              control={
                <Select
                  value={selectedCoagentKey}
                  onValueChange={(value) => value && setCoagentModel(value)}
                >
                  <SelectTrigger aria-label="Co-agent default model" className="w-full sm:w-64">
                    <SelectValue>{selectedCoagentModel?.label ?? "Choose a model"}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {coagentModels.map((model) => (
                      <SelectItem hideIndicator key={model.key} value={model.key}>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{model.label}</span>
                          <code className="truncate text-[10px] text-muted-foreground">
                            {model.providerLabel} · {model.model}
                          </code>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            {coagentOptionDescriptors.map((descriptor) => {
              const current = coagentSelection?.options?.find(
                (option) => option.id === descriptor.id,
              )?.value;
              if (descriptor.type === "select") {
                const value =
                  typeof current === "string"
                    ? current
                    : (descriptor.currentValue ??
                      descriptor.options.find((option) => option.isDefault)?.id ??
                      descriptor.options[0]?.id ??
                      "");
                const label =
                  descriptor.options.find((option) => option.id === value)?.label ?? value;
                return (
                  <SettingsRow
                    description={descriptor.description ?? "Supported by the selected model."}
                    key={descriptor.id}
                    title={descriptor.label}
                    control={
                      <Select
                        value={value}
                        onValueChange={(next) => next && setCoagentOption(descriptor.id, next)}
                      >
                        <SelectTrigger
                          aria-label={`Co-agent ${descriptor.label}`}
                          className="w-full sm:w-48"
                        >
                          <SelectValue>{label}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup align="end" alignItemWithTrigger={false}>
                          {descriptor.options.map((option) => (
                            <SelectItem hideIndicator key={option.id} value={option.id}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    }
                  />
                );
              }
              return (
                <SettingsRow
                  description={descriptor.description ?? "Supported by the selected model."}
                  key={descriptor.id}
                  title={descriptor.label}
                  control={
                    <Switch
                      aria-label={`Co-agent ${descriptor.label}`}
                      checked={
                        typeof current === "boolean" ? current : (descriptor.currentValue ?? false)
                      }
                      onCheckedChange={(checked) => setCoagentOption(descriptor.id, checked)}
                    />
                  }
                />
              );
            })}
          </>
        )}
      </SettingsSection>
      <SettingsSection title="Swarm explorers" icon={<UsersIcon className="size-4" />}>
        <SettingsRow
          {...searchableSetting("swarm-inherit")}
          description="Swarm explorers are read-only. They use the caller's model and options by default; turn this off for a separate explorer model."
          title="Inherit from main agent"
          control={
            <Switch
              aria-label="Inherit swarm explorer model from main agent"
              checked={swarmDefaults.inheritFromParent}
              onCheckedChange={setInheritSwarm}
            />
          }
        />
        {swarmDefaults.inheritFromParent ? (
          <p className="px-3 pb-3 text-xs text-muted-foreground">
            Swarm explorers use the main agent&apos;s model, reasoning effort, service tier, and
            Daybreak setting. They remain read-only regardless of the inherited model.
          </p>
        ) : (
          <>
            <SettingsRow
              {...searchableSetting("swarm-model")}
              description="Default model for swarm explorers. Options below come from the selected model's provider."
              title="Default model"
              control={
                <Select
                  value={selectedSwarmKey}
                  onValueChange={(value) => value && setSwarmModel(value)}
                >
                  <SelectTrigger aria-label="Swarm default model" className="w-full sm:w-64">
                    <SelectValue>{selectedSwarmModel?.label ?? "Choose a model"}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {swarmModels.map((model) => (
                      <SelectItem hideIndicator key={model.key} value={model.key}>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{model.label}</span>
                          <code className="truncate text-[10px] text-muted-foreground">
                            {model.providerLabel} · {model.model}
                          </code>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            {swarmOptionDescriptors.map((descriptor) => {
              const current = swarmSelection?.options?.find(
                (option) => option.id === descriptor.id,
              )?.value;
              if (descriptor.type === "select") {
                const value =
                  typeof current === "string"
                    ? current
                    : (descriptor.currentValue ??
                      descriptor.options.find((option) => option.isDefault)?.id ??
                      descriptor.options[0]?.id ??
                      "");
                const label =
                  descriptor.options.find((option) => option.id === value)?.label ?? value;
                return (
                  <SettingsRow
                    description={descriptor.description ?? "Supported by the selected model."}
                    key={descriptor.id}
                    title={descriptor.label}
                    control={
                      <Select
                        value={value}
                        onValueChange={(next) => next && setSwarmOption(descriptor.id, next)}
                      >
                        <SelectTrigger
                          aria-label={`Swarm explorer ${descriptor.label}`}
                          className="w-full sm:w-48"
                        >
                          <SelectValue>{label}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup align="end" alignItemWithTrigger={false}>
                          {descriptor.options.map((option) => (
                            <SelectItem hideIndicator key={option.id} value={option.id}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    }
                  />
                );
              }
              return (
                <SettingsRow
                  description={descriptor.description ?? "Supported by the selected model."}
                  key={descriptor.id}
                  title={descriptor.label}
                  control={
                    <Switch
                      aria-label={`Swarm explorer ${descriptor.label}`}
                      checked={
                        typeof current === "boolean" ? current : (descriptor.currentValue ?? false)
                      }
                      onCheckedChange={(checked) => setSwarmOption(descriptor.id, checked)}
                    />
                  }
                />
              );
            })}
          </>
        )}
        <SettingsRow
          {...searchableSetting("swarm-default-batch")}
          description="Explorers launched when swarm.start omits a size."
          title="Default batch size"
          control={
            <Input
              aria-label="Swarm default batch size"
              className="w-24"
              min={1}
              max={50}
              type="number"
              value={swarmDefaults.defaultBatchSize}
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                if (Number.isInteger(next) && next >= 1 && next <= 50) {
                  updateSwarm({ defaultBatchSize: next });
                }
              }}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("swarm-max-batch")}
          description="Hard cap on explorers in one batch, including explorers added later."
          title="Maximum batch size"
          control={
            <Input
              aria-label="Swarm maximum batch size"
              className="w-24"
              min={1}
              max={50}
              type="number"
              value={swarmDefaults.maxBatchSize}
              onChange={(event) => {
                const next = Number(event.currentTarget.value);
                if (Number.isInteger(next) && next >= 1 && next <= 50) {
                  updateSwarm({ maxBatchSize: next });
                }
              }}
            />
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
