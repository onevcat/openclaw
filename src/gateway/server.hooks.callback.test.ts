import { afterEach, describe, expect, test, vi } from "vitest";
import { resolveMainSessionKeyFromConfig } from "../config/sessions.js";
import { drainSystemEvents } from "../infra/system-events.js";
import {
  cronIsolatedRun,
  installGatewayTestHooks,
  testState,
  withGatewayServer,
  waitForSystemEvent,
} from "./test-helpers.js";

installGatewayTestHooks({ scope: "suite" });

const HOOK_TOKEN = "hook-secret";
const resolveMainKey = () => resolveMainSessionKeyFromConfig();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("gateway server hook callback", () => {
  test("sends platform callback after /hooks/agent run completes", async () => {
    testState.hooksConfig = { enabled: true, token: HOOK_TOKEN };
    testState.agentsConfig = {
      list: [{ id: "main", default: true }, { id: "hooks" }],
    };

    cronIsolatedRun.mockClear();
    cronIsolatedRun.mockResolvedValueOnce({
      status: "ok",
      summary: "done",
    });

    const originalFetch = globalThis.fetch;
    const callbackCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: URL | RequestInfo, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "https://callback.example/agent") {
          const bodyText = typeof init?.body === "string" ? init.body : "{}";
          callbackCalls.push({ url, body: JSON.parse(bodyText) as Record<string, unknown> });
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return originalFetch(input as RequestInfo, init);
      },
    );

    await withGatewayServer(async ({ port }) => {
      const response = await fetch(`http://127.0.0.1:${port}/hooks/agent`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${HOOK_TOKEN}`,
        },
        body: JSON.stringify({
          message: "Do it",
          name: "Email",
          callback: {
            url: "https://callback.example/agent",
            token: "token-1",
            body: {
              traceId: "trace-1",
              agent: "hooks",
            },
          },
        }),
      });

      expect(response.status).toBe(200);
      await waitForSystemEvent();
      expect(callbackCalls.length).toBe(1);
      expect(callbackCalls[0]?.body).toMatchObject({
        traceId: "trace-1",
        agent: "hooks",
        ok: true,
        status: "ok",
      });
      drainSystemEvents(resolveMainKey());
    });
  });
});
