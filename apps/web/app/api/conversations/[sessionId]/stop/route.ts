import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { AgentRequestError, stopAgentConversation } from "@/lib/agent-client";

const schema = z.object({ runId: z.string().regex(/^run_[a-zA-Z0-9_-]+$/) }).strict();

export async function POST(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const { sessionId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!/^ses_[a-zA-Z0-9_-]+$/.test(sessionId) || !parsed.success) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }
  try {
    await stopAgentConversation(user.id, sessionId, parsed.data.runId);
    return NextResponse.json({ accepted: true }, { status: 202 });
  } catch (error) {
    const status = error instanceof AgentRequestError ? error.status : 503;
    return NextResponse.json({ error: "无法停止本轮回复" }, { status: [404, 409].includes(status) ? status : 503 });
  }
}
