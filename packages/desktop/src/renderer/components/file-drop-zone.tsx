// file-drop-zone.tsx — 文件拖放区域组件 (P3-9)
//
// 职责:
//   - 渲染一个可接收文件拖放的区域 (包裹聊天输入区 / 附件区)
//   - 用户从文件管理器拖入文件时, 高亮区域并在松手时回调 onFiles(File[])
//
// 设计要点:
//   - 使用原生 HTML5 drag/drop API (ondragover / ondragenter / ondragleave / ondrop),
//     不依赖 @dnd-kit (后者用于内部元素排序, 文件来自系统外部)。
//   - dragOver 计数: dragenter/dragleave 在子元素间冒泡会反复触发, 用计数器
//     保证仅在真正离开整个区域时清除高亮 (常见 HTML5 DnD 陷阱)。
//   - extractFilesFromDataTransfer 为纯函数, 便于未来测试与复用。
//   - 通过 props.children 包裹任意内容 (如输入框), 拖放层透明叠加。
//
// 依赖:
//   - solid-js (createSignal / type JSX)
//
// 约束:
//   - 不修改 app.tsx; 装配由主智能体统一处理

import { createSignal, type JSX } from 'solid-js';

/** FileDropZone 组件属性。 */
export interface FileDropZoneProps {
  /** 文件拖放完成回调 (拖入非空文件列表时触发)。 */
  readonly onFiles: (files: File[]) => void;
  /** 区域内容 (如输入框 / 附件列表)。 */
  readonly children?: JSX.Element;
  /** 是否禁用拖放 (默认 false)。 */
  readonly disabled?: boolean;
}

/**
 * 从 DataTransfer 提取 File 列表 (纯函数)。
 *
 * 优先用 dataTransfer.files (最广泛支持); 为空时回退到 items (kind === "file")。
 * 返回新数组, 不修改传入对象。
 *
 * @example
 *   extractFilesFromDataTransfer(event.dataTransfer) // File[]
 */
export function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined,
): File[] {
  if (!dataTransfer) return [];
  const fromFiles = dataTransfer.files;
  if (fromFiles && fromFiles.length > 0) {
    return Array.from(fromFiles);
  }
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    return Array.from(items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((f: File | null): f is File => f !== null);
  }
  return [];
}

/**
 * 文件拖放区域 — 包裹任意内容, 接收系统文件拖放。
 *
 * 用法:
 * ```tsx
 * <FileDropZone onFiles={(files) => addAttachments(files)}>
 *   <InputBar />
 * </FileDropZone>
 * ```
 *
 * 拖入文件时区域高亮 (.file-drop-zone--over); 松手回调 onFiles 后清除高亮。
 */
export function FileDropZone(props: FileDropZoneProps): JSX.Element {
  // dragenter/dragleave 冒泡计数 (避免子元素间切换误清除高亮)
  const [dragCounter, setDragCounter] = createSignal(0);
  const isOver = (): boolean => dragCounter() > 0 && !props.disabled;

  const handleDragEnter = (e: DragEvent): void => {
    if (props.disabled) return;
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragCounter((c) => c + 1);
  };

  const handleDragOver = (e: DragEvent): void => {
    if (props.disabled) return;
    if (!hasFiles(e)) return;
    // 必须 preventDefault 才能允许 drop
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e: DragEvent): void => {
    if (props.disabled) return;
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragCounter((c) => Math.max(0, c - 1));
  };

  const handleDrop = (e: DragEvent): void => {
    if (props.disabled) return;
    e.preventDefault();
    setDragCounter(0);
    const files = extractFilesFromDataTransfer(e.dataTransfer);
    if (files.length > 0) {
      props.onFiles(files);
    }
  };

  return (
    <div
      class="file-drop-zone"
      classList={{ 'file-drop-zone--over': isOver(), 'file-drop-zone--disabled': !!props.disabled }}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {props.children}
      {isOver() ? (
        <div class="file-drop-zone__overlay" aria-hidden="true">
          <span class="file-drop-zone__hint">松开以添加为附件</span>
        </div>
      ) : null}
    </div>
  );
}

/** 判断拖放事件是否携带文件 (非文件拖放如内部元素排序不响应)。 */
function hasFiles(e: DragEvent): boolean {
  const dt = e.dataTransfer;
  if (!dt) return false;
  // types 数组含 "Files" 表示拖入的是文件
  if (dt.types && dt.types.length > 0) {
    return Array.from(dt.types).includes('Files');
  }
  return false;
}
