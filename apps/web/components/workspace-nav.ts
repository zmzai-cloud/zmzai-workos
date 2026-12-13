// The two workspace layouts use the same routes, names and ordering.
export const workLinks = [
  { label: "今日", href: "/dashboard", icon: "gauge" },
  { label: "对话", href: "/conversations", icon: "message" },
  { label: "笔记", href: "/notes", icon: "book" },
  { label: "待办", href: "/todos", icon: "check-circle" },
  { label: "搜索", href: "/search", icon: "search" },
] as const;

export const taskLinks = [
  { label: "任务", href: "/tasks", icon: "sparkle" },
  { label: "研究", href: "/tasks/research", icon: "search" },
  { label: "项目", href: "/projects", icon: "folder" },
  { label: "成果", href: "/artifacts", icon: "archive" },
  { label: "自动化", href: "/automations", icon: "clock" },
] as const;

export const settingsLinks = [
  { label: "连接器", href: "/connectors", icon: "link" },
  { label: "开发者", href: "/developers", icon: "key" },
] as const;

export const ecosystemUrl = "https://github.com/Ulanxx#ulanxx-生态";
