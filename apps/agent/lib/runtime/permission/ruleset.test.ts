import { describe, expect, it } from "vitest";

import { executionDefaults } from "@/lib/runtime/permission/defaults";
import { evaluateRules, type Ruleset } from "@/lib/runtime/permission/ruleset";

describe("workos permission baseline", () => {
  const workosAsk: Ruleset = [{ permission: "workos", pattern: "*", action: "ask" }];

  it("未知写操作默认需要审批", () => {
    expect(evaluateRules([executionDefaults], "workos", "update_note:note_1")).toBe("ask");
  });

  it("resolver 注入 workos ask 后，改写需确认", () => {
    expect(evaluateRules([executionDefaults, workosAsk], "workos", "update_note:note_1")).toBe("ask");
    expect(evaluateRules([executionDefaults, workosAsk], "workos", "update_todo:todo_1")).toBe("ask");
  });

  it("workspace 显式 allow 规则（last-match-wins）仍可覆盖为放行", () => {
    const userOverride: Ruleset = [{ permission: "workos", pattern: "update_note:*", action: "allow" }];
    expect(evaluateRules([executionDefaults, workosAsk, userOverride], "workos", "update_note:note_1")).toBe("allow");
    expect(evaluateRules([executionDefaults, workosAsk, userOverride], "workos", "update_todo:todo_1")).toBe("ask");
  });

  it("workos ask 不影响其他权限类（bash ask / edit allow 基线不变）", () => {
    expect(evaluateRules([executionDefaults, workosAsk], "bash", "ls")).toBe("ask");
    expect(evaluateRules([executionDefaults, workosAsk], "edit", "a.ts")).toBe("allow");
  });
});
