// @effect-diagnostics nodeBuiltinImport:off - tests exercise real account auth files.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProviderInstanceId } from "@t3tools/contracts";
import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/unstable/http";
import { describe, expect } from "vite-plus/test";

import { handleCodexGatewayRequest } from "./codexRequestGatewayHttp.ts";
import {
  CodexRequestGateway,
  makeCodexRequestGatewayService,
} from "./Layers/CodexRequestGateway.ts";
import { CodexAccountRouter } from "./Services/CodexAccountRouter.ts";
import { ProviderRegistry } from "./Services/ProviderRegistry.ts";

function jwt(payload: Record<string, unknown>): string {
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
}

function rawUpgradeStatus(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = NodeNet.connect(port, "127.0.0.1", () => {
      socket.write(
        [
          "GET /internal/codex/responses HTTP/1.1",
          "Host: 127.0.0.1",
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n"),
      );
    });
    let response = "";
    socket.on("data", (chunk) => {
      response += chunk.toString("utf8");
    });
    socket.on("end", () => {
      const match = /^HTTP\/1\.1 (\d{3})/.exec(response);
      if (match?.[1]) {
        resolve(Number(match[1]));
      } else {
        reject(new Error(`Unexpected upgrade response: ${response.slice(0, 120)}`));
      }
    });
    socket.on("error", reject);
    socket.setTimeout(5_000, () => {
      socket.destroy();
      reject(new Error("Timed out waiting for upgrade rejection"));
    });
  });
}

async function accountHome(accessToken: string, accountId: string): Promise<string> {
  const homePath = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "erebus-route-test-"));
  await NodeFSP.writeFile(
    NodePath.join(homePath, "auth.json"),
    JSON.stringify({
      auth_mode: "chatgpt",
      tokens: {
        access_token: accessToken,
        id_token: jwt({ chatgpt_account_id: accountId }),
        refresh_token: "refresh-token",
        account_id: accountId,
      },
      last_refresh: "2026-10-03T00:00:00.000Z",
    }),
  );
  return homePath;
}

describe("Codex request gateway HTTP route", () => {
  it.effect("answers WebSocket upgrade attempts with 426 so Codex falls back to HTTP", () =>
    Effect.gen(function* () {
      const gateway = makeCodexRequestGatewayService({
        endpoint: "http://127.0.0.1:3773/internal/codex",
        authorizationToken: "gateway-token",
        fetch: async () => new Response("unused", { status: 500 }),
      });
      const router = CodexAccountRouter.of({
        routesRequestsTransparently: true,
        activeInstanceId: Effect.succeed(null),
        resolveModelSelection: Effect.succeed,
        failoverAfterUsageLimit: () => Effect.succeed(null),
        failoverInstanceAfterUsageLimit: () => Effect.succeed(null),
      });
      const registry = ProviderRegistry.of({
        getProviders: Effect.succeed([]),
        refresh: () => Effect.succeed([]),
        refreshInstance: () => Effect.succeed([]),
        getProviderMaintenanceCapabilitiesForInstance: () => Effect.die("unused"),
        setProviderMaintenanceActionState: () => Effect.succeed([]),
        streamChanges: Stream.empty,
      });
      const request = HttpServerRequest.fromWeb(
        new Request("http://127.0.0.1:3773/internal/codex/responses", {
          method: "GET",
          headers: {
            authorization: "Bearer gateway-token",
            connection: "Upgrade",
            upgrade: "websocket",
          },
        }),
      );

      const response = yield* handleCodexGatewayRequest("GET").pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, request),
        Effect.provideService(CodexAccountRouter, router),
        Effect.provideService(ProviderRegistry, registry),
        Effect.provideService(CodexRequestGateway, gateway),
      );
      expect(response.status).toBe(426);
    }),
  );

  it.effect("sends 426 to an actual Node WebSocket upgrade request", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const gateway = makeCodexRequestGatewayService({
          endpoint: "http://127.0.0.1:3773/internal/codex",
          authorizationToken: "gateway-token",
          fetch: async () => new Response("unused", { status: 500 }),
        });
        const router = CodexAccountRouter.of({
          routesRequestsTransparently: true,
          activeInstanceId: Effect.succeed(null),
          resolveModelSelection: Effect.succeed,
          failoverAfterUsageLimit: () => Effect.succeed(null),
          failoverInstanceAfterUsageLimit: () => Effect.succeed(null),
        });
        const registry = ProviderRegistry.of({
          getProviders: Effect.succeed([]),
          refresh: () => Effect.succeed([]),
          refreshInstance: () => Effect.succeed([]),
          getProviderMaintenanceCapabilitiesForInstance: () => Effect.die("unused"),
          setProviderMaintenanceActionState: () => Effect.succeed([]),
          streamChanges: Stream.empty,
        });
        const routes = HttpRouter.add(
          "GET",
          "/internal/codex/*",
          handleCodexGatewayRequest("GET").pipe(
            Effect.provideService(CodexAccountRouter, router),
            Effect.provideService(ProviderRegistry, registry),
          ),
        ).pipe(Layer.provide(Layer.succeed(CodexRequestGateway, gateway)));
        yield* HttpRouter.serve(routes, {
          disableListenLog: true,
          disableLogger: true,
        }).pipe(Layer.build);
        const server = yield* HttpServer.HttpServer;
        const address = server.address;
        if (address._tag !== "TcpAddress") {
          return yield* Effect.die(new Error("Expected a TCP test server address."));
        }
        expect(yield* Effect.promise(() => rawUpgradeStatus(address.port))).toBe(426);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
  );

  it.effect("accepts the built-in OpenAI provider's ChatGPT bearer token and routes it", () =>
    Effect.gen(function* () {
      const codex = ProviderInstanceId.make("codex");
      const accessToken = jwt({ exp: 4_102_444_800, account: "codex" });
      const home = yield* Effect.promise(() => accountHome(accessToken, "workspace-codex"));
      let forwardedAuthorization = "";
      const gateway = makeCodexRequestGatewayService({
        endpoint: "http://127.0.0.1:3773/internal/codex",
        authorizationToken: "gateway-token",
        fetch: async (_input, init = {}) => {
          const headers = new Headers(init.headers);
          forwardedAuthorization = headers.get("authorization") ?? "";
          return new Response("ok", { status: 200 });
        },
      });
      const router = CodexAccountRouter.of({
        routesRequestsTransparently: true,
        activeInstanceId: Effect.succeed(codex),
        resolveModelSelection: Effect.succeed,
        failoverAfterUsageLimit: () => Effect.succeed(null),
        failoverInstanceAfterUsageLimit: () => Effect.succeed(null),
      });
      const registry = ProviderRegistry.of({
        getProviders: Effect.succeed([]),
        refresh: () => Effect.succeed([]),
        refreshInstance: () => Effect.succeed([]),
        getProviderMaintenanceCapabilitiesForInstance: () => Effect.die("unused"),
        setProviderMaintenanceActionState: () => Effect.succeed([]),
        streamChanges: Stream.empty,
      });
      const request = (authorization: string) =>
        handleCodexGatewayRequest("POST").pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(
              new Request("http://127.0.0.1:3773/internal/codex/responses", {
                method: "POST",
                headers: {
                  authorization,
                  "content-type": "application/json",
                },
                body: JSON.stringify({ model: "gpt-6-astra" }),
              }),
            ),
          ),
          Effect.provideService(CodexAccountRouter, router),
          Effect.provideService(ProviderRegistry, registry),
          Effect.provideService(CodexRequestGateway, gateway),
        );

      const response = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* gateway.registerAccount({ instanceId: codex, homePath: home });
          const accepted = yield* request(`Bearer ${accessToken}`);
          const rejected = yield* request("Bearer not-a-registered-token");
          return { accepted, rejected };
        }),
      );
      expect(response.accepted.status).toBe(200);
      expect(response.rejected.status).toBe(404);
      expect(forwardedAuthorization).toBe(`Bearer ${accessToken}`);
      yield* Effect.promise(() => NodeFSP.rm(home, { recursive: true, force: true }));
    }),
  );

  it.effect("retries a quota-rejected request with another account inside the same turn", () =>
    Effect.gen(function* () {
      const primary = ProviderInstanceId.make("codex");
      const fallback = ProviderInstanceId.make("codex-2");
      const primaryToken = jwt({ exp: 4_102_444_800, account: "primary" });
      const fallbackToken = jwt({ exp: 4_102_444_800, account: "fallback" });
      const primaryHome = yield* Effect.promise(() =>
        accountHome(primaryToken, "workspace-primary"),
      );
      const fallbackHome = yield* Effect.promise(() =>
        accountHome(fallbackToken, "workspace-fallback"),
      );
      const upstreamAccounts: string[] = [];
      const gateway = makeCodexRequestGatewayService({
        endpoint: "http://127.0.0.1:3773/internal/codex",
        authorizationToken: "gateway-token",
        fetch: async (_input, init = {}) => {
          const accountId = new Headers(init.headers).get("chatgpt-account-id") ?? "";
          upstreamAccounts.push(accountId);
          return accountId === "workspace-primary"
            ? Response.json(
                { error: { code: "usage_limit_reached", message: "Usage limit reached" } },
                { status: 429 },
              )
            : new Response("event: response.completed\n\ndata: {}\n\n", {
                status: 200,
                headers: { "content-type": "text/event-stream" },
              });
        },
      });

      let active = primary;
      const router = CodexAccountRouter.of({
        routesRequestsTransparently: true,
        activeInstanceId: Effect.sync(() => active),
        resolveModelSelection: Effect.succeed,
        failoverAfterUsageLimit: () => Effect.succeed(null),
        failoverInstanceAfterUsageLimit: () =>
          Effect.sync(() => {
            active = fallback;
            return fallback;
          }),
      });
      const registry = ProviderRegistry.of({
        getProviders: Effect.succeed([]),
        refresh: () => Effect.succeed([]),
        refreshInstance: () => Effect.succeed([]),
        getProviderMaintenanceCapabilitiesForInstance: () => Effect.die("unused"),
        setProviderMaintenanceActionState: () => Effect.succeed([]),
        streamChanges: Stream.empty,
      });
      const request = HttpServerRequest.fromWeb(
        new Request("http://127.0.0.1:3773/internal/codex/responses", {
          method: "POST",
          headers: {
            authorization: "Bearer gateway-token",
            "content-type": "application/json",
          },
          // @effect-diagnostics-next-line preferSchemaOverJson:off - raw HTTP fixture body.
          body: JSON.stringify({ model: "gpt-6.1-sol" }),
        }),
      );

      const response = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* gateway.registerAccount({ instanceId: primary, homePath: primaryHome });
          yield* gateway.registerAccount({ instanceId: fallback, homePath: fallbackHome });
          return yield* handleCodexGatewayRequest("POST").pipe(
            Effect.provideService(HttpServerRequest.HttpServerRequest, request),
            Effect.provideService(CodexAccountRouter, router),
            Effect.provideService(ProviderRegistry, registry),
            Effect.provideService(CodexRequestGateway, gateway),
          );
        }),
      );
      expect(response.status).toBe(200);
      expect(upstreamAccounts).toEqual(["workspace-primary", "workspace-fallback"]);
      expect(active).toBe(fallback);
      yield* Effect.promise(() =>
        Promise.all([
          NodeFSP.rm(primaryHome, { recursive: true, force: true }),
          NodeFSP.rm(fallbackHome, { recursive: true, force: true }),
        ]),
      );
    }),
  );

  it.effect("uses a newly selected primary on the next request without restarting the turn", () =>
    Effect.gen(function* () {
      const first = ProviderInstanceId.make("codex");
      const second = ProviderInstanceId.make("codex-2");
      const firstHome = yield* Effect.promise(() =>
        accountHome(jwt({ exp: 4_102_444_800, account: "first" }), "workspace-first"),
      );
      const secondHome = yield* Effect.promise(() =>
        accountHome(jwt({ exp: 4_102_444_800, account: "second" }), "workspace-second"),
      );
      const upstreamAccounts: string[] = [];
      const gateway = makeCodexRequestGatewayService({
        endpoint: "http://127.0.0.1:3773/internal/codex",
        authorizationToken: "gateway-token",
        fetch: async (_input, init = {}) => {
          upstreamAccounts.push(new Headers(init.headers).get("chatgpt-account-id") ?? "");
          return new Response("event: response.completed\n\ndata: {}\n\n", {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        },
      });
      let active = first;
      const router = CodexAccountRouter.of({
        routesRequestsTransparently: true,
        activeInstanceId: Effect.sync(() => active),
        resolveModelSelection: Effect.succeed,
        failoverAfterUsageLimit: () => Effect.succeed(null),
        failoverInstanceAfterUsageLimit: () => Effect.succeed(null),
      });
      const registry = ProviderRegistry.of({
        getProviders: Effect.succeed([]),
        refresh: () => Effect.succeed([]),
        refreshInstance: () => Effect.succeed([]),
        getProviderMaintenanceCapabilitiesForInstance: () => Effect.die("unused"),
        setProviderMaintenanceActionState: () => Effect.succeed([]),
        streamChanges: Stream.empty,
      });
      const routeRequest = () =>
        handleCodexGatewayRequest("POST").pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(
              new Request("http://127.0.0.1:3773/internal/codex/responses", {
                method: "POST",
                headers: {
                  authorization: "Bearer gateway-token",
                  "content-type": "application/json",
                },
                body: JSON.stringify({ model: "gpt-6.1-sol" }),
              }),
            ),
          ),
          Effect.provideService(CodexAccountRouter, router),
          Effect.provideService(ProviderRegistry, registry),
          Effect.provideService(CodexRequestGateway, gateway),
        );

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* gateway.registerAccount({ instanceId: first, homePath: firstHome });
          yield* gateway.registerAccount({ instanceId: second, homePath: secondHome });
          const firstResponse = yield* routeRequest();
          expect(firstResponse.status).toBe(200);
          active = second;
          const secondResponse = yield* routeRequest();
          expect(secondResponse.status).toBe(200);
        }),
      );
      expect(upstreamAccounts).toEqual(["workspace-first", "workspace-second"]);
      yield* Effect.promise(() =>
        Promise.all([
          NodeFSP.rm(firstHome, { recursive: true, force: true }),
          NodeFSP.rm(secondHome, { recursive: true, force: true }),
        ]),
      );
    }),
  );
});
