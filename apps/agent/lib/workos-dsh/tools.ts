import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { evaluateRules, type Ruleset } from "@/lib/runtime/permission/ruleset";
import { newPartId } from "@/lib/runtime/session/ids";
import { type PermissionRequest } from "@/lib/runtime/permission/requests";
import { ApprovalRequestModel, ApprovalGrantModel } from "@/models/approval";
import type { RunRecord } from "@/models/run";
import { getProjectAccess, canEditProject } from "@/lib/project-access";
import { TaskModel } from "@/models/task";
import { approvalWindowMs } from "./approval-window";
import { batchParameters, workosReadTools } from "@/lib/workos-domain-tools";
import type { WorkspaceTool } from "@/lib/workspace-tool";
import type { Transcript } from "./transcript";

export type ToolCall = { kind: "tool"; name: string; args: unknown; callId: string };
type Context = {
  run: RunRecord; transcript: Transcript; rules: Ruleset; tools: WorkspaceTool[];
  allowBatch: boolean; signal: AbortSignal; assertActive: () => Promise<void>;
};

export const projectActions = new Set(["read", "edit", "glob", "grep", "webfetch", "bash", "task"]);

async function ask(ctx: Context, request: PermissionRequest) {
  const { run, transcript, signal } = ctx;
  const filter = { runId: run.runId, taskId: run.taskId, requestId: request.id, requesterId: run.userId };
  await transcript.emit({ type: "session.status", data: { status: "waiting_permission" } });
  await transcript.emit({ type: "permission.asked", data: { request } });
  while (true) {
    const row = await ApprovalRequestModel.findOne(filter).lean();
    if (!row) throw new Error("DSH_APPROVAL_MISSING");
    if (row.status === "pending" && Date.now() >= row.createdAt.getTime() + approvalWindowMs) {
      const expired = await ApprovalRequestModel.updateOne({ ...filter, status: "pending" }, { $set: { status: "expired" } });
      if (!expired.matchedCount) continue; // A decision won before expiry.
      throw new Error("DSH_APPROVAL_TIMEOUT");
    }
    if (row.status !== "pending") {
      await ctx.assertActive();
      let authorized = row.decidedBy === run.userId;
      if (!authorized && row.decidedBy && !row.grantId && projectActions.has(request.permission)) {
        const task = await TaskModel.findOne({ taskId: run.taskId }).select({ projectId: 1 }).lean();
        const access = task?.projectId && await getProjectAccess(task.projectId, row.decidedBy);
        authorized = !!access && canEditProject(access.role);
      }
      const approved = row.status === "approved" && authorized && (!row.grantId || request.permission === "connector");
      const reply = approved ? (row.grantId ? "always" : "once") : "reject";
      await transcript.emit({ type: "permission.replied", data: { id: request.id, reply } });
      await transcript.emit({ type: "session.status", data: { status: "running" } });
      if (!approved) return { error: "用户拒绝了本次操作，请勿重复提交。" + (row.feedback ?? "") };
      return { grantId: row.grantId };
    }
    await delay(350, undefined, { signal });
  }
}

export async function executeTool(ctx: Context, call: ToolCall) {
  if (call.name !== "workos_batch") return executeSingle(ctx, call);
  if (!ctx.allowBatch) return { error: "只读回复不能执行批量操作。" };
  const batch = batchParameters.safeParse(call.args);
  if (!batch.success) return { error: "批量参数无效，未执行任何修改。请检查每项参数，单批最多 8 项。" };

  // Each item has its own approval card, tool state and durable action key.
  const results = [];
  const key = createHash("sha256").update(call.callId).digest("hex");
  for (const [index, item] of batch.data.items.entries()) {
    const result = await executeSingle(ctx, {
      kind: "tool", name: item.tool, args: item.input, callId: `workos_batch_${key}_${index}`,
    }, true);
    results.push({ index: index + 1, tool: item.tool, ...result });
    if ("error" in result) break;
  }
  const skipped = batch.data.items.length - results.length;
  return { output: JSON.stringify({ results, skipped }) };
}

async function executeSingle(ctx: Context, call: ToolCall, batch = false) {
  const { transcript, run } = ctx;
  const tool = ctx.tools.find(t => t.id === call.name);
  const parsed = tool?.parameters.safeParse(call.args);
  if (!tool || !parsed?.success) return { error: "工具不存在或参数不合法，请核对后再试。" };
  const input = parsed.data;
  const id = newPartId();
  const start = new Date().toISOString();
  const { name, callId } = call;
  const sessionId = run.sessionId;
  await ctx.assertActive();
  await transcript.tool(id, callId, name, { status: "running", title: tool.label, input, time: { start } });
  const fail = async (error: string) => {
    await transcript.tool(id, callId, name, { status: "error", input, error, time: { start, end: new Date().toISOString() } });
    return { error };
  };
  const permission = tool.permission(input);
  let grantId: string | null = null;
  if (permission) {
    const decisions = permission.patterns.map(pattern => evaluateRules([ctx.rules], permission.permission, pattern));
    if (decisions.includes("deny")) return fail("工作区禁止该操作。");
    // Include the registered tool ID so two same-named connectors do not share grants.
    const scope = permission.permission === "connector" ? permission.patterns.map(pattern => name + ":" + pattern) : [];
    const granted = scope.length ? await ApprovalGrantModel.findOne({
      taskId: run.taskId, grantedBy: run.userId, action: "connector", allowContinuation: true,
      resourceScope: { $all: scope }, revokedAt: null, expiresAt: { $gt: new Date() },
    }).select({ grantId: 1 }).lean() : null;
    grantId = granted?.grantId ?? null;
    if (!grantId && (batch || !decisions.length || decisions.includes("ask"))) {
      const decision = await ask(ctx, {
        ...permission, sessionId, id: "dsh_" + randomUUID(), always: scope,
        tool: { messageId: transcript.assistant.id, callId },
      });
      if (decision.error) return fail(decision.error);
      grantId = decision.grantId ?? null;
    }
  }
  await ctx.assertActive();
  if (grantId && !await ApprovalGrantModel.exists({
    grantId, taskId: run.taskId, grantedBy: run.userId, action: "connector",
    allowContinuation: true, revokedAt: null, expiresAt: { $gt: new Date() },
  })) return fail("连接器授权已失效，请重新申请确认。");
  let result;
  try {
    result = await tool.execute(input, {
      sessionId, userId: run.userId, workspaceId: run.workspaceId, workosRunId: run.runId, toolCallId: callId,
    });
  } catch (error) {
    if (workosReadTools.includes(tool)) return fail("搜索或读取失败，请核对目标和工作区后重试。");
    if (error instanceof Error && error.message.includes("REVISION_CONFLICT")) return fail("笔记版本已改变，请重新读取并申请确认。");
    return fail("工具调用未确认成功，请核对结果，避免重复写入。");
  }
  // Full documents go to the model only. Replays and tool cards need a summary.
  const output = workosReadTools.includes(tool) ? result.title : result.output.slice(0, 2_000);
  await transcript.tool(id, callId, name, { ...result, output, status: "completed", input, time: { start, end: new Date().toISOString() } });
  if (result.metadata?.outcome === "unknown") throw new Error("DSH_SIDE_EFFECT_UNKNOWN");
  return { output: result.output };
}
