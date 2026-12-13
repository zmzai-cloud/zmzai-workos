import { getServerEnvironment } from "@/config/env";
import { memoryBankHref } from "@/lib/memory-view";
import { WorkspaceConfig } from "@/components/workbench/workspace-config";
import { ResearchWorkbench } from "@/components/workbench/research-workbench";
import { TaskWorkbench } from "@/components/workbench/task-workbench";

export const dynamic = "force-dynamic";

/** WorkOS 任务路由（/tasks 与 /tasks/s/:id 同一 page）：
 *  会话创建/切换时 React 复用组件实例，不再整页重挂载闪烁。
 *  /tasks/w/:wsId → 智能体配置页；/tasks/research/:jobId → 研究工作台。 */
export default async function TasksPage({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params;
  if (slug[0] === "w" && slug[1]) {
    return <WorkspaceConfig workspaceId={slug[1]} memoryHref={memoryBankHref(getServerEnvironment()?.MEMORY_WEB_ORIGIN ?? null, slug[1])} />;
  }
  if (slug[0] === "research") {
    return <ResearchWorkbench researchJobId={slug[1] ?? null} />;
  }
  const sessionId = slug[0] === "s" && slug[1] ? slug[1] : null;
  const taskId = slug[0] === "t" && slug[1] ? slug[1] : null;
  return <TaskWorkbench sessionId={sessionId} taskId={taskId} />;
}
