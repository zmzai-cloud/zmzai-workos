import { randomUUID } from "node:crypto";

import { getServerEnvironment } from "@/config/env";
import { relayAgentContractVersion } from "@/lib/internal-contracts";
import { emitUsage, startSpan } from "@/lib/telemetry";

type OpenAiChunk = {
  choices?: { delta?: { content?: string; tool_calls?: unknown }; finish_reason?: string }[];
  error?: unknown;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
};

/** 从 relay 透传的 usage 事件提取 token 数（含 cache 维度，语义与 relay 计费一致：
 *  prompt_tokens 含 cache，cacheRead/Write 是其子集）。 */
function extractUsage(chunk: OpenAiChunk): { input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number } | null {
  const usage = chunk.usage;
  if (!usage) return null;
  const prompt = usage.prompt_tokens ?? 0;
  const completion = usage.completion_tokens ?? 0;
  // 上游可能同时报多个字段（DeepSeek 会把 cached_tokens 置 0 而 hit 有值），取最大值避免丢计。
  const cacheRead = Math.max(
    usage.prompt_tokens_details?.cached_tokens ?? 0,
    usage.prompt_cache_hit_tokens ?? 0,
    usage.cache_read_input_tokens ?? 0,
  );
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  // input 不含 cache 部分，与 relay 的 regularInput 口径对齐。
  return { input: Math.max(0, prompt - cacheRead - cacheWrite), output: completion, cacheRead, cacheWrite, totalTokens: prompt + completion };
}

export function isRetryableRelayStatus(status: number): boolean {
  return [408, 500, 502, 503, 504].includes(status);
}

// Title generation is a bounded text completion. It has no tools, session,
// model loop or authority to act on any response from the provider.
async function readTitle(response: Response) {
  if (!response.body) throw new Error("EMPTY_TITLE_STREAM");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 256 * 1024) throw new Error("TITLE_STREAM_TOO_LARGE");
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
  }
  let text = "";
  let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
  let finished = false;
  for (const line of Buffer.concat(chunks).toString("utf8").split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") { finished = true; break; }
    if (!data) continue;
    const chunk: OpenAiChunk = JSON.parse(data);
    const choice = chunk.choices?.[0];
    if (chunk.error || choice?.delta?.tool_calls || (choice?.finish_reason && choice.finish_reason !== "stop")) {
      throw new Error("INVALID_TITLE_RESPONSE");
    }
    if (choice?.finish_reason === "stop") finished = true;
    if (typeof choice?.delta?.content === "string") text += choice.delta.content;
    usage = extractUsage(chunk) ?? usage;
  }
  if (text && !finished) throw new Error("INCOMPLETE_TITLE_RESPONSE");
  return { text: text.trim().slice(0, 40), usage };
}

export async function requestRelayTitle(input: {
  userId: string; taskRunId: string; model: string; systemPrompt: string; prompt: string;
}) {
  const env = getServerEnvironment();
  const secret = env.RELAY_AGENT_SERVICE_SECRET_CURRENT;
  if (!secret) throw new Error("TITLE_RELAY_UNCONFIGURED");
  const span = startSpan("relay.call");
  const signal = AbortSignal.timeout(20000);
  let tokens: number | undefined;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(new URL("/api/internal/agent/chat", env.RELAY_AGENT_URL), {
        method: "POST", cache: "no-store", redirect: "error", signal,
        headers: {
          authorization: "Bearer " + secret, "content-type": "application/json",
          "x-zmzai-contract-version": relayAgentContractVersion, "x-trace-id": span.traceId,
        },
        body: JSON.stringify({
          userId: input.userId, taskRunId: input.taskRunId, requestId: randomUUID(),
          model: input.model, stream: true, reasoning_effort: "low", max_tokens: 512,
          messages: [{ role: "system", content: input.systemPrompt }, { role: "user", content: input.prompt }],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (!attempt && isRetryableRelayStatus(response.status)) continue;
        throw new Error("TITLE_HTTP_" + response.status);
      }
      const result = await readTitle(response);
      if (!result.text) continue;
      tokens = result.usage.totalTokens;
      if (tokens) emitUsage({
        userId: input.userId, product: "agent", metric: "tokens", amount: tokens,
        traceId: span.traceId, meta: { model: input.model, taskRunId: input.taskRunId },
      });
      return result;
    }
    throw new Error("EMPTY_TITLE_STREAM");
  } finally {
    span.end(tokens === undefined ? "error" : "ok", { tokens: tokens ?? 0 });
  }
}
