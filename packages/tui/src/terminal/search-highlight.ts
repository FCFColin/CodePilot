// search-highlight.ts — scan-highlight + position-based 高亮 (Task 19.6)
//
// 设计依据: ADR-007 评估结论 + langcli use-search-highlight 参考
//   - OpenTUI 原生支持: CliRenderer.addPostProcessFn(fn) / removePostProcessFn(fn)
//     (post-process 函数在每帧 diff 前调用, 可直接修改 OptimizedBuffer)
//   - OpenTUI 原生支持: OptimizedBuffer.buffers.char (Uint32Array, 每元素为 Unicode code point)
//   - OpenTUI 原生支持: OptimizedBuffer.buffers.attributes (Uint32Array, 每元素为 TextAttributes 位掩码)
//   - OpenTUI 原生支持: TextAttributes.INVERSE (反相高亮, 用于搜索匹配)
//   - 应用层职责: 扫描 buffer 文本 → 找匹配 → 应用 INVERSE 属性
//
// 来源:
//   - node_modules/@opentui/core/renderer.d.ts (addPostProcessFn / removePostProcessFn)
//   - node_modules/@opentui/core/buffer.d.ts (OptimizedBuffer.buffers / setCell)
//   - node_modules/@opentui/core/types.d.ts (TextAttributes.INVERSE)
//   - .reference/langcli/src/ink/hooks/use-search-highlight.ts (position-based 高亮参考)
//   - .reference/langcli/src/ink/searchHighlight.ts (scan-highlight 参考)
//
// 实现:
//   - scan: 用 Effect.Stream 增量扫描 buffer 行, 避免大 buffer 卡顿
//   - highlight: 注册 post-process 函数, 每帧在匹配位置设置 INVERSE 属性
//   - position-based: 高亮基于 (row, col, length) 位置, 不依赖内容重渲染
//   - nextMatch / prevMatch: 在匹配列表中导航 currentIdx

import { Effect, Ref, Stream } from 'effect';
import type { CliRenderer, OptimizedBuffer } from '@opentui/core';
import { TextAttributes } from '@opentui/core';

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export interface SearchMatch {
  readonly row: number;
  readonly col: number;
  readonly length: number;
}

export interface SearchHighlight {
  /** 扫描 buffer 查找 query 的所有匹配 (Stream 增量扫描) */
  readonly scan: (query: string) => Effect.Effect<readonly SearchMatch[]>;
  /** 应用高亮 overlay (注册 post-process 函数, 每帧在匹配位置设置 INVERSE) */
  readonly highlight: (matches: readonly SearchMatch[]) => Effect.Effect<void>;
  /** 清除高亮 (移除 post-process 函数) */
  readonly clearHighlight: () => Effect.Effect<void>;
  /** 导航到下一个匹配 (更新 currentIdx, 不重渲染) */
  readonly nextMatch: () => Effect.Effect<void>;
  /** 导航到上一个匹配 (更新 currentIdx, 不重渲染) */
  readonly prevMatch: () => Effect.Effect<void>;
  /** 当前匹配索引 (null 表示无活跃匹配) */
  readonly getCurrentIndex: () => number | null;
}

// ---------------------------------------------------------------------------
// 辅助: 解码 buffer 行为字符串
// ---------------------------------------------------------------------------

/**
 * 解码 buffer 第 row 行为字符串。
 * OptimizedBuffer.buffers.char 是 Uint32Array, 每元素为 Unicode code point。
 * 行优先布局: char[row * width + col]。
 */
function decodeRow(buffer: OptimizedBuffer, row: number): string {
  const width = buffer.width;
  const chars = buffer.buffers.char;
  const rowOff = row * width;
  let s = '';
  for (let col = 0; col < width; col++) {
    const code = chars[rowOff + col];
    if (code === 0 || code === 0x20) {
      // 空单元格或空格 — 保留为空格 (搜索需跨空格匹配)
      s += ' ';
      continue;
    }
    s += String.fromCodePoint(code);
  }
  return s;
}

/**
 * 在单行中查找所有 query 匹配, 返回 SearchMatch 数组。
 */
function scanRow(buffer: OptimizedBuffer, query: string, row: number): SearchMatch[] {
  if (!query) return [];
  const text = decodeRow(buffer, row);
  const matches: SearchMatch[] = [];
  const queryLen = query.length;
  let from = 0;
  let idx: number;
  while ((idx = text.indexOf(query, from)) !== -1) {
    matches.push({ row, col: idx, length: queryLen });
    from = idx + 1; // 允许重叠匹配 (如 "aaa" 中 "aa" 匹配 2 次)
  }
  return matches;
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 SearchHighlight。
 *
 * 不持有 Scope 资源 — post-process 函数在 highlight() 时注册, clearHighlight() 时移除。
 * 调用方需在 scope 退出前调用 clearHighlight() (或依赖 renderer.destroy() 自动清理)。
 */
export function makeSearchHighlight(opts: {
  renderer: CliRenderer;
}): Effect.Effect<SearchHighlight> {
  return Effect.gen(function* () {
    const renderer = opts.renderer;

    // 内部状态 (用 Ref 管理 Effect 友好性)
    const bufferRef = yield* Ref.make<OptimizedBuffer | null>(null);
    const matchesRef = yield* Ref.make<readonly SearchMatch[]>([]);
    const currentIdxRef = yield* Ref.make<number | null>(null);
    const highlightActiveRef = yield* Ref.make<boolean>(false);

    // post-process 函数: 每帧捕获最新 buffer + 应用高亮
    const postProcessFn = (buffer: OptimizedBuffer, _deltaTime: number) => {
      // 捕获最新 buffer (供 scan 使用)
      Effect.runSync(Ref.set(bufferRef, buffer));

      // 若高亮活跃, 在匹配位置设置 INVERSE 属性
      const active = Effect.runSync(Ref.get(highlightActiveRef));
      if (!active) return;

      const matches = Effect.runSync(Ref.get(matchesRef));
      const currentIdx = Effect.runSync(Ref.get(currentIdxRef));
      const attrs = buffer.buffers.attributes;
      const width = buffer.width;

      for (let i = 0; i < matches.length; i++) {
        const m = matches[i]!;
        const isCurrent = i === currentIdx;
        // 所有匹配: INVERSE; 当前匹配: INVERSE + BOLD (加粗强调)
        const flag = isCurrent
          ? TextAttributes.INVERSE | TextAttributes.BOLD
          : TextAttributes.INVERSE;
        for (let c = 0; c < m.length; c++) {
          const col = m.col + c;
          if (col >= width) break;
          const idx = m.row * width + col;
          attrs[idx] = attrs[idx]! | flag;
        }
      }
    };

    const manager: SearchHighlight = {
      scan: (query) =>
        Effect.gen(function* () {
          const buffer = yield* Ref.get(bufferRef);
          if (!buffer || !query) {
            yield* Ref.set(matchesRef, []);
            yield* Ref.set(currentIdxRef, null);
            return [] as readonly SearchMatch[];
          }
          // Stream 增量扫描: 每行作为一个 Stream chunk, 避免大 buffer 卡顿
          const matches = yield* Stream.range(0, buffer.height - 1).pipe(
            Stream.map((row) => scanRow(buffer, query, row)),
            Stream.flatMap((rowMatches) => Stream.fromIterable(rowMatches)),
            Stream.runCollect,
          );
          const result = Array.from(matches) as SearchMatch[];
          yield* Ref.set(matchesRef, result);
          // 重置 currentIdx 到第一个匹配 (若有)
          yield* Ref.set(currentIdxRef, result.length > 0 ? 0 : null);
          return result;
        }),

      highlight: (matches) =>
        Effect.gen(function* () {
          yield* Ref.set(matchesRef, matches);
          yield* Ref.set(currentIdxRef, matches.length > 0 ? 0 : null);
          yield* Ref.set(highlightActiveRef, true);
          // 注册 post-process 函数 (若尚未注册)
          try {
            renderer.addPostProcessFn(postProcessFn);
          } catch {
            // renderer 可能已销毁
          }
        }),

      clearHighlight: () =>
        Effect.gen(function* () {
          yield* Ref.set(highlightActiveRef, false);
          yield* Ref.set(matchesRef, []);
          yield* Ref.set(currentIdxRef, null);
          // 移除 post-process 函数
          try {
            renderer.removePostProcessFn(postProcessFn);
          } catch {
            // 静默失败
          }
        }),

      nextMatch: () =>
        Effect.gen(function* () {
          const matches = yield* Ref.get(matchesRef);
          if (matches.length === 0) return;
          const cur = yield* Ref.get(currentIdxRef);
          const next = cur === null ? 0 : (cur + 1) % matches.length;
          yield* Ref.set(currentIdxRef, next);
        }),

      prevMatch: () =>
        Effect.gen(function* () {
          const matches = yield* Ref.get(matchesRef);
          if (matches.length === 0) return;
          const cur = yield* Ref.get(currentIdxRef);
          const prev =
            cur === null ? matches.length - 1 : (cur - 1 + matches.length) % matches.length;
          yield* Ref.set(currentIdxRef, prev);
        }),

      getCurrentIndex: () => Effect.runSync(Ref.get(currentIdxRef)),
    };

    return manager;
  });
}
