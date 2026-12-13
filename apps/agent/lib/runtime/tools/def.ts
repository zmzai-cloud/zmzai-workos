import type { z } from "zod";

import type { ToolContext } from "../tools/context";

/** The host dispatches validated tool requests sequentially. Contract
 * metadata describes side effects and does not authorize a retry. */
export type ToolEffect = "workspace" | "git" | "network" | "system";
export type RetrySafety = "read_only" | "idempotent_with_key" | "never";
export type ToolConcurrency = { mode: "parallel_read" | "workspace_exclusive" | "serialized"; key?: string };
export type ToolContract = {
  /** 副作用域（可多选）；空数组 = 显式声明无副作用。 */
  effect?: ToolEffect[];
  /** 重试安全性；缺失视为 never。 */
  retrySafety?: RetrySafety;
  /** 调度并发偏好（声明性）。 */
  concurrency?: ToolConcurrency;
};

/** The host evaluates permissions after validation and before execute. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ToolDef<TSchema extends z.ZodType = z.ZodType<any>> = {
  id: string;
  label: string;
  description: string;
  parameters: TSchema;
  /** Maps validated args to the permission request. Return null to skip the
   *  permission check entirely (e.g. todo, which is always safe). */
  permission: (args: z.output<TSchema>) => { permission: string; patterns: string[]; always?: string[]; metadata?: unknown } | null;
  execute(args: z.output<TSchema>, ctx: ToolContext): Promise<{ title: string; output: string; metadata?: Record<string, unknown> }>;
  /** Sequential tools never run concurrently with other calls. */
  executionMode?: "sequential" | "parallel";
  /** 执行契约（见 ToolContract）。 */
  contract?: ToolContract;
};
