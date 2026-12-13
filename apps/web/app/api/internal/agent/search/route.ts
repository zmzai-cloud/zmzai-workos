import { NextResponse } from "next/server";
import { z } from "zod";
import { isAgentServiceAuthorized, isAgentUserId } from "@/lib/agent-service-auth";
import { connectMongo } from "@/lib/database/mongodb";
import { searchWorkspace } from "@/lib/domain/search";

const input = z.object({
  userId: z.string().refine(isAgentUserId),
  workspaceId: z.string().trim().min(1).max(64),
  query: z.string().trim().min(1).max(120),
}).strict();

export async function POST(request: Request) {
  if (!isAgentServiceAuthorized(request)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_QUERY" }, { status: 400 });
  const { userId, workspaceId, query } = parsed.data;
  await connectMongo();
  const result = await searchWorkspace(userId, query, { limit: 8, agentWorkspaceId: workspaceId });
  return NextResponse.json({
    notes: result.notes.map(({ note: { noteId, title, revision }, snippet }) => ({ noteId, title, revision, snippet })),
    todos: result.todos.map(({ todo: { todoId, title, status, dueAt }, snippet }) => ({ todoId, title, status, dueAt, snippet })),
    failedSources: result.failedSources,
  }, { headers: { "cache-control": "no-store" } });
}
