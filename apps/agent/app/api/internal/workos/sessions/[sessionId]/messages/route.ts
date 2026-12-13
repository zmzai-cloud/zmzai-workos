import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { startWorkosRun } from "@/lib/workos-dsh/run";
import { connectMongo } from "@/lib/database/mongodb";
import { ensureActiveSessionRunIndex } from "@/lib/active-session-run-index";
import { createRunForTask, createTaskForSession, taskForSession } from "@/lib/task-run-control";
import { isWorkosServiceAuthorized, isWorkosUserId } from "@/lib/workos-service-auth";
import { getOwnedWorkosSession } from "@/lib/workos-session-access";
import { ProductPartModel } from "@/lib/runtime/session/mongo-models";
import { RunModel } from "@/models/run";
import { TaskModel } from "@/models/task";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const owner = z.string().trim().refine(isWorkosUserId);
const schema = z.union([
  z.object({ userId: owner, prompt: z.string().trim().min(1).max(32 * 1024) }).strict(),
  z.object({ userId: owner, repeatRunId: z.string().regex(/^run_[a-zA-Z0-9_-]+$/) }).strict(),
]);

export async function POST(request: NextRequest, context: { params: Promise<{ sessionId: string }> }) {
  if (!isWorkosServiceAuthorized(request)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  const { userId } = parsed.data;
  await connectMongo();
  const { sessionId } = await context.params;
  const session = await getOwnedWorkosSession(sessionId, userId);
  if (!session) return NextResponse.json({ error: "SESSION_NOT_FOUND" }, { status: 404 });
  if (!await ensureActiveSessionRunIndex()) return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  const active = await RunModel.findOne({ sessionId, userId, workspaceId: session.workspaceId, active: true }).sort({ createdAt: -1 }).lean();
  if (active) return NextResponse.json({ error: "ACTIVE_RUN_CONFLICT" }, { status: 409 });
  const latest = await RunModel.findOne({ sessionId, userId, workspaceId: session.workspaceId }).sort({ createdAt: -1, runId: -1 }).lean();
  let prompt: string;
  let repeat: { promptId: string; label: string } | undefined;
  if ("repeatRunId" in parsed.data) {
    if (!latest?.dshPromptId || latest.active || latest.runId !== parsed.data.repeatRunId ||
      !["succeeded", "failed", "cancelled"].includes(latest.status)) {
      return NextResponse.json({ error: "STALE_RUN" }, { status: 409 });
    }
    const record = await ProductPartModel.findOne({ sessionId, messageId: latest.dshPromptId, "part.type": "text" }).lean();
    const part = record?.part as { text?: string } | undefined;
    if (!part?.text) return NextResponse.json({ error: "PROMPT_UNAVAILABLE" }, { status: 409 });
    prompt = part.text;
    repeat = { promptId: latest.dshPromptId, label: latest.status === "failed" ? "重试回复" : "重新生成回复" };
  } else prompt = parsed.data.prompt;
  const existingTask = await taskForSession(sessionId);
  const task = existingTask ?? await createTaskForSession({ session, goal: prompt, source: "api" });
  const candidateRunId = `run_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
  let run;
  try {
    run = await createRunForTask({ task, session, runIdOverride: candidateRunId });
  } catch (error) {
    // The unique active-session Run index also arbitrates first messages
    // whose concurrent requests created different Tasks.
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000 &&
      "keyPattern" in error && typeof error.keyPattern === "object" && error.keyPattern !== null &&
      "sessionId" in error.keyPattern && "active" in error.keyPattern) {
      if (!existingTask) {
        // This request created a draft Task but lost the unique active-session
        // Run race. It has no Run; remove only that untouched draft projection.
        await TaskModel.deleteOne({ taskId: task.taskId, status: "draft", activeRunId: null, latestRunId: null });
      }
      return NextResponse.json({ error: "ACTIVE_RUN_CONFLICT" }, { status: 409 });
    }
    throw error;
  }
  // The unique active-run index arbitrates requests that passed the first read
  // concurrently. Only the caller whose candidate won may dispatch a prompt.
  if (run.runId !== candidateRunId) return NextResponse.json({ error: "ACTIVE_RUN_CONFLICT" }, { status: 409 });
  // Continuing from the conversation view must not turn a read-only research
  // session into a writable one. Regeneration stays text-only in every mode.
  if (repeat) await startWorkosRun(session, run, prompt, repeat);
  else if (task.source === "research" || session.parentId || latest?.dshMode === "research") {
    await startWorkosRun(session, run, prompt, undefined, { text: prompt, research: true });
  } else await startWorkosRun(session, run, prompt);
  return NextResponse.json({ runId: run.runId, status: "queued" }, { status: 202, headers: { "cache-control": "no-store" } });
}
