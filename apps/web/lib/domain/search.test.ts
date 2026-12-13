import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  noteFind: vi.fn(),
  todoFind: vi.fn(),
}));
vi.mock("@/models/note", () => ({ NoteModel: { find: mocks.noteFind } }));
vi.mock("@/models/todo", () => ({ TodoModel: { find: mocks.todoFind } }));
vi.mock("@/config/env", () => ({ getServerEnvironment: () => ({ AGENT_INTERNAL_URL: "https://agent.test", WORKOS_SERVICE_SECRET_CURRENT: "test" }) }));
import { searchWorkspace } from "./search";

const noteDoc = {
  noteId: "note_1", userId: "u1", title: "部署清单", markdown: "先检查 staging 再发生产",
  revision: 1, sourceSessionId: null, createdAt: new Date("2026-10-09T00:00:00Z"), updatedAt: new Date("2026-10-09T00:00:00Z"),
};
const todoDoc = {
  todoId: "todo_1", userId: "u1", title: "复查部署", description: "确认无横向溢出", status: "open", dueAt: null,
  completedAt: null, sourceSessionId: null, createdAt: new Date(), updatedAt: new Date(),
};

const chain = (docs: unknown[]) => ({ sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue(docs) });
const session = { sessionId: "ses_1", title: "部署讨论", workspaceId: "ws_1" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ items: [session], nextCursor: null })));
});
afterEach(() => vi.unstubAllGlobals());

it("empty query returns recent items without regex", async () => {
  mocks.noteFind.mockReturnValueOnce(chain([noteDoc]));
  mocks.todoFind.mockReturnValueOnce(chain([todoDoc]));
  const result = await searchWorkspace("u1", "");
  expect(result.notes).toHaveLength(1);
  expect(result.todos).toHaveLength(1);
  expect(result.conversations).toHaveLength(1);
  expect(mocks.noteFind).toHaveBeenCalledWith({ userId: "u1" });
});

it("escapes regex special characters in the query", async () => {
  mocks.noteFind.mockReturnValueOnce(chain([]));
  mocks.todoFind.mockReturnValueOnce(chain([]));
  await searchWorkspace("u1", "a.b*c");
  const query = mocks.noteFind.mock.calls[0][0] as { $or: Array<{ title?: { $regex: RegExp } }> };
  expect(String(query.$or[0].title)).toContain("a\\.b\\*c");
});

it("groups hits by kind and builds snippets around the match", async () => {
  mocks.noteFind.mockReturnValueOnce(chain([noteDoc]));
  mocks.todoFind.mockReturnValueOnce(chain([todoDoc]));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
  const result = await searchWorkspace("u1", "staging");
  expect(result.notes[0].snippet).toContain("staging");
  expect(result.conversations).toHaveLength(0); // 标题不匹配
});

it("matches conversation titles case-insensitively", async () => {
  mocks.noteFind.mockReturnValueOnce(chain([]));
  mocks.todoFind.mockReturnValueOnce(chain([]));
  const result = await searchWorkspace("u1", "部署");
  expect(result.conversations[0].conversation.sessionId).toBe("ses_1");
});

it.each(["部署", ""])("keeps note and todo hits when Agent returns 503 for query %j, and recovers on retry", async (query) => {
  mocks.noteFind.mockReturnValue(chain([noteDoc]));
  mocks.todoFind.mockReturnValue(chain([todoDoc]));
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));

  const partial = await searchWorkspace("u1", query);
  expect(partial).toMatchObject({
    notes: [{ note: { noteId: noteDoc.noteId } }],
    todos: [{ todo: { todoId: todoDoc.todoId } }],
    conversations: [],
    failedSources: ["conversations"],
  });

  const recovered = await searchWorkspace("u1", query);
  expect(recovered.conversations[0].conversation.sessionId).toBe(session.sessionId);
  expect(recovered.failedSources).toEqual([]);
});

it("reports failed Mongo sources while preserving conversation hits", async () => {
  const failedQuery = chain([]);
  failedQuery.lean.mockRejectedValue(new Error("unavailable"));
  mocks.noteFind.mockReturnValue(failedQuery);
  mocks.todoFind.mockReturnValue(failedQuery);
  const result = await searchWorkspace("u1", "部署");
  expect(result.notes).toEqual([]);
  expect(result.todos).toEqual([]);
  expect(result.conversations[0].conversation.sessionId).toBe(session.sessionId);
  expect(result.failedSources.toSorted()).toEqual(["notes", "todos"]);
});

it("returns an empty result when all sources succeed without matches", async () => {
  mocks.noteFind.mockReturnValue(chain([]));
  mocks.todoFind.mockReturnValue(chain([]));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
  await expect(searchWorkspace("u1", "无匹配")).resolves.toEqual({
    notes: [], todos: [], conversations: [], failedSources: [],
  });
});

it("agent search retains available hits and never calls the conversation service", async () => {
  const logger = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.noteFind.mockReturnValueOnce(chain([noteDoc]));
    mocks.todoFind.mockImplementationOnce(() => { throw new Error("temporary failure"); });
    const result = await searchWorkspace("u1", "部署", { agentWorkspaceId: "ws_1" });
    expect(result.notes[0].note.noteId).toBe("note_1");
    expect(result.failedSources).toEqual(["todos"]);
    expect(mocks.noteFind).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", workspaceId: { $in: ["ws_1", null] } }));
    expect(fetch).not.toHaveBeenCalled();
  } finally { logger.mockRestore(); }
});
