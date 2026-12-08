import type * as CodexSchema from "effect-codex-app-server/schema";

export const EREBUS_THREADS_NAMESPACE = "threads";

const objectSchema = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string>,
) => ({ type: "object", properties, required, additionalProperties: false });

const nonEmptyString = { type: "string", minLength: 1 } as const;
const threadId = {
  ...nonEmptyString,
  description: "Exact Erebus task id returned by threads.list or threads.spawn.",
} as const;

export const EREBUS_THREADS_DYNAMIC_TOOL = {
  type: "namespace",
  name: EREBUS_THREADS_NAMESPACE,
  description:
    "Erebus co-agent coordination for bounded horizontal work. These are managed child threads visible in the Agents panel, not the provider's native subagents and not swarm explorers. Co-agent tasks cannot spawn more co-agent tasks.",
  tools: [
    {
      type: "function",
      name: "list",
      description:
        "List either this task's direct co-agents or its active coordination scope. Linked tasks use their Erebus project; standalone tasks expose only themselves and their direct co-agents. For direct children, each settled task includes its latest canonical handback.",
      inputSchema: objectSchema(
        {
          scope: {
            enum: ["children", "project"],
            description:
              "children lists managed co-agents; project lists active project peers for a linked task or only the standalone task and its direct children.",
          },
        },
        ["scope"],
      ),
    },
    {
      type: "function",
      name: "read",
      description:
        "Read a bounded recent transcript from an allowed task in the same coordination scope. Use this for coordination, not bulk context copying.",
      inputSchema: objectSchema(
        {
          threadId,
          messageLimit: {
            type: "integer",
            minimum: 1,
            maximum: 20,
            description: "Maximum recent user and assistant messages to return.",
          },
        },
        ["threadId"],
      ),
    },
    {
      type: "function",
      name: "spawn",
      description:
        "Create one direct Erebus co-agent task and start its bounded assignment. This is the user's \"co-agent\": a managed, visible child thread for an independent horizontal workstream. It is not the provider's native subagent (vertical-only) and not a swarm explorer (broad read-only recon). Use it for separate sinks or surfaces and for parallel work the user wants as a durable task. blank starts with only the assignment and coordination contract; fork also includes a bounded copy of recent completed parent context. The child inherits the parent's linked project when present, standalone state otherwise, plus workspace, interaction mode, and Erebus integrations. Its model and options use the configured co-agent default. Set `model` or `options` only when the user explicitly asked for a different model or reasoning effort. The configured maximum co-agents per parent is enforced by the server.",
      inputSchema: objectSchema(
        {
          mode: {
            enum: ["blank", "fork"],
            description: "Use fork only when the recent parent conversation is required.",
          },
          title: {
            ...nonEmptyString,
            maxLength: 120,
            description: "Short task title visible in the Erebus sidebar.",
          },
          task: {
            ...nonEmptyString,
            maxLength: 12_000,
            description:
              "Concrete bounded assignment, expected output, relevant constraints, and stop condition.",
          },
          model: {
            ...nonEmptyString,
            description:
              "Optional provider model slug for this child. Omit to use the configured co-agent default.",
          },
          options: {
            type: "object",
            additionalProperties: { type: ["string", "boolean"] },
            description:
              "Optional provider option values such as reasoningEffort, serviceTier, or cyberAccessProgram. Omit to use the configured defaults. Only set this when the user explicitly asked.",
          },
        },
        ["mode", "title", "task"],
      ),
    },
    {
      type: "function",
      name: "send",
      description:
        "Send an explicit follow-up or completed handback to another active task in the same coordination scope. A co-agent may send only to its parent; a linked principal may send to project peers or its children, while a standalone principal may send only to its children.",
      inputSchema: objectSchema(
        {
          threadId,
          message: {
            ...nonEmptyString,
            maxLength: 12_000,
            description: "Complete follow-up instruction or result message.",
          },
        },
        ["threadId", "message"],
      ),
    },
    {
      type: "function",
      name: "interrupt",
      description:
        "Interrupt a running direct co-agent task. This is a recovery control, not a routine way to redirect valid work.",
      inputSchema: objectSchema({ threadId }, ["threadId"]),
    },
    {
      type: "function",
      name: "wait",
      description:
        "Wait for one of the specified direct co-agent tasks to stop running. The wait is bounded and returns a fresh snapshot plus the latest completed assistant response as the canonical handback when available.",
      inputSchema: objectSchema(
        {
          threadIds: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            uniqueItems: true,
            items: threadId,
          },
          timeoutMs: {
            type: "integer",
            minimum: 0,
            maximum: 60_000,
            description:
              "Maximum event wait in milliseconds. Defaults to 30000 and cannot exceed 60000. Use 0 for an immediate snapshot.",
          },
        },
        ["threadIds"],
      ),
    },
    {
      type: "function",
      name: "release",
      description:
        "Permanently discard one completed direct co-agent after its final result has been read and collected. This frees one co-agent slot; only the coordination registry remains as an audit record. Running tasks must be interrupted and settled first.",
      inputSchema: objectSchema({ threadId }, ["threadId"]),
    },
  ],
} satisfies CodexSchema.V2ThreadStartParams__DynamicToolSpec;

const names = new Set(EREBUS_THREADS_DYNAMIC_TOOL.tools.map((tool) => tool.name));

export function isErebusThreadsToolCall(params: CodexSchema.DynamicToolCallParams): boolean {
  return params.namespace === EREBUS_THREADS_NAMESPACE && names.has(params.tool);
}
