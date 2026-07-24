/**
 * SystemContext — 特权系统上下文的可刷新类型化数据源。
 * 数据快照模型：baseline 为静态值 A，load 刷新为 Effect<A, SourceError>。
 */
import { Effect, Schema } from 'effect';

// ============================================================================
// Key — 命名空间化的 Source 标识（branded string）
// ============================================================================

declare const __SourceKeyBrand: unique symbol;
/**
 * Source 标识符（branded string）。
 * 形如 `core/environment`、`core/date`、`core/git`。
 * regex: `/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._/-]*$/`。
 */
export type Key = string & { readonly [__SourceKeyBrand]: true };

/**
 * 构造 Key（运行时 regex 校验；非法时抛错，与 SessionId 风格一致）。
 * 校验失败为编程错误（defect），不进入 Effect 错误通道。
 */
export function makeKey(s: string): Key {
  if (!/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._/-]*$/.test(s)) {
    throw new Error(`Invalid Source Key: ${s}`);
  }
  return s as Key;
}

// ============================================================================
// SourceError — Schema.TaggedError（AGENTS.md 强制约束）
// ============================================================================

/** Source 加载/更新/移除失败。 */
export class SourceError extends Schema.TaggedError<SourceError>()('SourceError', {
  message: Schema.String,
  key: Schema.String,
}) {}

// ============================================================================
// Source<A> — 一个可独立刷新的类型化上下文数据源
// ============================================================================

/**
 * 定义一个类型化的系统上下文数据源。
 *
 * - `key`: 命名空间标识。
 * - `codec`: 值的 Schema 编解码器（用于持久化 / 对比）。
 * - `load`: 观察当前最新值（Effect，可失败为 SourceError）。
 * - `baseline`: 文档化的默认/初始值（静态，模块装载期确定）。
 * - `update`: 可选，从当前值刷新为新值（缺省时回退到 load）。
 * - `removed`: 可选，源被移除时的副作用。
 */
export interface Source<A> {
  readonly key: Key;
  readonly codec: Schema.Schema<A>;
  readonly load: Effect.Effect<A, SourceError>;
  readonly baseline: A;
  readonly update?: (current: A) => Effect.Effect<A, SourceError>;
  readonly removed?: Effect.Effect<void, SourceError>;
}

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
