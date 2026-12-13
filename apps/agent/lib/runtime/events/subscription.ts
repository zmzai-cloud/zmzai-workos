import type { ProductEvent, PersistedProductEvent } from "./manifest";
export interface EventLog {
  /** Persists one validated event, allocating the next per-session seq. */
  append(event: ProductEvent & { sessionId: string }): Promise<PersistedProductEvent>;
  /** Reads events with seq > sinceSeq, ascending, capped at limit. */
  read(sessionId: string, sinceSeq: number, limit: number): Promise<PersistedProductEvent[]>;
  /** Raw record count (stats/audit). */
  count(sessionId: string): Promise<number>;
}

type LiveListener = (event: PersistedProductEvent) => void;

export type SubscribeOptions = {
  sinceSeq?: number; // replay events with seq > sinceSeq before/live-merged
  pollIntervalMs?: number; // catch-up cadence for cross-process events
  signal?: AbortSignal;
};

/** Subscribes to a session's event stream: durable catch-up via log.read, then
 *  live delivery via the in-process listener registry. Cross-process delivery
 *  (product's Mongo log) works because log.read polls the durable store. */
export async function* subscribeEventLog(log: EventLog, sessionId: string, options: SubscribeOptions = {}): AsyncIterable<PersistedProductEvent> {
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  let cursor = options.sinceSeq ?? 0;
  const queue = new Map<number, PersistedProductEvent>();
  let wake: (() => void) | null = null;
  let done = options.signal?.aborted ?? false;

  const listener = (event: PersistedProductEvent) => {
    if (event.seq <= cursor) return;
    queue.set(event.seq, event);
    wake?.();
  };
  const registered = listeners.get(sessionId) ?? new Set<LiveListener>();
  registered.add(listener);
  listeners.set(sessionId, registered);

  const onAbort = () => {
    done = true;
    wake?.();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    while (!done) {
      const missed = await log.read(sessionId, cursor, 500);
      for (const record of missed) {
        if (record.seq <= cursor) continue;
        queue.set(record.seq, record);
      }
      for (const event of [...queue.values()].sort((a, b) => a.seq - b.seq)) {
        if (done) break;
        if (event.seq <= cursor) { queue.delete(event.seq); continue; }
        if (event.seq !== cursor + 1) break;
        queue.delete(event.seq);
        cursor = event.seq;
        yield event;
      }
      if (done) break;
      // Drain full replay batches without inserting a polling delay per page.
      if (missed.length === 500 && missed[missed.length - 1]!.seq <= cursor) continue;

      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          wake = null;
          resolve();
        }, pollIntervalMs);
        wake = () => {
          clearTimeout(timer);
          wake = null;
          resolve();
        };
        if (done) {
          clearTimeout(timer);
          resolve();
        }
      });
    }
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    registered.delete(listener);
    if (registered.size === 0) listeners.delete(sessionId);
  }
}

/** In-process live fan-out registry shared by subscribeEventLog consumers.
 *  挂在 globalThis：Next dev 热重载会替换模块实例，而 runner 经 globalThis
 *  缓存的 runtime 继续用旧实例 notify——listeners 必须跨重载共享，否则
 *  live fan-out 静默失效，订阅端退化为 1s 轮询（消息 ~1-2s 才回显）。 */
const listeners = ((globalThis as { __zmzaiEventListeners?: Map<string, Set<LiveListener>> }).__zmzaiEventListeners ??= new Map<string, Set<LiveListener>>());

/** Notifies live subscribers (called by the host when an event is appended —
 *  the runner does this after EventLog.append). */
export function notifyEventLogListeners(event: PersistedProductEvent): void {
  for (const listener of listeners.get(event.sessionId) ?? []) {
    try {
      listener(event);
    } catch {
      // A throwing subscriber must never break the publish path.
    }
  }
}
