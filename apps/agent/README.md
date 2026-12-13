# WorkOS 执行服务

任务、会话、审批和工具调用在这里运行。产品前端在 [apps/web](../web)，部署与本地启动见[根目录](../../README.md)。

## 职责

- 创建 Workspace、Task Run、Tool Call、Proposal 和 Artifact 的持久化记录；
- 通过 Relay 调用模型，并把模型事件投影成前端可读的任务时间线；
- 将读文件、写文件、执行命令、构建等工具请求分流到不同 broker；
- 对高风险执行生成 proposal，等待用户授权后再继续；
- 调用 `z.zmzai.cloud` 的内部 Agent Runner，在受限环境里执行代码；
- 为运行恢复、租约回收、幂等请求和终端锁提供基础机制。

## 当前边界

- 仍是产品内测阶段，接口会随 `zmzai-cloud` 产品线调整；
- 工具执行以可审计和可恢复为优先，不追求无提示的全自动执行；
- Sandbox 负责隔离执行环境，Agent 只负责授权、编排、事件记录和结果呈现。

## 目录

| 路径 | 说明 |
| --- | --- |
| `app/` | Next.js 页面与服务端路由 |
| `../web/components/workbench/task-workbench.tsx` | Agent 工作台主界面 |
| `lib/workos-dsh/run.ts` | Agent 运行时入口 |
| `lib/*-tool-broker.ts` | 不同工具类型的执行与授权边界 |
| `lib/workos-dsh/relay.ts` | DSH 模型流与 Relay 鉴权 |
| `lib/sandbox-*.ts` | Sandbox 内部 Runner 调用与快照 |
| `models/` | Workspace、Task Run、Tool Call、Proposal、Artifact 等模型 |
| `docs/reference/` | Relay / Sandbox 内部 API 参考 |
| `memory/` | 已修复问题和运行经验记录 |

## 本地运行

```bash
pnpm install
pnpm dev
```

常用检查：

```bash
pnpm typecheck
pnpm lint
pnpm test
```

## WorkOS 单引擎执行

```mermaid
flowchart LR
  W[WorkOS 对话] --> A[Agent 校验用户、工作区和 Run]
  Q[执行 / 研究 / 自动化 / 公开 API] --> H[任务分派与排队]
  H --> A
  A --> D[独立 DSH Worker]
  D -->|模型流| R[Agent 本机代理 → Relay]
  R --> D
  D -->|工具请求| P[Agent 校验参数与审批]
  P -->|批准或免审批| T[WorkOS 动作 / 连接器 / 记忆 / 工作区 / 沙箱]
  P -->|拒绝| D
  T --> D
  D -->|正文和工具事件| M[Mongo 消息与事件]
  M -->|SSE 和重连回放| W
```

WorkOS 的对话创建和续聊只调度 DSH。停止生成只影响指定轮次，保留已经保存的文字和成果，未决审批随本轮结束失效。已提交的操作不会回滚。重试和重新生成从服务端读取上一轮的原始问题，另起一轮只读回复，保留原回答。旧会话首次续聊带入最近 12 个可见文本片段，合计至多 12,000 个字符。旧工具调用不会重放。已初始化的 DSH 日志缺失时本轮失败。

| 模式 | 允许的能力 | 失败或中断 |
| --- | --- | --- |
| 对话 | 笔记、待办、记忆和已配置的连接器 | 重新生成仅允许只读工具 |
| 执行 | 对话工具、工作区文件、沙箱、网页质量检查与只读研究子任务 | 执行中可追加文本。暂停后显式继续。命令结果未知时等待用户核实 |
| 研究 | 工作区只读工具、公开网页抓取和只读笔记待办查询 | 独立子任务分别记录状态。汇总与续聊沿用只读限制 |

自动化和公开 API 经任务分派入口使用同一个 worker。服务端在每次工具调用前校验参数、活跃 Run、权限和审批。网页交付需要本轮质量检查通过。图片保留在会话记录中，当前 Relay 文本接口不识别图片。标题由 Relay 单次文本请求生成，不注册工具。

Web 和 Agent 在构建时从 `apps/contracts` 引入纯类型。消息、审批、权限和事件持久化代码见 `lib/runtime`。原有 MongoDB 集合名、历史事件字段与 Quill URL 继续可用。运行时只支持 MongoDB，事务需要副本集。无需安装单独的旧引擎包。

### 对话中的笔记和待办

- `workos_search` 按关键词查标题和正文，各返回最近 8 个笔记或待办的 ID 和命中片段。某个来源失败时保留其他命中，并提示重试。工具不搜索对话。
- `workos_read_note` 和 `workos_read_todo` 按 ID 读取详情。以上三个工具也可用于重试和重新生成。搜索、读取和修改只允许访问当前用户在本工作区或未分组的个人记录。用户界面的全局搜索仍可查本人所有工作区。
- `workos_batch` 可按顺序创建或修改 1 至 8 项，执行前校验整批参数。创建沿用单项规则，已有笔记和待办逐项确认，笔记沿用提议时的版本号。每项独立保存，一旦拒绝、版本冲突或执行失败，后续项目不再执行。已保存项目不会回滚，请根据逐项结果决定是否继续。
- 审批从请求创建起 5 分钟内有效。停止或超时后，旧卡片不能继续批准。连接器长期授权在调用前再次检查是否撤销或到期。

本地使用 MongoDB 副本集。在 Node 24.9+ 环境安装独立 Worker 依赖，Agent 宿主可使用 Node 22。下列集成测试需要本机 127.0.0.1:27017 的 rs0，创建随机测试库和临时会话目录，使用本机模拟的 Relay 和 WorkOS 动作服务。

```bash
npm ci --prefix workers/workos-dsh
export WORKOS_DSH_NODE="$(command -v node)"
WORKOS_DSH_INTEGRATION=1 pnpm exec vitest run lib/workos-dsh/run.integration.test.ts
```

部署包带独立 Node 24 和 Worker 依赖。单机长驻 Agent 每轮启动新进程。发布前等待在途审批、对话、执行和研究任务结束，保持 DSH 数据目录跨版本可用。原生日志含对话和工具数据，按用户、工作区和会话隔离，目录须限制访问并随服务数据一起备份。多实例部署前需要共享持久存储及跨实例恢复验证。

### WorkOS 上线前检查

用 Node 22 启动已构建的 Agent，通过 `WORKOS_DSH_NODE` 指向 Node 24，或把独立 Node 24 放在 `workers/workos-dsh/node`。脚本只连接本机 MongoDB 副本集，使用随机数据库、独立服务密钥和临时会话目录。

```bash
DSH_SAMPLES=30 node scripts/verify-workos-dsh.mjs
# 另行构建 apps/web 后，可同时验证登录态、停止、重连、503 重试、重新生成和笔记待办工具
node scripts/verify-workos-dsh.mjs --web
```

默认使用本机固定 SSE 响应。每组包含一次新建和一次原生续聊，报告从请求发出到首个正文增量入库、Run 完结的毫秒数和 Worker 采样峰值 RSS。最后分别强制终止 Worker 和 Agent，提前过期测试租约，验证预算释放、旧轮失败、没有自动重发和新轮可用。CI 在 Ubuntu 上执行同样的检查。

真实计费验证需先构建同级的 `zmzai-relay`。显式传入 `--live` 和 `RELAY_KEY_FILE` 会通过本地 Relay 调用评测账号的公网 Relay，默认两次 glm-5.3-flash 调用，会产生实际用量。测试按每千输入和输出 token 分别 25 和 100 micros 的固定费率核对本地预扣、结算和账本，公网账户实扣以服务商记录为准。无需生产服务密钥。

```bash
RELAY_KEY_FILE="$HOME/.config/zmzai/relay-eval-key" node scripts/verify-workos-dsh.mjs --live
```

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_URL` | `http://localhost:3000` | 当前 Agent 服务地址 |
| `MONGODB_URI` | 无 | Workspace、Task Run、Tool Call 等数据存储 |
| `AUTH_SECRET` | 无 | 必须与知末智云账号体系一致，用于校验 session |
| `SESSION_COOKIE_NAME` | `muzhi_session` | 登录态 cookie 名称 |
| `SESSION_COOKIE_DOMAIN` | 空 | 多子域共享登录时使用 |
| `WORKOS_DSH_NODE` | 部署包中的 Node，开发时使用当前进程的 Node | Worker 可执行文件绝对路径 |
| `WORKOS_DSH_DATA_DIR` | `~/.zmzai/workos-dsh` | 跨版本持久化原生会话的私有目录 |
| `WORKOS_INTERNAL_URL` | `https://workos.zmzai.cloud` | 笔记和待办工具调用地址 |
| `RELAY_AGENT_URL` | `https://m.zmzai.cloud` | Relay 内部 Agent API 地址 |
| `RELAY_AGENT_SERVICE_SECRET_CURRENT` | 空 | Agent 调 Relay 的当前服务密钥 |
| `RELAY_AGENT_SERVICE_SECRET_PREVIOUS` | 空 | 密钥轮换期间的旧密钥 |
| `SANDBOX_AGENT_URL` | `https://z.zmzai.cloud` | Sandbox 内部 Agent Runner 地址 |
| `SANDBOX_AGENT_SERVICE_SECRET_CURRENT` | 空 | Agent 调 Sandbox 的服务密钥 |
| `WORKOS_SERVICE_SECRET_CURRENT` | 空 | WorkOS 调 Agent 内部会话 API 的共享服务密钥；两侧值须一致 |
| `WORKOS_SERVICE_SECRET_PREVIOUS` | 空 | 服务密钥轮换窗口期接受的旧值 |
| `HINDSIGHT_API_URL` | 空 | Hindsight 内网 API 地址；未配置时自动记忆停用 |
| `HINDSIGHT_ENABLED` | 未显式关闭 | 设为 `false` 时自动记忆停用 |

## 自动记忆与恢复

自动记忆以 Workspace ID 作为 Hindsight bank ID。每轮先按用户输入召回，再在终态将本轮新增的用户与助手消息交给同一个 bank。召回无结果记为 `empty`，服务不可达记为 `unavailable`；两种情况都不阻断对话。Hindsight 确认收到沉淀请求才记为 `succeeded`，明确拒绝记为 `failed`，请求超时记为 `unknown`。空 transcript 记为 `skipped`，未启用记为 `disabled`。

Run 的 `pending` 沉淀回执在请求预算加 5 秒后仍未完成（至少等待 10 秒），会在经授权的会话读取时转为 `unknown`。`HINDSIGHT_RECALL_TIMEOUT_MS` 和 `HINDSIGHT_RETAIN_TIMEOUT_MS` 分别控制召回、沉淀请求预算；香港生产当前使用 5000ms 和 15000ms，因此 pending 回执等待 20 秒，避免在请求完成前提前判为未知。Run 终态后尚未启动的沉淀仍保留 10 秒宽限。系统不会自动重试或把超时推断为成功。重启后持久化回执仍可读取；没有可靠 Run 绑定的终态回调不会猜测一个已有产品 Run。事实的编辑和删除在 Memory Center 完成，WorkOS 只展示当前 Run 的摘要与入口。

本地测试使用注入的假 Hindsight 客户端与 owner Workspace 固定数据，不连接真实 bank，也不复制生产事实。仅有本地 SQLite 的预览环境不能访问生产 Memory。

## 相关仓库

- [`zmzai-relay`](https://github.com/zmzai-cloud/zmzai-relay)：模型目录、额度钱包与模型调用边界；
- [`zmzai-sandbox`](https://github.com/zmzai-cloud/zmzai-sandbox)：受限代码执行层；
- [`zmzai-db`](https://github.com/zmzai-cloud/zmzai-db)：共享用户、账号和 session schema。

Apache-2.0 · 知末智云
