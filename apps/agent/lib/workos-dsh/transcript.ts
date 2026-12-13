import { newMessageId, newPartId } from "@/lib/runtime/session/ids";
import { notifyEventLogListeners } from "@/lib/runtime/events/subscription";
import { type PersistedProductEvent, type ProductEvent } from "@/lib/runtime/events/manifest";
import { type MessageInfo, type Part, type SessionInfo, type ToolState } from "@/lib/runtime/session/types";
import { productEventLog } from "@/lib/runtime/events/product-event-log";
import { mongoSessionStore as store } from "@/lib/runtime/session/mongo-store";
import { ProductPartModel } from "@/lib/runtime/session/mongo-models";

type Assistant = Extract<MessageInfo, { role: "assistant" }>;
type TextPart = Extract<Part, { type: "text" }>;
const now = () => new Date().toISOString();

export async function legacyHistory(sessionId: string) {
  const rows = await ProductPartModel.find({ sessionId, "part.type": "text", "part.synthetic": { $ne: true } })
    .sort({ _id: -1 }).limit(12).select({ "part.text": 1 }).lean();
  return rows.reverse().map(row => (row.part as TextPart).text).join("\n").slice(-12000);
}

// Match the existing WorkOS replay protocol. In particular the user event is
// the run anchor, and a text part must be announced before its first delta.
export class Transcript {
  readonly assistant: Assistant;
  private textPart?: TextPart;
  readonly user: MessageInfo;
  text = "";
  // Keep only delivery evidence for this attempt, independent of event page
  // limits or the number of streamed text deltas in a long answer.
  readonly deliveryEvents: PersistedProductEvent[] = [];
  readonly calls = new Set<string>();

  constructor(private session: SessionInfo, private prompt: string) {
    const common = { sessionId: session.id, agent: session.agent, model: session.model };
    this.user = { ...common, id: newMessageId(), role: "user", time: { created: now() } };
    this.assistant = { ...common, id: newMessageId(), role: "assistant", parentId: this.user.id, time: { created: now() } };
  }

  async emit(event: ProductEvent) {
    const persisted = await productEventLog.append({ ...event, sessionId: this.session.id });
    if (persisted.type === "file.edited" || persisted.type === "artifact.created") this.deliveryEvents.push(persisted);
    if (persisted.type === "message.part.updated" && persisted.data.part.type === "tool") {
      this.calls.add(persisted.data.part.id);
      if (persisted.data.part.tool === "qa-check" && persisted.data.part.state.status === "completed") {
        this.deliveryEvents.push(persisted);
      }
    }
    notifyEventLogListeners(persisted);
  }

  async begin(modelId?: string, images?: readonly { url: string; mediaType: string }[]) {
    if (modelId) {
      this.user.model = { providerId: "relay", modelId };
      this.assistant.model = this.user.model;
    }
    await store.appendMessage(this.user);
    await this.emit({ type: "message.updated", data: { message: this.user } });
    await this.part({ id: newPartId(), sessionId: this.session.id, messageId: this.user.id, type: "text", text: this.prompt });
    for (const [index, image] of (images ?? []).entries()) {
      await this.part({ id: newPartId(), sessionId: this.session.id, messageId: this.user.id,
        type: "file", mime: image.mediaType, url: image.url, filename: "image-" + (index + 1) });
    }
    await store.appendMessage(this.assistant);
    await this.emit({ type: "message.updated", data: { message: this.assistant } });
    await store.updateSession(this.session.id, { model: this.user.model });
  }

  private async part(part: Part, update = false) {
    if (update) await store.updatePart(part);
    else await store.appendPart(part);
    await this.emit({ type: "message.part.updated", data: { part } });
  }

  async delta(delta: string) {
    if (!delta) return;
    if (!this.textPart) {
      this.textPart = { id: newPartId(), sessionId: this.session.id, messageId: this.assistant.id, type: "text", text: "" };
      await this.part(this.textPart);
    }
    this.textPart.text += delta;
    this.text += delta;
    await this.emit({ type: "message.part.delta", data: { messageId: this.assistant.id, partId: this.textPart.id, field: "text", delta } });
  }

  private async flush() {
    if (this.textPart) await this.part(this.textPart, true);
    this.textPart = undefined;
  }

  async subtask(childSessionId: string, description: string, prompt: string) {
    await this.part({ id: newPartId(), sessionId: this.session.id, messageId: this.assistant.id,
      type: "subtask", agent: "explore", childSessionId, description, prompt });
  }

  async tool(id: string, callId: string, tool: string, state: ToolState) {
    await this.flush();
    await this.part({ id, sessionId: this.session.id, messageId: this.assistant.id, type: "tool", callId, tool, state }, state.status !== "running");
  }

  usage(usage: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }) {
    const tokens = this.assistant.tokens ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    tokens.input += usage.inputTokens ?? 0;
    tokens.output += usage.outputTokens ?? 0;
    tokens.cacheRead = (tokens.cacheRead ?? 0) + (usage.cacheReadTokens ?? 0);
    tokens.cacheWrite = (tokens.cacheWrite ?? 0) + (usage.cacheWriteTokens ?? 0);
  }

  async finish(error?: { name: string; message: string }) {
    await this.flush();
    this.assistant.time.completed = now();
    if (error) this.assistant.error = error;
    await store.updateMessage(this.assistant.id, this.assistant);
    await this.emit({ type: "message.updated", data: { message: this.assistant } });
  }
}
