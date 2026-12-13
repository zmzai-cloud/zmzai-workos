import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The separately installed DSH worker owns its native model adapter.
// Neither Next service should import a second agent loop.
describe.each([".", "../web"])("single-engine boundary in %s", root => {
  it("has no former engine package, source alias or bundled copy", () => {
    for (const path of ["package.json", "pnpm-lock.yaml", "tsconfig.json"]) {
      expect(readFileSync(join(root, path), "utf8")).not.toMatch(/@zmzai\/agent-framework|@earendil-works\/pi-(agent-core|ai)|@\/framework/);
    }
    for (const path of ["framework/core", "framework/server", "packages/agent-framework"]) {
      const dir = join(root, path);
      if (existsSync(dir)) expect(readdirSync(dir, { recursive: true }), dir).toEqual([]);
    }
  });

  it("keeps product entry points independent of the retired runner", () => {
    for (const dir of ["app", "lib", "components"]) {
      const base = join(root, dir);
      for (const path of readdirSync(base, { encoding: "utf8", recursive: true })) {
        if (!/\.tsx?$/.test(path) || path.includes(".test.")) continue;
        expect(readFileSync(join(base, path), "utf8"), path).not.toMatch(/@\/framework\/|@zmzai\/agent-framework|createAgentRuntime|getFrameworkRunner|FW_MODE/);
      }
    }
  });
});
