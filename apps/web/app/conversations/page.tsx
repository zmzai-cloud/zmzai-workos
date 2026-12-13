import { selectMemoryWorkspace } from "@/lib/memory-view";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@zmzai/theme";
import { getCurrentUser } from "@/lib/auth/session";
import { fetchAgentSessionPage, fetchAllAgentWorkspaces } from "@/lib/agent-client";
import { WorkosShell } from "@/components/workos-shell";
import { ConversationsView } from "@/components/conversations-view";

export const dynamic = "force-dynamic";
export default async function ConversationsPage({ searchParams }: { searchParams: Promise<{ cursor?: string; workspaceId?: string | string[] }> }) {
  const { cursor, workspaceId } = await searchParams;
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const [workspaces, page] = await Promise.all([
    fetchAllAgentWorkspaces(user.id).catch(() => []),
    fetchAgentSessionPage(user.id, { limit: 30, cursor }).catch(() => ({ items: [], nextCursor: null })),
  ]);
  const choices = selectMemoryWorkspace(workspaces, workspaceId);
  const suffix = typeof workspaceId === "string" ? `&workspaceId=${encodeURIComponent(workspaceId)}` : "";
  return <WorkosShell userName={user.name} email={user.email}>
    <PageHeader icon="message" title="对话" description="从一个想法开始，让 AI 帮你整理成笔记和待办。" className="pb-8" />
    {choices ? <ConversationsView key={choices[0]?.workspaceId} workspaces={choices} sessions={page.items} /> : (
      <p role="alert">无法打开指定工作空间。请确认访问权限，或<Link href="/conversations" className="underline">重新选择工作空间</Link>。</p>
    )}
    <nav aria-label="对话分页" className="mt-6 flex max-w-4xl justify-between gap-3 text-sm">
      {cursor ? <Link href={suffix ? `/conversations?${suffix.slice(1)}` : "/conversations"} className="underline">返回最新对话</Link> : <span />}
      {page.nextCursor ? <Link href={`/conversations?cursor=${encodeURIComponent(page.nextCursor)}${suffix}`} className="underline">更早的对话</Link> : null}
    </nav>
  </WorkosShell>;
}
