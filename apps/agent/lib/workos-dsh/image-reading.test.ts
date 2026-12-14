import { beforeEach, describe, expect, it, vi } from "vitest";

const getServerEnvironment = vi.hoisted(() => vi.fn());
vi.mock("@/config/env", () => ({ getServerEnvironment }));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

import { describeTaskImages, imageReaderModel } from "@/lib/workos-dsh/image-reading";

const env = () => ({
  RELAY_AGENT_URL: "https://relay.zmzai.cloud",
  RELAY_AGENT_SERVICE_SECRET_CURRENT: "secret",
  WORKOS_IMAGE_READER_MODEL: "glm-5.3-flash",
});
const images = [
  { url: "data:image/png;base64,AAAA", mediaType: "image/png" },
  { url: "data:image/jpeg;base64,BBBB", mediaType: "image/jpeg" },
];
const input = { userId: "user_1", runId: "run_1", signal: new AbortController().signal };
const completion = (text: string) => ({ choices: [{ message: { content: text } }] });

beforeEach(() => {
  vi.clearAllMocks();
  getServerEnvironment.mockReturnValue(env());
});

describe("imageReaderModel", () => {
  it("defaults to glm-5.3-flash and follows WORKOS_IMAGE_READER_MODEL", () => {
    expect(imageReaderModel()).toBe("glm-5.3-flash");
    getServerEnvironment.mockReturnValue({ ...env(), WORKOS_IMAGE_READER_MODEL: "glm-5.4" });
    expect(imageReaderModel()).toBe("glm-5.4");
  });
});

describe("describeTaskImages", () => {
  it("describes images through the vision model with minimal effort first", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => completion("第 1 张：…\n第 2 张：…") });
    const result = await describeTaskImages(images, input);
    expect(result).toBe("第 1 张：…\n第 2 张：…");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://relay.zmzai.cloud/api/internal/agent/chat");
    expect(init.headers.authorization).toBe("Bearer secret");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("glm-5.3-flash");
    expect(body.stream).toBe(false);
    expect(body.reasoning_effort).toBe("minimal");
    expect(body.userId).toBe("user_1");
    expect(body.taskRunId).toBe("run_1");
    expect(body.messages[0].content).toEqual([
      expect.objectContaining({ type: "text" }),
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,BBBB" } },
    ]);
  });

  it("retries once without reasoning effort when minimal is rejected, then falls back to null", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 400 })
      .mockResolvedValueOnce({ ok: true, json: async () => completion("描述") });
    expect(await describeTaskImages(images, input)).toBe("描述");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).reasoning_effort).toBeUndefined();

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 400 })
      .mockResolvedValueOnce({ ok: false, status: 503 });
    expect(await describeTaskImages(images, input)).toBeNull();
  });

  it("returns null on transport failure or empty content and never throws", async () => {
    fetchMock.mockRejectedValue(new Error("network"));
    expect(await describeTaskImages(images, input)).toBeNull();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => completion("   ") });
    expect(await describeTaskImages(images, input)).toBeNull();
    fetchMock.mockReset();
    expect(await describeTaskImages([], input)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
