import { describe, expect, it } from "@effect/vitest";
import { Tool } from "effect/unstable/ai";

import { ComputerSnapshotToolkit, ComputerStandardToolkit } from "./computer/tools.ts";
import { MicroVmComputerToolkit } from "./microVm/computerTools.ts";
import { MicroVmToolkit } from "./microVm/tools.ts";
import { PreviewSnapshotToolkit, PreviewStandardToolkit, PreviewToolkit } from "./preview/tools.ts";
import { WebModuleToolkit } from "./web/moduleTools.ts";
import { WebToolkit } from "./web/tools.ts";

const TOOLKITS = {
  ComputerStandardToolkit,
  ComputerSnapshotToolkit,
  MicroVmToolkit,
  MicroVmComputerToolkit,
  PreviewToolkit,
  PreviewStandardToolkit,
  PreviewSnapshotToolkit,
  WebToolkit,
  WebModuleToolkit,
};

// Claude Code rejects the entire tools/list response when a single tool has an
// input schema that is not an object at the top level, which hides every
// Erebus tool from Claude sessions. The Anthropic API also refuses top-level
// anyOf/oneOf/allOf in a tool input schema.
describe("MCP tool input schemas", () => {
  for (const [toolkitName, toolkit] of Object.entries(TOOLKITS)) {
    for (const tool of Object.values(toolkit.tools) as ReadonlyArray<Tool.Any>) {
      it(`${toolkitName}.${tool.name} has a top-level object schema`, () => {
        const schema = Tool.getJsonSchema(tool) as Record<string, unknown>;
        expect(schema.type).toBe("object");
        expect(schema).not.toHaveProperty("anyOf");
        expect(schema).not.toHaveProperty("oneOf");
        expect(schema).not.toHaveProperty("allOf");
      });
    }
  }
});
