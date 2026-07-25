/**
 * SystemContext — 特权系统上下文的可刷新类型化数据源。
 * 数据快照模型：baseline 为静态值 A，load 刷新为 Effect<A, SourceError>。
 */
import type { Key } from './base';
export type { Key, Source } from './base';
export { makeKey, SourceError } from './base';

// ============================================================================
// Snapshot + Generation — 代际快照
// ============================================================================

/** 单个活跃上下文代际的元信息。 */
export interface Generation {
  readonly id: number;
  readonly createdAt: number;
}

/**
 * 一个活跃代际的完整结构化快照。
 * `values` 为 Key -> 当前值的不可变映射。
 */
export interface Snapshot {
  readonly generation: Generation;
  readonly values: ReadonlyMap<Key, unknown>;
}

// ============================================================================
// 内置 Sources（re-export）
// ============================================================================

export { builtinSources } from './builtins';

// ============================================================================
// 与旧 context/SystemContextProvider 的桥接（type-only re-export）
// ============================================================================

export type { SystemContextProvider } from '../../context/types';
