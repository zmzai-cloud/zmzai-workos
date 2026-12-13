import { lookup } from "node:dns/promises";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { isPublicConnectorAddress } from "@/lib/workspace-connectors";
import { z } from "zod";

import type { ToolDef } from "../tools/def";

/** 把 HTML 粗略转成纯文本：去 script/style、块级标签换行、超链接保留目标。
 *  不追求精确——webfetch 的目标是让模型拿到可读内容，不是渲染网页。 */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre|section|article)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{2,}/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

const MAX_RESPONSE_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

// Resolve once and bind the connection to the checked address. Keep the
// original host for the HTTP Host header and TLS certificate verification.
async function readPage(target: URL, signal: AbortSignal) {
  const hostname = target.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(hostname, { all: true });
  if (target.username || target.password || !addresses.length || addresses.some(({ address }) =>
    !isPublicConnectorAddress(address) || address.startsWith("::") || address.startsWith("192.0.2."))) {
    throw new Error("仅支持公网网页");
  }
  const { address, family } = addresses[0];
  const get = target.protocol === "https:" ? httpsGet : httpGet;
  const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    get(target, {
      signal, agent: false, family,
      lookup: (_, __, callback) => callback(null, address, family),
      headers: { "user-agent": "WorkOS/1.0 (webfetch)" },
    }, resolve).on("error", reject);
  });
  // Redirects require a fresh authorization and address check.
  if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
    response.destroy();
    throw new Error("HTTP " + response.statusCode);
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    chunks.push(chunk.subarray(0, MAX_RESPONSE_BYTES - bytes));
    bytes += chunk.length;
    if (bytes > MAX_RESPONSE_BYTES) break;
  }
  return {
    text: Buffer.concat(chunks).toString("utf8"), contentType: response.headers["content-type"] ?? "",
    bytes, truncated: bytes > MAX_RESPONSE_BYTES,
  };
}

export const webfetchTool: ToolDef = {
  id: "webfetch",
  contract: { effect: ["network"], retrySafety: "read_only" },
  label: "抓取网页",
  description:
    "（experimental）抓取一个公网网页并返回文本内容，供分析文档、查阅资料使用。只允许 http(s) 公网地址，私网/本机地址会被拒绝。响应超过 256KB 会被截断。",
  parameters: z.object({
    url: z.string().url().max(2048).refine((value) => /^https?:\/\//i.test(value), { message: "只支持 http/https URL" }),
  }),
  permission: (args) => ({ permission: "webfetch", patterns: [args.url] }),
  async execute(args, ctx) {
    const target = new URL(args.url);
    const { text, contentType, bytes, truncated } = await readPage(target,
      AbortSignal.any([ctx.abort, AbortSignal.timeout(FETCH_TIMEOUT_MS)]));

    let output: string;
    if (/text\/html|application\/xhtml/i.test(contentType)) output = htmlToText(text);
    else output = text.trim();
    if (truncated) output += `\n\n…[内容超过 ${MAX_RESPONSE_BYTES} 字节已截断]…`;

    return {
      title: `抓取 ${target.hostname}`,
      output: output || "（页面无文本内容）",
      metadata: { url: args.url, contentType, bytes, truncated },
    };
  },
};
