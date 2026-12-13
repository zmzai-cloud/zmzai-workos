import { NextRequest } from "next/server";
import { getServerEnvironment } from "@/config/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Only browser-facing APIs. The auth, internal service, external v1 and developer
// login endpoints are deliberately not reachable through this gateway.
const routes = new Set([
  "api-keys", "artifacts", "audit", "automations", "connectors", "ipaas",
  "models", "projects", "quill", "research", "runs", "shared", "skills",
  "tasks", "webhooks", "workspaces",
]);

async function forward(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const group = pathname.split("/")[2];
  if (!routes.has(group) || /%2f|%5c|%2e|%25/i.test(pathname)) {
    return new Response(null, { status: 404 });
  }
  const env = getServerEnvironment();
  if (!env) return new Response(null, { status: 503 });
  const { method, signal } = request;
  const write = method !== "GET" && method !== "HEAD";
  if (write && request.headers.has("origin") &&
      URL.parse(request.headers.get("origin")!)?.host !== request.headers.get("host")) {
    return new Response(null, { status: 403 });
  }
  const headers = new Headers();
  for (const key of ["content-type", "accept", "idempotency-key", "range", "last-event-id", "if-match"]) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }
  const cookie = request.cookies.get(env.SESSION_COOKIE_NAME);
  if (cookie) headers.set("cookie", cookie.name + "=" + encodeURIComponent(cookie.value));
  const target = new URL(pathname + search, env.AGENT_INTERNAL_URL);
  try {
    const init: RequestInit & { duplex: "half" } = {
      method, headers, signal, redirect: "manual", cache: "no-store",
      body: write ? request.body : null, duplex: "half",
    };
    const upstream = await fetch(target, init);
    const output = new Headers({ "cache-control": "private, no-store", "x-accel-buffering": "no" });
    for (const key of ["content-type", "content-disposition", "content-range", "accept-ranges",
      "content-security-policy", "x-content-type-options", "etag", "retry-after"]) {
      const value = upstream.headers.get(key);
      if (value) output.set(key, value);
    }
    if (/^(text\/html|image\/svg\+xml|application\/xhtml\+xml)/i.test(output.get("content-type") || "")) {
      output.append("content-security-policy", "sandbox allow-scripts");
    }
    if (output.get("content-type")?.startsWith("text/event-stream")) {
      output.set("cache-control", "private, no-store, no-transform");
    }
    if (pathname === "/api/quill/logout") {
      for (const value of upstream.headers.getSetCookie()) output.append("set-cookie", value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: output });
  } catch {
    return Response.json({ error: "任务服务暂时不可用" }, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as DELETE, forward as PATCH, forward as HEAD };
