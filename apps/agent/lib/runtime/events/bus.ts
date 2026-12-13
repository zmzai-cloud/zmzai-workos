import { mongoEventLog } from "@/lib/runtime/events/mongo-event-log";
import { subscribeEventLog, notifyEventLogListeners } from "@/lib/runtime/events/subscription";
import type { ProductEvent, PersistedProductEvent } from "@/lib/runtime/events/manifest";

export async function publishProductEvent(event: ProductEvent & { sessionId: string }): Promise<PersistedProductEvent> {
  const persisted = await mongoEventLog.append(event);
  notifyEventLogListeners(persisted);
  return persisted;
}

export async function* subscribeProductEvents(sessionId: string, options: { sinceSeq?: number; pollIntervalMs?: number; signal?: AbortSignal } = {}): AsyncIterable<PersistedProductEvent> {
  yield* subscribeEventLog(mongoEventLog, sessionId, options);
}

export async function readProductEvents(sessionId: string, sinceSeq = 0, limit = 1_000): Promise<PersistedProductEvent[]> {
  return mongoEventLog.read(sessionId, sinceSeq, limit);
}
