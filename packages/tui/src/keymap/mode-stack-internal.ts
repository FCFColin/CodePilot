// @codepilot/tui — keymap mode stack: 内部辅助函数
//
// 从 mode-stack.ts 拆分（Task 6.4）：分离模糊匹配与键序列比较辅助。
// 仅 mode-stack-live.ts 使用，不对外导出公共 API。

// ============================================================================
// 内部辅助：模糊匹配（与 CommandPalette.tsx 算法一致）
// ============================================================================

function isSubsequence(query: string, target: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}

function paletteFuzzyMatch(query: string, target: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return true;
  return isSubsequence(q, t);
}

function paletteFuzzyScore(query: string, target: string): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 50;
  if (t.includes(q)) return 25;
  return isSubsequence(q, t) ? 10 : -1;
}

// ============================================================================
// 内部辅助：leader binding 匹配
// ============================================================================

function keysEqual(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isPrefix(prefix: ReadonlyArray<string>, full: ReadonlyArray<string>): boolean {
  if (prefix.length >= full.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false;
  }
  return true;
}

export { isSubsequence, paletteFuzzyMatch, paletteFuzzyScore, keysEqual, isPrefix };
