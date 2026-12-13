import { Logo } from "@zmzai/theme";
import { getCurrentUser } from "@/lib/auth/session";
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
          <p>把对话、笔记和待办放在一起。<br/>下次回来，知道自己做到哪儿了。</p>
          <a className="wo-open" href="/dashboard">{action} <span>→</span></a>
        </div>
        <DeskSample />
      </section>
      <footer><span>ZMZAI　/　WorkOS</span>
        <nav aria-label="更多产品"><a href="https://agent.zmzai.cloud">Agent ↗</a><a href="https://relay.zmzai.cloud">Relay ↗</a><a href="https://muzhi.zmzai.cloud">教程课 ↗</a></nav>
      </footer>
    </main>
  );
}
