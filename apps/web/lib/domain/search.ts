import { agentScope } from "./agent-scope";
import { searchAgentSessions, type AgentSessionListItem } from "@/lib/agent-client";
import { NoteModel } from "@/models/note";
import { TodoModel } from "@/models/todo";
import type { NoteView } from "@/lib/domain/notes";
import type { TodoView } from "@/lib/domain/todos";

/** 全局搜索：真实笔记、待办与有权限的会话（标题）。Mongo 正则匹配 + 命中片段。 */

export type SearchHit =
  | { kind: "note"; note: NoteView; snippet: string }
  | { kind: "todo"; todo: TodoView; snippet: string }
  | { kind: "conversation"; conversation: AgentSessionListItem };

export type SearchSource = "notes" | "todos" | "conversations";

export type SearchResult = {
  notes: Array<Extract<SearchHit, { kind: "note" }>>;
  todos: Array<Extract<SearchHit, { kind: "todo" }>>;
  conversations: Array<Extract<SearchHit, { kind: "conversation" }>>;
  failedSources: SearchSource[];
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function snippet(text: string, query: string, radius = 42): string {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return text.slice(0, radius * 2);
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + query.length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ")}${end < text.length ? "…" : ""}`;
}

const toNoteView = (doc: Record<string, unknown>): NoteView => ({
  noteId: String(doc.noteId),
  userId: String(doc.userId),
  workspaceId: (doc.workspaceId as string | null) ?? null,
  title: String(doc.title ?? ""),
  markdown: String(doc.markdown ?? ""),
  revision: Number(doc.revision ?? 1),
  sourceSessionId: (doc.sourceSessionId as string | null) ?? null,
  sourceRunId: (doc.sourceRunId as string | null) ?? null,
  createdAt: new Date(doc.createdAt as Date).toISOString(),
  updatedAt: new Date(doc.updatedAt as Date).toISOString(),
});

const toTodoView = (doc: Record<string, unknown>): TodoView => ({
  todoId: String(doc.todoId),
  userId: String(doc.userId),
  workspaceId: (doc.workspaceId as string | null) ?? null,
  title: String(doc.title ?? ""),
  description: String(doc.description ?? ""),
  status: doc.status === "done" ? "done" : "open",
  dueAt: doc.dueAt ? new Date(doc.dueAt as Date).toISOString() : null,
  completedAt: doc.completedAt ? new Date(doc.completedAt as Date).toISOString() : null,
  sourceSessionId: (doc.sourceSessionId as string | null) ?? null,
  sourceRunId: (doc.sourceRunId as string | null) ?? null,
  createdAt: new Date(doc.createdAt as Date).toISOString(),
  updatedAt: new Date(doc.updatedAt as Date).toISOString(),
});

export async function searchWorkspace(userId: string, rawQuery: string, options: { limit?: number; agentWorkspaceId?: string } = {}): Promise<SearchResult> {
  const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
  const query = rawQuery.trim().slice(0, 120);
  const pattern = query ? new RegExp(escapeRegex(query), "i") : null;

  const scope = { userId, ...agentScope(options.agentWorkspaceId) };

  async function findNotes() {
    const filter = pattern ? { ...scope, $or: [{ title: pattern }, { markdown: pattern }] } : scope;
    const docs = await NoteModel.find(filter).sort({ updatedAt: -1 }).limit(limit).lean();
    return docs.map((doc) => {
      const note = toNoteView(doc as Record<string, unknown>);
      const excerpt = query ? snippet(`${note.title}\n${note.markdown}`, query) : note.markdown.slice(0, 80);
      return { kind: "note" as const, note, snippet: excerpt };
    });
  }

  async function findTodos() {
    const filter = pattern ? { ...scope, $or: [{ title: pattern }, { description: pattern }] } : scope;
    const docs = await TodoModel.find(filter).sort({ updatedAt: -1 }).limit(limit).lean();
    return docs.map((doc) => {
      const todo = toTodoView(doc as Record<string, unknown>);
      const excerpt = query ? snippet(`${todo.title}\n${todo.description}`, query) : todo.description;
      return { kind: "todo" as const, todo, snippet: excerpt };
    });
  }

  async function findConversations() {
    if (options.agentWorkspaceId !== undefined) return []; // Avoid an Agent → Web → Agent round trip.
    const sessions = await searchAgentSessions(userId, query, limit);
    return sessions.slice(0, limit).map((conversation) => ({ kind: "conversation" as const, conversation }));
  }

  const [notes, todos, conversations] = await Promise.allSettled([findNotes(), findTodos(), findConversations()]);
  const failedSources: SearchSource[] = [];
  function hits<T>(source: SearchSource, result: PromiseSettledResult<T[]>): T[] {
    if (result.status === "fulfilled") return result.value;
    console.error(`[workos] search ${source} failed`, result.reason);
    failedSources.push(source);
    return [];
  }

  return {
    notes: hits("notes", notes),
    todos: hits("todos", todos),
    conversations: hits("conversations", conversations),
    failedSources,
  };
}
