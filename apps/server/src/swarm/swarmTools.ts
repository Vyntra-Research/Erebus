import type * as CodexSchema from "effect-codex-app-server/schema";

export const EREBUS_SWARM_NAMESPACE = "swarm";

const objectSchema = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string>,
) => ({ type: "object", properties, required, additionalProperties: false });

const nonEmptyString = { type: "string", minLength: 1 } as const;
const taskDescription = {
  ...nonEmptyString,
  maxLength: 12_000,
  description: "One bounded task for a swarm explorer.",
} as const;

const taskShape = objectSchema(
  {
    title: {
      ...nonEmptyString,
      maxLength: 160,
      description: "Short task title shown in the Agents panel and chat cards.",
    },
    description: taskDescription,
  },
  ["title", "description"],
);

const batchId = {
  ...nonEmptyString,
  description: "Swarm batch id returned by swarm.start or swarm.status.",
} as const;

const agentId = {
  ...nonEmptyString,
  description: "Swarm explorer child thread id returned by swarm.status.",
} as const;

export const EREBUS_SWARM_DYNAMIC_TOOL = {
  type: "namespace",
  name: EREBUS_SWARM_NAMESPACE,
  description:
    "Read-only explorer swarms for broad reconnaissance and hypothesis generation. Use for wide read-only coverage that should produce bounded observations, hypotheses, and candidate vectors for later specialized work. Swarm explorers are not Erebus co-agents and do not replace the provider's native subagents.",
  tools: [
    {
      type: "function",
      name: "start",
      description:
        'Launch a batch of read-only swarm explorers for broad reconnaissance and analysis. This is the user\'s "swarm": many bounded read-only observers producing compact signals, hypotheses, and candidate vectors for later specialized investment. It is not a general parallel-execution pool and not a co-agent batch; keep writes, synthesis, validation, and Judge handoff with the principal. Explorers can read the batch workspace, fetch/search public web, and use Argos read tools; they cannot run shell commands, write, install, drive the browser, or change capture state. The default batch size is 10. Tasks are claimed atomically by idle explorers, and surplus tasks stay pending until an explorer delivers and becomes idle.',
      inputSchema: objectSchema(
        {
          instruction: {
            ...nonEmptyString,
            maxLength: 20_000,
            description:
              "General goal, evidence rules, target boundaries, expected output, and stop conditions shared by every explorer in the batch.",
          },
          tasks: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            items: taskShape,
            description:
              "Individual tasks. Each explorer receives one task plus the general instruction.",
          },
          size: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description:
              "Number of explorers to launch. Omit to use the configured swarm default (10).",
          },
          workspace: {
            type: "string",
            minLength: 1,
            maxLength: 4096,
            description:
              "Optional absolute directory the explorers may read, used as their read-only workspace. Defaults to the parent workspace. Use it when the source lives outside a standalone thread's managed workspace; explorers still cannot write there. It also re-roots their workspace-bound web runtime, so omit it when the parent's capture evidence or Argos graph is central.",
          },
        },
        ["instruction", "tasks"],
      ),
    },
    {
      type: "function",
      name: "status",
      description:
        "List swarm batches and their explorers with running, idle, delivered, blocked, crashed, or released state, plus pending delivery counts. Call this to see which batches need collection or recovery.",
      inputSchema: objectSchema(
        {
          batchId: {
            ...batchId,
            description: "Optional batch id. Omit to list every swarm batch in this task.",
          },
        },
        [],
      ),
    },
    {
      type: "function",
      name: "collect",
      description:
        "Retrieve delivered swarm results and mark them collected. The completion signal itself is intentionally small; this is where the full evidence enters the coordinator context. Pass batchId to collect every delivered result in that batch, or agentId for one explorer.",
      inputSchema: objectSchema(
        {
          batchId: {
            ...batchId,
            description: "Collect every uncollected delivery in this batch.",
          },
          agentId: {
            ...agentId,
            description: "Collect one explorer's delivered result.",
          },
        },
        [],
      ),
    },
    {
      type: "function",
      name: "addTasks",
      description:
        "Append tasks to an active batch. Pending tasks are distributed immediately to idle explorers, and the rest remain queued for the next delivery.",
      inputSchema: objectSchema(
        {
          batchId,
          tasks: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            items: taskShape,
          },
        },
        ["batchId", "tasks"],
      ),
    },
    {
      type: "function",
      name: "addAgents",
      description:
        "Add explorers to an active batch when the batch has room and there is pending work. New explorers join the same general instruction.",
      inputSchema: objectSchema(
        {
          batchId,
          count: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description: "Number of explorers to add, bounded by the configured maximum.",
          },
        },
        ["batchId", "count"],
      ),
    },
    {
      type: "function",
      name: "revise",
      description:
        "Replace the batch's general instruction and send it as a steer to every active explorer. New tasks use the revised instruction. Individual task text is not rewritten.",
      inputSchema: objectSchema(
        {
          batchId,
          instruction: {
            ...nonEmptyString,
            maxLength: 20_000,
            description: "Complete replacement general instruction for the batch.",
          },
        },
        ["batchId", "instruction"],
      ),
    },
    {
      type: "function",
      name: "interrupt",
      description:
        "Interrupt one running swarm explorer. The task stays assigned and the coordinator can resume it or release and requeue it.",
      inputSchema: objectSchema({ agentId }, ["agentId"]),
    },
    {
      type: "function",
      name: "resume",
      description:
        "Resume a crashed or interrupted swarm explorer on its assigned task. Use after a restart or provider failure; a second failure can be released and requeued.",
      inputSchema: objectSchema({ agentId }, ["agentId"]),
    },
    {
      type: "function",
      name: "relaunch",
      description:
        "Return an assigned, interrupted, failed, or blocked task to the queue and distribute it to an idle explorer. Use after releasing a repeatedly failing explorer.",
      inputSchema: objectSchema(
        {
          taskId: {
            ...nonEmptyString,
            description: "Swarm task id from swarm.status.",
          },
        },
        ["taskId"],
      ),
    },
    {
      type: "function",
      name: "release",
      description:
        "Permanently discard one idle or crashed explorer and its thread history. If the explorer has an uncollected delivery, the call returns a confirmation warning; repeat with discardResult=true to release without collecting it.",
      inputSchema: objectSchema(
        {
          agentId,
          discardResult: {
            type: "boolean",
            description:
              "Confirm discarding an uncollected delivery. Required only when the explorer has an uncollected result.",
          },
        },
        ["agentId"],
      ),
    },
    {
      type: "function",
      name: "releaseIdle",
      description:
        "Release every idle, blocked, crashed, or delivered explorer in a batch that has no uncollected result. Explorers with pending deliveries are returned as needing confirmation; collect them or release them individually with discardResult=true.",
      inputSchema: objectSchema({ batchId }, ["batchId"]),
    },
    {
      type: "function",
      name: "close",
      description:
        "Close an active batch permanently. Explorer threads are deleted, unfinished tasks are marked interrupted, and no further work is assigned. Interrupt running explorers first. Uncollected deliveries require collect or discardResults=true.",
      inputSchema: objectSchema(
        {
          batchId,
          discardResults: {
            type: "boolean",
            description:
              "Discard delivered results that have not been collected. Required only when such results exist.",
          },
        },
        ["batchId"],
      ),
    },
    {
      type: "function",
      name: "deliver",
      description:
        "Swarm explorer only. Deliver the result of the assigned task before ending the turn. The coordinator receives a compact signal and collects the full result later.",
      inputSchema: objectSchema(
        {
          status: {
            enum: ["completed", "failed", "blocked"],
            description: "Outcome of the assigned task.",
          },
          summary: {
            ...nonEmptyString,
            maxLength: 12_000,
            description:
              "Complete bounded result: findings, exact evidence, killed paths, unresolved questions, and artifact paths.",
          },
          evidence: {
            type: "string",
            maxLength: 20_000,
            description:
              "Exact requests, paths, line references, or observations supporting the result.",
          },
          artifacts: {
            type: "array",
            maxItems: 100,
            items: nonEmptyString,
            description: "Task-owned workspace or evidence paths produced by this explorer.",
          },
        },
        ["status", "summary"],
      ),
    },
  ],
} satisfies CodexSchema.V2ThreadStartParams__DynamicToolSpec;

const names = new Set(EREBUS_SWARM_DYNAMIC_TOOL.tools.map((tool) => tool.name));

export function isErebusSwarmToolCall(params: CodexSchema.DynamicToolCallParams): boolean {
  return params.namespace === EREBUS_SWARM_NAMESPACE && names.has(params.tool);
}
