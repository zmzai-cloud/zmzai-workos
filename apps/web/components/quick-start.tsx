"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@zmzai/theme";
import type { ConversationWorkspace } from "@/lib/agent-client";
import { memoryAvailabilityLabel } from "@/lib/memory-view";
import { FilePicker, FileAttachments } from "@/components/workbench/task-files";
import { json, submitTask } from "@/components/workbench/task-input";

const modes = {
  对话: "写下一个想法，或让 AI 帮你整理笔记和待办…",
  执行: "描述目标、所需文件和验收条件…",
  研究: "输入研究问题、时间范围和需要核对的来源…",
} as const;

export function QuickStart({ workspaces, agentOk }: { workspaces: ConversationWorkspace[]; agentOk: boolean }) {
  const router = useRouter();
  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.workspaceId ?? "");
  const [mode, setMode] = useState<keyof typeof modes>("对话");
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = workspaces.find(w => w.workspaceId === workspaceId);

  async function start(event: React.FormEvent) {
    event.preventDefault();
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    try {
      // The authenticated listing provisions the owner's default workspace on first use.
      const spaces = !workspaceId || mode !== "对话"
        ? (await json<{ workspaces: { id: string; defaultModel: string }[] }>("/api/workspaces")).workspaces : [];
      const workspace = workspaceId ? spaces.find(w => w.id === workspaceId) : spaces[0];
      const id = workspaceId || workspace?.id;
      if (!id) throw new Error("暂时无法创建默认工作空间，请稍后重试。");
      if (mode === "对话") {
        const { sessionId } = await json<{ sessionId: string }>("/api/conversations", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: id, prompt: text }),
        });
        router.push(`/conversations/${encodeURIComponent(sessionId)}`);
      } else {
        const path = await submitTask({ text, workspace, files, research: mode === "研究" });
        if (path) router.push(path);
      }
    } catch {
      setError("发送未确认，草稿已保留。请先查看最近记录，再决定是否重试。");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={start} className="wo-prompt">
      <fieldset disabled={busy} className="min-w-0">
        <div role="group" aria-label="工作方式" className="wo-modes">
          {(Object.keys(modes) as (keyof typeof modes)[]).map(key =>
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
              disabled={key === "对话" && files.length > 0} title={key === "对话" && files.length ? "移除附件后切回对话" : undefined}>{key}</button>)}
        </div>
        <textarea aria-label="描述任务" value={prompt} onChange={event => setPrompt(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          rows={3} maxLength={32768} placeholder={modes[mode]} className="w-full resize-y text-sm text-ink" />
        <FileAttachments files={files} onRemove={i => setFiles(old => old.filter((_, j) => i !== j))} />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select aria-label="工作空间" value={workspaceId} onChange={e => setWorkspaceId(e.target.value)} className="text-sm">
            {!workspaces.length && <option value="">默认工作空间</option>}
            {workspaces.map(w => <option key={w.workspaceId} value={w.workspaceId}>{w.name}</option>)}
          </select>
          {mode !== "对话" && files.length < 10 && <FilePicker onFiles={batch => {
            if (files.length + batch.length > 10) { setError("最多添加 10 份资料，请重新选择。"); return; }
            setError(""); setFiles(old => [...old, ...batch]);
          }} />}
          <Button type="submit" disabled={busy || !prompt.trim()}>{busy ? "正在发送…" : "开始" + mode}</Button>
          {selected && <p className="text-xs text-ink-3" role="status">{memoryAvailabilityLabel(selected.memoryEnabled, selected.name)}</p>}
        </div>
      </fieldset>
      {!agentOk && <p role="status">任务服务连接异常，笔记和待办仍可使用。</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  );
}
