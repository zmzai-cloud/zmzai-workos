export type RunTranscriptMessage = { role: "user" | "assistant"; text: string };
export type LifecycleHook = {
  name: string;
  onRunEnd(input: {
    sessionId: string; workspaceId?: string; agent: string; ok: boolean; aborted: boolean;
    newMessages?: RunTranscriptMessage[];
  }): Promise<void>;
};
