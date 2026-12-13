import { Logo } from "@zmzai/theme";
import { getCurrentUser } from "@/lib/auth/session";
import { ecosystemUrl } from "@/components/workspace-nav";
import { DeskSample } from "@/components/desk-sample";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  const action = user ? "进入工作空间" : "登录 WorkOS";
  return (
    <main className="wo-landing">
      <header>
        <a className="wo-word" href="/"><Logo size={33}/> WorkOS</a>
        <a href="https://zmzai.cloud">知末智云 ↗</a>
      </header>
      <section className="wo-welcome">
        <div>
          <h1>接着上次的想法，<br/>往下做。</h1>
          <p>让 AI 研究问题、执行任务，把成果存成笔记和待办。<br/>下次回来，从停下的地方继续。</p>
          <a className="wo-open" href="/dashboard">{action} <span>→</span></a>
        </div>
        <DeskSample />
      </section>
      <footer><span>ZMZAI　/　WorkOS</span>
        <nav aria-label="更多产品"><a href="/tasks">试用任务工作台 →</a><a href="https://relay.zmzai.cloud">Relay ↗</a><a href={ecosystemUrl}>Ulanxx 生态 ↗</a></nav>
      </footer>
    </main>
  );
}
