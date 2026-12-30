import * as NodeAssert from "node:assert/strict";

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe } from "vite-plus/test";
import { DEFAULT_MODEL, ThreadId, TurnId } from "@t3tools/contracts";
import * as CodexErrors from "effect-codex-app-server/errors";
import * as CodexRpc from "effect-codex-app-server/rpc";
import * as EffectCodexSchema from "effect-codex-app-server/schema";

import {
  buildCodexDeveloperInstructions,
  codexDefaultModeDeveloperInstructions,
  codexPlanModeDeveloperInstructions,
} from "../CodexDeveloperInstructions.ts";
import { codexSessionAppServerArgs } from "./codexLaunchArgs.ts";
import {
  automaticCodexMcpElicitationResponse,
  automaticCodexCommandApproval,
  buildLegacyCodexThreadForkParams,
  buildTurnSteerParams,
  buildTurnStartParams,
  describeMcpElicitation,
  handleDynamicToolCallForProviderThread,
  hasConfiguredMcpServer,
  makeMemoryConsolidationNotificationFilter,
  openCodexThread,
  shouldMigrateLegacyCodexThreadProvider,
  syncCodexThreadDaybreakPreference,
  toMcpElicitationResponse,
  validateCodexHistoryFreeResumeVersion,
} from "./CodexSessionRuntime.ts";
const isCodexAppServerRequestError = Schema.is(CodexErrors.CodexAppServerRequestError);

const dynamicToolParams = {
  namespace: "research",
  tool: "get_status",
  callId: "call-1",
  threadId: "provider-thread-1",
  turnId: "turn-1",
  arguments: { campaignId: "smoke-test" },
} as const;

it.effect("dispatches a dynamic tool call from the active provider thread", () =>
  Effect.gen(function* () {
    let calls = 0;
    const response = yield* handleDynamicToolCallForProviderThread({
      providerThreadId: "provider-thread-1",
      params: dynamicToolParams,
      handle: () => {
        calls += 1;
        return Effect.succeed({ success: true, contentItems: [] });
      },
    });

    NodeAssert.equal(calls, 1);
    NodeAssert.equal(response.success, true);
  }),
);

it.effect("rejects a dynamic tool call from another provider thread", () =>
  Effect.gen(function* () {
    let calls = 0;
    const response = yield* handleDynamicToolCallForProviderThread({
      providerThreadId: "provider-thread-2",
      params: dynamicToolParams,
      handle: () => {
        calls += 1;
        return Effect.succeed({ success: true, contentItems: [] });
      },
    });

    NodeAssert.equal(calls, 0);
    NodeAssert.equal(response.success, false);
  }),
);

it("builds native steering for the exact expected turn", () => {
  NodeAssert.deepStrictEqual(
    buildTurnSteerParams("provider-thread-1", TurnId.make("turn-1"), "Return to the contract."),
    {
      threadId: "provider-thread-1",
      expectedTurnId: "turn-1",
      input: [{ type: "text", text: "Return to the contract." }],
    },
  );
});

it("attaches a client id to transient Erebus context steering", () => {
  NodeAssert.deepStrictEqual(
    buildTurnSteerParams(
      "provider-thread-1",
      TurnId.make("turn-1"),
      "Historical marker",
      "erebus-context:message-1",
    ),
    {
      threadId: "provider-thread-1",
      expectedTurnId: "turn-1",
      clientUserMessageId: "erebus-context:message-1",
      input: [{ type: "text", text: "Historical marker" }],
    },
  );
});

describe("CodexSessionRuntimeIdentifierGenerationError", () => {
  it("retains identifier purpose and the random source failure", () => {
    const cause = new Error("random source unavailable");
    const error = new CodexErrors.CodexAppServerIdentifierGenerationError({
      purpose: "provider-event",
      cause,
    });

    NodeAssert.equal(error.purpose, "provider-event");
    NodeAssert.strictEqual(error.cause, cause);
    NodeAssert.equal(
      error.message,
      "Failed to generate Codex App Server identifier for provider-event.",
    );
  });
});

function makeThreadOpenResponse(
  threadId: string,
): CodexRpc.ClientRequestResponsesByMethod["thread/start"] {
  return {
    cwd: "/tmp/project",
    model: "gpt-5.3-codex",
    modelProvider: "openai",
    approvalPolicy: "never",
    approvalsReviewer: "user",
    sandbox: { type: "danger-full-access" },
    thread: {
      id: threadId,
      createdAt: "2026-04-18T00:00:00.000Z",
      source: { session: "cli" },
      turns: [],
      status: {
        state: "idle",
        activeFlags: [],
      },
    },
  } as unknown as CodexRpc.ClientRequestResponsesByMethod["thread/start"];
}

describe("buildTurnStartParams", () => {
  it("automatically accepts only guard-approved full-access command reviews", () => {
    NodeAssert.deepStrictEqual(
      automaticCodexCommandApproval({
        command: "Get-Content -LiteralPath package.json",
        cwd: "C:\\repo",
        workspaceRoot: "C:\\repo",
        runtimeMode: "full-access",
        reason: undefined,
      }).decision,
      "accept",
    );
    NodeAssert.deepStrictEqual(
      automaticCodexCommandApproval({
        command: "rg --files C:\\Users\\researcher",
        cwd: "C:\\repo",
        workspaceRoot: "C:\\repo",
        runtimeMode: "full-access",
        reason: undefined,
      }).decision,
      "decline",
    );
    NodeAssert.equal(
      automaticCodexCommandApproval({
        command: "Get-Content -LiteralPath package.json",
        cwd: "C:\\repo",
        workspaceRoot: "C:\\repo",
        runtimeMode: "approval-required",
        reason: undefined,
      }).decision,
      null,
    );
  });

  it.effect("routes full-access command reviews through the automatic handler", () =>
    Effect.gen(function* () {
      const params = yield* buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        prompt: "Run a safe command",
      });

      NodeAssert.equal(params.approvalPolicy, "on-request");
      NodeAssert.equal(params.approvalsReviewer, "user");
      NodeAssert.deepStrictEqual(params.sandboxPolicy, { type: "dangerFullAccess" });
    }),
  );

  it.effect("preserves the client id for a live user steer", () =>
    Effect.gen(function* () {
      const params = yield* buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        clientUserMessageId: "message-1",
        prompt: "Keep working",
      });

      NodeAssert.equal(params.clientUserMessageId, "message-1");
    }),
  );

  it.effect("sends the Daybreak choice with the selected model on the turn", () =>
    Effect.gen(function* () {
      const params = yield* buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        model: "gpt-6-sol",
        cyberAccessProgram: "daybreakBlue",
      });

      NodeAssert.equal(params.model, "gpt-6-sol");
      NodeAssert.equal(params.cyberAccessProgram, "daybreakBlue");
    }),
  );

  it("keeps invalid turn values only in the schema cause", () => {
    const secret = "codex-turn-input-secret-sentinel";
    const error = Effect.runSync(
      buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        attachments: [
          {
            type: "image",
            url: { secret } as unknown as string,
          },
        ],
      }).pipe(Effect.flip),
    );
    const { cause, ...directDiagnostics } = error;

    NodeAssert.equal(error.operation, "decode-request-payload");
    NodeAssert.equal(error.method, "turn/start");
    NodeAssert.ok((error.issueCount ?? 0) > 0);
    NodeAssert.ok(error.issueKinds?.includes("Pointer"));
    NodeAssert.ok((error.maximumPathDepth ?? 0) > 0);
    NodeAssert.ok(Schema.isSchemaError(cause));
    NodeAssert.doesNotMatch(error.message, new RegExp(secret));
    NodeAssert.doesNotMatch(JSON.stringify(directDiagnostics), new RegExp(secret));
  });

  it("includes plan collaboration mode when requested", () => {
    const params = Effect.runSync(
      buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        prompt: "Make a plan",
        model: "gpt-5.3-codex",
        effort: "medium",
        interactionMode: "plan",
      }),
    );

    NodeAssert.deepStrictEqual(params, {
      threadId: "provider-thread-1",
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      sandboxPolicy: {
        type: "dangerFullAccess",
      },
      input: [
        {
          type: "text",
          text: "Make a plan",
        },
      ],
      model: "gpt-5.3-codex",
      effort: "medium",
      collaborationMode: {
        mode: "plan",
        settings: {
          model: "gpt-5.3-codex",
          reasoning_effort: "medium",
          developer_instructions: buildCodexDeveloperInstructions("plan", {
            model: "gpt-5.3-codex",
            reasoningEffort: "medium",
          }),
        },
      },
    });
  });

  it("includes default collaboration mode and image attachments", () => {
    const params = Effect.runSync(
      buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "auto-accept-edits",
        prompt: "Implement it",
        model: "gpt-5.3-codex",
        interactionMode: "default",
        attachments: [
          {
            type: "image",
            url: "data:image/png;base64,abc",
          },
        ],
      }),
    );

    NodeAssert.deepStrictEqual(params, {
      threadId: "provider-thread-1",
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      sandboxPolicy: {
        type: "workspaceWrite",
      },
      input: [
        {
          type: "text",
          text: "Implement it",
        },
        {
          type: "image",
          url: "data:image/png;base64,abc",
        },
      ],
      model: "gpt-5.3-codex",
      collaborationMode: {
        mode: "default",
        settings: {
          model: "gpt-5.3-codex",
          reasoning_effort: "medium",
          developer_instructions: buildCodexDeveloperInstructions("default", {
            model: "gpt-5.3-codex",
            reasoningEffort: "medium",
          }),
        },
      },
    });
  });

  it("reports the same fallback model and effort in settings and instructions", () => {
    const params = Effect.runSync(
      buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        prompt: "Go",
        interactionMode: "default",
      }),
    );

    const settings = params.collaborationMode?.settings;
    NodeAssert.equal(settings?.model, DEFAULT_MODEL);
    NodeAssert.equal(settings?.reasoning_effort, "medium");
    NodeAssert.ok(settings?.developer_instructions?.includes(`as ${DEFAULT_MODEL} with medium`));
    NodeAssert.ok(settings?.developer_instructions?.includes("Never run 'rg'"));
    NodeAssert.ok(settings?.developer_instructions?.includes("every native provider subagent"));
  });

  it.effect("routes approvals to the auto reviewer in auto mode", () =>
    Effect.gen(function* () {
      const params = yield* buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "auto",
        prompt: "Ship it",
      });

      NodeAssert.deepStrictEqual(params, {
        threadId: "provider-thread-1",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandboxPolicy: {
          type: "workspaceWrite",
        },
        input: [
          {
            type: "text",
            text: "Ship it",
          },
        ],
      });
    }),
  );

  it("omits collaboration mode when interaction mode is absent", () => {
    const params = Effect.runSync(
      buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "approval-required",
        prompt: "Review",
      }),
    );

    NodeAssert.deepStrictEqual(params, {
      threadId: "provider-thread-1",
      approvalPolicy: "untrusted",
      approvalsReviewer: "user",
      sandboxPolicy: {
        type: "readOnly",
      },
      input: [
        {
          type: "text",
          text: "Review",
        },
      ],
    });
  });

  it.effect("injects web tool guidance when the scoped toolkit is available", () =>
    Effect.gen(function* () {
      const params = yield* buildTurnStartParams({
        threadId: "provider-thread-web",
        runtimeMode: "full-access",
        prompt: "Inspect the capture",
        webToolsAvailable: true,
      });

      NodeAssert.equal(params.collaborationMode?.mode, "default");
      NodeAssert.ok(
        params.collaborationMode?.settings.developer_instructions?.includes(
          "## Erebus web testing",
        ),
      );
    }),
  );

  it.effect("injects refreshed Erebus instructions even when interaction mode is absent", () =>
    Effect.gen(function* () {
      const params = yield* buildTurnStartParams({
        threadId: "provider-thread-1",
        runtimeMode: "full-access",
        prompt: "Continue",
        additionalDeveloperInstructions: "<erebus_campaign_state>active</erebus_campaign_state>",
      });

      NodeAssert.equal(params.collaborationMode?.mode, "default");
      NodeAssert.ok(
        params.collaborationMode?.settings.developer_instructions?.includes(
          "<erebus_campaign_state>active</erebus_campaign_state>",
        ),
      );
    }),
  );
});

describe("Codex MCP elicitation approvals", () => {
  const request = {
    mode: "form",
    message: "Allow ChatGPT to use Safari?",
    serverName: "computer-use",
    threadId: "provider-thread-1",
    turnId: "turn-1",
    _meta: {
      app_name: "Safari",
      persist: ["session", "always"],
    },
    requestedSchema: {
      type: "object",
      properties: {
        approval: {
          type: "string",
          oneOf: [
            { const: "once", title: "Allow once" },
            { const: "session", title: "Allow for this session" },
            { const: "always", title: "Always allow Safari" },
          ],
        },
      },
      required: ["approval"],
    },
  } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

  const toolApprovalRequest = {
    ...request,
    serverName: "browser-tools",
    message: "Allow browser tools to read the current page?",
    _meta: {
      codex_approval_kind: "mcp_tool_call",
      persist: ["session", "always"],
    },
  } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

  it("auto-approves MCP tool calls only in full-access mode", () => {
    NodeAssert.deepStrictEqual(
      automaticCodexMcpElicitationResponse({
        runtimeMode: "full-access",
        payload: toolApprovalRequest,
      }),
      {
        action: "accept",
        content: { approval: "once" },
      },
    );
    NodeAssert.equal(
      automaticCodexMcpElicitationResponse({
        runtimeMode: "auto",
        payload: toolApprovalRequest,
      }),
      null,
    );
  });

  it("keeps ordinary MCP forms interactive in full-access mode", () => {
    NodeAssert.equal(
      automaticCodexMcpElicitationResponse({ runtimeMode: "full-access", payload: request }),
      null,
    );
  });

  it("preserves the app name and advertised persistence choices", () => {
    NodeAssert.deepStrictEqual(describeMcpElicitation(request), {
      appName: "Safari",
      options: [
        { decision: "cancel", label: "Cancel" },
        { decision: "decline", label: "Decline" },
        { decision: "acceptForSession", label: "Allow for this session" },
        { decision: "acceptAlways", label: "Always allow Safari" },
        { decision: "accept", label: "Approve" },
      ],
    });
  });

  it("extracts the app name from a Computer Use request without metadata", () => {
    const { _meta, ...requestWithoutMetadata } = request;

    NodeAssert.equal(describeMcpElicitation(requestWithoutMetadata).appName, "Safari");
  });

  it("returns the accepted form option to Codex", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "accept"), {
      action: "accept",
      content: { approval: "once" },
    });
  });

  it("returns session-scoped approval in the MCP response", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "acceptForSession"), {
      action: "accept",
      _meta: { persist: "session" },
      content: { approval: "session" },
    });
  });

  it("returns persistent approval in the MCP response", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "acceptAlways"), {
      action: "accept",
      _meta: { persist: "always" },
      content: { approval: "always" },
    });
  });

  it("returns rejection without form content", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "decline"), {
      action: "decline",
    });
  });

  it("returns cancellation without form content", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "cancel"), {
      action: "cancel",
    });
  });

  it("supports boolean permanent-approval fields", () => {
    const booleanRequest = {
      ...request,
      _meta: { app_name: "Safari" },
      requestedSchema: {
        type: "object",
        properties: {
          always: { type: "boolean", title: "Always allow Safari" },
        },
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.ok(
      describeMcpElicitation(booleanRequest).options.some(
        (option) => option.decision === "acceptAlways",
      ),
    );
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(booleanRequest, "acceptAlways"), {
      action: "accept",
      _meta: { persist: "always" },
      content: { always: true },
    });
  });

  it("preserves valid nullable MCP form fields and persistence choices", () => {
    const nullableRequest = {
      ...request,
      _meta: {
        app_name: null,
        appName: "Safari",
        connector_name: null,
        persist: null,
        target: null,
        tool_params: null,
      },
      requestedSchema: {
        type: "object",
        properties: {
          approval: {
            type: "string",
            title: null,
            description: null,
            default: null,
            enum: ["once", "always"],
            enumNames: null,
          },
        },
        required: ["approval"],
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.equal(describeMcpElicitation(nullableRequest).appName, "Safari");
    NodeAssert.ok(
      describeMcpElicitation(nullableRequest).options.some(
        (option) => option.decision === "acceptAlways",
      ),
    );
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(nullableRequest, "acceptAlways"), {
      action: "accept",
      _meta: { persist: "always" },
      content: { approval: "always" },
    });
  });

  it("declines required form fields that an approval prompt cannot collect", () => {
    const inputRequest = {
      ...request,
      requestedSchema: {
        type: "object",
        properties: {
          email: { type: "string", format: "email" },
        },
        required: ["email"],
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.deepStrictEqual(toMcpElicitationResponse(inputRequest, "accept"), {
      action: "decline",
    });
  });

  it("does not approve URL elicitations without opening their requested URL", () => {
    const urlRequest = {
      mode: "url",
      message: "Finish signing in to continue.",
      serverName: "computer-use",
      threadId: "provider-thread-1",
      turnId: "turn-1",
      elicitationId: "sign-in-1",
      url: "https://example.com/authorize",
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.deepStrictEqual(toMcpElicitationResponse(urlRequest, "accept"), {
      action: "decline",
    });
  });

  it("omits persistence choices that cannot satisfy required form fields", () => {
    const onceOnlyRequest = {
      ...request,
      _meta: { app_name: "Safari", persist: ["session", "always"] },
      requestedSchema: {
        type: "object",
        properties: {
          approval: {
            type: "string",
            enum: ["once"],
          },
        },
        required: ["approval"],
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.deepStrictEqual(describeMcpElicitation(onceOnlyRequest).options, [
      { decision: "cancel", label: "Cancel" },
      { decision: "decline", label: "Decline" },
      { decision: "accept", label: "Approve" },
    ]);
  });
});

describe("buildCodexDeveloperInstructions", () => {
  it("appends runtime info after the mode instructions", () => {
    const instructions = buildCodexDeveloperInstructions("default", {
      model: "gpt-5.3-codex",
      reasoningEffort: "high",
    });

    NodeAssert.ok(instructions.startsWith(codexDefaultModeDeveloperInstructions(true)));
    NodeAssert.match(instructions, /Erebus/);
    NodeAssert.match(instructions, /Codex harness/);
    NodeAssert.match(instructions, /Erebus live steering and co-agent context/);
    NodeAssert.match(instructions, /codex_internal_context source="erebus"/);
    NodeAssert.match(instructions, /omits the original delivery from the replacement history/);
    NodeAssert.match(instructions, /as gpt-5\.3-codex with high reasoning effort/);
  });

  it("includes runtime info alongside plan mode instructions", () => {
    const instructions = buildCodexDeveloperInstructions("plan", {
      model: "gpt-5.3-codex",
      reasoningEffort: "medium",
    });

    NodeAssert.ok(instructions.startsWith(codexPlanModeDeveloperInstructions(true)));
    NodeAssert.match(instructions, /as gpt-5\.3-codex with medium reasoning effort/);
  });

  it("varies with the model and effort of each turn", () => {
    const first = buildCodexDeveloperInstructions("default", {
      model: "gpt-5.3-codex",
      reasoningEffort: "medium",
    });
    const second = buildCodexDeveloperInstructions("default", {
      model: "gpt-5.4",
      reasoningEffort: "high",
    });

    NodeAssert.notEqual(first, second);
  });

  it("flattens multiline metadata into single-line runtime info", () => {
    const instructions = buildCodexDeveloperInstructions("default", {
      model: "gpt\n5.3\ncodex",
      reasoningEffort: " high\neffort ",
    });

    NodeAssert.match(instructions, /as gpt 5\.3 codex with high effort reasoning effort/);
    NodeAssert.doesNotMatch(instructions, /<runtime_info>[^<]*\n/);
  });
});

describe("T3 browser developer instructions", () => {
  it("prefers the product-native preview tools in both collaboration modes", () => {
    for (const instructions of [
      codexDefaultModeDeveloperInstructions(true),
      codexPlanModeDeveloperInstructions(true),
    ]) {
      NodeAssert.match(instructions, /t3-code/);
      NodeAssert.match(instructions, /preview_status/);
      NodeAssert.match(instructions, /preview_open/);
      NodeAssert.match(instructions, /Do not switch to global browser skills/);
    }
  });

  it("omits the browser block entirely when the preview tools are not attached", () => {
    for (const instructions of [
      codexDefaultModeDeveloperInstructions(false),
      codexPlanModeDeveloperInstructions(false),
    ]) {
      NodeAssert.doesNotMatch(instructions, /preview_status/);
      NodeAssert.doesNotMatch(instructions, /preview_open/);
      NodeAssert.doesNotMatch(instructions, /Erebus collaborative browser/);
      // Steering away from other browser automation must go with the tools;
      // keeping it would leave the model talked out of its only option.
      NodeAssert.doesNotMatch(instructions, /Do not switch to global browser skills/);
      // The rest of the collaboration mode is untouched.
      NodeAssert.match(instructions, /<collaboration_mode>/);
      NodeAssert.match(instructions, /<\/collaboration_mode>/);
    }
  });

  it("tracks the turn's MCP configuration rather than defaulting to on", () => {
    const runtime = { model: "gpt-5.3-codex", reasoningEffort: "high" };
    NodeAssert.match(buildCodexDeveloperInstructions("default", runtime, true), /preview_open/);
    NodeAssert.doesNotMatch(
      buildCodexDeveloperInstructions("default", runtime, false),
      /preview_open/,
    );
  });
});

describe("hasConfiguredMcpServer", () => {
  it("detects inline Codex MCP configuration arguments", () => {
    NodeAssert.equal(hasConfiguredMcpServer(undefined), false);
    NodeAssert.equal(hasConfiguredMcpServer(["--model", "gpt-5.4"]), false);
    NodeAssert.equal(
      hasConfiguredMcpServer(["-c", 'mcp_servers.t3-code.url="http://127.0.0.1/mcp"']),
      true,
    );
  });
});

function makeThreadStartedNotification(
  threadId: string,
  source: EffectCodexSchema.V2ThreadStartedNotification["thread"]["source"],
  threadSource?: string,
) {
  return {
    method: "thread/started" as const,
    params: {
      thread: {
        cliVersion: "0.0.0",
        createdAt: 0,
        cwd: "/tmp/project",
        ephemeral: true,
        id: threadId,
        modelProvider: "openai",
        preview: "",
        sessionId: threadId,
        source,
        status: { type: "idle" as const },
        ...(threadSource ? { threadSource } : {}),
        turns: [],
        updatedAt: 0,
      },
    },
  };
}

describe("makeMemoryConsolidationNotificationFilter", () => {
  it("suppresses memory consolidation without hiding other Codex subagents", () => {
    const shouldSuppress = makeMemoryConsolidationNotificationFilter();

    NodeAssert.equal(
      shouldSuppress(
        makeThreadStartedNotification("memory-thread", "unknown", "memory_consolidation"),
      ),
      true,
    );
    NodeAssert.equal(
      shouldSuppress({
        method: "item/agentMessage/delta",
        params: {
          delta: "internal memory update",
          itemId: "memory-message",
          threadId: "memory-thread",
          turnId: "memory-turn",
        },
      }),
      true,
    );
    NodeAssert.equal(
      shouldSuppress({
        method: "serverRequest/resolved",
        params: {
          requestId: "memory-approval",
          threadId: "memory-thread",
        },
      }),
      false,
    );
    NodeAssert.equal(
      shouldSuppress({
        method: "warning",
        params: {
          message: "internal warning",
          threadId: "memory-thread",
        },
      }),
      true,
    );
    NodeAssert.equal(
      shouldSuppress({
        method: "item/agentMessage/delta",
        params: {
          delta: "normal reply",
          itemId: "root-message",
          threadId: "root-thread",
          turnId: "root-turn",
        },
      }),
      false,
    );

    NodeAssert.equal(
      shouldSuppress(
        makeThreadStartedNotification("legacy-memory-thread", {
          subAgent: "memory_consolidation",
        }),
      ),
      true,
    );

    for (const source of [
      { subAgent: "review" as const },
      { subAgent: "compact" as const },
      {
        subAgent: {
          thread_spawn: {
            depth: 1,
            parent_thread_id: "root-thread",
          },
        },
      },
    ]) {
      NodeAssert.equal(
        shouldSuppress(makeThreadStartedNotification("visible-subagent", source)),
        false,
      );
    }
  });

  it("forgets memory consolidation threads after they close", () => {
    const shouldSuppress = makeMemoryConsolidationNotificationFilter();
    shouldSuppress(
      makeThreadStartedNotification("memory-thread", "unknown", "memory_consolidation"),
    );

    NodeAssert.equal(
      shouldSuppress({
        method: "thread/closed",
        params: { threadId: "memory-thread" },
      }),
      true,
    );
    NodeAssert.equal(
      shouldSuppress({
        method: "item/agentMessage/delta",
        params: {
          delta: "later message",
          itemId: "later-message",
          threadId: "memory-thread",
          turnId: "later-turn",
        },
      }),
      false,
    );
  });
});

describe("codexSessionAppServerArgs", () => {
  it("keeps the app-server subcommand when explicit args are provided", () => {
    NodeAssert.deepStrictEqual(codexSessionAppServerArgs(["-c", "model=gpt-5"], undefined), [
      "app-server",
      "-c",
      "model=gpt-5",
    ]);
  });

  it("keeps launch args when explicit app-server args are provided", () => {
    NodeAssert.deepStrictEqual(
      codexSessionAppServerArgs(
        ["-c", "mcp_servers.t3-code.url=http://127.0.0.1/mcp"],
        "--strict-config --enable foo",
      ),
      [
        "app-server",
        "--strict-config",
        "--enable",
        "foo",
        "-c",
        "mcp_servers.t3-code.url=http://127.0.0.1/mcp",
      ],
    );
  });
});

describe("openCodexThread", () => {
  it("requires a Codex version that supports history-free resume", () => {
    NodeAssert.equal(validateCodexHistoryFreeResumeVersion("t3code_desktop/0.125.0"), null);
    NodeAssert.equal(validateCodexHistoryFreeResumeVersion("t3code_desktop/0.163.0"), null);
    NodeAssert.equal(
      validateCodexHistoryFreeResumeVersion(
        "Codex Desktop/0.150.0-alpha.12.2 (Windows 10.0.26200; x86_64)",
      ),
      null,
    );

    const oldVersion = validateCodexHistoryFreeResumeVersion("t3code_desktop/0.124.0");
    NodeAssert.ok(oldVersion);
    NodeAssert.match(oldVersion.message, /requires Codex 0\.125\.0 or newer/);

    const oldPrerelease = validateCodexHistoryFreeResumeVersion(
      "Codex Desktop/0.124.0-alpha.1 (Windows 10.0.26200; x86_64)",
    );
    NodeAssert.ok(oldPrerelease);
    NodeAssert.match(oldPrerelease.message, /version 0\.124\.0-alpha\.1/);

    const unknownVersion = validateCodexHistoryFreeResumeVersion("custom-codex");
    NodeAssert.ok(unknownVersion);
    NodeAssert.match(unknownVersion.message, /unknown version/);
  });

  it.effect("resumes without requesting historical turns", () =>
    Effect.gen(function* () {
      let resumePayload: CodexRpc.ClientRequestParamsByMethod["thread/resume"] | undefined;
      const client = {
        request: <M extends "thread/start" | "thread/resume">(
          method: M,
          payload: CodexRpc.ClientRequestParamsByMethod[M],
        ) => {
          if (method === "thread/resume") {
            resumePayload = payload as CodexRpc.ClientRequestParamsByMethod["thread/resume"];
          }
          return Effect.succeed(
            makeThreadOpenResponse("resumed-thread") as CodexRpc.ClientRequestResponsesByMethod[M],
          );
        },
      };

      yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-1"),
        runtimeMode: "full-access",
        cwd: "/tmp/project",
        requestedModel: "gpt-5.3-codex",
        serviceTier: undefined,
        resumeThreadId: "provider-thread-1",
        developerInstructions: "persona:capri",
      });

      NodeAssert.equal(resumePayload?.threadId, "provider-thread-1");
      NodeAssert.equal(resumePayload?.excludeTurns, true);
      NodeAssert.equal(resumePayload?.developerInstructions, "persona:capri");
    }),
  );

  it.effect("sets Daybreak on fresh threads and keeps it out of thread/resume", () =>
    Effect.gen(function* () {
      let startPayload: CodexRpc.ClientRequestParamsByMethod["thread/start"] | undefined;
      let resumePayload: CodexRpc.ClientRequestParamsByMethod["thread/resume"] | undefined;
      const client = {
        request: <M extends "thread/start" | "thread/resume">(
          method: M,
          payload: CodexRpc.ClientRequestParamsByMethod[M],
        ) => {
          if (method === "thread/start") {
            startPayload = payload as CodexRpc.ClientRequestParamsByMethod["thread/start"];
          } else {
            resumePayload = payload as CodexRpc.ClientRequestParamsByMethod["thread/resume"];
          }
          return Effect.succeed(
            makeThreadOpenResponse(
              "thread-with-daybreak",
            ) as CodexRpc.ClientRequestResponsesByMethod[M],
          );
        },
      };

      yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-daybreak-fresh"),
        runtimeMode: "full-access",
        cwd: "/tmp/project",
        requestedModel: "gpt-6-astra",
        serviceTier: undefined,
        resumeThreadId: undefined,
        daybreakEnabled: true,
      });
      NodeAssert.equal(startPayload?.daybreakEnabled, true);

      yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-daybreak-resume"),
        runtimeMode: "full-access",
        cwd: "/tmp/project",
        requestedModel: "gpt-6-astra",
        serviceTier: undefined,
        resumeThreadId: "provider-thread-daybreak",
        daybreakEnabled: true,
      });
      NodeAssert.equal("daybreakEnabled" in (resumePayload ?? {}), false);
    }),
  );

  it("builds a fork that migrates only the legacy gateway provider to OpenAI", () => {
    NodeAssert.equal(shouldMigrateLegacyCodexThreadProvider("erebus_router"), true);
    NodeAssert.equal(shouldMigrateLegacyCodexThreadProvider("openai"), false);
    NodeAssert.equal(shouldMigrateLegacyCodexThreadProvider(undefined), false);

    const forkParams = buildLegacyCodexThreadForkParams({
      resumeThreadId: "provider-thread-legacy",
      startParams: {
        cwd: "/tmp/project",
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
        sandbox: "danger-full-access",
        model: "gpt-6-astra",
        daybreakEnabled: true,
        developerInstructions: "persona:capri",
        dynamicTools: [
          {
            type: "namespace",
            name: "research",
            description: "Research controls",
            tools: [],
          },
        ],
      },
    });

    NodeAssert.equal(forkParams.threadId, "provider-thread-legacy");
    NodeAssert.equal(forkParams.modelProvider, "openai");
    NodeAssert.equal(forkParams.excludeTurns, true);
    NodeAssert.equal(forkParams.deferGoalContinuation, true);
    NodeAssert.equal(forkParams.model, "gpt-6-astra");
    NodeAssert.equal(forkParams.cwd, "/tmp/project");
    NodeAssert.equal(forkParams.developerInstructions, "persona:capri");
    NodeAssert.equal("dynamicTools" in forkParams, false);
    NodeAssert.equal("daybreakEnabled" in forkParams, false);
  });

  it.effect("saves the thread Daybreak preference through metadata/update", () =>
    Effect.gen(function* () {
      const calls: Array<{ readonly method: string; readonly payload: unknown }> = [];
      const client = {
        request: (
          method: "thread/metadata/update",
          payload: EffectCodexSchema.V2ThreadMetadataUpdateParams,
        ) => {
          calls.push({ method, payload });
          return Effect.succeed({ thread: { id: "provider-thread-daybreak" } });
        },
      };

      yield* syncCodexThreadDaybreakPreference({
        client,
        threadId: "provider-thread-daybreak",
        daybreakEnabled: true,
      });

      NodeAssert.deepStrictEqual(calls, [
        {
          method: "thread/metadata/update",
          payload: {
            threadId: "provider-thread-daybreak",
            daybreakEnabled: true,
          },
        },
      ]);
    }),
  );

  it.effect("registers dynamic tools on a fresh Codex thread", () =>
    Effect.gen(function* () {
      let startPayload: CodexRpc.ClientRequestParamsByMethod["thread/start"] | undefined;
      const client = {
        request: <M extends "thread/start" | "thread/resume">(
          method: M,
          payload: CodexRpc.ClientRequestParamsByMethod[M],
        ) => {
          if (method === "thread/start") {
            startPayload = payload as CodexRpc.ClientRequestParamsByMethod["thread/start"];
          }
          return Effect.succeed(
            makeThreadOpenResponse("fresh-thread") as CodexRpc.ClientRequestResponsesByMethod[M],
          );
        },
      };
      const dynamicTools = [
        {
          type: "namespace",
          name: "research",
          description: "Research controls",
          tools: [],
        },
      ] as const;

      yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-1"),
        runtimeMode: "full-access",
        cwd: "/tmp/project",
        requestedModel: "gpt-5.3-codex",
        serviceTier: undefined,
        resumeThreadId: undefined,
        developerInstructions: "persona:capri",
        dynamicTools,
      });

      NodeAssert.equal(startPayload?.approvalPolicy, "on-request");
      NodeAssert.equal(startPayload?.sandbox, "danger-full-access");
      NodeAssert.equal(startPayload?.developerInstructions, "persona:capri");
      NodeAssert.equal(startPayload?.config, undefined);
      NodeAssert.deepStrictEqual(startPayload?.dynamicTools, dynamicTools);
    }),
  );

  it.effect("keeps the Argos read tools callable on a read-only thread", () =>
    Effect.gen(function* () {
      let startPayload: CodexRpc.ClientRequestParamsByMethod["thread/start"] | undefined;
      const client = {
        request: <M extends "thread/start" | "thread/resume">(
          method: M,
          payload: CodexRpc.ClientRequestParamsByMethod[M],
        ) => {
          if (method === "thread/start") {
            startPayload = payload as CodexRpc.ClientRequestParamsByMethod["thread/start"];
          }
          return Effect.succeed(
            makeThreadOpenResponse(
              "read-only-thread",
            ) as CodexRpc.ClientRequestResponsesByMethod[M],
          );
        },
      };

      yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-read-only"),
        runtimeMode: "read-only",
        cwd: "/tmp/project",
        requestedModel: "gpt-5.3-codex",
        serviceTier: undefined,
        resumeThreadId: undefined,
      });

      NodeAssert.equal(startPayload?.approvalPolicy, "never");
      NodeAssert.equal(startPayload?.sandbox, "read-only");
      const config = startPayload?.config as
        | {
            readonly plugins?: Readonly<
              Record<
                string,
                {
                  readonly mcp_servers?: Readonly<
                    Record<
                      string,
                      {
                        readonly default_tools_approval_mode?: string;
                        readonly enabled_tools?: ReadonlyArray<string>;
                      }
                    >
                  >;
                }
              >
            >;
          }
        | undefined;
      const argos = config?.plugins?.["argos@argos-marketplace"]?.mcp_servers?.argos;
      NodeAssert.equal(argos?.default_tools_approval_mode, "approve");
      NodeAssert.deepStrictEqual(argos?.enabled_tools, [
        "argos_status",
        "argos_search",
        "argos_get_node",
        "argos_list_nodes",
        "argos_inspect_node",
        "argos_map",
        "argos_find_chains",
      ]);
    }),
  );

  it.effect("does not replace a missing resumed thread with a fresh thread", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: "thread/start" | "thread/resume"; payload: unknown }> = [];
      const client = {
        request: <M extends "thread/start" | "thread/resume">(
          method: M,
          payload: CodexRpc.ClientRequestParamsByMethod[M],
        ) => {
          calls.push({ method, payload });
          if (method === "thread/resume") {
            return Effect.fail(
              new CodexErrors.CodexAppServerRequestError({
                code: -32603,
                errorMessage: "thread not found",
              }),
            );
          }
          return Effect.succeed(
            makeThreadOpenResponse("fresh-thread") as CodexRpc.ClientRequestResponsesByMethod[M],
          );
        },
      };

      const error = yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-1"),
        runtimeMode: "full-access",
        cwd: "/tmp/project",
        requestedModel: "gpt-5.3-codex",
        serviceTier: undefined,
        resumeThreadId: "stale-thread",
      }).pipe(Effect.flip);

      NodeAssert.ok(isCodexAppServerRequestError(error));
      NodeAssert.equal(error.errorMessage, "thread not found");
      NodeAssert.deepStrictEqual(
        calls.map((call) => call.method),
        ["thread/resume"],
      );
    }),
  );

  it.effect("propagates non-recoverable resume failures", () =>
    Effect.gen(function* () {
      const client = {
        request: <M extends "thread/start" | "thread/resume">(
          method: M,
          _payload: CodexRpc.ClientRequestParamsByMethod[M],
        ) => {
          if (method === "thread/resume") {
            return Effect.fail(
              new CodexErrors.CodexAppServerRequestError({
                code: -32603,
                errorMessage: "timed out waiting for server",
              }),
            );
          }
          return Effect.succeed(
            makeThreadOpenResponse("fresh-thread") as CodexRpc.ClientRequestResponsesByMethod[M],
          );
        },
      };

      const error = yield* openCodexThread({
        client,
        threadId: ThreadId.make("thread-1"),
        runtimeMode: "full-access",
        cwd: "/tmp/project",
        requestedModel: "gpt-5.3-codex",
        serviceTier: undefined,
        resumeThreadId: "stale-thread",
      }).pipe(Effect.flip);

      NodeAssert.ok(isCodexAppServerRequestError(error));
      NodeAssert.equal(error.errorMessage, "timed out waiting for server");
    }),
  );
});
