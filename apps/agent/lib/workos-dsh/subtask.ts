import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { createProductSession, defaultStore } from "@/lib/runtime/session/service";
import type { SessionInfo } from "@/lib/runtime/session/types";
import { finalAssistantText } from "@/lib/structured-output";
import { cancelRunForSession, createRunForTask, createTaskForSession, taskForSession } from "@/lib/task-run-control";
import type { WorkspaceTool } from "@/lib/workspace-tool";
import { RunModel } from "@/models/run";
import type { Transcript } from "./transcript";

// Only execution turns register this tool. Children are independent read-only
// sessions with their own run, budget, transcript and cancellation boundary.
export function subtaskTool(parent: SessionInfo, parentRunId: string, transcript: Transcript,
  signal: AbortSignal, assertActive: () => Promise<void>): WorkspaceTool {
  return {
    id: "task", label: "委派研究",
    description: "将独立资料核实委派给只读子任务。仅传递必要背景。子任务无法读取父任务文件，不得要求它写入或继续委派。",
    parameters: z.object({
      description: z.string().trim().min(1).max(240),
      prompt: z.string().trim().min(1).max(8192),
    }),
    permission: () => ({ permission: "task", patterns: ["explore"] }),
    async execute({ prompt, description }) {
      const task = await taskForSession(parent.id);
      if (task?.activeRunId !== parentRunId) throw new Error("DSH_STALE_PARENT");
      const session = await createProductSession({
        store: defaultStore, userId: parent.userId, workspaceId: parent.workspaceId,
        parentId: parent.id, agent: "explore", title: description, model: parent.model,
        permission: parent.permission,
      });
      const child = await createTaskForSession({ session, goal: prompt, title: description, projectId: task.projectId, source: "research" });
      await assertActive();
      const run = await createRunForTask({ task: child, session, parentRunId });
      const started = Date.now();
      let success = false;
      try {
        await transcript.subtask(session.id, description, prompt);
        await transcript.emit({ type: "subagent.started", data: { id: session.id, agent: "explore", task: description, parentSessionId: parent.id } });
        await assertActive();
        const { dispatchTask } = await import("./dispatch");
        await dispatchTask(session, run, { text: prompt, research: true });
        while (true) {
          await delay(400, undefined, { signal });
          const current = await RunModel.findOne({ runId: run.runId }).select({ status: 1 }).lean();
          if (current?.status === "succeeded") break;
          if (!current || !["created", "running", "waiting_approval"].includes(current.status)) throw new Error("DSH_CHILD_FAILED");
        }
        const output = finalAssistantText(await defaultStore.getMessages(session.id));
        if (!output) throw new Error("DSH_EMPTY_CHILD");
        success = true;
        return { title: description, output: output.slice(0, 8192), metadata: { childSessionId: session.id } };
      } finally {
        if (!success) await cancelRunForSession(session.id, "父任务已停止或子任务未能完成");
        await transcript.emit({ type: "subagent.finished", data: {
          id: session.id, state: success ? "completed" : "error", durationMs: Date.now() - started,
        } });
      }
    },
  };
}
