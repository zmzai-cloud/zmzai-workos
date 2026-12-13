import { newSessionId } from "./ids";
import type { SessionInfo, ModelRef } from "./types";
import type { SessionStore } from "./store";
import type { Ruleset } from "../permission/ruleset";
import { mongoSessionStore } from "./mongo-store";

export const defaultStore = mongoSessionStore;
export type { Ruleset };

export async function createProductSession(input: {
  store: SessionStore;
  id?: string;
  userId: string;
  workspaceId: string;
  agent?: string;
  agentId?: string;
  agentVersionId?: string;
  model: ModelRef;
  prompt?: string;
  parentId?: string;    // subagent child: links to the spawning session (§6.4)
  title?: string;       // override the prompt-truncation default
  permission?: Ruleset; // pre-stamped session rules (subagent inherits parent's)
  writePaths?: string[]; // 子代理写路径白名单（WritePathSet，07-subagent）
  creationRequestId?: string;
  creationPayloadHash?: string;
}): Promise<SessionInfo> {
  const session: SessionInfo = {
    id: input.id ?? newSessionId(),
    workspaceId: input.workspaceId,
    userId: input.userId,
    ...(input.parentId ? { parentId: input.parentId } : {}),
    title: (input.title ?? input.prompt ?? "新会话").slice(0, 40),
    agent: input.agent ?? "default",
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentVersionId ? { agentVersionId: input.agentVersionId } : {}),
    model: input.model,
    permission: input.permission ?? [],
    ...(input.writePaths?.length ? { writePaths: input.writePaths } : {}),
    queuedPrompts: [],
    ...(input.creationRequestId ? { creationRequestId: input.creationRequestId } : {}),
    ...(input.creationPayloadHash ? { creationPayloadHash: input.creationPayloadHash } : {}),
    time: { created: new Date().toISOString(), updated: new Date().toISOString() },
  };
  await input.store.createSession(session);
  return session;
}
