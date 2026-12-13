import type { Metadata, Viewport } from "next";

import "./globals.css";
import "./workos.css";

export const metadata: Metadata = {
  title: "WorkOS · 个人 AI 工作空间",
  description: "与 AI 对话，整理笔记和待办，从记忆中继续工作。",
};

export const viewport: Viewport = { themeColor: "#FFFFFF" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
