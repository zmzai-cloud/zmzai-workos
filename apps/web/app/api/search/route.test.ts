import { expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/domain/search", () => ({ searchWorkspace: vi.fn() }));
import { searchWorkspace } from "@/lib/domain/search";
import { GET } from "./route";

it("returns a server error when the search itself fails", async () => {
  vi.mocked(searchWorkspace).mockRejectedValueOnce(new Error("unavailable"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = await GET(new Request("https://workos.test/api/search?q=missing"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "SEARCH_FAILED" });
  } finally {
    log.mockRestore();
  }
});
