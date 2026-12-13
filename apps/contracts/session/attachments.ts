export type InputAttachment = { name: string; mediaType: string; data: string; size: number };

/** 支持的文件大类（规格 2 §8）。`kind` 决定模型侧的处理方式（图片走视觉输入，
 *  其余走文本清单），也决定 UI 图标。 */
export type AttachmentKind = "image" | "document" | "text" | "spreadsheet" | "presentation";

export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["image", "document", "text", "spreadsheet", "presentation"];

/**
 * 附件描述符（规格 2 §11）。**这是 v2 契约**：只描述文件，不携带内容。
 * 旧契约 `InputAttachment` 把整个文件 base64 塞进 data URL，随 prompt 写进事件与
 * 消息 part——1MB 文件变 1.33MB 文本，撑爆存储。内容现在由 host 的 blob store 持有，
 * 主机只拿 id，需要正文时经 `AttachmentProvider` 读。
 */
export type InputAttachmentRef = {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  sha256: string;
  kind: AttachmentKind;
};
