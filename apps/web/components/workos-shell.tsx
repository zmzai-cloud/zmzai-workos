"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { AppShell, Button, type AppShellLink, type AppNavSection } from "@zmzai/theme";

const sections: AppNavSection[] = [
  { label: "工作", items: [
    { label: "今日", href: "/dashboard", icon: "gauge" },
    { label: "对话", href: "/conversations", icon: "message" },
    { label: "笔记", href: "/notes", icon: "book" },
    { label: "待办", href: "/todos", icon: "check-circle" },
    { label: "搜索", href: "/search", icon: "search" },
  ] },
  { label: "服务", items: [
    { label: "记忆中心", href: "https://memory.zmzai.cloud", icon: "sparkle" },
    { label: "Agent", href: "https://agent.zmzai.cloud", icon: "trend-up" },
  ] },
];

const WorkosLink: AppShellLink = ({ href, className, children, onClick, "aria-current": ariaCurrent }) => (
  <Link href={href} className={className} onClick={onClick} aria-current={ariaCurrent}>{children}</Link>
);

export function WorkosShell({
  userName,
  email,
  children,
}: {
  userName: string;
  email: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "/dashboard";
  return (
    <div className={"wo-shell " + (/^\/conversations\/[^/]+$/.test(pathname) ? "conversation-shell" : /^\/notes(?:\/|$)/.test(pathname) ? "notes-shell" : "")}><AppShell
      brand={{ label: "WorkOS", href: "/" }}
      headerExtras={<Link href="/search" className="wo-find">搜索工作空间</Link>}
      sections={sections}
      pathname={pathname}
      link={WorkosLink}
      account={(
        <div className="mt-auto border-t border-line px-2 pt-4">
          <p className="truncate text-sm font-medium text-ink">{userName}</p>
          <p className="mt-0.5 truncate font-mono text-[10px] text-ink-3">{email}</p>
          <form action="/logout" method="post" className="mt-3">
            <Button type="submit" variant="ghost" size="sm">退出登录</Button>
          </form>
        </div>
      )}
    >
      {children}
    </AppShell></div>
  );
}
