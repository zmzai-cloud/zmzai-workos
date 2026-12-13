import type { Metadata, Viewport } from "next";

import "./globals.css";
import "./task-layout.css";
import "./workos.css";

export const metadata: Metadata = {
  title: "WorkOS · 个人 AI 工作空间",
  description: "在一个工作空间里与 AI 对话、执行任务、深入研究，保存笔记与成果。",
};

export const viewport: Viewport = { themeColor: "#FFFFFF" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
