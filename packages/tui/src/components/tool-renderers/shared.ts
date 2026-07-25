// tool-renderers/shared.ts — 渲染器共用辅助函数
//
// 从 ToolCallView.tsx 迁移的纯函数 (truncatePath / truncateMid)，
// 新增 pickPath 统一提取路径字段 (兼容 camelCase / snake_case / 常见别名)。

/** 截断路径尾部，保留后缀 (前缀 … 表示省略) */
export function truncatePath(p: string, max = 40): string {
  if (p.length <= max) return p;
  return '…' + p.slice(p.length - max + 1);
}

/** 截断字符串中部，保留前缀 (后缀 … 表示省略) */
export function truncateMid(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

/**
 * 从工具 args 提取路径字段，兼容多种命名约定:
 * - camelCase: path / file
 * - snake_case: file_path
 */
export function pickPath(args: Record<string, unknown>): string {
  return String(args.path ?? args.file ?? args.file_path ?? '');
}

/** 统计 result 中的非空行数 (用于 "Read 1 file (N lines)" 等描述) */
export function countResultLines(result: string | undefined): number {
  return result ? result.split('\n').filter(Boolean).length : 0;
}
