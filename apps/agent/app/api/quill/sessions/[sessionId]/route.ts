import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/session";
import { apiError, unauthenticated } from "@/lib/api-error";
import { readProductEvents } from "@/lib/runtime/events/bus";
import { defaultStore } from "@/lib/runtime/session/service";
import { getSessionProjectAccess } from "@/lib/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return unauthenticated();
  const { sessionId } = await context.params;
  const session = await defaultStore.getSession(sessionId);
  if (!session || (session.userId !== user.id && !(await getSessionProjectAccess(sessionId, user.id)))) return apiError("SESSION_NOT_FOUND", 404, "会话不存在或无权访问");
  if (new URL(request.url).searchParams.get("view") === "workbench") {
    // Capture the event boundary first. DSH persists a text part as empty until
    // it is flushed. Recover its prefix before subscribing after lastSeq.
    const events = await readProductEvents(sessionId, 0, 5_000);
    const partial = new Map<string, string>();
    for (const event of events) {
      if (event.type === "message.part.updated" && event.data.part.type === "text") {
        partial.set(event.data.part.id, event.data.part.text);
      } else if (event.type === "message.part.delta") {
        const { partId, delta } = event.data;
        partial.set(partId, (partial.get(partId) ?? "") + delta);
      }
    }
    const messages = (await defaultStore.getMessages(sessionId)).map(({ info, parts }) => ({
      info,
      parts: parts.map(part => {
        if (part.type === "file" && part.url?.startsWith("data:")) return { ...part, url: "" };
        if (part.type === "text" && !part.text) return { ...part, text: partial.get(part.id) ?? "" };
        return part;
      }),
    }));
    return NextResponse.json({
      session, messages, lastSeq: events.at(-1)?.seq ?? 0,
      events: events.filter(event => !event.type.startsWith("message.")),
    }, { headers: { "cache-control": "no-store" } });
  }
  const [messages, events] = await Promise.all([defaultStore.getMessages(sessionId), readProductEvents(sessionId, 0, 5_000)]);
  return NextResponse.json({ session, messages, events }, { headers: { "cache-control": "no-store" } });
}
