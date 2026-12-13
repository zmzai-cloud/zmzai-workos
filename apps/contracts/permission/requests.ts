export type Reply = "once" | "always" | "reject";

export type PermissionRequest = {
  id: string; // per_...
  sessionId: string;
  permission: string;
  patterns: string[];
  metadata?: unknown;
  always: string[]; // patterns stamped into the session ruleset on "always"
  tool?: { messageId: string; callId: string };
};
