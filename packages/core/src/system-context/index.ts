/**
 * SystemContext — 特权系统上下文的可刷新类型化数据源（bridge-benchmark-gaps-v1 Task 2）。
 *
 * 设计来源：opencode/packages/core/src/system-context/（参考实现）。
 * CodePilot 化简：采用数据快照模型（baseline 为静态值 A，load 刷新为 Effect<A, SourceError>），
 * 不引入 opencode 的 SystemContext 不透明载体 / ReconcileResult 文本渲染管线。
 *
 * - 用 branded string Key（regex 校验，命名空间形如 `core/environment`）
 * - 用 Schema.TaggedError 声明 SourceError
 * - 用 Effect.gen 组织副作用
 *
 * 与 `packages/core/src/context/` 模块的关系：
 * - `context/` 模块关注「对话消息压缩 + token 管理 + SystemContextProvider 文本渲染」
 *   （SystemContextProvider.getContent() -> string，面向 system prompt 文本聚合）。
 * - 本模块关注「环境/日期/git 等特权数据的类型化快照与代际（Generation）追踪」，
 *   面向 session 上下文 epoch 的结构化对比。
 * - 两者抽象层级不同：本模块产出结构化 Snapshot，`context/` 产出渲染文本。
 *   为便于后续任务桥接，下方 type-only re-export 暴露旧 SystemContextProvider 接口。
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

/**
 * 旧版 SystemContextProvider（来自 ../context/types）。
 *
 * 旧接口：name + description + getContent() -> string（文本渲染，面向 system prompt 聚合）。
 * 新接口：Source<A>（类型化数据 + codec + 代际快照，面向 epoch 对比）。
 *
 * 两者非替代关系：本模块负责结构化快照，旧模块负责文本压缩与渲染。
 * 后续任务（system prompt 装配）可消费 Snapshot 渲染为文本，再交给 ContextService。
 */
export type { SystemContextProvider } from '../context/types';
