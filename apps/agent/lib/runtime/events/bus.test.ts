import { beforeEach, describe, expect, it, vi } from "vitest";

import { publishProductEvent, readProductEvents, subscribeProductEvents } from "@/lib/runtime/events/bus";
import { parseProductEvent } from "@/lib/runtime/events/manifest";

vi.mock("@/lib/runtime/events/mongo-models", () => ({
  ProductEventModel: {
    create: vi.fn(),
    find: vi.fn(),
  },
  ProductSeqModel: {
    findOneAndUpdate: vi.fn(),
  },
}));
vi.mock("@/lib/database/mongodb", () => ({
  connectMongo: vi.fn(async () => ({ startSession: async () => ({
    withTransaction: async (callback: () => Promise<unknown>) => callback(),
    endSession: async () => {},
  }) })),
}));

import { ProductEventModel, ProductSeqModel } from "@/lib/runtime/events/mongo-models";

const eventModel = vi.mocked(ProductEventModel);
const seqModel = vi.mocked(ProductSeqModel);

let seq = 0;

function findChain(records: unknown[]) {
  return {
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(records),
  } as never;
}

function recordOf(overrides: Record<string, unknown>) {
  return {
    eventId: "evt_x",
    sessionId: "ses_1",
    seq: 1,
    type: "session.status",
    data: { status: "running" },
    at: new Date("2026-08-11T00:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  seq = 0;
  seqModel.findOneAndUpdate.mockImplementation(() => ({ lean: vi.fn().mockResolvedValue({ sessionId: "ses_1", seq: ++seq }) }) as never);
  eventModel.create.mockResolvedValue({} as never);
  eventModel.find.mockImplementation(() => findChain([]));
});

describe("publishProductEvent", () => {
  it("validates, allocates seq, persists, and returns the persisted event", async () => {
    const event = await publishProductEvent({ sessionId: "ses_1", type: "session.status", data: { status: "running" } });
    expect(event.seq).toBe(1);
    expect(event.id).toMatch(/^evt_/);
    expect(eventModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({ sessionId: "ses_1", seq: 1, type: "session.status" })],
      expect.objectContaining({ session: expect.anything() }),
    );

    const second = await publishProductEvent({ sessionId: "ses_1", type: "session.status", data: { status: "idle" } });
    expect(second.seq).toBe(2);
  });

  it("rejects payloads that violate the manifest", async () => {
    await expect(publishProductEvent({ sessionId: "ses_1", type: "session.status", data: { status: "bogus" } as never })).rejects.toThrow(
      "INVALID_PRODUCT_EVENT",
    );
    expect(eventModel.create).not.toHaveBeenCalled();
  });
});

describe("subscribeProductEvents", () => {
  it("delivers live events published after subscription", async () => {
    const events: number[] = [];
    const done = (async () => {
      for await (const event of subscribeProductEvents("ses_live", { pollIntervalMs: 5 })) {
        events.push(event.seq);
        if (events.length === 2) break;
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await publishProductEvent({ sessionId: "ses_live", type: "session.status", data: { status: "running" } });
    await publishProductEvent({ sessionId: "ses_live", type: "session.status", data: { status: "idle" } });
    await done;
    expect(events).toEqual([1, 2]);
  });

  it("replays durable events with seq > sinceSeq before going live", async () => {
    eventModel.find.mockImplementationOnce(() =>
      findChain([recordOf({ eventId: "evt_old", seq: 7 }), recordOf({ eventId: "evt_new", seq: 8 })]),
    );
    const seen: string[] = [];
    for await (const event of subscribeProductEvents("ses_replay", { sinceSeq: 6, pollIntervalMs: 5 })) {
      seen.push(event.id);
      break;
    }
    expect(seen).toEqual(["evt_old"]);
  });

  it("stops when the abort signal fires", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const done = (async () => {
      for await (const event of subscribeProductEvents("ses_abort", { pollIntervalMs: 5, signal: controller.signal })) {
        seen.push(event.seq);
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await publishProductEvent({ sessionId: "ses_abort", type: "session.status", data: { status: "running" } });
    // 0.17.3 语义：在途事件先送达，abort 即刻停止且不再冲刷后续队列。
    await new Promise((resolve) => setTimeout(resolve, 30));
    controller.abort();
    await publishProductEvent({ sessionId: "ses_abort", type: "session.status", data: { status: "idle" } });
    await done;
    expect(seen).toEqual([1]);
  });
});

describe("readProductEvents", () => {
  it("maps records to persisted events", async () => {
    eventModel.find.mockImplementationOnce(() => findChain([recordOf({ eventId: "evt_9", seq: 9 })]));
    const events = await readProductEvents("ses_1", 8);
    expect(events).toEqual([expect.objectContaining({ id: "evt_9", seq: 9, at: "2026-08-11T00:00:00.000Z" })]);
    expect(eventModel.find).toHaveBeenCalledWith({ sessionId: "ses_1", seq: { $gt: 8 } });
  });
});

describe("parseProductEvent", () => {
  it("accepts valid frames and rejects garbage", () => {
    expect(parseProductEvent({ type: "session.status", data: { status: "idle" } })).toEqual({ type: "session.status", data: { status: "idle" } });
    expect(parseProductEvent({ type: "session.status", data: { status: "nope" } })).toBeNull();
    expect(parseProductEvent({ type: "unknown.event", data: {} })).toBeNull();
    expect(parseProductEvent("nope")).toBeNull();
  });
});
