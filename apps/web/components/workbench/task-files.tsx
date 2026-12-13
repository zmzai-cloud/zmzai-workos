"use client";

import { Icon, IconButton } from "@zmzai/theme";
import { isImageFile } from "./task-input";

export function FileAttachments({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  if (!files.length) return null;
  return <div className="mt-2 flex flex-wrap gap-1.5" aria-label="待上传文件">{files.map((file, index) => {
    const isImage = isImageFile(file);
    return <span key={`${file.name}-${file.size}-${file.lastModified}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink-2">
      {isImage ? <Icon name="image" size={12} /> : <Icon name="book" size={12} />}
      <span className="max-w-[14rem] truncate">{file.name}</span>
      <IconButton type="button" size="sm" label={`移除 ${file.name}`} onClick={() => onRemove(index)}><Icon name="cross" size={11} /></IconButton>
    </span>;
  })}</div>;
}

export function FilePicker({ onFiles, label = "添加文件" }: { onFiles: (files: File[]) => void; label?: string }) {
  return <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-ink-2 hover:bg-surface-2" title="添加文件或图片"><Icon name="plus" size={12} />{label}<input type="file" multiple accept=".txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.css,.html,.xml,.yaml,.yml,.png,.jpg,.jpeg,.gif,.webp,.svg" className="sr-only" onChange={(event) => { onFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} /></label>;
}
