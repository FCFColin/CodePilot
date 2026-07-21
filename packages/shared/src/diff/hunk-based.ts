// hunk-based.ts — Diff 纯逻辑 (P1-3 从 tui/ui-data 抽取; P2-5 升级为 LCS 算法)
//
// 原实现来自 packages/desktop/src/shared/diff/logic.ts，现统一收归 @codepilot/shared。
//
// 提供 diff 算法和数据结构, 不包含任何渲染逻辑 (DOM 或终端)。
// 被 desktop/src/shared/diff/DiffViewer.tsx (DOM 版) 和 tui/DiffViewer.tsx (终端版) 共享。
//
// 纯函数, 无 SolidJS / OpenTUI / Effect 依赖, 可安全在任意环境使用。

// ---------------------------------------------------------------------------
// 默认值 (与 Python diff_view.py 默认 max_lines=50 一致)
// ---------------------------------------------------------------------------

export const DEFAULT_DIFF_MAX_LINES = 50;

// ---------------------------------------------------------------------------
// Diff 行类型 (按行首前缀分类, 对应 Python _colorize_diff_line)
// ---------------------------------------------------------------------------

/** Diff 行类型 (按行首前缀分类)。 */
export type DiffLineType =
  | 'added' // "+xxx" (非 "+++")
  | 'removed' // "-xxx" (非 "---")
  | 'hunk' // "@@ ..."
  | 'fileHeader' // "+++ / ---"
  | 'context'; // " xxx" 或其他

/** 检测 diff 行类型 (对应 Python _colorize_diff_line 的逻辑)。 */
export function detectDiffLineType(line: string): DiffLineType {
  if (line.startsWith('+++') || line.startsWith('---')) return 'fileHeader';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  return 'context';
}

// ---------------------------------------------------------------------------
// generateUnifiedDiff — 基于 LCS 的 unified diff 生成器 (P2-5)
// ---------------------------------------------------------------------------
//
// 算法:
// 1. 计算 oldLines / newLines 的最长公共子序列 (LCS) 动态规划表。
// 2. 从 DP 表回溯, 得到 context / added / removed 操作序列 (按文件顺序)。
// 3. 按上下文行数 (contextLines, 默认 3) 将变更分组为 hunk:
//    每个变更前后各取 contextLines 行上下文, 上下文窗口重叠
//    (gap <= 2*contextLines) 的相邻变更合并为同一 hunk。
// 4. 输出标准 unified diff 格式: 文件头 (---/+++) + 各 hunk
//    (@@ -a,b +c,d @@ 头 + 行体)。
//
// 兼容性:
// - 函数签名向后兼容: contextLines 为可选参数, 默认 3。
// - oldText === newText 时返回 [] (无差异)。
// - 文件头固定为 "--- old" / "+++ new"。
// - 返回 string[] (hunk 头作为普通字符串行, detectDiffLineType 可识别)。
//
// 复杂度: 时间 O(m*n), 空间 O(m*n) (m=旧行数, n=新行数)。对超大文件
// (例如 m*n > 10^7) 可能耗时/占内存, 当前未做特殊优化。

/** 默认上下文行数 (与 GNU diff -u / git diff 默认 3 行一致)。 */
export const DEFAULT_DIFF_CONTEXT_LINES = 3;

/** diff 操作 (LCS 回溯产物, 内部使用)。 */
interface DiffOp {
  readonly type: 'context' | 'added' | 'removed';
  readonly content: string;
  readonly oldLineNo: number; // 1-based; 0 表示该行不在旧文件中 (added)
  readonly newLineNo: number; // 1-based; 0 表示该行不在新文件中 (removed)
}

/**
 * 计算 LCS 长度 DP 表。
 * dp[i][j] = oldLines[0..i-1] 与 newLines[0..j-1] 的最长公共子序列长度。
 * 使用 Int32Array 以降低内存开销。
 */
function computeLcsTable(oldLines: string[], newLines: string[]): Int32Array[] {
  const m = oldLines.length;
  const n = newLines.length;
  const dp: Int32Array[] = new Array<Int32Array>(m + 1);
  for (let i = 0; i <= m; i++) dp[i] = new Int32Array(n + 1); // 自动初始化为 0
  for (let i = 1; i <= m; i++) {
    const prev = dp[i - 1];
    const cur = dp[i];
    const ol = oldLines[i - 1];
    for (let j = 1; j <= n; j++) {
      if (ol === newLines[j - 1]) {
        cur[j] = prev[j - 1] + 1;
      } else {
        const up = prev[j];
        const left = cur[j - 1];
        cur[j] = up >= left ? up : left;
      }
    }
  }
  return dp;
}

/**
 * 从 LCS DP 表回溯生成 diff 操作序列 (按文件从上到下顺序)。
 *
 * 当 oldLines[i-1] !== newLines[j-1] 且 dp[i][j-1] >= dp[i-1][j] 时优先走 "added"
 * (左移), 使回溯先记录尾部的 added, 反转后 added 排在 removed 之后 —
 * 即同一变更块中 removed 行排在 added 行之前 (符合 unified diff 惯例)。
 */
function backtrackDiff(oldLines: string[], newLines: string[], dp: Int32Array[]): DiffOp[] {
  const ops: DiffOp[] = [];
  let i = oldLines.length;
  let j = newLines.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      ops.push({ type: 'context', content: oldLines[i - 1], oldLineNo: i, newLineNo: j });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.push({ type: 'added', content: newLines[j - 1], oldLineNo: 0, newLineNo: j });
      j--;
    } else {
      ops.push({ type: 'removed', content: oldLines[i - 1], oldLineNo: i, newLineNo: 0 });
      i--;
    }
  }
  ops.reverse();
  return ops;
}

/** hunk 在 ops 中的范围 [startIdx, endIdx)。 */
interface HunkRange {
  readonly startIdx: number;
  readonly endIdx: number;
}

/**
 * 计算 hunk 范围: 标记每个变更前后 contextLines 行为上下文,
 * 再将连续被标记的 op 合并为一个 hunk。
 *
 * 合并规则: 两个变更之间若上下文行数 gap <= 2*contextLines,
 * 则其上下文窗口相连/重叠, 合并为同一 hunk; 否则拆分, 各取 contextLines 行。
 */
function computeHunkRanges(ops: DiffOp[], contextLines: number): HunkRange[] {
  const n = ops.length;
  if (n === 0) return [];
  const included = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (ops[i].type !== 'context') {
      const lo = i - contextLines < 0 ? 0 : i - contextLines;
      const hi = i + contextLines >= n ? n - 1 : i + contextLines;
      for (let k = lo; k <= hi; k++) included[k] = 1;
    }
  }
  const ranges: HunkRange[] = [];
  let i = 0;
  while (i < n) {
    if (included[i] === 0) {
      i++;
      continue;
    }
    const start = i;
    while (i < n && included[i] === 1) i++;
    ranges.push({ startIdx: start, endIdx: i });
  }
  return ranges;
}

/** 格式化 hunk 头中的行范围 (始终使用 start,len 形式)。 */
function formatRange(start: number, len: number): string {
  return `${start},${len}`;
}

/**
 * 生成 unified diff (基于 LCS 算法)。
 *
 * @param oldText 原始文本
 * @param newText 新文本
 * @param contextLines hunk 上下文行数 (默认 3, 与 GNU diff -u 一致)
 * @returns unified diff 格式的字符串数组; 无差异时返回空数组
 */
export function generateUnifiedDiff(
  oldText: string,
  newText: string,
  contextLines: number = DEFAULT_DIFF_CONTEXT_LINES,
): string[] {
  if (oldText === newText) return [];

  const ctx = contextLines < 0 ? 0 : contextLines;
  const oldLines = oldText.split(/\r?\n/);
  const newLines = newText.split(/\r?\n/);

  const dp = computeLcsTable(oldLines, newLines);
  const ops = backtrackDiff(oldLines, newLines, dp);
  const ranges = computeHunkRanges(ops, ctx);
  if (ranges.length === 0) return [];

  // 预计算每个 op 之前最近的 old/new 行号 (用于纯插入/删除 hunk 的起始行号)
  const lastOldBefore = new Array<number>(ops.length);
  const lastNewBefore = new Array<number>(ops.length);
  let accOld = 0;
  let accNew = 0;
  for (let k = 0; k < ops.length; k++) {
    lastOldBefore[k] = accOld;
    lastNewBefore[k] = accNew;
    if (ops[k].oldLineNo > 0) accOld = ops[k].oldLineNo;
    if (ops[k].newLineNo > 0) accNew = ops[k].newLineNo;
  }

  const result: string[] = ['--- old', '+++ new'];
  for (const range of ranges) {
    let oldLen = 0;
    let newLen = 0;
    let oldStart = 0;
    let newStart = 0;
    let oldStartFound = false;
    let newStartFound = false;
    for (let k = range.startIdx; k < range.endIdx; k++) {
      const op = ops[k];
      if (op.type === 'context' || op.type === 'removed') {
        oldLen++;
        if (!oldStartFound) {
          oldStart = op.oldLineNo;
          oldStartFound = true;
        }
      }
      if (op.type === 'context' || op.type === 'added') {
        newLen++;
        if (!newStartFound) {
          newStart = op.newLineNo;
          newStartFound = true;
        }
      }
    }
    if (!oldStartFound) oldStart = lastOldBefore[range.startIdx];
    if (!newStartFound) newStart = lastNewBefore[range.startIdx];

    result.push(`@@ -${formatRange(oldStart, oldLen)} +${formatRange(newStart, newLen)} @@`);
    for (let k = range.startIdx; k < range.endIdx; k++) {
      const op = ops[k];
      if (op.type === 'added') {
        result.push(`+${op.content}`);
      } else if (op.type === 'removed') {
        result.push(`-${op.content}`);
      } else {
        result.push(` ${op.content}`);
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// DiffLine — 带类型的 diff 行 (供渲染层使用)
// ---------------------------------------------------------------------------

/** Diff 行 (含类型 + 原文), 供渲染层着色使用。 */
export interface DiffLine {
  readonly type: DiffLineType;
  readonly text: string;
}

/** 将 diff 行文本转换为带类型的 DiffLine。 */
export function classifyDiffLine(line: string): DiffLine {
  return { type: detectDiffLineType(line), text: line };
}
