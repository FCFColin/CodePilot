/**
 * 工具内置共享 helpers（Task P2-7）。
 *
 * 从 glob.ts 与 grep.ts 提取的重复样板：
 * - `globToRegex` — glob → RegExp（支持 *、**、{a,b,c}）
 * - `readDirSafe` — 安全读取目录条目（失败返回空数组）
 *
 * 注：使用 glob.ts 的完整版本（支持 ** 与 {a,b,c} 交替），grep.ts 的简化版本
 * 是其子集（单 * 行为一致），统一为完整版本不破坏 grep.ts 的 include 过滤语义。
 */

import { promises as fsPromises } from 'node:fs';
import type { Dirent } from 'node:fs';
import { Effect } from 'effect';

/**
 * Convert a glob pattern to a RegExp. Supports:
 * - ** (matches anything including path separators)
 * - * (matches anything except path separators)
 * - {a,b,c} alternation
 * - literal chars
 * Escapes regex metacharacters in literal portions.
 */
export const globToRegex = (pattern: string): RegExp => {
  let re = '^';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        // ** — match anything including /
        re += '.*';
        i += 2;
        if (pattern[i] === '/') i++;
        continue;
      }
      // * — match anything except /
      re += '[^/]*';
      i++;
      continue;
    }
    if (c === '{') {
      const end = pattern.indexOf('}', i);
      if (end !== -1) {
        const inner = pattern.slice(i + 1, end);
        const alts = inner
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean);
        re += `(?:${alts.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
        i = end + 1;
        continue;
      }
    }
    if ('^$.+?()[]|\\'.includes(c)) {
      re += '\\';
    }
    re += c;
    i++;
  }
  re += '$';
  return new RegExp(re);
};

/**
 * 安全读取目录条目。失败时返回空数组（而非 fail），便于 walk/search 逻辑跳过。
 */
export const readDirSafe = (dir: string): Effect.Effect<Dirent[]> =>
  Effect.tryPromise(() => fsPromises.readdir(dir, { withFileTypes: true })).pipe(
    Effect.catchAll(() => Effect.succeed([] as Dirent[])),
  );
