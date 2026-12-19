// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - Standalone stdio MCP proxy launched by provider sessions.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import {
  ArgosCollabProxyCore,
  type JsonObject,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type UpstreamResponse,
} from "./argosCollab/mcpProxy.ts";

const UPSTREAM_REQUEST_TIMEOUT_MS = 20_000;
const MAX_UPSTREAM_STDERR_CHARS = 4_000;

interface PendingUpstreamRequest {
  readonly resolve: (response: UpstreamResponse) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

class UpstreamArgosMcp {
  private readonly child: NodeChildProcess.ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingUpstreamRequest>();
  private nextId = 1;
  private stdoutBuffer = "";
  private stderrTail = "";
  private closed = false;
  private closeError: string | null = null;

  constructor(upstreamMcpPath: string) {
    this.child = NodeChildProcess.spawn(process.execPath, [upstreamMcpPath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stdin.on("error", () => undefined);
    this.child.stdout.on("data", (chunk: string) => {
      this.stdoutBuffer += chunk;
      this.consumeStdout();
    });
    this.child.stderr.on("data", (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-MAX_UPSTREAM_STDERR_CHARS);
    });
    this.child.once("error", (error) => {
      this.failAll(`Argos MCP server failed to start: ${error.message}`);
    });
    this.child.once("exit", (code, signal) => {
      const detail = this.stderrTail.trim();
      const status = signal !== null ? `signal ${signal}` : `exit code ${code ?? "unknown"}`;
      this.failAll(
        `Argos MCP server exited with ${status}${detail.length > 0 ? `: ${detail}` : "."}`,
      );
    });
  }

  private failAll(message: string): void {
    if (this.closed) return;
    this.closed = true;
    this.closeError = message;
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.resolve({ error: { code: -32603, message } });
    }
  }

  private consumeStdout(): void {
    while (true) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline === -1) break;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (line.length === 0) continue;
      let message: unknown;
      try {
        message = JSON.parse(line) as unknown;
      } catch {
        continue;
      }
      if (typeof message !== "object" || message === null || Array.isArray(message)) continue;
      const record = message as Record<string, unknown>;
      if (typeof record.id !== "number") continue;
      const pending = this.pending.get(record.id);
      if (pending === undefined) continue;
      this.pending.delete(record.id);
      clearTimeout(pending.timer);
      if (record.error !== undefined && typeof record.error === "object" && record.error !== null) {
        const error = record.error as Record<string, unknown>;
        pending.resolve({
          error: {
            ...(typeof error.code === "number" ? { code: error.code } : {}),
            ...(typeof error.message === "string" ? { message: error.message } : {}),
            ...(error.data !== undefined ? { data: error.data } : {}),
          },
        });
      } else {
        pending.resolve({ result: record.result });
      }
    }
  }

  private write(message: JsonObject): void {
    if (this.closed) return;
    try {
      this.child.stdin.write(`${JSON.stringify(message)}\n`, () => undefined);
    } catch {
      // A broken upstream pipe is reported by the exit handler.
    }
  }

  notify(method: string, params: JsonObject | undefined): void {
    this.write({
      jsonrpc: "2.0",
      method,
      ...(params === undefined ? {} : { params }),
    });
  }

  request(method: string, params: JsonObject | undefined): Promise<UpstreamResponse> {
    if (this.closed) {
      return Promise.resolve({
        error: { code: -32603, message: this.closeError ?? "Argos MCP server is not running." },
      });
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          error: { code: -32603, message: `Argos MCP request '${method}' timed out.` },
        });
      }, UPSTREAM_REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      const request: JsonObject = {
        jsonrpc: "2.0",
        id,
        method,
        ...(params === undefined ? {} : { params }),
      };
      try {
        this.child.stdin.write(`${JSON.stringify(request)}\n`, (error) => {
          if (error === null || error === undefined) return;
          const pending = this.pending.get(id);
          if (pending === undefined) return;
          this.pending.delete(id);
          clearTimeout(pending.timer);
          pending.resolve({
            error: {
              code: -32603,
              message: `Argos MCP request '${method}' could not be written: ${error.message}`,
            },
          });
        });
      } catch (error) {
        const pending = this.pending.get(id);
        if (pending !== undefined) {
          this.pending.delete(id);
          clearTimeout(pending.timer);
          pending.resolve({
            error: {
              code: -32603,
              message: `Argos MCP request '${method}' failed: ${error instanceof Error ? error.message : String(error)}`,
            },
          });
        }
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeError = "Argos MCP server closed.";
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.resolve({ error: { code: -32603, message: "Argos MCP server closed." } });
    }
    try {
      this.child.stdin.end();
    } catch {
      // Ignore processes already closing.
    }
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill();
    }
  }
}

function parseArguments(argv: ReadonlyArray<string>): {
  readonly upstreamMcpPath: string;
  readonly stateDir: string;
} {
  let upstreamMcpPath = "";
  let stateDir = "";
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--upstream-mcp") {
      upstreamMcpPath = argv[index + 1]?.trim() ?? "";
      index += 1;
      continue;
    }
    if (argument === "--state-dir") {
      stateDir = argv[index + 1]?.trim() ?? "";
      index += 1;
      continue;
    }
    if (argument?.startsWith("--upstream-mcp=")) {
      upstreamMcpPath = argument.slice("--upstream-mcp=".length).trim();
      continue;
    }
    if (argument?.startsWith("--state-dir=")) {
      stateDir = argument.slice("--state-dir=".length).trim();
      continue;
    }
    throw new Error(`Unknown Argos collaboration MCP argument: ${argument ?? ""}`);
  }
  if (upstreamMcpPath.length === 0 || stateDir.length === 0) {
    throw new Error("Usage: argosCollabMcp --upstream-mcp <path> --state-dir <path>");
  }
  if (!NodeFS.existsSync(upstreamMcpPath)) {
    throw new Error(`Argos MCP entrypoint was not found: ${upstreamMcpPath}`);
  }
  return { upstreamMcpPath, stateDir };
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  const upstream = new UpstreamArgosMcp(args.upstreamMcpPath);
  const core = new ArgosCollabProxyCore({
    stateDir: args.stateDir,
    requestUpstream: (method, params) => upstream.request(method, params),
  });

  const writeResponse = (response: JsonRpcResponse): void => {
    process.stdout.write(`${JSON.stringify(response)}\n`);
  };

  const handleLine = async (line: string): Promise<void> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      writeResponse({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      writeResponse({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      });
      return;
    }
    const request = parsed as JsonRpcRequest;
    if (request.id === undefined) {
      if (typeof request.method === "string" && request.method.length > 0) {
        upstream.notify(
          request.method,
          typeof request.params === "object" &&
            request.params !== null &&
            !Array.isArray(request.params)
            ? (request.params as JsonObject)
            : undefined,
        );
      }
      return;
    }
    try {
      const response = await core.handleRequest(request);
      if (response !== undefined) writeResponse(response);
    } catch (error) {
      writeResponse({
        jsonrpc: "2.0",
        id: request.id,
        error: {
          code: -32603,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  };

  let stdinBuffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    stdinBuffer += chunk;
    while (true) {
      const newline = stdinBuffer.indexOf("\n");
      if (newline === -1) break;
      const line = stdinBuffer.slice(0, newline).trim();
      stdinBuffer = stdinBuffer.slice(newline + 1);
      if (line.length > 0) void handleLine(line);
    }
  });
  process.stdin.on("end", () => {
    upstream.close();
    process.exit(0);
  });

  const shutdown = (code: number): void => {
    upstream.close();
    process.exit(code);
  };
  process.once("SIGINT", () => shutdown(130));
  process.once("SIGTERM", () => shutdown(143));
  process.once("SIGHUP", () => shutdown(129));
  process.once("exit", () => upstream.close());
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
