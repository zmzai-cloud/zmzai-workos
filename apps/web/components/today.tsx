import Link from "next/link";
import type { HomeData } from "@/lib/home";
import type { ConversationWorkspace } from "@/lib/agent-client";
import { WorkosShell } from "./workos-shell";
import { QuickStart } from "./quick-start";
import { LocalGreeting, HomeTodos } from "./home-interactions";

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

type Props = {
  userName: string;
  email: string;
  date: string;
  workspaces: ConversationWorkspace[];
  agentOk: boolean;
  home: HomeData | null;
};

export function Today({userName,email,date,workspaces,agentOk,home}: Props) {
  const last = home?.continueSession;
  const otherTodos = home?.recentOpenTodos.filter(t => !home.nextSteps.some(s => s.todo.todoId === t.todoId)).slice(0,2) ?? [];
  return (
    <WorkosShell userName={userName} email={email}>
      <div className="wo-today">
        <div className="wo-day"><LocalGreeting name={userName} initialDate={date} /></div>
        {!home && <p role="alert">暂时无法加载今日内容。<a href="/dashboard">重新加载</a></p>}
        {home && !agentOk && <p role="status">Agent 暂时不可用，仍可查看笔记和待办。</p>}
        <div className="wo-columns">
          <div>
            <section>
              <h2>继续上次 <Link href="/conversations">全部对话 →</Link></h2>
              {last ? <Link className="wo-resume" href={`/conversations/${encodeURIComponent(last.sessionId)}`}>
                <small>{last.workspaceName ?? last.workspaceId} · {relativeTime(last.updatedAt)}</small>
                <strong>{last.title}</strong><span>接着聊　→</span>
              </Link> : home && agentOk && <p>暂无最近对话，可以在下方开始。</p>}
              <QuickStart workspaces={workspaces} agentOk={agentOk}/>
            </section>
            <section>
              <h2>最近成果 <Link href="/notes">全部笔记 →</Link></h2>
              {home && !home.recentNotes.length && !otherTodos.length && <p>把对话中的想法保存为笔记，就能在这里找回。</p>}
              {home?.recentNotes.map(note => <Link key={note.noteId} className="wo-item" href={`/notes/${encodeURIComponent(note.noteId)}`}>
                <small>笔记 · {relativeTime(note.updatedAt)}</small>
                <strong>{note.title || "未命名笔记"}</strong><span>{note.markdown.slice(0,100)}</span>
              </Link>)}
              {otherTodos.map(todo => <Link key={todo.todoId} className="wo-item" href="/todos">
                <small>待办 · {relativeTime(todo.createdAt)}</small><strong>{todo.title}</strong>
              </Link>)}
            </section>
          </div>
          <div>
            <section>
              <h2>需要确认</h2>
              {home && !home.attention.length && agentOk && <p>当前没有待确认的事项。</p>}
              {home?.attention.map(item => <a className="wo-item wo-review" key={item.id}
                href={item.href || `https://a.zmzai.cloud/quill/t/${encodeURIComponent(item.id)}`}>
                <strong>{item.title}</strong><p>{item.reason}</p>
                <small>{item.href ? "前往对话 →" : "在 Agent 中打开 ↗"}</small>
              </a>)}
            </section>
            <section>
              <h2>下一步 <Link href="/todos">{home ? `${home.openTodoCount} 件未完成` : "全部待办"} →</Link></h2>
              {home && <HomeTodos initial={home.nextSteps}/>}
            </section>
          </div>
        </div>
      </div>
    </WorkosShell>
  );
}
