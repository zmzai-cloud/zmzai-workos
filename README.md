# WorkOS

[工作空间](https://workos.zmzai.cloud) · [任务](https://workos.zmzai.cloud/tasks) · [使用开发者 API](https://workos.zmzai.cloud/developers)

在「今日」输入目标，选择对话、执行或研究。任务可以附带文件。在对话里打开任务视图查看执行过程，也能切回笔记视图继续整理。

## 代码位置

| 目录 | 负责内容 | 生产服务 |
| --- | --- | --- |
| [apps/web](apps/web) | 唯一的用户界面、笔记、待办、搜索、分享页和浏览器请求转发 | workos |
| [apps/agent](apps/agent) | 会话、任务、审批、工具、研究、自动化、外部 API 和执行记录 | agent |

两个服务仍独立构建，使用各自的环境变量与锁文件。会话、工作区、分享令牌、计费和权限沿用原记录。旧站的页面临时重定向到 WorkOS。旧任务路径 `/quill/t/:id` 对应 `/tasks/t/:id`，旧会话路径 `/quill/s/:id` 对应 `/tasks/s/:id`。外部 API 客户端继续使用原有的 `agent.zmzai.cloud/api/v1` 地址。

## 本地运行

使用 Node 22、pnpm 10.34.5 和本地 MongoDB 副本集。在根目录运行 `pnpm bootstrap`，分别按两个应用的示例准备本地环境文件。请勿复制生产数据。两侧的本地数据库、登录签名配置和内部服务密钥需要一致。两个应用均设置 `WORKOS_WEB_ORIGIN=http://localhost:3014`。Web 设置 `AGENT_INTERNAL_URL=http://localhost:3011`，Agent 设置 `WORKOS_INTERNAL_URL=http://localhost:3014`。

在两个终端分别执行 `pnpm dev:web` 和 `pnpm dev:agent`。从 http://localhost:3014 进入。根目录支持 `pnpm typecheck`、`pnpm test` 和 `pnpm build`。提供专用的 `WORKOS_TEST_MONGODB_URI` 才会运行数据库集成测试。

## 发布与回退

主线应用和工作流变更触发 [deploy WorkOS](.github/workflows/deploy.yml)。两组检查同时通过后先部署 Web，再部署执行服务并启用旧站跳转。手工运行可选单个服务。两个服务的产物分别按服务名和提交号存放。

若需回退，先在执行服务恢复旧站页面，再回退 Web。合并前最后一对版本为 Agent `d3ab42f` 和 Web `0a83631`。恢复时使用各自已验证的服务产物，不能交叉覆盖。核验旧任务链接、分享页、登录、API 与正在运行的任务。此次整合无数据库迁移。

## WorkOS 执行引擎

对话、执行、研究、自动化和公开任务 API 都由 Agent 调度 DeepSeek Harness（DSH）。Web 与 Agent 共用 [会话和权限类型](apps/contracts)，各自独立安装和构建。中断时保留已有成果，旧会话从保存的文本继续，工具调用不会自动重放。

本地需另备 Node 24。在 apps/agent 下使用 Node 24 执行 `npm ci --omit=dev --prefix workers/workos-dsh`，将 `WORKOS_DSH_NODE` 设为该 Node 24 可执行文件的绝对路径。Agent 主进程仍用 Node 22。发布时仅 Agent 产物携带 worker、依赖与 Node 24。配置和验证见 [Agent 说明](apps/agent/README.md)。
