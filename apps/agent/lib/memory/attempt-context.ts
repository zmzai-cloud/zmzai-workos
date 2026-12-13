import type { SessionInfo } from "@/lib/runtime/session/types";

import { ensureRunForQueuedPrompt } from "@/lib/task-run-control";

import { beginMemoryAttempt, getMemoryAttempt } from "./attempt-run";
import { isMemoryConfigured } from "./provider";
import { recordMemoryEvent } from "./events";
import { recallMemoryContext, type MemoryRecallReceipt } from "./recall-context";

function recordRecallReceipt(session: SessionInfo, receipt: MemoryRecallReceipt): void {
  const runId = getMemoryAttempt(session.id);
  if (!runId) return;
  const type = receipt.status === "disabled" ? "memory.recall_disabled"
    : receipt.status === "skipped" ? "memory.recall_skipped"
    : receipt.status === "unavailable" ? "memory.recall_unavailable"
    : "memory.recall_succeeded";
  // Persistence runs independently of model context delivery.
  void recordMemoryEvent({
    runId,
    sessionId: session.id,
    bankId: receipt.bankId,
    type,
    payload: type === "memory.recall_succeeded" ? { hits: receipt.hits, usedHitCount: receipt.usedHitCount ?? receipt.hits.length } : {},
  }).catch(() => {
    // Receipt persistence is best effort; the model still gets recalled context.
  });
}

// Ordinary turns already have the current session. Preload only when the
// prompt refers to prior work. The model can still use memory_search on demand.
const historyCue = /上次|上回|之前|以前|以往|历史记录|过往|还记得|回忆|长期记忆|偏好|惯例|沿用|老规矩|约定|照旧|\b(?:last time|previous(?:ly)?|prior (?:work|decisions?)|remember|recall|my preferences?|as usual)\b/i;

/** Called by the runner for every real attempt, including dequeued prompts. */
export async function memoryContextForAttempt(session: SessionInfo, text: string, productRuns: boolean): Promise<string | undefined> {
  if (productRuns) {
    try {
      const run = await ensureRunForQueuedPrompt(session);
      if (run) beginMemoryAttempt(session.id, run.runId);
    } catch {
      // Memory remains best-effort if the product Run cannot be resolved.
    }
  }
  if (!historyCue.test(text)) {
    recordRecallReceipt(session, {
      bankId: session.workspaceId, status: isMemoryConfigured() ? "skipped" : "disabled", hits: [],
    });
    return undefined;
  }
  return recallMemoryContext(session, text, undefined, (receipt) => recordRecallReceipt(session, receipt));
}
