import { expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ current: vi.fn(), stop: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: mocks.current }));
vi.mock("@/lib/agent-client", () => ({ stopAgentConversation: mocks.stop, AgentRequestError: class extends Error {} }));
const submit = (body: object) => POST(new Request("http://localhost/stop", {
  method: "POST", body: JSON.stringify(body),
}), { params: Promise.resolve({ sessionId: "ses_1" }) });

it("停止请求仅使用登录身份和指定轮次，拒绝伪造用户", async () => {
  mocks.current.mockResolvedValueOnce(null).mockResolvedValue({ id: "owner" });
  expect((await submit({ runId: "run_1" })).status).toBe(401);
  expect((await submit({ runId: "run_1", userId: "other" })).status).toBe(400);
  expect((await submit({ runId: "run_1" })).status).toBe(202);
  expect(mocks.stop).toHaveBeenCalledTimes(1);
  expect(mocks.stop).toHaveBeenCalledWith("owner", "ses_1", "run_1");
});
