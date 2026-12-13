import { ProductEventModel, ProductSeqModel } from "@/lib/runtime/events/mongo-models";
import { connectMongo } from "@/lib/database/mongodb";
import type { EventLog } from "@/lib/runtime/events/subscription";
import type { ProductEvent, PersistedProductEvent } from "@/lib/runtime/events/manifest";
import { newEventId } from "@/lib/runtime/session/ids";
import { productEventSchemas } from "@/lib/runtime/events/manifest";
import type { ProductEventType } from "@/lib/runtime/events/manifest";

async function appendWithSharedSequence(input: { sessionId: string; type: string; data: object }): Promise<PersistedProductEvent> {
  const mongo = await connectMongo();
  const session = await mongo.startSession();
  let persisted: PersistedProductEvent | null = null;
  try {
    // The counter increment and event insert must become visible together.
    // Otherwise an SSE reader can advance past a reserved but uninserted seq.
    await session.withTransaction(async () => {
      const counter = await ProductSeqModel.findOneAndUpdate(
        { sessionId: input.sessionId },
        { $inc: { seq: 1 } },
        { new: true, upsert: true, session },
      ).lean();
      const event = {
        id: newEventId(),
        sessionId: input.sessionId,
        seq: counter!.seq,
        type: input.type,
        data: input.data,
        at: new Date().toISOString(),
      };
      await ProductEventModel.create([{
        eventId: event.id,
        sessionId: event.sessionId,
        seq: event.seq,
        type: event.type,
        data: event.data,
        at: new Date(event.at),
      }], { session });
      persisted = event as PersistedProductEvent;
    });
  } finally {
    await session.endSession();
  }
  if (!persisted) throw new Error("EVENT_APPEND_NOT_COMMITTED");
  return persisted;
}

/** Accepts only product-validated, fact-free memory event data. */
export async function appendMemoryEventToMongo(input: { sessionId: string; type: string; data: object }): Promise<PersistedProductEvent> {
  return appendWithSharedSequence(input);
}

/** Reuse the existing Mongo collections and session sequence so SSE readers
 * can resume across service restarts and migrations. */
export const mongoEventLog: EventLog = {
  async append(event) {
    const schema = productEventSchemas[event.type as ProductEventType];
    const parsed = schema.safeParse(event.data);
    if (!parsed.success) throw new Error(`INVALID_PRODUCT_EVENT: ${event.type} ${parsed.error.issues[0]?.message ?? ""}`);
    return appendWithSharedSequence({ sessionId: event.sessionId, type: event.type, data: parsed.data });
  },
  async read(sessionId, sinceSeq, limit) {
    const records = await ProductEventModel.find({ sessionId, seq: { $gt: sinceSeq } }).sort({ seq: 1 }).limit(limit).lean();
    return records.map((record) => ({
      id: record.eventId,
      sessionId: record.sessionId,
      seq: record.seq,
      type: record.type as ProductEventType,
      data: record.data as PersistedProductEvent["data"],
      at: record.at.toISOString(),
    })) as PersistedProductEvent[];
  },
  async count(sessionId) {
    return ProductEventModel.countDocuments({ sessionId });
  },
};

export type { ProductEvent, PersistedProductEvent };
