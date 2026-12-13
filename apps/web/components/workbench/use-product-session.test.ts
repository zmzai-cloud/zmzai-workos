import { describe, expect, it } from "vitest";

import { latestProductEventSeq } from "@/components/workbench/use-product-session";

describe("latestProductEventSeq", () => {
  it("starts the live stream after the loaded snapshot", () => {
    expect(latestProductEventSeq([{ seq: 4 }, { seq: 9 }, { seq: 7 }])).toBe(9);
    expect(latestProductEventSeq(undefined)).toBe(0);
  });
});
