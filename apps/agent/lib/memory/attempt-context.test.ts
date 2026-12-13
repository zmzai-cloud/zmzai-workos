import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionInfo } from "@/lib/runtime/session/types";

const mocks = vi.hoisted(() => ({
  ensureRunForQueuedPrompt: vi.fn(),
  recallMemoryContext: vi.fn(),
  retainWithOutcome: vi.fn(),
  recordMemoryEvent: vi.fn(),
  recordRetentionTransition: vi.fn(),
}));

vi.mock("@/lib/task-run-control", () => ({ ensureRunForQueuedPrompt: mocks.ensureRunForQueuedPrompt }));
vi.mock("./recall-context", () => ({ recallMemoryContext: mocks.recallMemoryContext }));
vi.mock("./provider", () => ({ getMemoryProvider: () => ({ retainWithOutcome: mocks.retainWithOutcome }), isMemoryConfigured: () => true }));
vi.mock("./events", () => ({ recordMemoryEvent: mocks.recordMemoryEvent, recordRetentionTransition: mocks.recordRetentionTransition }));
vi.mock("./run-state", () => ({ compareAndSetRetention: vi.fn().mockResolvedValue({ retention: { status: "pending" } }) }));

import { memoryContextForAttempt } from "./attempt-context";
import { takeMemoryAttempt } from "./attempt-run";
import { clearRetainInFlightForTest, createMemoryRetainHook } from "./retain-hook";

const session = { id: "ses_1", workspaceId: "ws_1", userId: "user_1" } as SessionInfo;

beforeEach(() => {
  vi.clearAllMocks();
  takeMemoryAttempt(session.id);
  clearRetainInFlightForTest();
  mocks.recallMemoryContext.mockResolvedValue("memory context");
  mocks.retainWithOutcome.mockResolvedValue("succeeded");
  mocks.recordMemoryEvent.mockResolvedValue({ seq: 1 });
  mocks.recordRetentionTransition.mockResolvedValue(true);
});

describe("memory attempt start", () => {
  it("binds the product Run selected for each actual DSH attempt, including a queued follow-up", async () => {
    mocks.ensureRunForQueuedPrompt
      .mockResolvedValueOnce({ runId: "run_1" })
      .mockResolvedValueOnce({ runId: "run_2" });

    const hook = createMemoryRetainHook();
    const end = (text: string) => hook.onRunEnd!({ sessionId: session.id, workspaceId: session.workspaceId, agent: "default", ok: true, aborted: false, newMessages: [{ role: "user", text }] });

    expect(await memoryContextForAttempt(session, "上次的决定", true)).toBe("memory context");
    await end("first");
    expect(await memoryContextForAttempt(session, "沿用上次的结论", true)).toBe("memory context");
    await end("queued follow-up");
    await vi.waitFor(() => expect(mocks.retainWithOutcome).toHaveBeenCalledTimes(2));
    expect(mocks.retainWithOutcome.mock.calls.map(([call]) => JSON.parse(call.context).runId)).toEqual(["run_1", "run_2"]);
    expect(takeMemoryAttempt(session.id)).toBeNull();
    expect(mocks.ensureRunForQueuedPrompt).toHaveBeenCalledTimes(2);
  });

  it("keeps session-only mode best effort without creating a product Run", async () => {
    expect(await memoryContextForAttempt(session, "previous work", false)).toBe("memory context");
    expect(takeMemoryAttempt(session.id)).toBeNull();
    expect(mocks.ensureRunForQueuedPrompt).not.toHaveBeenCalled();
  });

  it("uses the bound attempt in the actual recall callback and keeps model context when persistence fails", async () => {
    mocks.ensureRunForQueuedPrompt.mockResolvedValue({ runId: "run_exact" });
    mocks.recordMemoryEvent.mockRejectedValue(new Error("database down"));
    mocks.recallMemoryContext.mockImplementation(async (_session, _text, _provider, onReceipt) => {
      await onReceipt({ bankId: "ws_1", status: "hit", hits: [{ memoryId: "mem_1", text: "prefer staging first" }] });
      return "memory context";
    });
    await expect(memoryContextForAttempt(session, "部署偏好", true)).resolves.toBe("memory context");
    expect(mocks.recordMemoryEvent).toHaveBeenCalledWith({
      runId: "run_exact", sessionId: "ses_1", bankId: "ws_1",
      type: "memory.recall_succeeded", payload: { hits: [{ memoryId: "mem_1", text: "prefer staging first" }], usedHitCount: 1 },
    });
  });

  it("records empty, unavailable, and disabled status for the same bound Run", async () => {
    mocks.ensureRunForQueuedPrompt.mockResolvedValue({ runId: "run_exact" });
    for (const status of ["empty", "unavailable", "disabled"] as const) {
      mocks.recallMemoryContext.mockImplementationOnce(async (_session, _text, _provider, onReceipt) => {
        await onReceipt({ bankId: "ws_1", status, hits: [] });
      });
      await memoryContextForAttempt(session, "上次的偏好", true);
    }
    expect(mocks.recordMemoryEvent.mock.calls.map(([call]) => call.type)).toEqual([
      "memory.recall_succeeded", "memory.recall_unavailable", "memory.recall_disabled",
    ]);
  });

  it("attributes queued recall receipts to each exact Run", async () => {
    mocks.ensureRunForQueuedPrompt
      .mockResolvedValueOnce({ runId: "run_1" })
      .mockResolvedValueOnce({ runId: "run_2" });
    mocks.recallMemoryContext.mockImplementation(async (_session, _text, _provider, onReceipt) => {
      await onReceipt({ bankId: "ws_1", status: "empty", hits: [] });
    });
    await memoryContextForAttempt(session, "上次的决定", true);
    await memoryContextForAttempt(session, "沿用之前的约定", true);
    expect(mocks.recordMemoryEvent.mock.calls.map(([call]) => call.runId)).toEqual(["run_1", "run_2"]);
  });

  it("does not wait for receipt persistence before returning model context", async () => {
    mocks.ensureRunForQueuedPrompt.mockResolvedValue({ runId: "run_exact" });
    mocks.recordMemoryEvent.mockImplementation(() => new Promise(() => undefined));
    mocks.recallMemoryContext.mockImplementation(async (_session, _text, _provider, onReceipt) => {
      await onReceipt({ bankId: "ws_1", status: "hit", hits: [{ text: "fact" }] });
      return "memory context";
    });
    await expect(memoryContextForAttempt(session, "上次的偏好", true)).resolves.toBe("memory context");
  });
});

it.each(["你好", "继续", "请分析这张截图", "hello", "把这段话翻译成中文"])("skips automatic recall for %s but keeps the run binding", async text => {
  mocks.ensureRunForQueuedPrompt.mockResolvedValue({ runId: "run_1" });
  expect(await memoryContextForAttempt(session, text, true)).toBeUndefined();
  expect(mocks.recallMemoryContext).not.toHaveBeenCalled();
  expect(mocks.recordMemoryEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "memory.recall_skipped", runId: "run_1" }));
  expect(takeMemoryAttempt(session.id)).toBe("run_1");
});
it.each(["上次决定用什么？", "沿用我的偏好", "What did we decide last time?"])("recalls workspace history for %s", async text => {
  mocks.ensureRunForQueuedPrompt.mockResolvedValue({ runId: "run_1" });
  expect(await memoryContextForAttempt(session, text, true)).toBe("memory context");
});
