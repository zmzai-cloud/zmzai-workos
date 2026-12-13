import { expect, it, vi } from "vitest";
import { GET as getTask } from "@/app/api/tasks/[taskId]/route";
import { GET as getSession } from "@/app/api/quill/sessions/[sessionId]/route";

const { messages, events } = vi.hoisted(() => {
  const file = { type: "file", filename: "image-1", url: "data:image/png;base64," + "a".repeat(1_600_000) };
  const text = { type: "text", id: "p", messageId: "a", text: "" };
  return {
    messages: vi.fn(async () => [{ info: { id: "u", role: "user" }, parts: [file] }, { info: { id: "a", role: "assistant" }, parts: [text] }]),
    events: vi.fn(async () => [
      { seq: 1, type: "session.status", data: { status: "running" } },
      { seq: 2, type: "message.part.updated", data: { part: file } },
      { seq: 3, type: "message.part.updated", data: { part: text } },
      { seq: 4, type: "message.part.delta", data: { partId: "p", messageId: "a", delta: "已经生成" } },
    ]),
  };
});
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => ({ id: "owner" }) }));
vi.mock("@/lib/runtime/session/service", () => ({ defaultStore: { getSession: async () => ({ id: "s", userId: "owner" }), getMessages: messages } }));
vi.mock("@/lib/runtime/events/bus", () => ({
  readProductEvents: events,
  async *subscribeProductEvents(_: string, { sinceSeq }: { sinceSeq: number }) {
    yield { seq: sinceSeq + 1, type: "session.status", data: { status: "idle" } };
  },
}));
vi.mock("@/models/task", () => ({ TaskModel: { findOne: () => ({ lean: () => ({ taskId: "t", userId: "owner" }) }) } }));
vi.mock("@/lib/project-access", () => ({}));
vi.mock("@/models/run", () => ({ RunModel: { find: () => query([{ sessionId: "s" }]) } }));
vi.mock("@/models/approval", () => ({ ApprovalGrantModel: { find: () => query([]) }, ApprovalRequestModel: { find: () => query([]) } }));
vi.mock("@/models/subagent-run", () => ({ SubagentRunModel: { find: () => query([]) } }));
function query(data: unknown[]) { return { sort() { return this; }, limit() { return this; }, lean: () => data }; }

it("polls task state without repeatedly reading or transferring the transcript", async () => {
  const response = await getTask(new Request("https://test/api/tasks/t?view=workbench"), { params: Promise.resolve({ taskId: "t" }) });
  const body = await response.json();
  expect(body.session.id).toBe("s");
  expect(messages).not.toHaveBeenCalled();
  expect(events).not.toHaveBeenCalled();
  expect(body).not.toHaveProperty("messages");
  expect(body).not.toHaveProperty("events");
});
it("opens a running task with the text so far and a replay cursor, without inline file bytes", async () => {
  const context = { params: Promise.resolve({ sessionId: "s" }) };
  const response = await getSession(new Request("https://test/api/quill/sessions/s?view=workbench"), context);
  const raw = await response.text();
  expect(raw.length).toBeLessThan(2000);
  const body = JSON.parse(raw);
  expect(body.messages[0].parts[0].filename).toBe("image-1");
  expect(body.messages[1].parts[0].text).toBe("已经生成");
  expect(body.events.map((e: { type: string }) => e.type)).toEqual(["session.status"]);
  expect(body.lastSeq).toBe(4);
  const original = await (await getSession(new Request("https://test/api/quill/sessions/s"), context)).json();
  expect(original.messages[0].parts[0].url.length).toBeGreaterThan(1_600_000);
  expect(original.events).toHaveLength(4);
});

it("resumes a reconnected task stream after the last delivered event, not the original snapshot", async () => {
  const { GET } = await import("@/app/api/quill/sessions/[sessionId]/events/route");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest("https://test/api/quill/sessions/s/events?since=4", { headers: { "last-event-id": "7" } });
  const stream = await GET(request, { params: Promise.resolve({ sessionId: "s" }) });
  expect(await stream.text()).toContain("id: 8");
  expect(stream.headers.get("cache-control")).toContain("no-transform");
});
