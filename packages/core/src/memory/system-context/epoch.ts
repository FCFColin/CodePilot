/**
 * SessionContextEpoch — 会话级系统上下文代际（bridge-benchmark-gaps-v1 Task 2.3）。
 *
 * 持有当前活跃代际的 Snapshot，提供：
 * - `initialize(sessionID)`: 装载全部内置 Source，生成首代 Snapshot。
 * - `current`: 读取当前 Snapshot（无错误通道；未初始化时返回空快照 id=0）。
 * - `refresh`: 重新装载全部 Source，推进代际 id，生成新 Snapshot。
 *
 * 设计参考：opencode context-epoch（SessionContextEpoch algebra）。
 * CodePilot 化简：不引入 reconcile/replace 文本管线，仅维护结构化 Snapshot。
 *
 * - Context.Tag + Service 模式（AGENTS.md）
 * - Live 实现用 Layer.effect（带 Ref 副作用，非 Layer.succeed）
 * - 副作用用 Effect.gen 组织
 */
import { Context, Effect, Layer, Ref } from 'effect';
import {
  builtinSources,
  type Generation,
  type Key,
  type Snapshot,
  type SourceError,
} from './index';

// ============================================================================
// SessionContextEpoch Service 接口
// ============================================================================

export class SessionContextEpoch extends Context.Tag('SessionContextEpoch')<
  SessionContextEpoch,
  {
    /** 装载全部内置 Source，生成首代 Snapshot。 */
    readonly initialize: (sessionID: string) => Effect.Effect<Snapshot, SourceError>;
    /** 读取当前 Snapshot（未初始化时返回空快照，不进入错误通道）。 */
    readonly current: Effect.Effect<Snapshot>;
    /** 重新装载全部 Source，推进代际 id。 */
    readonly refresh: Effect.Effect<Snapshot, SourceError>;
  }
>() {}

// ============================================================================
// 内部状态
// ============================================================================

interface EpochState {
  readonly snapshot: Snapshot;
  /** 下一个待分配的代际 id（单调递增）。 */
  readonly nextGenerationId: number;
}

/** 未初始化时的空 Snapshot（generation id=0，createdAt=0）。 */
const EMPTY_SNAPSHOT: Snapshot = {
  generation: { id: 0, createdAt: 0 },
  values: new Map<Key, unknown>(),
};

/**
 * 并行装载全部内置 Source，返回 Key -> 值 的不可变映射。
 * 任一 Source 失败（SourceError）即整体失败。
 */
const loadAll: Effect.Effect<ReadonlyMap<Key, unknown>, SourceError> = Effect.forEach(
  builtinSources,
  (source) => source.load.pipe(Effect.map((value) => [source.key, value] as const)),
  { concurrency: 'unbounded' },
).pipe(Effect.map((entries) => new Map<Key, unknown>(entries)));

// ============================================================================
// SessionContextEpochLive — Live Layer（Layer.effect + Ref）
// ============================================================================

/**
 * SessionContextEpochLive — 基于 Ref 的代际状态实现。
 *
 * - `initialize`/`refresh` 均通过 `loadAll` 拉取最新值，并以 `Ref.modify`
 *   原子地分配新代际 id 并写入 snapshot。
 * - `current` 直接读取 Ref 中的 snapshot（无错误通道）。
 */
export const SessionContextEpochLive = Layer.effect(
  SessionContextEpoch,
  Effect.gen(function* () {
    const state = yield* Ref.make<EpochState>({
      snapshot: EMPTY_SNAPSHOT,
      nextGenerationId: 1,
    });

    /**
     * 装载全部 Source 并原子地推进代际。
     * `loadAll` 在 Ref.modify 之外执行（昂贵 IO 不持锁）；
     * 代际 id 分配与 snapshot 写入在同一 `Ref.modify` 内原子完成。
     */
    const buildSnapshot: Effect.Effect<Snapshot, SourceError> = Effect.gen(function* () {
      const values = yield* loadAll;
      const snapshot = yield* Ref.modify(state, (s) => {
        const id = s.nextGenerationId;
        const generation: Generation = { id, createdAt: Date.now() };
        const snapshot: Snapshot = { generation, values };
        return [snapshot, { snapshot, nextGenerationId: id + 1 }] as const;
      });
      return snapshot;
    });

    const initialize = (_sessionID: string): Effect.Effect<Snapshot, SourceError> => buildSnapshot;

    const current: Effect.Effect<Snapshot> = Effect.gen(function* () {
      const s = yield* Ref.get(state);
      return s.snapshot;
    });

    const refresh: Effect.Effect<Snapshot, SourceError> = buildSnapshot;

    return SessionContextEpoch.of({ initialize, current, refresh });
  }),
);
