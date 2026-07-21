/**
 * Simple-LCS Diff 逻辑（纯函数，无 JSX 依赖）。
 *
 * 原实现来自 packages/tui/src/shared/diff-logic.ts，现统一收归 @codepilot/shared。
 *
 * 算法：基于 LCS（最长公共子序列）的行级 diff。
 *
 * 任务 3.4 后的职责划分：
 * - 本模块仅提供 **结构化 diff** （`computeDiff` → `DiffResult`，含
 *   additions/deletions 计数），供需要按行枚举差异或汇总 +/- 行数的场景使用
 *   （例如 `tui/src/components/tool-diff.ts` 的 `summarizeEditCall`）。
 * - unified diff **字符串生成** 统一由 `./hunk-based.ts` 的 `generateUnifiedDiff`
 *   提供（LCS + hunk 分组 + 文件头 + contextLines 配置，返回 string[]）。
 *   原 `simpleLcsGenerateUnifiedDiff`（单 hunk、无文件头、返回 string）已被移除，
 *   其功能完全被 hunk-based 版本覆盖且后者更准确。
 */

export interface SimpleLcsDiffLine {
  readonly type: 'context' | 'add' | 'remove';
  readonly oldNumber: number | null;
  readonly newNumber: number | null;
  readonly content: string;
}

export interface DiffResult {
  readonly lines: ReadonlyArray<SimpleLcsDiffLine>;
  readonly additions: number;
  readonly deletions: number;
}

/**
 * 计算两段文本的行级 diff。
 */
export function computeDiff(oldText: string, newText: string): DiffResult {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');

  // LCS 动态规划表
  const m = oldLines.length;
  const n = newLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (oldLines[i - 1] === newLines[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // 回溯生成 diff 行
  const diffLines: SimpleLcsDiffLine[] = [];
  let i = m;
  let j = n;
  let additions = 0;
  let deletions = 0;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      diffLines.unshift({
        type: 'context',
        oldNumber: i,
        newNumber: j,
        content: oldLines[i - 1],
      });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      diffLines.unshift({
        type: 'add',
        oldNumber: null,
        newNumber: j,
        content: newLines[j - 1],
      });
      j--;
      additions++;
    } else if (i > 0) {
      diffLines.unshift({
        type: 'remove',
        oldNumber: i,
        newNumber: null,
        content: oldLines[i - 1],
      });
      i--;
      deletions++;
    }
  }

  return { lines: diffLines, additions, deletions };
}
