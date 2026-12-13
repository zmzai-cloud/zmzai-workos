import type { MessageInfo, MessageWithParts, Part, QueuedPrompt, SessionInfo } from "./types";

export interface SessionStore {
  createSession(info: SessionInfo): Promise<void>;
  getSession(id: string): Promise<SessionInfo | null>;
  updateSession(id: string, patch: Partial<SessionInfo>): Promise<void>;
  listSessions(filter: { userId: string; workspaceId?: string }): Promise<SessionInfo[]>;

  appendMessage(info: MessageInfo): Promise<void>;
  updateMessage(id: string, patch: Partial<MessageInfo>): Promise<void>;

  appendPart(part: Part): Promise<void>;
  updatePart(part: Part): Promise<void>;

  getMessages(sessionId: string): Promise<MessageWithParts[]>;
  enqueuePrompt(sessionId: string, prompt: QueuedPrompt): Promise<number>;
  /** Atomically dequeue the oldest prompt; null when empty. */
  dequeuePrompt(sessionId: string): Promise<QueuedPrompt | null>;
  clearQueuedPrompts(sessionId: string): Promise<void>;
}
