import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { requestRelayTitle } from "@/lib/relay-title";

const envBackup: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ["MONGODB_URI", "AUTH_SECRET", "RELAY_AGENT_URL", "RELAY_AGENT_SERVICE_SECRET_CURRENT"]) envBackup[key] = process.env[key];
  process.env.MONGODB_URI = "mongodb://localhost/zmzai_test";
  process.env.AUTH_SECRET = "a".repeat(32);
  process.env.RELAY_AGENT_URL = "http://relay.test";
  process.env.RELAY_AGENT_SERVICE_SECRET_CURRENT = "test-secret";
});

afterEach(() => {
  for (const [key, value] of Object.entries(envBackup)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
});

const title = () => requestRelayTitle({
  userId: "user_1", taskRunId: "run_1", model: "deepseek-v4-flash", systemPrompt: "标题", prompt: "测试",
});

describe("title completion", () => {
  it("rejects a persistently empty stream", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("")));
    await expect(title()).rejects.toThrow("EMPTY_TITLE_STREAM");
  });

  it("passes a normal completion through", async () => {
    const sse = "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })));
    const result = await title();
    expect(result.text).toBeTruthy();
    expect(result.text).toBe("你好");
  });

  it("excludes reasoning from the visible title", async () => {
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"先检查当前任务。"}}]}',
      'data: {"choices":[{"delta":{"reasoning":"然后执行工具。"}}]}',
      'data: {"choices":[{"delta":{"content":"开始处理。"},"finish_reason":"stop"}]}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })));
    const result = await title();

    expect(result.text).toBe("开始处理。");
  });

  it("requests low reasoning effort without registering tools", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"好的"}}]}\n\ndata: [DONE]\n\n', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await title();

    const request = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { reasoning_effort?: string };
    expect(request).not.toHaveProperty("tools");
    expect(request.reasoning_effort).toBe("low");
  });

  it("parses DeepSeek cache tokens from the trailing usage event", async () => {
    // 与生产实测一致：relay 透传的末尾 usage 事件没有 choices，
    // DeepSeek 用 prompt_cache_hit_tokens/prompt_cache_miss_tokens 报缓存。
    const sse = [
      'data: {"choices":[{"delta":{"content":"收到"},"finish_reason":"stop"}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":1096,"completion_tokens":10,"total_tokens":1106,"prompt_tokens_details":{"cached_tokens":0},"prompt_cache_hit_tokens":1024,"prompt_cache_miss_tokens":72}}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })));
    const result = await title();
    // input 剔除 cache 与 relay regularInput 口径对齐：1096 - 1024 = 72
    expect(result.usage).toMatchObject({ input: 72, output: 10, cacheRead: 1024, cacheWrite: 0, totalTokens: 1106 });
  });

  it("parses OpenAI-style cached_tokens when DeepSeek fields are absent", async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}',
      'data: {"usage":{"prompt_tokens":500,"completion_tokens":20,"prompt_tokens_details":{"cached_tokens":300}}}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })));
    const result = await title();
    expect(result.usage).toMatchObject({ input: 200, output: 20, cacheRead: 300, totalTokens: 520 });
  });

  it("falls back to zero usage when the stream omits the usage event", async () => {
    const sse = 'data: {"choices":[{"delta":{"content":"你好"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })));
    const result = await title();
    expect(result.usage.totalTokens).toBe(0);
  });

  it("uses a fresh requestId when retrying after a relay 5xx so the idempotency guard cannot reject the retry", async () => {
    // 回归：relay 对已留痕的 requestId 返回 409 REQUEST_ALREADY_PROCESSED，
    // 重试若复用同一 requestId 会被幂等检查拦死（曾导致上游 5xx 后任务必挂）。
    const errorBody = JSON.stringify({ code: "UPSTREAM_ERROR", error: "所有上游渠道均不可用" });
    const sse = 'data: {"choices":[{"delta":{"content":"重试成功"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(errorBody, { status: 502, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await title();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { requestId: string };
    const second = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { requestId: string };
    expect(first.requestId).not.toBe(second.requestId);
    expect(result.text).toBeTruthy();
  });

  it("uses a fresh requestId when retrying an empty stream", async () => {
    // 回归：第一次 200 空流时 relay 已把该 requestId 置为 unsettled，
    // 空流重试同样必须换新 requestId，否则被 409 拒绝。
    const sse = 'data: {"choices":[{"delta":{"content":"重试成功"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 200, headers: { "content-type": "text/event-stream" } }))
      .mockResolvedValueOnce(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await title();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { requestId: string };
    const second = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { requestId: string };
    expect(first.requestId).not.toBe(second.requestId);
    expect(result.text).toBeTruthy();
  });

  it.each([
    ["partial text", { choices: [{ delta: { content: "部分标题" } }] }],
    ["tool call", { choices: [{ delta: { tool_calls: [{ function: { name: "write" } }] } }] }],
    ["error", { error: { message: "failed" } }],
    ["truncated", { choices: [{ delta: { content: "部分标题" }, finish_reason: "length" }] }],
  ])("discards %s", async (_, payload) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("data: " + JSON.stringify(payload))));
    await expect(title()).rejects.toThrow();
  });

  it("bounds the title length", async () => {
    const chunk = { choices: [{ delta: { content: "字".repeat(80) }, finish_reason: "stop" }] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("data: " + JSON.stringify(chunk))));
    expect((await title()).text).toHaveLength(40);
  });
});
