/**
 * 图标名称常量（对齐 OpenCode ui/src/icons/）。
 *
 * TUI 和 Desktop 共享同一套图标名称，但各自实现不同的渲染：
 * - Desktop: SVG / DOM 图标
 * - TUI: Unicode 字符 / OpenTUI 图标
 *
 * 使用名称常量避免硬编码字符串散落各处。
 */

/** 图标名称类型。 */
export type IconName =
  | 'send'
  | 'stop'
  | 'settings'
  | 'plus'
  | 'close'
  | 'check'
  | 'error'
  | 'warning'
  | 'info'
  | 'spinner'
  | 'user'
  | 'assistant'
  | 'tool'
  | 'file'
  | 'folder'
  | 'search'
  | 'edit'
  | 'delete'
  | 'archive'
  | 'restore'
  | 'copy'
  | 'paste'
  | 'chevron-right'
  | 'chevron-down'
  | 'chevron-left'
  | 'chevron-up'
  | 'terminal'
  | 'github'
  | 'sun'
  | 'moon'
  | 'menu'
  | 'more'
  | 'refresh'
  | 'download'
  | 'upload'
  | 'external-link';

/** 工具调用状态对应的图标名。 */
export const TOOL_STATUS_ICONS: Record<string, IconName> = {
  pending: 'spinner',
  running: 'spinner',
  completed: 'check',
  failed: 'error',
} as const;

/** 严重级别对应的图标名。 */
export const SEVERITY_ICONS: Record<string, IconName> = {
  info: 'info',
  warning: 'warning',
  error: 'error',
  success: 'check',
} as const;
