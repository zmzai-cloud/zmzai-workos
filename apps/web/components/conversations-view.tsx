"use client";

import Link from "next/link";
import { QuickStart } from "./quick-start";

import { Badge, Card, EmptyState, Icon } from "@zmzai/theme";

import type { AgentSessionListItem, ConversationWorkspace } from "@/lib/agent-client";

const runLabels: Record<string, string> = { running: "正在回复", waiting_approval: "等待确认", waiting_input: "等待输入", succeeded: "已完成", failed: "失败", cancelled: "已取消" };

function relativeTime(iso: string | null): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(at).toLocaleDateString("zh-CN");
}

export function ConversationsView({ workspaces, sessions }: { workspaces: ConversationWorkspace[]; sessions: AgentSessionListItem[] }) {
  return (
    <div className="max-w-4xl">
      <QuickStart workspaces={workspaces} agentOk />

      <section className="pt-8" aria-label="最近的对话">
        <h2 className="font-serif text-lg font-bold text-ink">最近的对话</h2>
        {sessions.length === 0 ? (
          <EmptyState title="还没有对话" description="从上方输入第一条消息开始。对话中可以让 AI 把想法保存成笔记和待办。" className="py-10" />
        ) : (
          <ul className="mt-4 space-y-2">
            {sessions.map((session) => (
              <li key={session.sessionId}>
                <Link href={`/conversations/${encodeURIComponent(session.sessionId)}`} className="block">
                  <Card padding="md" className="transition-colors hover:border-ink/40">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{session.title}</p>
                        <p className="mt-1 truncate text-xs text-ink-3">{session.workspaceName ?? session.workspaceId} · {relativeTime(session.updatedAt)}</p>
                      </div>
                      {session.latestRun?.active ? (
                        <Badge variant="live" size="sm">{runLabels[session.latestRun.status] ?? "进行中"}</Badge>
                      ) : session.latestRun ? (
                        <Badge variant={session.latestRun.status === "failed" ? "danger" : session.latestRun.status === "succeeded" ? "success" : "outline"} size="sm">{runLabels[session.latestRun.status] ?? session.latestRun.status}</Badge>
                      ) : null}
                    </div>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
