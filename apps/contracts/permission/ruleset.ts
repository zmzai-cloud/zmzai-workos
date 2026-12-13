export type Action = "allow" | "deny" | "ask";

export type Rule = { permission: string; pattern: string; action: Action; expiresAt?: string };
export type Ruleset = Rule[];
