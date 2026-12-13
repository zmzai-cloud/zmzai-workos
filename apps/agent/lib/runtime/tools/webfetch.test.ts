import { expect, it } from "vitest";
import { webfetchTool } from "./webfetch";

it.each(["127.0.0.1", "10.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "[fd00::1]"])(
  "rejects nonpublic webfetch target %s before connecting", async host => {
    const ctx = { abort: new AbortController().signal } as Parameters<typeof webfetchTool.execute>[1];
    await expect(webfetchTool.execute({ url: "http://" + host }, ctx)).rejects.toThrow("仅支持公网网页");
  },
);
