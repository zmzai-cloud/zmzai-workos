"use client";

import { useState } from "react";

const tasks = ["确认沿途补水点", "请领骑员试骑新路线", "把集合时间发到群里"];
const views = ["对话", "笔记", "待办"] as const;

export function DeskSample() {
  const [view, setView] = useState<typeof views[number]>("笔记");
  const [done, setDone] = useState([true, false, false]);
  return (
    <article className="wo-sample" aria-label="工作空间示例">
      <div className="wo-cover">
        <span>示例工作空间</span>
        <h2>周末骑行计划</h2>
      </div>
      <div className="wo-tabs" role="group" aria-label="切换示例内容">
        {views.map(v => <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>)}
      </div>
      <div className="wo-sheet">
        {view === "对话" && <>
          <p className="wo-request">周日有两位新手，怎么安排路线？</p>
          <p>从北岸公园出发，沿湖骑到白塔咖啡馆。单程 9 公里，回程走原路，中途可以在观景台休息。</p>
          <button onClick={() => setView("笔记")}>查看路线笔记 →</button>
        </>}
        {view === "笔记" && <>
          <h3>环湖半日路线</h3>
          <p>周日早上 8 点在北岸公园集合。沿湖往东骑，经过观景台，到白塔咖啡馆休息，再原路返回。</p>
          <div className="wo-route"><span>北岸公园</span><i/><span>观景台</span><i/><span>白塔咖啡馆</span></div>
          <button onClick={() => setView("待办")}>查看出发前的待办 →</button>
        </>}
        {view === "待办" && <>
          <h3>出发前 <small aria-live="polite">{done.filter(Boolean).length} / {tasks.length}</small></h3>
          {tasks.map((t,i) => <label key={t}><input type="checkbox" checked={done[i]} onChange={() => setDone(prev => prev.map((d,j) => i === j ? !d : d))}/><span>{t}</span></label>)}
        </>}
      </div>
    </article>
  );
}
