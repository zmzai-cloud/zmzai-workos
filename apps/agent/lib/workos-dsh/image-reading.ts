import { randomUUID } from "node:crypto";

import { getServerEnvironment } from "@/config/env";
import { relayAgentContractVersion } from "@/lib/internal-contracts";

export type TaskImage = { url: string; mediaType: string };

/** 带图任务的读图模型。主通道（如 glm-5.3）是纯文本模型，图片先经此
 *  多模态模型识别成文字，再随指令进入主模型上下文；默认 glm-5.3-flash，
 *  可用 WORKOS_IMAGE_READER_MODEL 覆盖（须为 relay 目录中的多模态模型）。 */
export function imageReaderModel() {
  return getServerEnvironment().WORKOS_IMAGE_READER_MODEL;
}

const DESCRIBE_PROMPT = [
  "用户在任务里附了图片。请逐张客观、具体地描述每张图片的内容：",
  "文字与数字（逐字转写）、图表的数据与趋势、界面元素、物体与场景。",
  "按「第 1 张：…」「第 2 张：…」的格式输出，不遗漏任何一张；",
  "只描述图中确实可见的信息，不要猜测或补充图外内容。",
].join("");

interface ChatCompletion {
  choices?: { message?: { content?: unknown } }[];
}

async function requestDescription(
  images: readonly TaskImage[],
  input: { userId: string; runId: string; signal: AbortSignal },
  reasoningEffort?: "minimal",
) {
  const env = getServerEnvironment();
  const secret = env.RELAY_AGENT_SERVICE_SECRET_CURRENT;
  if (!secret) throw new Error("DSH_RELAY_UNCONFIGURED");
  const response = await fetch(new URL("/api/internal/agent/chat", env.RELAY_AGENT_URL), {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { authorization: "Bearer " + secret, "content-type": "application/json", "x-zmzai-contract-version": relayAgentContractVersion },
    signal: input.signal,
    body: JSON.stringify({
      userId: input.userId, taskRunId: input.runId, requestId: randomUUID(),
      model: imageReaderModel(), stream: false,
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      messages: [{
        role: "user",
        content: [
          { type: "text", text: DESCRIBE_PROMPT },
          ...images.map(image => ({ type: "image_url", image_url: { url: image.url } })),
        ],
      }],
    }),
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as ChatCompletion | null;
  const content = body?.choices?.[0]?.message?.content;
  return typeof content === "string" && content.trim().length > 0 ? content.trim() : null;
}

/** 把任务附图识别成文字描述。任何失败（读图模型未配置、目录不放行、
 *  上游错误、请求中断）都返回 null，调用方回退到「无法查看图片」提示。 */
export async function describeTaskImages(
  images: readonly TaskImage[],
  input: { userId: string; runId: string; signal: AbortSignal },
): Promise<string | null> {
  if (!images.length) return null;
  try {
    // minimal 与对话续答同策略：GLM 系上游翻译为关闭思考，识别更快更省；
    // 若模型目录未放行 minimal，再按默认推理档重试一次。
    return await requestDescription(images, input, "minimal") ?? await requestDescription(images, input);
  } catch {
    return null;
  }
}
