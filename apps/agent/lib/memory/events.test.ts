import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  records: [] as Array<Record<string, unknown>>,
  seq: 0,
  notify: vi.fn(),
  transactionTail: Promise.resolve() as Promise<unknown>,
  blockFirstInsert: false,
  firstInsertStarted: null as null | (() => void),
  releaseFirstInsert: null as null | (() => void),
}));
vi.mock("@/lib/database/mongodb", () => ({
  connectMongo: vi.fn(async () => ({
    startSession: async () => ({
      withTransaction: async (callback: () => Promise<unknown>) => {
        const previous = mocks.transactionTail;
        let release!: () => void;
        mocks.transactionTail = new Promise<void>((resolve) => { release = resolve; });
        await previous;
        try { return await callback(); } finally { release(); }
      },
      endSession: async () => {},
    }),
  })),
}));
vi.mock("@/models/memory-run-state", () => ({
  MemoryRunStateModel: {
    findOneAndUpdate: vi.fn((query: { runId: string; sessionId: string; bankId: string }, update: { $set: Record<string, unknown> }) => ({ lean: async () => ({
      ...query,
      recall: { status: update.$set["recall.status"] ?? "pending", hits: update.$set["recall.hits"] ?? [], observedAt: update.$set["recall.observedAt"] ?? null },
      retention: { status: update.$set["retention.status"] ?? "not_started", updatedAt: update.$set["retention.updatedAt"] ?? null },
    }) })),
  },
}));
vi.mock("@/lib/runtime/events/mongo-models", () => ({
  ProductSeqModel: { findOneAndUpdate: vi.fn(() => ({ lean: async () => ({ seq: ++mocks.seq }) })) },
  ProductEventModel: {
    create: vi.fn(async (input: Record<string, unknown> | Array<Record<string, unknown>>) => {
      const record = Array.isArray(input) ? input[0] : input;
      if (mocks.blockFirstInsert && record.seq === 1) {
        mocks.firstInsertStarted?.();
        await new Promise<void>((resolve) => { mocks.releaseFirstInsert = resolve; });
      }
      mocks.records.push(record);
    }),
    find: vi.fn((query: { sessionId: string; seq: { $gt: number } }) => ({
      sort: () => ({ limit: (limit: number) => ({ lean: async () => mocks.records.filter((record) => record.sessionId === query.sessionId && Number(record.seq) > query.seq.$gt).slice(0, limit) }) }),
    })),
  },
}));
vi.mock("@/lib/runtime/events/subscription", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/runtime/events/subscription")>();
  return { ...original, notifyEventLogListeners: mocks.notify };
});

import { mongoEventLog } from "@/lib/runtime/events/mongo-event-log";
import { ProductEventModel, ProductSeqModel } from "@/lib/runtime/events/mongo-models";
import { recordMemoryEvent } from "@/lib/memory/events";

beforeEach(() => {
  mocks.records.length = 0;
  mocks.seq = 0;
  mocks.notify.mockClear();
  mocks.transactionTail = Promise.resolve();
  mocks.blockFirstInsert = false;
  mocks.firstInsertStarted = null;
  mocks.releaseFirstInsert = null;
});

it("shares session sequence with session events and replays memory frames", async () => {
  const first = await recordMemoryEvent({ runId: "run_1", sessionId: "ses_1", bankId: "ws_1", type: "memory.recall_succeeded", payload: { hits: [{ text: "prefers concise answers" }] } });
  const middle = await mongoEventLog.append({ sessionId: "ses_1", type: "session.status", data: { status: "running" } });
  const last = await recordMemoryEvent({ runId: "run_1", sessionId: "ses_1", bankId: "ws_1", type: "memory.retention_pending", payload: {} });
  expect([first.seq, middle.seq, last.seq]).toEqual([1, 2, 3]);
  const replay = await mongoEventLog.read("ses_1", 1, 20);
  expect(replay.map((event) => [event.seq, event.type])).toEqual([[2, "session.status"], [3, "memory.retention_pending"]]);
  expect((await mongoEventLog.read("ses_1", 0, 20)).at(-1)?.type).toBe("memory.retention_pending");
  expect(mocks.notify).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(mocks.records)).not.toContain("prefers concise answers");
});

it("rejects unsupported memory event names and invalid payloads before persistence", async () => {
  await expect(recordMemoryEvent({ runId: "run_1", sessionId: "ses_1", bankId: "ws_1", type: "memory.other" as never, payload: {} })).rejects.toThrow("INVALID_MEMORY_EVENT");
  await expect(recordMemoryEvent({ runId: "run_1", sessionId: "ses_1", bankId: "ws_1", type: "memory.recall_succeeded", payload: { hits: "secret" } })).rejects.toThrow("INVALID_MEMORY_EVENT");
  expect(mocks.records).toHaveLength(0);
});

it("does not expose a higher seq while an earlier event insert is delayed", async () => {
  mocks.blockFirstInsert = true;
  const firstInsertStarted = new Promise<void>((resolve) => { mocks.firstInsertStarted = resolve; });
  const first = recordMemoryEvent({ runId: "run_1", sessionId: "ses_1", bankId: "ws_1", type: "memory.retention_pending", payload: {} });
  await firstInsertStarted;
  let secondCompleted = false;
  const second = mongoEventLog.append({ sessionId: "ses_1", type: "session.status", data: { status: "running" } })
    .then((event) => { secondCompleted = true; return event; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(secondCompleted).toBe(false);
    expect(await mongoEventLog.read("ses_1", 0, 20)).toEqual([]);
  } finally {
    mocks.releaseFirstInsert?.();
  }
  expect([(await first).seq, (await second).seq]).toEqual([1, 2]);
  expect((await mongoEventLog.read("ses_1", 0, 20)).map((event) => event.seq)).toEqual([1, 2]);
  expect(vi.mocked(ProductSeqModel.findOneAndUpdate).mock.calls[0]?.[2]).toHaveProperty("session");
  expect(vi.mocked(ProductEventModel.create).mock.calls[0]?.[1]).toHaveProperty("session");
});

it("records skipped recall separately from a search with no hits", async () => {
  await recordMemoryEvent({ runId: "run_1", sessionId: "ses_1", bankId: "ws_1", type: "memory.recall_skipped", payload: {} });
  expect(mocks.records[0].data).toMatchObject({ status: "skipped", hitCount: 0 });
});
