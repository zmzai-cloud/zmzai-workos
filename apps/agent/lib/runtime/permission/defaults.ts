import type { Ruleset } from "./ruleset";

export const executionDefaults: Ruleset = [
  { permission: "*", pattern: "*", action: "ask" },
  ...["read", "glob", "grep", "list", "webfetch", "task", "edit", "todo"].map(permission => ({ permission, pattern: "*", action: "allow" as const })),
  { permission: "read", pattern: "*.env", action: "ask" },
  { permission: "read", pattern: "*.env.*", action: "ask" },
];
