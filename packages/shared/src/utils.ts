/**
 * 会话 UI 共享工具函数。
 *
 * 提取 Desktop 和 TUI 中重复的工具函数：
 * - formatArgs: 格式化工具参数为 JSON 字符串
 * - truncateOutput: 截断超长输出
 * - formatTimestamp: 格式化时间戳
 * - formatTokenCount: 格式化 token 数量
 * - getStatusIcon: 获取状态图标
 * - getStatusLabel: 获取状态标签
 */

import type { ToolCallStatus } from './ui-types';

// ============================================================================
// 工具参数格式化（提取自 Desktop ToolCallCard.tsx）
// ============================================================================

const HIDDEN_TOOL_ARGS = new Set(['max_tokens', 'maxTokens', 'temperature', 'top_p', 'topP', 'stream']);

/** 格式化工具参数为 JSON 字符串（缩进 2 空格，截断超长值，过滤内部参数）。 */
export function formatArgs(args: Record<string, unknown>): string {
  if (!args || Object.keys(args).length === 0) return '';
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (!HIDDEN_TOOL_ARGS.has(k)) {
      filtered[k] = v;
    }
  }
  if (Object.keys(filtered).length === 0) return '';
  try {
    return JSON.stringify(filtered, null, 2);
  } catch {
    return String(filtered);
  }
}

// ============================================================================
// 输出截断（提取自 Desktop ToolCallCard.tsx）
// ============================================================================

/** 截断超长输出（避免单条结果撑爆卡片）。 */
export function truncateOutput(text: string, max = 2000): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + `\n…(已截断, 共 ${text.length} 字符)`;
}

// ============================================================================
// 时间戳格式化
// ============================================================================

/** 格式化时间戳为 HH:MM:SS。 */
export function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

// ============================================================================
// Token 格式化
// ============================================================================

/** 格式化 token 数量（如 1.2k, 15k）。 */
export function formatTokenCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  return `${Math.floor(count / 1000)}k`;
}

// ============================================================================
// 状态辅助
// ============================================================================

/** 工具调用状态对应的图标字符。 */
export const STATUS_ICON: Record<ToolCallStatus, string> = {
  pending: '○',
  running: '⏳',
  completed: '✓',
  failed: '✗',
};

/** 工具调用状态对应的标签文本。 */
export const STATUS_LABEL: Record<ToolCallStatus, string> = {
  pending: '等待中',
  running: '运行中',
  completed: '完成',
  failed: '失败',
};
