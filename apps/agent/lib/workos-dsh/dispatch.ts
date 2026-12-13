import type { SessionInfo, QueuedPrompt } from "@/lib/runtime/session/types";
import { ProductSessionModel } from "@/lib/runtime/session/mongo-models";
import type { RunRecord } from "@/models/run";
import { startWorkosRun } from "./run";

export type TaskPrompt = Pick<QueuedPrompt, "text" | "agent" | "images"> & { research?: boolean };

export async function dispatchTask(session: SessionInfo, run: RunRecord, input: TaskPrompt) {
  if (session.id !== run.sessionId || session.workspaceId !== run.workspaceId || session.userId !== run.userId) {
    throw new Error("DSH_RUN_IDENTITY_MISMATCH");
  }
  if (run.status !== "created") {
    if (run.dshMode !== "execution" || input.images?.length || !run.active || run.dshPhase !== "running") throw new Error("DSH_SESSION_BUSY");
    const queued = await ProductSessionModel.updateOne(
      { sessionId: session.id, userId: session.userId, leaseOwner: "workos-dsh:" + run.runId },
      { $push: { queuedPrompts: { text: input.text, agent: input.agent, enqueuedAt: new Date().toISOString() } } },
    );
    if (!queued.matchedCount) throw new Error("DSH_SESSION_BUSY");
    return { queued: true };
  }
  await startWorkosRun(session, run, input.text, undefined, input);
  return { queued: false };
}

export async function drainQueuedPrompt(session: SessionInfo) {
  const { ensureRunForQueuedPrompt } = await import("@/lib/task-run-control");
  const { mongoSessionStore } = await import("@/lib/runtime/session/mongo-store");
  const run = await ensureRunForQueuedPrompt(session);
  if (!run || run.status !== "created") return;
  const next = await mongoSessionStore.dequeuePrompt(session.id);
  if (next) await dispatchTask(session, run, next);
}
