import type * as CodexSchema from "effect-codex-app-server/schema";

export const EREBUS_OPERATIONS_NAMESPACE = "operations";

const objectSchema = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string>,
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const nonEmptyString = { type: "string", minLength: 1 } as const;

const evidenceSchema = {
  type: "array",
  maxItems: 100,
  items: { type: "string", maxLength: 2_000 },
  description:
    "Concrete evidence records for this stage: artifact paths, exact request/response files, URLs, Argos node references, or concise observations.",
} as const;

export const EREBUS_OPERATIONS_DYNAMIC_TOOL = {
  type: "namespace",
  name: EREBUS_OPERATIONS_NAMESPACE,
  description:
    "Operations Pipeline control. While an operation is active in this thread, the coordinator reads its stage contract from the persistent instructions and must end every running turn with operations.deliver or operations.report_status.",
  tools: [
    {
      type: "function",
      name: "status",
      description:
        "Read the active operation in this thread: objective, policy, current stage, stage states, and recorded deliveries. Use it when you need the full current state rather than the compact contract.",
      inputSchema: objectSchema({}, []),
    },
    {
      type: "function",
      name: "deliver",
      description:
        "Record the current stage's explicit goal delivery. Call it only when the stage goal is actually delivered, then end the turn. The operation advances to the next stage after the turn settles and the supervisor sees this delivery. A wrong or stale stageId is rejected.",
      inputSchema: objectSchema(
        {
          stageId: {
            ...nonEmptyString,
            maxLength: 120,
            description: "The active stage id from the operations contract.",
          },
          summary: {
            ...nonEmptyString,
            maxLength: 12_000,
            description:
              "What was delivered for this stage: outcome, exact scope, and anything the next stage must know.",
          },
          evidence: evidenceSchema,
        },
        ["stageId", "summary"],
      ),
    },
    {
      type: "function",
      name: "report_status",
      description:
        "End the current turn with an explicit non-delivery status. Use blocked when you need a user decision or an external precondition cannot be satisfied; use failed when the stage goal cannot be achieved as defined. Then end the turn.",
      inputSchema: objectSchema(
        {
          stageId: {
            ...nonEmptyString,
            maxLength: 120,
            description: "The active stage id from the operations contract.",
          },
          status: {
            type: "string",
            enum: ["blocked", "failed"],
            description: "Explicit terminal status for this turn.",
          },
          reason: {
            ...nonEmptyString,
            maxLength: 2_000,
            description: "Why the stage is blocked or failed.",
          },
        },
        ["stageId", "status", "reason"],
      ),
    },
  ],
} as const;

export const isErebusOperationsToolCall = (params: {
  readonly namespace?: string | null;
  readonly tool?: string | null;
}): boolean =>
  params.namespace === EREBUS_OPERATIONS_NAMESPACE &&
  (params.tool === "status" || params.tool === "deliver" || params.tool === "report_status");

export type ErebusOperationsToolCall = CodexSchema.DynamicToolCallParams & {
  readonly namespace: typeof EREBUS_OPERATIONS_NAMESPACE;
};
