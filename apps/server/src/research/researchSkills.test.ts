// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  EREBUS_CLAUDE_PLUGIN_NAME,
  EREBUS_RESEARCH_SKILL_NAMES,
  materializeManagedErebusClaudePlugin,
} from "./researchSkills.ts";

describe("materializeManagedErebusClaudePlugin", () => {
  it.effect("writes a local Claude Code plugin that carries every research skill", () =>
    Effect.gen(function* () {
      const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "erebus-claude-plugin-"));
      yield* Effect.gen(function* () {
        const root = yield* materializeManagedErebusClaudePlugin(stateDir);

        expect(root).toBe(NodePath.join(stateDir, "managed", "claude-plugin"));
        // @effect-diagnostics-next-line preferSchemaOverJson:off
        const manifest = JSON.parse(
          NodeFS.readFileSync(NodePath.join(root, ".claude-plugin", "plugin.json"), "utf8"),
        ) as { readonly name?: unknown };
        expect(manifest.name).toBe(EREBUS_CLAUDE_PLUGIN_NAME);
        for (const skill of EREBUS_RESEARCH_SKILL_NAMES) {
          expect(NodeFS.existsSync(NodePath.join(root, "skills", skill, "SKILL.md"))).toBe(true);
        }
        // Rewriting an unchanged plugin keeps the same root.
        expect(yield* materializeManagedErebusClaudePlugin(stateDir)).toBe(root);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => NodeFS.rmSync(stateDir, { recursive: true, force: true })),
        ),
      );
    }),
  );
});
