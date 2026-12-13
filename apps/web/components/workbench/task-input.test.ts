import { afterEach, expect, it, vi } from "vitest";
import { submitTask } from "./task-input";
import { sessionApi } from "./use-product-session";

vi.mock("./use-product-session", () => ({
  sessionApi: { createSession: vi.fn(), uploadFile: vi.fn(), prompt: vi.fn() },
}));
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
const workspace = { id: "a", defaultModel: "model" };
const file = new File(["cost"], "orders.csv");

it("uploads before sending a single prompt to the new task", async () => {
  vi.mocked(sessionApi.createSession).mockResolvedValue({ session: { id: "s" }, task: { taskId: "t" } } as Awaited<ReturnType<typeof sessionApi.createSession>>);
  const path = await submitTask({ text: "分析", files: [file], workspace, research: false });
  expect(sessionApi.createSession).toHaveBeenCalledWith({ workspaceId: "a", model: { providerId: "relay", modelId: "model" } });
  expect(sessionApi.uploadFile).toHaveBeenCalledBefore(vi.mocked(sessionApi.prompt));
  expect(sessionApi.prompt).toHaveBeenCalledExactlyOnceWith("s", { text: "分析" });
  expect(path).toBe("/tasks/t/t");
});

it("does not execute if the attachment cannot be uploaded", async () => {
  vi.mocked(sessionApi.uploadFile).mockRejectedValue(new Error("upload failed"));
  await expect(submitTask({ text: "分析", files: [file], sessionId: "s", research: false })).rejects.toThrow("upload failed");
  expect(sessionApi.prompt).not.toHaveBeenCalled();
  expect(sessionApi.createSession).not.toHaveBeenCalled();
});

it("keeps research, question and attachment together", async () => {
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  const fetcher = vi.fn().mockResolvedValue(Response.json({ taskId: "research" }));
  vi.stubGlobal("fetch", fetcher);
  expect(await submitTask({ text: "对比", files: [file], workspace, research: true })).toBe("/tasks/t/research");
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe("/api/research");
  expect(init.body.get("question")).toBe("对比");
  expect(init.body.get("files").name).toBe("orders.csv");
  expect(sessionApi.createSession).not.toHaveBeenCalled();
});
