/**
 * Desktop UI 类型定义。
 *
 * P3-7：将 shared/ui-types.ts 与 desktop/ui/types.ts 重叠的类型统一从
 * @codepilot/shared 导入并 re-export，desktop 仅保留独有的类型
 * （ThemeMode / ThemeBackgroundSync / PlatformType / RenderTarget / SessionStatus）。
 *
 * 这些类型被 TUI（OpenTUI 渲染）和 Desktop（DOM 渲染）共同使用，
 * 确保两端的数据模型一致。
 */

// ============================================================================
// 从 @codepilot/shared 统一导入并 re-export 的基础类型
// ============================================================================
export type {
  SessionId,
  MessageId,
  ToolCallId,
  MessageRole,
  ToolCallStatus,
  AgentStatus,
  StreamStatus,
  Size,
  SeverityLevel,
} from '@codepilot/shared';

// ============================================================================
// 主题（对齐 OpenCode ui/src/theme/，desktop 独有）
// ============================================================================

/** 主题模式。 */
export type ThemeMode = 'dark' | 'light';

/** 主题背景同步方向（renderer → main 进程）。 */
export interface ThemeBackgroundSync {
  readonly mode: ThemeMode;
  readonly backgroundColor: string;
}

// ============================================================================
// 平台标识（对齐 OpenCode Platform 接口，desktop 独有）
// ============================================================================

export type PlatformType = 'desktop' | 'web' | 'tui';

// ============================================================================
// 渲染目标（区分 DOM 和终端渲染，desktop 独有）
// ============================================================================

export type RenderTarget = 'dom' | 'terminal';

// ============================================================================
// 会话状态（desktop 独有）
// ============================================================================

export type SessionStatus = 'active' | 'archived' | 'draft';
