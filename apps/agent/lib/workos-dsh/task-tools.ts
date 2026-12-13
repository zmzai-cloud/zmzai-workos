import type { SessionInfo } from "@/lib/runtime/session/types";
import { executionTools } from "@/lib/runtime/tools/builtins";
import { createMongoWorkspaceFiles } from "@/lib/runtime/tools/mongo-workspace";
import type { ToolContext } from "@/lib/runtime/tools/context";
import type { WorkspaceTool } from "@/lib/workspace-tool";
import { buildExecSnapshot } from "@/lib/sandbox-snapshot";
import { runSandboxCommandAndStream } from "@/lib/sandbox-execution";
import { subtaskTool } from "./subtask";
import type { Transcript } from "./transcript";

// Only the host gets a workspace, sandbox credentials and artifact storage.
// Research children cannot request mutations, even through a fabricated call.
export function taskTools(session: SessionInfo, runId: string, transcript: Transcript,
  signal: AbortSignal, assertActive: () => Promise<void>, research: boolean): WorkspaceTool[] {
  const { userId, workspaceId } = session;
  const workspace = createMongoWorkspaceFiles({ userId, workspaceId, sessionId: session.id });
  const context: ToolContext = {
    sessionId: session.id, userId, workspaceId, agent: session.agent, abort: signal, workspace,
    async buildSnapshot() {
      await assertActive();
      return (await buildExecSnapshot({ userId, workspaceId, runId: session.id })).snapshot;
    },
    async runSandbox(input) {
      await assertActive();
      const result = await runSandboxCommandAndStream({
        userId, workspaceId, runId, toolCallId: input.toolCallId,
        command: input.command, snapshot: input.snapshot,
      });
      return {
        ok: result.ok, outcome: result.outcome, exitCode: result.exitCode,
        outputText: result.outputText, durationMs: result.durationMs, errorMessage: result.errorMessage,
        artifacts: result.artifacts.map((artifact) => {
          const previewable = /^(text\/html|image\/(png|jpeg|gif|svg\+xml|webp)|application\/pdf|text\/(plain|markdown|css)|application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation)/.test(artifact.contentType.toLowerCase());
          const base = artifact.artifactId ? `/api/quill/sessions/${session.id}/artifacts/${artifact.artifactId}` : null;
          return {
            ...(artifact.artifactId ? { artifactId: artifact.artifactId } : {}),
            path: artifact.path,
            bytes: artifact.bytes,
            contentType: artifact.contentType,
            downloadUrl: base ? `${base}/download` : "",
            ...(base && previewable ? { previewUrl: `${base}/preview` } : {}),
            ...(artifact.workspaceContent !== undefined ? { workspaceContent: artifact.workspaceContent } : {}),
          };
        }),
      };
    },
    setTodos: todos => transcript.emit({ type: "todo.updated", data: { todos } }),
    emitFileEdited: data => transcript.emit({ type: "file.edited", data }),
    emitArtifact: data => transcript.emit({ type: "artifact.created", data }),
  };
  const tools: WorkspaceTool[] = executionTools.filter(tool => !research || ["glob", "grep", "read", "webfetch"].includes(tool.id))
    .map(tool => ({
      ...tool,
      execute: (args, { toolCallId }) => tool.execute(args, { ...context, toolCallId }),
    }));
  if (!research) tools.push(subtaskTool(session, runId, transcript, signal, assertActive));
  return tools;
}
