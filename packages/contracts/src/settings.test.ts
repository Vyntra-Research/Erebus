import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { PROVIDER_SEND_TURN_HARD_MAX_INPUT_CHARS } from "./orchestration.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import {
  ClientSettingsSchema,
  ClientSettingsPatch,
  ClaudeSettings,
  DEFAULT_SERVER_SETTINGS,
  defaultEnabledForDriver,
  resolveProviderInstanceEnabled,
  ServerSettings,
  ServerSettingsPatch,
} from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const decodeClientSettingsPatch = Schema.decodeUnknownSync(ClientSettingsPatch);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);
const decodeClaudeSettings = Schema.decodeUnknownSync(ClaudeSettings);

describe("ClaudeSettings auto-compaction", () => {
  it("uses Claude's default threshold when no override is configured", () => {
    expect(decodeClaudeSettings({}).autoCompactWindow).toBe("");
  });

  it.each(["100000", "300000", "1000000"])(
    "accepts a supported auto-compaction threshold: %s",
    (value) => {
      expect(decodeClaudeSettings({ autoCompactWindow: value }).autoCompactWindow).toBe(value);
    },
  );

  it.each(["99999", "1000001", "300k", "invalid"])(
    "rejects an unsupported auto-compaction threshold: %s",
    (value) => {
      expect(() => decodeClaudeSettings({ autoCompactWindow: value })).toThrow();
    },
  );

  it("rejects an unsupported threshold at the settings patch boundary", () => {
    expect(() =>
      decodeServerSettingsPatch({ providers: { claudeAgent: { autoCompactWindow: "300k" } } }),
    ).toThrow();
    expect(
      decodeServerSettingsPatch({ providers: { claudeAgent: { autoCompactWindow: "300000" } } }),
    ).toBeDefined();
  });
});

describe("ClientSettings word wrap", () => {
  it("defaults word wrap on", () => {
    expect(decodeClientSettings({}).wordWrap).toBe(true);
  });

  it("ignores obsolete wrapping preferences", () => {
    const decoded = decodeClientSettings({
      chatWordWrap: false,
      diffWordWrap: false,
    });

    expect(decoded.wordWrap).toBe(true);
    expect(decoded).not.toHaveProperty("chatWordWrap");
    expect(decoded).not.toHaveProperty("diffWordWrap");
  });
});

describe("ClientSettings glass opacity", () => {
  it("defaults to a readable translucent surface", () => {
    expect(decodeClientSettings({}).glassOpacity).toBe(80);
  });

  it.each([39, 101, 72.5])("rejects an invalid glass opacity: %s", (value) => {
    expect(() => decodeClientSettings({ glassOpacity: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ glassOpacity: value })).toThrow();
  });

  it.each([40, 75, 100])("accepts a glass opacity within the supported range: %s", (value) => {
    expect(decodeClientSettings({ glassOpacity: value }).glassOpacity).toBe(value);
    expect(decodeClientSettingsPatch({ glassOpacity: value }).glassOpacity).toBe(value);
  });
});

describe("ClientSettings wallpaper", () => {
  it("defaults to an unfiltered wallpaper without bottom blur or palette", () => {
    const settings = decodeClientSettings({});
    expect(settings.wallpaperEffect).toBe("none");
    expect(settings.wallpaperBottomBlur).toBe(false);
    expect(settings.wallpaperPaletteEnabled).toBe(false);
  });

  it("accepts wallpaper palette generation", () => {
    expect(
      decodeClientSettingsPatch({ wallpaperPaletteEnabled: true }).wallpaperPaletteEnabled,
    ).toBe(true);
  });

  it.each(["none", "dither", "dots"] as const)("accepts the %s effect", (wallpaperEffect) => {
    expect(decodeClientSettingsPatch({ wallpaperEffect }).wallpaperEffect).toBe(wallpaperEffect);
  });

  it("rejects unsupported effects", () => {
    expect(() => decodeClientSettingsPatch({ wallpaperEffect: "noise" })).toThrow();
  });
});

describe("ClientSettings appearance contrast", () => {
  it("defaults to the theme's original contrast", () => {
    expect(decodeClientSettings({}).appearanceContrast).toBe(100);
  });

  it.each([49, 201, 92.5])("rejects an invalid appearance contrast: %s", (value) => {
    expect(() => decodeClientSettings({ appearanceContrast: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ appearanceContrast: value })).toThrow();
  });

  it.each([50, 100, 150, 200])("accepts an appearance contrast in range: %s", (value) => {
    expect(decodeClientSettings({ appearanceContrast: value }).appearanceContrast).toBe(value);
    expect(decodeClientSettingsPatch({ appearanceContrast: value }).appearanceContrast).toBe(value);
  });
});

describe("ClientSettings environment identification", () => {
  it("defaults to artwork and accepts each presentation mode", () => {
    expect(decodeClientSettings({}).environmentIdentificationMode).toBe("artwork");

    for (const mode of ["artwork", "pill", "none"] as const) {
      expect(
        decodeClientSettingsPatch({ environmentIdentificationMode: mode })
          .environmentIdentificationMode,
      ).toBe(mode);
    }
  });

  it("rejects unsupported presentation modes", () => {
    expect(() => decodeClientSettings({ environmentIdentificationMode: "badge" })).toThrow();
    expect(() => decodeClientSettingsPatch({ environmentIdentificationMode: "badge" })).toThrow();
  });
});

describe("ClientSettings sidebar", () => {
  it("defaults to the current sidebar with automatic merge and inactivity settling", () => {
    const settings = decodeClientSettings({});
    expect(settings.legacySidebarEnabled).toBe(false);
    expect(settings.sidebarAutoSettleAfterDays).toBe(3);
    expect(settings.sidebarAutoSettleOnMerge).toBe(true);
  });

  it("drops the retired sidebar v2 beta keys, resetting everyone to the default", () => {
    const decoded = decodeClientSettings({
      sidebarV2Enabled: false,
      sidebarV2ConfiguredByUser: true,
    });
    expect(decoded.legacySidebarEnabled).toBe(false);
    expect(decoded).not.toHaveProperty("sidebarV2Enabled");
    expect(decoded).not.toHaveProperty("sidebarV2ConfiguredByUser");
  });

  it("preserves an explicit legacy sidebar opt-in", () => {
    expect(decodeClientSettings({ legacySidebarEnabled: true }).legacySidebarEnabled).toBe(true);
    expect(decodeClientSettingsPatch({ legacySidebarEnabled: true }).legacySidebarEnabled).toBe(
      true,
    );
  });

  it("allows auto-settle by inactivity to be disabled", () => {
    expect(
      decodeClientSettings({ sidebarAutoSettleAfterDays: null }).sidebarAutoSettleAfterDays,
    ).toBeNull();
  });

  it("allows auto-settle on merge to be disabled", () => {
    expect(decodeClientSettings({ sidebarAutoSettleOnMerge: false }).sidebarAutoSettleOnMerge).toBe(
      false,
    );
    expect(
      decodeClientSettingsPatch({ sidebarAutoSettleOnMerge: false }).sidebarAutoSettleOnMerge,
    ).toBe(false);
  });

  it.each([-1, 0, 91])("rejects an auto-settle threshold outside 1..90: %s", (value) => {
    expect(() => decodeClientSettings({ sidebarAutoSettleAfterDays: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ sidebarAutoSettleAfterDays: value })).toThrow();
  });
});

describe("ServerSettings agent persona", () => {
  it("defaults to the standard persona and accepts Capri updates", () => {
    expect(DEFAULT_SERVER_SETTINGS.agentPersonaPreset).toBe("default");
    expect(decodeServerSettings({}).agentPersonaPreset).toBe("default");
    expect(decodeServerSettingsPatch({ agentPersonaPreset: "capri" }).agentPersonaPreset).toBe(
      "capri",
    );
    expect(() => decodeServerSettingsPatch({ agentPersonaPreset: "unknown" })).toThrow();
  });
});

describe("ServerSettings.modelInputLimits", () => {
  it("defaults to an empty list and accepts bounded per-model overrides", () => {
    const instanceId = ProviderInstanceId.make("codex");

    expect(DEFAULT_SERVER_SETTINGS.modelInputLimits).toEqual([]);
    expect(
      decodeServerSettings({
        modelInputLimits: [{ instanceId, model: "gpt-6-astra", maxInputChars: 300_000 }],
      }).modelInputLimits,
    ).toEqual([{ instanceId, model: "gpt-6-astra", maxInputChars: 300_000 }]);
    expect(decodeServerSettingsPatch({ modelInputLimits: [] }).modelInputLimits).toEqual([]);
  });

  it("rejects a model input limit above the hard ceiling", () => {
    expect(() =>
      decodeServerSettings({
        modelInputLimits: [
          {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-6-astra",
            maxInputChars: PROVIDER_SEND_TURN_HARD_MAX_INPUT_CHARS + 1,
          },
        ],
      }),
    ).toThrow();
  });
});

describe("ServerSettings.providerInstances (slice-2 invariant)", () => {
  it("defaults text generation to Luna at low reasoning effort", () => {
    expect(DEFAULT_SERVER_SETTINGS.textGenerationModelSelection).toEqual({
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.6-luna",
      options: [{ id: "reasoningEffort", value: "low" }],
    });
  });

  it("defaults to an empty record so legacy configs without the key still decode", () => {
    expect(DEFAULT_SERVER_SETTINGS.providerInstances).toEqual({});
  });

  it("decodes a fully empty config (legacy on-disk shape) without complaint", () => {
    const decoded = decodeServerSettings({});
    expect(decoded.providerInstances).toEqual({});
    // Legacy `providers` struct is still hydrated with its per-driver defaults
    // so existing call sites keep working through the migration.
    expect(decoded.providers.codex.enabled).toBe(true);
  });

  it("decodes a multi-instance map mixing first-party and fork drivers", () => {
    const decoded = decodeServerSettings({
      providerInstances: {
        codex_personal: {
          driver: "codex",
          displayName: "Codex (personal)",
          config: { homePath: "~/.codex_personal" },
        },
        codex_work: {
          driver: "codex",
          config: { homePath: "~/.codex_work" },
        },
        ollama_local: {
          driver: "ollama",
          displayName: "Ollama (local)",
          config: { endpoint: "http://localhost:11434" },
        },
      },
    });
    const personalId = ProviderInstanceId.make("codex_personal");
    const workId = ProviderInstanceId.make("codex_work");
    const ollamaId = ProviderInstanceId.make("ollama_local");

    expect(decoded.providerInstances[personalId]?.driver).toBe("codex");
    expect(decoded.providerInstances[workId]?.config).toEqual({ homePath: "~/.codex_work" });
    // Critical: a config naming a driver this build does not know about
    // (`ollama` is not in `ProviderDriverKind`) must round-trip without loss.
    // The runtime handles "driver not installed" — the schema must not.
    expect(decoded.providerInstances[ollamaId]?.driver).toBe("ollama");
    expect(decoded.providerInstances[ollamaId]?.config).toEqual({
      endpoint: "http://localhost:11434",
    });
  });

  it("rejects instance keys that violate the slug pattern", () => {
    expect(() =>
      decodeServerSettings({
        providerInstances: { "1bad": { driver: "codex" } },
      }),
    ).toThrow();
  });
});

describe("provider enabled defaults", () => {
  it("enables locally discovered providers by default", () => {
    const decoded = decodeServerSettings({});
    expect(decoded.providers.codex.enabled).toBe(true);
    expect(decoded.providers.claudeAgent.enabled).toBe(true);
    expect(decoded.providers.cursor.enabled).toBe(false);
    expect(decoded.providers.grok.enabled).toBe(false);
    expect(decoded.providers.opencode.enabled).toBe(true);
  });

  it("derives per-driver defaults from the settings schemas", () => {
    expect(defaultEnabledForDriver(ProviderDriverKind.make("codex"))).toBe(true);
    expect(defaultEnabledForDriver(ProviderDriverKind.make("cursor"))).toBe(false);
    expect(defaultEnabledForDriver(ProviderDriverKind.make("grok"))).toBe(false);
    expect(defaultEnabledForDriver(ProviderDriverKind.make("opencode"))).toBe(true);
    // Unknown fork drivers stay enabled; their own build decides otherwise.
    expect(defaultEnabledForDriver(ProviderDriverKind.make("ollama"))).toBe(true);
  });

  it("keeps Cursor enabled when an existing user explicitly opted in", () => {
    const cursor = ProviderDriverKind.make("cursor");
    const cursorId = ProviderInstanceId.make("cursor");
    const decoded = decodeServerSettings({
      providers: { cursor: { enabled: true } },
      providerInstances: {
        [cursorId]: { driver: cursor, enabled: true, config: {} },
      },
    });

    expect(decoded.providers.cursor.enabled).toBe(true);
    expect(resolveProviderInstanceEnabled(decoded.providerInstances[cursorId]!)).toBe(true);
  });

  it("resolves instance enabled state with explicit false winning", () => {
    const grok = ProviderDriverKind.make("grok");
    const codex = ProviderDriverKind.make("codex");
    // No flags anywhere: driver default applies.
    expect(resolveProviderInstanceEnabled({ driver: grok, config: {} })).toBe(false);
    expect(resolveProviderInstanceEnabled({ driver: codex, config: {} })).toBe(true);
    // Envelope flag wins over the driver default.
    expect(resolveProviderInstanceEnabled({ driver: grok, enabled: true, config: {} })).toBe(true);
    expect(resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: {} })).toBe(
      false,
    );
    // Legacy in-config flag fills in when the envelope is silent.
    expect(resolveProviderInstanceEnabled({ driver: grok, config: { enabled: true } })).toBe(true);
    // Conflicting flags: the explicit false wins, whichever side it is on.
    expect(
      resolveProviderInstanceEnabled({ driver: grok, enabled: true, config: { enabled: false } }),
    ).toBe(false);
    expect(
      resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: { enabled: true } }),
    ).toBe(false);
  });
});

describe("ServerSettings worktree defaults", () => {
  it("defaults start-from-origin on for legacy configs", () => {
    expect(decodeServerSettings({}).newWorktreesStartFromOrigin).toBe(true);
  });

  it("accepts start-from-origin updates", () => {
    expect(
      decodeServerSettingsPatch({ newWorktreesStartFromOrigin: false }).newWorktreesStartFromOrigin,
    ).toBe(false);
  });
});

describe("ServerSettings Codex account routing", () => {
  it("uses primary-first routing defaults for legacy settings", () => {
    expect(decodeServerSettings({}).codexAccountRouting).toEqual({
      enabled: true,
      primaryInstanceId: null,
      primarySwitchRemainingPercent: 5,
      fallbackReserveRemainingPercent: 1,
    });
  });

  it("accepts a primary account and bounded quota thresholds", () => {
    expect(
      decodeServerSettingsPatch({
        codexAccountRouting: {
          enabled: true,
          primaryInstanceId: "codex_work",
          primarySwitchRemainingPercent: 8,
          fallbackReserveRemainingPercent: 2,
        },
      }).codexAccountRouting,
    ).toEqual({
      enabled: true,
      primaryInstanceId: "codex_work",
      primarySwitchRemainingPercent: 8,
      fallbackReserveRemainingPercent: 2,
    });
  });

  it.each([-1, 101, 4.5])("rejects an invalid Codex quota threshold: %s", (value) => {
    expect(() =>
      decodeServerSettingsPatch({
        codexAccountRouting: { primarySwitchRemainingPercent: value },
      }),
    ).toThrow();
  });
});

describe("ServerSettings independent Judge", () => {
  it("provides independent Judge defaults for legacy settings", () => {
    expect(decodeServerSettings({}).researchSupervision).toEqual({
      evaluatorInstanceId: "codex",
      evaluatorModel: "gpt-daybreak-blue-latest",
      evaluatorOptionId: "reasoningEffort",
      evaluatorReasoningEffort: "xhigh",
      evaluatorCyberAccessProgram: "standard",
    });
  });

  it("accepts Judge model updates and drops retired Observer fields", () => {
    expect(
      decodeServerSettingsPatch({
        researchSupervision: {
          observerMessageWindow: 8,
          evaluatorInstanceId: "opencode",
          evaluatorModel: " gpt-daybreak-blue-latest ",
          evaluatorOptionId: "variant",
          evaluatorReasoningEffort: "high",
          evaluatorCyberAccessProgram: "daybreakBlue",
        },
      }).researchSupervision,
    ).toEqual({
      evaluatorInstanceId: "opencode",
      evaluatorModel: "gpt-daybreak-blue-latest",
      evaluatorOptionId: "variant",
      evaluatorReasoningEffort: "high",
      evaluatorCyberAccessProgram: "daybreakBlue",
    });
  });

  it.each([
    { evaluatorModel: " " },
    { evaluatorReasoningEffort: " " },
    { evaluatorOptionId: "impossible" },
    { evaluatorCyberAccessProgram: "daybreak_blue" },
  ])("rejects invalid supervision settings: %o", (researchSupervision) => {
    expect(() => decodeServerSettingsPatch({ researchSupervision })).toThrow();
  });
});

describe("ServerSettings.sourceControlWritingStyle", () => {
  it("defaults all style settings for legacy configs", () => {
    const settings = decodeServerSettings({});

    expect(settings.sourceControlWritingStyle).toEqual({
      mode: "repo_conventions",
      customInstructions: "",
      followChangeRequestTemplates: true,
    });
    expect(settings.sourceControlWriterModelSelection).toBeNull();
  });

  it("trims partial style updates", () => {
    const patch = decodeServerSettingsPatch({
      sourceControlWritingStyle: {
        mode: "custom",
        customInstructions: "  Prefer concise wording.  ",
      },
    });

    expect(patch.sourceControlWritingStyle).toEqual({
      mode: "custom",
      customInstructions: "Prefer concise wording.",
    });
  });
});

describe("ServerSettingsPatch.providerInstances", () => {
  it("treats providerInstances as an optional whole-map replacement", () => {
    const patch = decodeServerSettingsPatch({});
    expect(patch.providerInstances).toBeUndefined();

    const replacement = decodeServerSettingsPatch({
      providerInstances: {
        codex_personal: { driver: "codex", config: { homePath: "~/.codex" } },
      },
    });
    expect(replacement.providerInstances).toBeDefined();
    expect(replacement.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.driver).toBe(
      "codex",
    );
  });

  it("preserves a fork-defined driver entry through patch decoding", () => {
    const patch = decodeServerSettingsPatch({
      providerInstances: {
        ollama_local: {
          driver: "ollama",
          config: { endpoint: "http://localhost:11434" },
        },
      },
    });
    const ollamaId = ProviderInstanceId.make("ollama_local");
    expect(patch.providerInstances?.[ollamaId]?.driver).toBe("ollama");
  });
});

describe("ServerSettings pentest modules", () => {
  it("defaults managed modules on without host-specific paths", () => {
    expect(decodeServerSettings({}).pentestModules).toEqual({
      secrethound: { enabled: true, binaryPath: "", patternsPath: "" },
      katana: { enabled: true, binaryPath: "", configPath: "" },
      subfinder: {
        enabled: true,
        binaryPath: "",
        configPath: "",
        providerConfigPath: "",
      },
    });
  });

  it("trims module paths in partial patches", () => {
    const patch = decodeServerSettingsPatch({
      pentestModules: {
        secrethound: { patternsPath: "  C:/pentest/patterns.json  " },
        katana: { configPath: "  C:/pentest/katana.yaml  " },
        subfinder: { providerConfigPath: "  C:/pentest/providers.yaml  " },
      },
    });

    expect(patch.pentestModules?.secrethound?.patternsPath).toBe("C:/pentest/patterns.json");
    expect(patch.pentestModules?.katana?.configPath).toBe("C:/pentest/katana.yaml");
    expect(patch.pentestModules?.subfinder?.providerConfigPath).toBe("C:/pentest/providers.yaml");
  });
});

describe("ServerSettings Argos collaboration", () => {
  it("defaults to no repository profiles", () => {
    expect(decodeServerSettings({}).argosCollaboration).toEqual({ profiles: [] });
    expect(DEFAULT_SERVER_SETTINGS.argosCollaboration).toEqual({ profiles: [] });
  });

  it("accepts multiple repository profiles and trims collaboration strings", () => {
    const patch = decodeServerSettingsPatch({
      argosCollaboration: {
        profiles: [
          {
            id: "  team-memory  ",
            enabled: true,
            repositoryUrl: "  https://github.com/org/argos-memory.git  ",
            memberId: "  alice  ",
            workspaces: [
              {
                workspacePath: "  /research/target  ",
                folder: "  target  ",
                remoteIds: ["  bob/notes  "],
              },
            ],
          },
          {
            id: "client-work",
            enabled: false,
            repositoryUrl: "git@github.com:org/client-notes.git",
            memberId: "alice-work",
            workspaces: [],
          },
        ],
      },
    });

    expect(patch.argosCollaboration).toEqual({
      profiles: [
        {
          id: "team-memory",
          enabled: true,
          repositoryUrl: "https://github.com/org/argos-memory.git",
          memberId: "alice",
          workspaces: [
            {
              workspacePath: "/research/target",
              folder: "target",
              remoteIds: ["bob/notes"],
            },
          ],
        },
        {
          id: "client-work",
          enabled: false,
          repositoryUrl: "git@github.com:org/client-notes.git",
          memberId: "alice-work",
          workspaces: [],
        },
      ],
    });
  });

  it("rejects oversized collaboration values at the schema boundary", () => {
    expect(() =>
      decodeServerSettingsPatch({
        argosCollaboration: {
          profiles: [
            {
              id: "team",
              repositoryUrl: `https://github.com/org/${"x".repeat(2_001)}.git`,
            },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      decodeServerSettingsPatch({
        argosCollaboration: { profiles: [{ id: "team", memberId: "x".repeat(65) }] },
      }),
    ).toThrow();
    expect(() =>
      decodeServerSettingsPatch({
        argosCollaboration: { profiles: [{ id: "x".repeat(49) }] },
      }),
    ).toThrow();
    expect(() =>
      decodeServerSettingsPatch({
        argosCollaboration: {
          profiles: [
            {
              id: "team",
              workspaces: [{ folder: "x".repeat(49), remoteIds: ["x".repeat(129)] }],
            },
          ],
        },
      }),
    ).toThrow();
  });
});

describe("ServerSettingsPatch string normalization", () => {
  it("trims string settings while decoding patches", () => {
    const patch = decodeServerSettingsPatch({
      addProjectBaseDirectory: "  ~/Development  ",
      textGenerationModelSelection: { model: "  gpt-5.4-mini  " },
      observability: {
        otlpTracesUrl: "  http://localhost:4318/v1/traces  ",
      },
      providers: {
        codex: {
          binaryPath: "  /opt/homebrew/bin/codex  ",
          homePath: "  ~/.codex  ",
          launchArgs: "  --strict-config --enable foo  ",
        },
      },
      providerInstances: {
        codex_personal: {
          driver: "  codex  ",
          displayName: "  Codex Personal  ",
          config: { homePath: "  ~/.codex-personal  " },
        },
      },
    });

    expect(patch.addProjectBaseDirectory).toBe("~/Development");
    expect(patch.textGenerationModelSelection?.model).toBe("gpt-5.4-mini");
    expect(patch.observability?.otlpTracesUrl).toBe("http://localhost:4318/v1/traces");
    expect(patch.providers?.codex?.binaryPath).toBe("/opt/homebrew/bin/codex");
    expect(patch.providers?.codex?.homePath).toBe("~/.codex");
    expect(patch.providers?.codex?.launchArgs).toBe("--strict-config --enable foo");
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.driver).toBe(
      "codex",
    );
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.displayName).toBe(
      "Codex Personal",
    );
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.config).toEqual({
      homePath: "  ~/.codex-personal  ",
    });
  });

  it("trims encoded server settings values before validation", () => {
    const defaultSettings = decodeServerSettings({});
    const encoded = encodeServerSettings({
      ...defaultSettings,
      addProjectBaseDirectory: "  ~/Development  ",
      providers: {
        ...defaultSettings.providers,
        codex: {
          ...defaultSettings.providers.codex,
          binaryPath: "  /opt/homebrew/bin/codex  ",
          launchArgs: "  --strict-config  ",
        },
      },
    });

    expect(encoded.addProjectBaseDirectory).toBe("~/Development");
    expect(encoded.providers?.codex?.binaryPath).toBe("/opt/homebrew/bin/codex");
    expect(encoded.providers?.codex?.launchArgs).toBe("--strict-config");
  });
});
