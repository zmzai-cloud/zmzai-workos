import { expect, it, vi } from "vitest";
import { ApprovalGrantModel } from "@/models/approval";
import { workosCreateNoteTool, workosReadNoteTool } from "@/lib/workos-domain-tools";
import { executeTool } from "./tools";

type Context = Parameters<typeof executeTool>[0];

function context(): Context {
  return {
    allowBatch: true,
    assertActive: vi.fn().mockResolvedValue(undefined),
    run: { userId: "owner", sessionId: "ses_a", taskId: "task_a", workspaceId: "ws_a" },
    transcript: { tool: vi.fn().mockResolvedValue(undefined) },
    tools: [],
    rules: [{ permission: "*", pattern: "*", action: "ask" }],
    signal: new AbortController().signal,
  } as unknown as Context;
}

it("does not dispatch a connector when its continuing grant is revoked during the active-run check", async () => {
  const ctx = context();
  const execute = vi.fn();
  ctx.tools = [{
    ...workosCreateNoteTool, id: "connector_1", execute,
    permission: () => ({ permission: "connector", patterns: ["calendar"] }),
  }];
  const grant = vi.spyOn(ApprovalGrantModel, "findOne").mockReturnValue({
    select: () => ({ lean: async () => ({ grantId: "grant_a" }) }),
  } as never);
  const valid = vi.spyOn(ApprovalGrantModel, "exists").mockResolvedValue(null);
  try {
    const result = await executeTool(ctx, { kind: "tool", name: "connector_1", callId: "call_1", args: { title: "会议" } });
    expect(grant).toHaveBeenCalledWith(expect.objectContaining({ resourceScope: { $all: ["connector_1:calendar"] } }));
    expect(valid).toHaveBeenCalledWith(expect.objectContaining({ grantId: "grant_a", revokedAt: null, grantedBy: "owner" }));
    expect(result).toEqual({ error: expect.stringContaining("授权已失效") });
    expect(execute).not.toHaveBeenCalled();
  } finally {
    grant.mockRestore();
    valid.mockRestore();
  }
});

it("rejects a batch sent to a read-only retry even if the model invents the tool", async () => {
  const ctx = context();
  ctx.allowBatch = false;
  const result = await executeTool(ctx, { kind: "tool", name: "workos_batch", callId: "call_1",
    args: { items: [{ tool: "workos_create_note", input: { title: "禁止写入" } }] } });
  expect(result).toEqual({ error: expect.stringContaining("只读") });
  expect(ctx.transcript.tool).not.toHaveBeenCalled();
});

it("returns the full document to DSH and stores only the summary in replay events", async () => {
  const ctx = context();
  ctx.tools = [workosReadNoteTool];
  const read = vi.spyOn(workosReadNoteTool, "execute").mockResolvedValue({
    title: "读取会议纪要", output: "私有笔记的完整内容", metadata: { noteId: "note_1" },
  });
  try {
    const result = await executeTool(ctx, {
      kind: "tool", name: workosReadNoteTool.id, args: { noteId: "note_1" }, callId: "read",
    });
    expect(result).toEqual({ output: "私有笔记的完整内容" });
    expect(ctx.transcript.tool).toHaveBeenLastCalledWith(expect.any(String), "read", "workos_read_note",
      expect.objectContaining({ status: "completed", output: "读取会议纪要" }));
  } finally {
    read.mockRestore();
  }
});
