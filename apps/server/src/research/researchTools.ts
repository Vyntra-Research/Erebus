import type { ResearchToolResult } from "@t3tools/contracts";
import type * as CodexSchema from "effect-codex-app-server/schema";

export const EREBUS_RESEARCH_NAMESPACE = "research";

export const EREBUS_RESEARCH_FALLBACK_INSTRUCTIONS = `
<erebus_control_transport mode="mcp_fallback">
This provider session uses the authenticated erebus-research MCP server for
Erebus control operations. If native research.* or threads.* tools are also
listed, do not call both transports for one operation. The t3-code MCP server
contains the collaborative browser and web evidence tools.

The current erebus-research tools are calculate_cvss, get_status,
submit_finding, revise_finding, threads_* for task coordination, swarm_*
for read-only explorer swarms, and operations_status, operations_deliver, and
operations_report_status when an Operations Pipeline is active in this thread.
The fallback names map to their dotted native tools (for example swarm_start
is swarm.start and swarm_deliver is swarm.deliver). Delegation routing: threads_* are Erebus co-agents (managed
child threads for durable horizontal work and parallel workstreams); the
provider's native subagent tool is separate and vertical-only; swarm_* is broad
read-only reconnaissance that produces observations, hypotheses, and candidate
vectors. Use the mechanism the user names: "co-agent" means threads_*,
"subagent" means the provider tool, and "swarm" means swarm_*. Swarm explorers
are read-only: they read only the batch workspace (pass workspace to
swarm_start for an external read root; that also re-roots their workspace-bound
web runtime), fetch/search the public web, and use Argos read tools; they
cannot run shell commands, write, install, drive the browser, or change capture
state. get_status accepts {} or {findingId}; calculate_cvss requires {vector}.
submit_finding and revise_finding require exactly findingId, revision,
supersedesEvaluationId, title, target, findingPath, and pocPath. For revision 1,
use submit_finding with supersedesEvaluationId=null. Artifact paths are
workspace-relative under findings/ and pocs/; pocPath may be null only when the
finding explains why no PoC applies. Never invent campaignId, contractId, or
contractRevision to satisfy a legacy schema. Campaign lifecycle tools are
obsolete and must not be called. Research itself needs no setup operation.

Argos remains the default connected research memory. Search it before starting or resuming a research line for existing context, dedupe, and historical intel, and proactively record every durable new target fact, correction, relation, and conclusion without waiting for the user to ask.

If a fallback tool is not initially listed, discover it on erebus-research
before claiming the Judge is unavailable. Do not reuse a browser credential,
edit authentication, recreate this task, or submit through a legacy campaign
API. An accepted Judge submission ends the turn; no duplicate call or polling.
</erebus_control_transport>`.trim();

const objectSchema = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string>,
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const nonEmptyStringSchema = { type: "string", minLength: 1 } as const;
const described = <Schema extends Readonly<Record<string, unknown>>>(
  schema: Schema,
  description: string,
  examples?: ReadonlyArray<unknown>,
) => ({
  ...schema,
  description,
  ...(examples ? { examples } : {}),
});

const findingIdSchema = described(
  nonEmptyStringSchema,
  "Stable logical finding id. Keep it unchanged across reviews and revisions.",
  ["nextjs-cache-boundary-confusion"],
);
const revisionSchema = described(
  { type: "integer", minimum: 1 } as const,
  "Finding revision. Use 1 for the first submission and increment only after a durable technical verdict requests a changed artifact.",
  [1],
);

const findingInputSchema = objectSchema(
  {
    findingId: findingIdSchema,
    revision: revisionSchema,
    supersedesEvaluationId: {
      anyOf: [nonEmptyStringSchema, { type: "null" }],
      description:
        "Use null for revision 1. For a later revision, use the exact evaluation id from the prior technical verdict. A reviewBlocked retry keeps the same revision and value.",
    },
    title: described(nonEmptyStringSchema, "Concise title from the finding document."),
    target: described(
      nonEmptyStringSchema,
      "Exact product, version or ref, and deployment topology covered by the evidence.",
      ["vercel/next.js 16.3.3, self-hosted Node.js deployment"],
    ),
    findingPath: described(
      nonEmptyStringSchema,
      "Workspace-relative path to the canonical finding document under findings/. Do not create a ZIP, hash manifest, report bundle, or alternate deliverables directory.",
      ["findings/nextjs-cache-boundary-confusion.md"],
    ),
    pocPath: {
      anyOf: [nonEmptyStringSchema, { type: "null" }],
      description:
        "Workspace-relative path to the working PoC file or directory under pocs/, or null only when the finding explains why no PoC artifact applies.",
      examples: ["pocs/nextjs-cache-boundary-confusion"],
    },
  },
  ["findingId", "revision", "supersedesEvaluationId", "title", "target", "findingPath", "pocPath"],
);

export const EREBUS_RESEARCH_DYNAMIC_TOOL = {
  type: "namespace",
  name: EREBUS_RESEARCH_NAMESPACE,
  description:
    "Local CVSS calculation and campaign-free handoff to Erebus's independent finding Judge. Ordinary research needs no Erebus lifecycle calls.",
  tools: [
    {
      type: "function",
      name: "calculate_cvss",
      description:
        "Validate and calculate an explicit CVSS v3.0, v3.1, or v4.0 vector locally in Erebus. This tool never infers metrics from finding prose. Use it only after the technical impact is established; CVSS classifies a finding but never decides its validity.",
      inputSchema: objectSchema(
        {
          vector: described(
            nonEmptyStringSchema,
            "Complete CVSS:3.0, CVSS:3.1, or CVSS:4.0 vector with every required base metric.",
            ["CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:L/VA:L/SC:N/SI:N/SA:N"],
          ),
        },
        ["vector"],
      ),
    },
    {
      type: "function",
      name: "get_status",
      description:
        "Read durable Judge submissions and verdicts for this task. Pass a findingId to narrow the result, or omit it to read the latest state of every submitted finding.",
      inputSchema: objectSchema(
        {
          findingId: described(nonEmptyStringSchema, "Optional logical finding id to inspect."),
        },
        [],
      ),
    },
    {
      type: "function",
      name: "submit_finding",
      description:
        "Submit revision 1 to the independent Judge using the existing findings/ document and pocs/ artifact in the task workspace. Submit only a realistic, externally reachable finding with exact evidence and negative controls; the Judge rejects lab-assisted, synthetic, debug-only, or hypothetical scenarios. Standalone tasks use their own workspace and do not need a linked Erebus project. If accepted=true, this must be the final tool call of the turn; Erebus delivers the durable verdict in a separate follow-up turn. If accepted=false, no Judge job exists: fix the stated input problem and retry the same revision.",
      inputSchema: findingInputSchema,
    },
    {
      type: "function",
      name: "revise_finding",
      description:
        "Submit the next artifact revision from the task workspace after revisionRequired, rejected, or invalidSubmission. Standalone tasks use their own workspace and do not need a linked Erebus project. Keep findingId stable, increment revision by one, and use the exact prior evaluation id. A reviewBlocked result is retried with the unchanged revision and unchanged artifacts instead. If accepted=true, end the turn and wait for the separate Judge follow-up.",
      inputSchema: findingInputSchema,
    },
  ],
} satisfies CodexSchema.V2ThreadStartParams__DynamicToolSpec;

export const EREBUS_RESEARCH_TOOL_NAMES = EREBUS_RESEARCH_DYNAMIC_TOOL.tools.map(
  (tool) => tool.name,
);

export function isErebusResearchToolCall(params: CodexSchema.DynamicToolCallParams): boolean {
  return (
    params.namespace === EREBUS_RESEARCH_NAMESPACE &&
    EREBUS_RESEARCH_TOOL_NAMES.includes(params.tool)
  );
}

export function toDynamicToolResponse(
  result: ResearchToolResult,
): CodexSchema.DynamicToolCallResponse {
  return toDynamicToolContent(result, result.accepted);
}

export function toDynamicToolContent(
  result: unknown,
  success = true,
): CodexSchema.DynamicToolCallResponse {
  return {
    success,
    contentItems: [{ type: "inputText", text: JSON.stringify(result) }],
  };
}
