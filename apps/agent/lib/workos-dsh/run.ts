import { finalizeInterruptedRun } from "@/lib/runtime/session/recovery";
import { type SessionInfo } from "@/lib/runtime/session/types";
import { setTimeout as delay } from "node:timers/promises";
import { ProductSeqModel } from "@/lib/runtime/events/mongo-models";
import { productEventLog } from "@/lib/runtime/events/product-event-log";
import { mongoSessionStore } from "@/lib/runtime/session/mongo-store";
import { ProductSessionModel } from "@/lib/runtime/session/mongo-models";
import { ApprovalRequestModel } from "@/models/approval";
import { IdempotencyModel } from "@/models/idempotency";
import { WorkspaceBudgetPolicyModel } from "@/models/workspace-budget-policy";
import { TaskModel } from "@/models/task";
import { RunModel, type RunRecord } from "@/models/run";
import { getWorkspace } from "@/lib/workspaces";
import { workspaceInstructions } from "@/lib/workspace-instructions";
import { resolveWorkosDomainTools, workosReadTools } from "@/lib/workos-domain-tools";
import { resolveWorkspaceConnectorTools } from "@/lib/mcp-connector-tools";
import { resolveMemoryTools } from "@/lib/memory/search-tool";
import { memoryContextForAttempt } from "@/lib/memory/attempt-context";
import { createMemoryRetainHook } from "@/lib/memory/retain-hook";
import { takeMemoryAttempt } from "@/lib/memory/attempt-run";
import { Transcript, legacyHistory } from "./transcript";
import type { TaskPrompt } from "./dispatch";
import { executionDefaults } from "@/lib/runtime/permission/defaults";
import { taskTools } from "./task-tools";
import { qualityGateFailureReason, latestQaCheckStatus } from "@/lib/task-quality-gate";
import { describeTaskImages, imageReaderModel } from "./image-reading";
import { runWorker } from "./worker";

// Mongo creates indexes asynchronously on a fresh database. Before accepting
// concurrent first requests, wait for uniqueness on every allocated resource.
export async function ensureWorkosCreationIndexes() {
  await Promise.all([IdempotencyModel.init(), ProductSessionModel.init(), TaskModel.init(), RunModel.init(), WorkspaceBudgetPolicyModel.init()]);
}

const expires = () => new Date(Date.now() + 60_000);
const failure = { name: "WorkosDshError", message: "本轮对话中断，请核对已保存的成果后重试。" };

export async function startWorkosRun(session: SessionInfo, run: RunRecord, prompt: string, repeat?: { promptId: string; label: string }, task?: TaskPrompt) {
  const { userId, workspaceId, id: sessionId } = session;
  const { runId } = run;
  const research = !!task && (task.research || task.agent === "explore" || session.agent === "explore" || !!session.parentId ||
    !!await TaskModel.exists({ taskId: run.taskId, source: "research" }));
  const started = Date.now();
  const taskRef = { taskId: run.taskId, revision: run.attempt };
  const mode = !task ? "conversation" : research ? "research" : "execution";
  const readOnly = !!repeat || !!research;
  const identity = { sessionId, userId, workspaceId };
  const transcript = new Transcript(session, repeat?.label ?? prompt);
  const active = { ...identity, runId, active: true };
  const lease = { ...identity, leaseOwner: "workos-dsh:" + runId };
  // A previous run can be finishing its final checkpoint just as the next
  // request arrives. Do not steal its lease or dispatch an idempotent replay.
  for (let i = 0; i < 50; i++) {
    if (!await RunModel.exists({ ...active, status: "created" })) return;
    const owned = await ProductSessionModel.findOneAndUpdate(
      { ...identity, leaseOwner: null }, { $set: { leaseOwner: lease.leaseOwner, leaseExpiresAt: expires() } },
    ).lean();
    if (owned) {
      // Capture a durable replay boundary before emitting even the first status.
      const counter = await ProductSeqModel.findOne({ sessionId }).lean();
      const claimed = await RunModel.updateOne({ ...active, status: "created" }, { $set: {
        dshMode: mode, dshPhase: "running", dshPromptId: repeat?.promptId ?? transcript.user.id, dshStartSeq: counter?.seq ?? 0,
      } });
      if (!claimed.matchedCount) {
        await ProductSessionModel.updateOne(lease, { $set: { leaseOwner: null, leaseExpiresAt: null } });
        return;
      }
      void execute(!!owned.workosDshInitialized).catch(() => console.error("WorkOS DSH cleanup failed", runId));
      return;
    }
    if (await ProductSessionModel.exists(lease)) return;
    await delay(100);
  }
  // Never leave a newly allocated run active when the old lease is stuck.
  if (await RunModel.exists({ ...active, status: "created" })) {
    await transcript.emit({ type: "session.status", data: { status: "running" } });
    await transcript.emit({ type: "session.error", data: failure });
  }
  throw new Error("DSH_SESSION_BUSY");

  async function execute(initialized: boolean) {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60_000)]);
    const running = { ...active, status: { $in: ["running", "waiting_approval"] as const } };
    const liveLease = () => ({ ...lease, leaseExpiresAt: { $gt: new Date() } });
    async function assertActive() {
      signal.throwIfAborted();
      if (!await RunModel.exists({ ...running, dshPhase: "running" }) || !await ProductSessionModel.exists(liveLease())) throw new Error("DSH_STALE_RUN");
      signal.throwIfAborted();
    }
    // Stop requests can land on another process. Poll even while the relay
    // is silent, and fence tool dispatch and completion separately in Mongo.
    let polling = false;
    const watch = setInterval(async () => {
      if (polling || signal.aborted) return;
      polling = true;
      try {
        if (await RunModel.exists({ ...active, dshPhase: { $in: ["stopping", "pausing"] } })) controller.abort();
      } catch { controller.abort(); }
      finally { polling = false; }
    }, 400);
    const heartbeat = setInterval(async () => {
      try {
        const result = await ProductSessionModel.updateOne(liveLease(), { $set: { leaseExpiresAt: expires() } });
        if (!result.matchedCount) controller.abort();
      } catch { controller.abort(); }
    }, 10_000);
    let began = false;
    let completed = false;
    try {
      await transcript.emit({ type: "session.status", data: { status: "running" } });
      const [history, ws] = await Promise.all([
        initialized ? "" : legacyHistory(sessionId), getWorkspace(userId, workspaceId),
      ]);
      await transcript.begin(ws?.defaultModel, task?.images);
      began = true;
      await assertActive();
      if (!ws) throw new Error("DSH_NO_WORKSPACE");
      if (task) await transcript.emit({ type: "task.started", data: {
        ...taskRef, goal: prompt, steps: [], acceptanceCriteria: [],
      } });
      // 带图任务：先用多模态读图模型（默认 glm-5.3-flash）把图片转成文字，
      // 主通道保持纯文本。识别失败则回退到「无法查看」提示，不阻塞任务。
      const imageNotes = task?.images?.length
        ? await describeTaskImages(task.images, { userId, runId, signal })
        : null;
      const [instructions, memory, connectors] = await Promise.all([
        workspaceInstructions(session, ws), memoryContextForAttempt(session, prompt, true),
        readOnly ? [] : resolveWorkspaceConnectorTools({ userId, workspaceId, connectorIds: ws.connectorIds }),
      ]);
      await runWorker({
        run, transcript, signal, assertActive, initialized, history,
        prompt: repeat ? "请重新回答以下问题，仅提供回复，不得执行修改或声称已重复操作。\n" + prompt : prompt,
        model: ws.defaultModel, steps: ws.steps, mode,
        instructions: [
          instructions, memory,
          task && "先用 glob 查看任务文件，读取所需资料。仅使用已注册工具。交付网页前运行 qa-check，不得编造下载链接。",
          research && "本轮为只读研究，请标明来源和不确定性，禁止执行写操作。",
          task?.images?.length && (imageNotes
            ? `用户附有 ${task.images.length} 张图片，以下内容已由 ${imageReaderModel()} 识别，请以此为准回答，不要凭空猜测图中信息：\n${imageNotes}`
            : "用户附有图片，当前文本通道无法查看图像内容。明确说明此限制，不得猜测图中信息。"),
        ].filter(Boolean).join("\n\n"),
        rules: [
          ...executionDefaults,
          ...(ws.approvalMode === "auto" && !readOnly ? [{ permission: "bash", pattern: "*", action: "allow" as const }] : []),
          ...ws.permission, ...session.permission,
        ],
        allowBatch: !readOnly,
        tools: [
          ...(readOnly ? workosReadTools : [...resolveWorkosDomainTools(), ...resolveMemoryTools(), ...connectors]),
          ...(task ? taskTools(session, runId, transcript, signal, assertActive, !!research) : []),
        ],
        async onReady() {
          const result = await ProductSessionModel.updateOne(liveLease(), { $set: { workosDshInitialized: true } });
          if (!result.matchedCount) throw new Error("DSH_STALE_LEASE");
        },
      });
      await assertActive();
      const finishing = await RunModel.updateOne({ ...running, dshPhase: "running" }, { $set: { dshPhase: "finishing" } });
      if (!finishing.matchedCount) throw new Error("DSH_STOPPED");
      if (task) {
        const events = transcript.deliveryEvents;
        const gate = qualityGateFailureReason(events);
        if (gate) throw new Error(gate);
        await transcript.finish();
        completed = true;
        const paths = new Set(events.flatMap(event => event.type === "file.edited" ? [event.data.path] : []));
        const result = transcript.text.trim();
        await transcript.emit({ type: "task.delivered", data: {
          ...taskRef, result,
          delivery: { outcome: result, changes: [...paths], verification: latestQaCheckStatus(events) === "passed" ? ["网页质量检查通过"] : [], remaining: [] },
          criteria: [], evidenceCount: 0, evidenceIds: [], filesEdited: paths.size, toolCalls: transcript.calls.size, durationMs: Date.now() - started,
        } });
      } else {
        await transcript.finish();
        completed = true;
      }
      if (readOnly) takeMemoryAttempt(sessionId);
      else await createMemoryRetainHook().onRunEnd?.({
        sessionId, workspaceId, agent: session.agent, ok: true, aborted: false,
        newMessages: [{ role: "user", text: prompt }, { role: "assistant", text: transcript.text }],
      });
      if (task) await transcript.emit({ type: "session.summary", data: { kind: "completed", text: transcript.text.slice(0, 2000) } });
      await transcript.emit({ type: "session.status", data: { status: "idle" } });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const unknown = code === "DSH_SIDE_EFFECT_UNKNOWN";
      const reason = unknown
        ? { name: "UnknownOutcome", message: "命令执行结果未知，请先核实沙箱和已保存的成果，再决定是否继续。" }
        : (code === "QA_CHECK_FAILED" || code === "QA_CHECK_REQUIRED")
        ? { name: code, message: "网页质量检查未通过，请修复后重新检查。" }
        : code === "DSH_APPROVAL_TIMEOUT"
        ? { name: "ApprovalExpired", message: "等待确认已超过 5 分钟，本次修改未执行。已完成的操作会保留。" }
        : failure;
      takeMemoryAttempt(sessionId);
      await RunModel.updateOne({ ...running, dshPhase: "running" }, { $set: { dshPhase: "finishing" } });
      const current = await RunModel.findOne(running).lean();
      if (current && await ProductSessionModel.exists(liveLease())) {
        const paused = current.dshPhase === "pausing";
        const stopped = paused || current.dshPhase === "stopping";
        if (!stopped) console.warn("WorkOS DSH run interrupted", runId);
        if (began) await finalizeInterruptedRun({ sessionId, log: productEventLog, store: mongoSessionStore }).catch(() => undefined);
        if (began && !completed) await transcript.finish(stopped ? undefined : reason).catch(() => undefined);
        if (unknown && !stopped) {
          await transcript.emit({ type: "task.blocked", data: { ...taskRef, blocker: {
            kind: "unsafe_replay", message: reason.message, requiredAction: "核实执行结果后发送后续指令", resumable: true,
          } } });
          await transcript.emit({ type: "session.status", data: { status: "waiting_input" } });
        } else if (stopped) {
          if (task && !paused) await transcript.emit({ type: "task.cancelled", data: { ...taskRef, reason: "用户取消任务" } });
          await transcript.emit({ type: "session.summary", data: { kind: "aborted", text: paused ? "用户暂停任务" : "用户停止生成" } });
          await transcript.emit({ type: "session.status", data: { status: "idle" } });
        } else {
          if (task) await transcript.emit({ type: "task.failed", data: { ...taskRef, reason: reason.message } });
          await transcript.emit({ type: "session.error", data: reason });
        }
      }
    } finally {
      clearInterval(watch);
      clearInterval(heartbeat);
      controller.abort();
      await ApprovalRequestModel.updateMany({ runId, status: "pending" }, { $set: { status: "expired" } });
      // If a write failed, leave the lease for the normal crash recovery scan.
      const settled = await RunModel.findOne({ ...identity, runId }).lean();
      if (settled && (!settled.active || settled.status === "paused" || settled.status === "waiting_input")) {
        const released = await ProductSessionModel.findOneAndUpdate(lease,
          { $set: { leaseOwner: null, leaseExpiresAt: null,
            ...(settled.status === "succeeded" ? {} : { queuedPrompts: [] }),
          } }, { new: true }).lean();
        if (released?.queuedPrompts.length && settled.status === "succeeded") {
          const { drainQueuedPrompt } = await import("./dispatch");
          await drainQueuedPrompt(session);
        }
      }
    }
  }
}
