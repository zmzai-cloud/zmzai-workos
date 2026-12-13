"use client";

import { sessionApi } from "./use-product-session";

export async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", signal: init?.signal ?? controller.signal });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw new Error("请求超时，请检查服务和登录状态后重试");
    throw cause;
  } finally {
    window.clearTimeout(timeout);
  }
  const body = (await response.json().catch(() => null)) as { error?: string } | T | null;
  if (!response.ok) throw new Error(body && typeof body === "object" && body !== null && "error" in body ? String(body.error) : "请求失败，请稍后重试");
  return body as T;
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name);
}

type Input = {
  text: string;
  files: File[];
  workspace?: { id: string; defaultModel: string };
  taskId?: string | null;
  sessionId?: string | null;
  research: boolean;
};

// The dashboard and the task detail use the same creation and attachment protocol.
export async function submitTask({ text, files, workspace, sessionId, taskId, research }: Input) {
  if (!sessionId && !workspace) throw new Error("请选择工作空间");
  if (research && !sessionId && workspace) {
    const body = new FormData();
    body.set("workspaceId", workspace.id);
    body.set("question", text);
    body.set("maxConcurrency", "3");
    for (const file of files) body.append("files", file);
    const result = await json<{ taskId: string }>("/api/research", {
      method: "POST", headers: { "idempotency-key": crypto.randomUUID() }, body,
    });
    return `/tasks/t/${encodeURIComponent(result.taskId)}`;
  }

  const images = await Promise.all(files.filter(isImageFile).map(file =>
    new Promise<{ url: string; mediaType: string }>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ url: String(reader.result), mediaType: file.type || "image/png" });
      reader.onerror = () => reject(new Error(`无法读取图片 ${file.name}`));
      reader.readAsDataURL(file);
    })));
  const created = !sessionId && workspace ? await sessionApi.createSession({
    workspaceId: workspace.id,
    model: { providerId: "relay", modelId: workspace.defaultModel },
    ...(taskId ? { taskId } : {}),
    ...(files.length ? {} : { prompt: text }),
  }) : null;
  const id = sessionId || created?.session.id;
  if (!id) throw new Error("未取得会话，请检查任务列表");
  if (!created || files.length) {
    for (const file of files.filter(f => !isImageFile(f))) await sessionApi.uploadFile(id, file);
    await sessionApi.prompt(id, { text, ...(images.length ? { images } : {}) });
  }
  if (!created) return null;
  return created.task?.taskId ? `/tasks/t/${encodeURIComponent(created.task.taskId)}` : `/tasks/s/${encodeURIComponent(id)}`;
}
