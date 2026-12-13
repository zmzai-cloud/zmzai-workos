import type { PersistedProductEvent } from "@/lib/runtime/events/manifest";

export function latestQaCheckStatus(events: PersistedProductEvent[]): "passed" | "failed" | null {
  for (const event of [...events].sort((left, right) => right.seq - left.seq)) {
    if (event.type !== "message.part.updated" || event.data.part.type !== "tool" || event.data.part.tool !== "qa-check") continue;
    if (event.data.part.state.status !== "completed") continue;
    const result = event.data.part.state.metadata?.qaCheck;
    if (typeof result !== "object" || result === null || !("status" in result)) continue;
    const status = (result as { status?: unknown }).status;
    if (status === "passed" || status === "failed") return status;
  }
  return null;
}

export function qualityGateFailureReason(events: PersistedProductEvent[]): string | null {
  const qaStatus = latestQaCheckStatus(events);
  if (qaStatus === "failed") return "QA_CHECK_FAILED";

  // A static web_app is a user-facing deliverable, not an incidental source
  // file. It may only finish successfully after its QA result is persisted.
  // Other artifact kinds do not require this web-specific gate.
  const hasWebApp = events.some(event =>
    (event.type === "artifact.created" || event.type === "file.edited") && event.data.path === "index.html");
  if (!hasWebApp) return null;
  const lastEdit = events.reduce((seq, event) => event.type === "file.edited" && /\.(html|css|js)$/i.test(event.data.path)
    ? Math.max(seq, event.seq) : seq, 0);
  return latestQaCheckStatus(events.filter(event => event.seq > lastEdit)) === "passed" ? null : "QA_CHECK_REQUIRED";
}
