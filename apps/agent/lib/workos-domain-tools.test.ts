import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ env: vi.fn(), activeRun: vi.fn() }));
vi.mock("@/config/env", () => ({ getServerEnvironment: m.env }));
vi.mock("@/lib/task-run-control", () => ({ activeRunIdForSession: m.activeRun }));

import { workosReadTodoTool, workosSearchTool, batchParameters, resolveWorkosDomainTools, workosCreateNoteTool, workosCreateTodoTool, workosUpdateNoteTool, workosUpdateTodoTool } from "./workos-domain-tools";

const ctx = { sessionId: "ses_1", userId: "507f1f77bcf86cd799439011", workspaceId: "ws_1", toolCallId: "call_1" };

beforeEach(() => {
  vi.resetAllMocks();
  m.env.mockReturnValue({ WORKOS_INTERNAL_URL: "https://workos.test", WORKOS_SERVICE_SECRET_CURRENT: "secret" });
  m.activeRun.mockResolvedValue("run_1");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

it("registers domain tools with creation free of approval", () => {
  const tools = resolveWorkosDomainTools();
  expect(tools.map((tool) => tool.id)).toEqual(["workos_create_note", "workos_create_todo", "workos_search", "workos_read_note", "workos_read_todo", "workos_update_note", "workos_update_todo"]);
  expect(workosCreateNoteTool.permission!({ title: "t", markdown: "" })).toBeNull();
  expect(workosCreateTodoTool.permission!({ title: "t", description: "", dueAt: null })).toBeNull();
});

it("update tools map to an ask-class permission carrying the proposal args", () => {
  const notePermission = workosUpdateNoteTool.permission!({ noteId: "note_1", markdown: "新正文", expectedRevision: 4 });
  expect(notePermission).toMatchObject({ permission: "workos", patterns: [expect.stringMatching(/^update_note:note_1:[a-f0-9]{64}$/)] });
  expect(notePermission!.metadata).toMatchObject({ action: "update_note", noteId: "note_1", markdown: "新正文", expectedRevision: 4 });

  const todoPermission = workosUpdateTodoTool.permission!({ todoId: "todo_1", status: "done" });
  expect(todoPermission).toMatchObject({ permission: "workos", patterns: [expect.stringMatching(/^update_todo:todo_1:[a-f0-9]{64}$/)] });
  expect(todoPermission!.metadata).toMatchObject({ action: "update_todo", todoId: "todo_1", status: "done" });
});

it("binds note approval to both the revision and proposed content", () => {
  const proposal = { noteId: "note_1", markdown: "新正文", expectedRevision: 4 };
  const patterns = workosUpdateNoteTool.permission!(proposal)!.patterns;
  expect(workosUpdateNoteTool.permission!({ ...proposal })!.patterns).toEqual(patterns);
  expect(workosUpdateNoteTool.permission!({ ...proposal, expectedRevision: 5 })!.patterns).not.toEqual(patterns);
  expect(workosUpdateNoteTool.permission!({ ...proposal, markdown: "其他改写" })!.patterns).not.toEqual(patterns);
  expect(workosUpdateNoteTool.permission!({ ...proposal, title: "新标题" })!.patterns).not.toEqual(patterns);
  expect(workosUpdateTodoTool.permission!({ todoId: "todo_1", status: "open" })!.patterns).not.toEqual(
    workosUpdateTodoTool.permission!({ todoId: "todo_1", status: "done" })!.patterns,
  );
});

it("create_note posts an idempotent action and surfaces the noteId", async () => {
  const { calls } = stubFetch([{ body: { ok: true, actionId: "act_1", replayed: false, result: { noteId: "note_9" } } }]);
  const outcome = await workosCreateNoteTool.execute({ title: "整理的想法", markdown: "内容" }, ctx as never);
  expect(calls[0].url).toBe("https://workos.test/api/internal/agent/actions");
  const body = JSON.parse(String(calls[0].init.body));
  expect(body).toMatchObject({ userId: ctx.userId, sessionId: "ses_1", runId: "run_1", callId: "call_1", workspaceId: "ws_1", type: "create_note", title: "整理的想法" });
  expect(outcome.metadata).toMatchObject({ kind: "workos_note", noteId: "note_9" });
  expect(outcome.output).toContain("note_9");
});

it("update_note dispatches the proposal revision without refreshing it after approval", async () => {
  const { calls } = stubFetch([
    { body: { ok: true, actionId: "act_2", replayed: false, result: { noteId: "note_1", revision: 5 } } },
  ]);
  const outcome = await workosUpdateNoteTool.execute({ noteId: "note_1", markdown: "新正文", expectedRevision: 4 }, ctx as never);
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ type: "update_note", expectedRevision: 4 });
  expect(outcome.metadata).toMatchObject({ kind: "workos_note", noteId: "note_1", updated: true });
  expect(workosUpdateNoteTool.permission!({ noteId: "note_1", markdown: "新正文", expectedRevision: 4 })?.metadata).toMatchObject({ expectedRevision: 4 });
});

it("rejects a proposal missing its original revision", () => {
  expect(workosUpdateNoteTool.parameters.safeParse({ noteId: "note_1", markdown: "新正文" }).success).toBe(false);
});

it("surfaces edits made during approval as a conflict rather than overwriting them", async () => {
  const { calls } = stubFetch([{ status: 409, body: { error: "REVISION_CONFLICT", current: { revision: 9 } } }]);
  await expect(workosUpdateNoteTool.execute({ noteId: "note_1", markdown: "新正文", expectedRevision: 4 }, ctx as never)).rejects.toThrow("重新读取最新版本");
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0].init.body)).expectedRevision).toBe(4);
});

it("replayed actions are reported without re-creating anything", async () => {
  const { calls } = stubFetch([{ body: { ok: true, actionId: "act_1", replayed: true, result: { todoId: "todo_9" } } }]);
  const outcome = await workosCreateTodoTool.execute({ title: "提醒", description: "", dueAt: null }, ctx as never);
  expect(calls).toHaveLength(1);
  expect(outcome.metadata).toMatchObject({ kind: "workos_todo", todoId: "todo_9", replayed: true });
});

it("refuses writes without a stable tool call identity", async () => {
  const { calls } = stubFetch([{ body: { ok: true } }]);
  await expect(workosCreateTodoTool.execute({ title: "x" }, { ...ctx, toolCallId: undefined } as never)).rejects.toThrow("稳定 toolCallId");
  expect(calls).toHaveLength(0);
});

it("pins search and todo reads to the session and preserves partial results", async () => {
  const todo = { todoId: "todo_1", title: "复查", state: "private", status: "open", dueAt: null, description: "复查进度", updatedAt: "2026-12-01T00:00:00Z" };
  const { calls } = stubFetch([
    { body: { notes: [], todos: [{ ...todo, snippet: "复查" }], failedSources: ["notes"] } },
    { body: { item: todo } },
  ]);
  expect(workosSearchTool.parameters.safeParse({ query: "复查", userId: "other" }).success).toBe(false);
  const result = await workosSearchTool.execute({ query: "复查" }, ctx);
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ userId: ctx.userId, workspaceId: ctx.workspaceId, query: "复查" });
  expect(result.output).toContain("todo_1");
  expect(result.output).toContain("笔记搜索失败");
  expect(result.output).not.toContain("复查进度");
  const read = await workosReadTodoTool.execute({ todoId: "todo_1" }, ctx);
  expect(new URL(calls[1].url).searchParams.get("workspaceId")).toEqual("ws_1");
  expect(read.output).toContain("复查进度");
  expect(read.output).not.toContain("private");
});

it("validates every batch item before writing and separates omitted and cleared deadlines", () => {
  const first = { tool: "workos_create_todo", input: { title: "采购" } };
  expect(batchParameters.safeParse({ items: [first, { tool: "workos_update_note", input: { noteId: "note_1", markdown: "新内容" } }] }).success).toBe(false);
  expect(batchParameters.safeParse({ items: [first, { tool: "workos_update_todo", input: { todoId: "todo_1" } }] }).success).toBe(false);
  expect(batchParameters.safeParse({ items: [first, { tool: "connector", input: {} }] }).success).toBe(false);
  expect(batchParameters.safeParse({ items: [first, { tool: "workos_create_todo", input: { title: "会议", dueAt: "bad-date" } }] }).success).toBe(false);
  expect(batchParameters.safeParse({ items: Array(9).fill(first) }).success).toBe(false);
  const change = { todoId: "todo_1", status: "done" };
  expect(workosUpdateTodoTool.permission(change)?.patterns).not.toEqual(workosUpdateTodoTool.permission({ ...change, dueAt: null })?.patterns);
});
