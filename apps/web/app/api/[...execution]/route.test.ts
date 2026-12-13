import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

vi.mock("@/config/env", () => ({
  getServerEnvironment: () => ({ SESSION_COOKIE_NAME: "session", AGENT_INTERNAL_URL: "https://engine.test" }),
}));
afterEach(() => vi.unstubAllGlobals());

it.each(["internal/workos/sessions", "dev/login", "v1/tasks", "other", "tasks/%2fadmin"])("does not proxy %s", async path => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await GET(new NextRequest("https://web.test/api/" + path))).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
});

it("streams events with only the sign-in cookie and the original cursor", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response("data: ok\n\n", {
    headers: { "content-type": "text/event-stream", "set-cookie": "other=bad" },
  }));
  vi.stubGlobal("fetch", fetcher);
  const path = "/api/quill/sessions/one/events?since=28";
  const response = await GET(new NextRequest("https://web.test" + path, {
    headers: { cookie: "session=abc; unrelated=xyz", authorization: "do-not-forward" },
  }));
  const [url, init] = fetcher.mock.calls[0];
  expect(String(url)).toBe("https://engine.test" + path);
  expect(init.headers.get("cookie")).toBe("session=abc");
  expect(init.headers.get("authorization")).toBeNull();
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(response.headers.get("x-accel-buffering")).toBe("no");
  expect(await response.text()).toBe("data: ok\n\n");
});

it("preserves uploads and idempotency keys, blocks foreign writes", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetcher);
  const form = new FormData();
  form.set("file", new File(["item"], "a.csv"));
  function request(origin: string) {
    return new NextRequest("https://web.test/api/quill/sessions/one/files", {
      method: "POST", headers: { host: "web.test", origin, "idempotency-key": "same-operation" }, body: form,
    });
  }
  expect((await POST(request("https://wrong.test"))).status).toBe(403);
  expect((await POST(request("https://web.test"))).status).toBe(201);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [, init] = fetcher.mock.calls[0];
  expect(init.headers.get("idempotency-key")).toBe("same-operation");
  expect(await new Response(init.body).text()).toContain("a.csv");
});
