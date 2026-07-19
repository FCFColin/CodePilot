/**
 * SessionSnapshots — 每 turn 捕获 Session history 快照（bridge-benchmark-gaps-v1 Task 5 + P0-7）。
 *
 * 职责：
 * - `capture`: 在 SessionRunner 主循环每 turn 调用，捕获当前 history 快照。
 * - `get` / `list` / `latest`: 查询快照（用于中断恢复、调试回溯）。
 * - `restore`: 恢复最近快照（Task P0-7 实现；Live 从内存 Map，Persistent 从 JSON 文件）。
 *
 * 用途：
 * 1. 中断恢复（durable continuation recovery）
 * 2. Context Epoch 一致性验证
 * 3. 调试与回溯
 *
 * 设计参考：opencode/packages/core/src/session/snapshot/（参考路径不存在，自行用 Effect + Schema 设计）。
 *
 * 与 SessionContextEpoch 的 Generation 区分：
 * - Epoch 是 SystemContext 的代际（全局，由 SessionContextEpoch 维护）。
 * - Snapshot 是 Session history 的快照（per-session，由本模块维护）。
 *
 * - Context.Tag + Service 模式（AGENTS.md）
 * - Live 实现用 Layer.effect + Ref（非 Layer.succeed）
 * - 错误用 Schema.TaggedError
 */
import nodeFs from "node:fs/promises"
import nodeOs from "node:os"
import nodePath from "node:path"
import { Context, Effect, Layer, Ref, Schema } from "effect"
import { makeSessionId, SessionStore } from "../store"

// ============================================================================
// SessionSnapshot — 快照数据
// ============================================================================

/**
 * 单个 turn 的 Session history 快照。
 *
 * - `turnId`: turn 序号（单调递增，由 SessionRunner 维护）。
 * - `epochId`: 捕获时的 Context Epoch 代际 id（用于一致性验证）。
 * - `history`: SessionHistory entries 快照（per-session 消息序列）。
 * - `metadata`: 额外元信息（如消息数、压缩标记、provider 信息等）。
 */
export interface SessionSnapshot {
  readonly sessionId: string
  readonly turnId: number
  readonly epochId: number
  readonly capturedAt: number
  readonly history: readonly unknown[]
  readonly metadata: Readonly<Record<string, unknown>>
}

// ============================================================================
// SnapshotError — Schema.TaggedError（AGENTS.md 强制约束）
// ============================================================================

/** 快照捕获/查询/恢复失败。 */
export class SnapshotError extends Schema.TaggedError<SnapshotError>()("SnapshotError", {
  message: Schema.String,
  sessionId: Schema.String,
}) {}

// ============================================================================
// SessionSnapshots Service（Context.Tag 模式）
// ============================================================================

/**
 * SessionSnapshots Service — Session history 快照管理。
 *
 * - `capture`: 捕获当前 turn 的 history 快照（每 turn 调用）。
 * - `get`: 按 turnId 查询单个快照。
 * - `list`: 列出 session 的全部快照（按 turnId 升序）。
 * - `latest`: 获取最新快照。
 * - `restore`: 恢复最近快照（Task P0-7）。
 *   - Live: 从内存 Map 返回最近快照（与 latest 同源，但返回 null 而非 undefined）。
 *   - Persistent: 从 `~/.codepilot/snapshots/{sessionId}.json` 读取（跨进程恢复）。
 *   - 并发安全：read-only，同 session 多次 restore 返回相同结果。
 */
export class SessionSnapshots extends Context.Tag("SessionSnapshots")<
  SessionSnapshots,
  {
    readonly capture: (
      sessionId: string,
      turnId: number,
      epochId: number,
    ) => Effect.Effect<SessionSnapshot, SnapshotError>
    readonly get: (
      sessionId: string,
      turnId: number,
    ) => Effect.Effect<SessionSnapshot | undefined, SnapshotError>
    readonly list: (
      sessionId: string,
    ) => Effect.Effect<readonly SessionSnapshot[], SnapshotError>
    readonly latest: (
      sessionId: string,
    ) => Effect.Effect<SessionSnapshot | undefined, SnapshotError>
    readonly restore: (
      sessionId: string,
    ) => Effect.Effect<SessionSnapshot | null, SnapshotError>
  }
>() {}

// ============================================================================
// 内部辅助：Ref<Map> 上的快照存储操作
// ============================================================================

/** 从 Ref<Map> 读取 session 的快照列表（不存在时返回空数组）。 */
function readList(
  state: Ref.Ref<Map<string, SessionSnapshot[]>>,
  sessionId: string,
): Effect.Effect<SessionSnapshot[], SnapshotError> {
  return Effect.gen(function* () {
    const m = yield* Ref.get(state)
    return m.get(sessionId) ?? []
  })
}

/** 写入快照（同 turnId 覆盖，保持幂等）。 */
function upsertSnapshot(
  state: Ref.Ref<Map<string, SessionSnapshot[]>>,
  sessionId: string,
  snapshot: SessionSnapshot,
): Effect.Effect<void, SnapshotError> {
  return Ref.update(state, (m) => {
    const next = new Map(m)
    const list = next.get(sessionId) ?? []
    const filtered = list.filter((s) => s.turnId !== snapshot.turnId)
    next.set(sessionId, [...filtered, snapshot])
    return next
  })
}

// ============================================================================
// 内部辅助：Persistent 版本的 JSON 文件读写（~/.codepilot/snapshots/）
// ============================================================================

/** sessionId 合法字符集（防路径遍历：禁止 / \ .. 等）。 */
const SESSION_ID_SAFE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9\-_]*$/

/**
 * 校验 sessionId 安全性（防路径遍历攻击）。
 * Persistent 版本写文件前必须调用，避免 `../etc/passwd` 等恶意 sessionId。
 */
function validateSessionIdForFile(sessionId: string): Effect.Effect<void, SnapshotError> {
  return Effect.gen(function* () {
    if (!sessionId || !SESSION_ID_SAFE_PATTERN.test(sessionId)) {
      return yield* Effect.fail(
        new SnapshotError({
          message: `Invalid sessionId for file path: ${sessionId}`,
          sessionId,
        }),
      )
    }
  })
}

/**
 * 构造快照文件路径：`{baseDir}/{sessionId}.json`。
 * 默认 baseDir 为 `~/.codepilot/snapshots/`。
 */
function getSnapshotFilePath(sessionId: string, baseDir?: string): string {
  const dir = baseDir ?? nodePath.join(nodeOs.homedir(), ".codepilot", "snapshots")
  return nodePath.join(dir, `${sessionId}.json`)
}

/**
 * 将快照序列化为 JSON 字符串（用于持久化）。
 * 包含任务要求的字段：sessionId / capturedAt(=createdAt) / history(=messages) / epochId(=epoch) / turnId / metadata。
 */
function serializeSnapshot(snapshot: SessionSnapshot): string {
  return JSON.stringify(snapshot)
}

/**
 * 从 JSON 字符串反序列化为快照（用于 restore）。
 * JSON 损坏时抛 SnapshotError。
 */
function parseSnapshot(json: string, sessionId: string): Effect.Effect<SessionSnapshot, SnapshotError> {
  return Effect.gen(function* () {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch (e) {
      return yield* Effect.fail(
        new SnapshotError({
          message: `Snapshot file JSON parse failed: ${e instanceof Error ? e.message : String(e)}`,
          sessionId,
        }),
      )
    }
    if (!parsed || typeof parsed !== "object") {
      return yield* Effect.fail(
        new SnapshotError({
          message: "Snapshot file content is not an object",
          sessionId,
        }),
      )
    }
    const obj = parsed as Record<string, unknown>
    if (typeof obj.sessionId !== "string" || typeof obj.turnId !== "number") {
      return yield* Effect.fail(
        new SnapshotError({
          message: "Snapshot file missing required fields (sessionId/turnId)",
          sessionId,
        }),
      )
    }
    return {
      sessionId: obj.sessionId,
      turnId: obj.turnId,
      epochId: typeof obj.epochId === "number" ? obj.epochId : 0,
      capturedAt: typeof obj.capturedAt === "number" ? obj.capturedAt : 0,
      history: Array.isArray(obj.history) ? obj.history : [],
      metadata: (obj.metadata && typeof obj.metadata === "object")
        ? obj.metadata as Record<string, unknown>
        : {},
    }
  })
}

/**
 * 写入快照到 JSON 文件（Persistent 版本 capture 用）。
 * - 自动创建目录（recursive mkdir）
 * - 覆盖式写入（同 session 最新快照覆盖旧快照）
 */
function writeSnapshotFile(
  snapshot: SessionSnapshot,
  baseDir?: string,
): Effect.Effect<void, SnapshotError> {
  return Effect.gen(function* () {
    yield* validateSessionIdForFile(snapshot.sessionId)
    const filePath = getSnapshotFilePath(snapshot.sessionId, baseDir)
    const dir = nodePath.dirname(filePath)
    const json = serializeSnapshot(snapshot)
    yield* Effect.tryPromise({
      try: async () => {
        await nodeFs.mkdir(dir, { recursive: true })
        await nodeFs.writeFile(filePath, json, "utf-8")
      },
      catch: (e) =>
        new SnapshotError({
          message: `writeSnapshotFile failed: ${e instanceof Error ? e.message : String(e)}`,
          sessionId: snapshot.sessionId,
        }),
    })
  })
}

/**
 * 从 JSON 文件读取快照（Persistent 版本 restore 用）。
 * - 文件不存在返回 null（非错误）
 * - JSON 损坏或字段缺失返回 SnapshotError
 */
function readSnapshotFile(
  sessionId: string,
  baseDir?: string,
): Effect.Effect<SessionSnapshot | null, SnapshotError> {
  return Effect.gen(function* () {
    yield* validateSessionIdForFile(sessionId)
    const filePath = getSnapshotFilePath(sessionId, baseDir)
    // 读取文件：文件不存在（ENOENT）返回 null，其他错误报 SnapshotError。
    // 用 catch handler 保留原始错误信息（含 ENOENT code），避免 UnknownException 丢失 message。
    const readEither = yield* Effect.either(
      Effect.tryPromise({
        try: () => nodeFs.readFile(filePath, "utf-8"),
        catch: (e): Error => (e instanceof Error ? e : new Error(String(e))),
      }),
    )
    if (readEither._tag === "Left") {
      const err = readEither.left
      // ENOENT（文件不存在）返回 null；同时兼容 message 与 code 两种判断
      const code = (err as NodeJS.ErrnoException).code
      if (code === "ENOENT" || err.message.includes("ENOENT")) return null
      return yield* Effect.fail(
        new SnapshotError({
          message: `readSnapshotFile failed: ${err.message}`,
          sessionId,
        }),
      )
    }
    return yield* parseSnapshot(readEither.right, sessionId)
  })
}

// ============================================================================
// SessionSnapshotsLive — 内存态实现（Layer.effect + Ref，R=never）
// ============================================================================

/**
 * SessionSnapshotsLive — 纯内存态快照实现。
 *
 * - 状态: `Ref<Map<string, SessionSnapshot[]>>`（session → 快照列表）。
 * - `capture`: 记录快照元信息（sessionId/turnId/epochId/capturedAt），history 为空数组
 *   （无 SessionStore 依赖，足够测试用；完整 history 捕获见 SessionSnapshotsPersistentLive）。
 * - `restore`: 从内存 Map 返回最近快照（Task P0-7 实现）；无快照返回 null。
 *
 * 适用于：单元测试、不需要 history 内容的 turn 追踪场景。
 */
export const SessionSnapshotsLive: Layer.Layer<SessionSnapshots, never, never> = Layer.effect(
  SessionSnapshots,
  Effect.gen(function* () {
    const state = yield* Ref.make<Map<string, SessionSnapshot[]>>(new Map())

    const capture = (
      sessionId: string,
      turnId: number,
      epochId: number,
    ): Effect.Effect<SessionSnapshot, SnapshotError> =>
      Effect.gen(function* () {
        const snapshot: SessionSnapshot = {
          sessionId,
          turnId,
          epochId,
          capturedAt: Date.now(),
          history: [],
          metadata: {},
        }
        yield* upsertSnapshot(state, sessionId, snapshot)
        return snapshot
      })

    const get = (
      sessionId: string,
      turnId: number,
    ): Effect.Effect<SessionSnapshot | undefined, SnapshotError> =>
      Effect.gen(function* () {
        const list = yield* readList(state, sessionId)
        return list.find((s) => s.turnId === turnId)
      })

    const list = (
      sessionId: string,
    ): Effect.Effect<readonly SessionSnapshot[], SnapshotError> =>
      Effect.gen(function* () {
        const arr = yield* readList(state, sessionId)
        return [...arr].sort((a, b) => a.turnId - b.turnId)
      })

    const latest = (
      sessionId: string,
    ): Effect.Effect<SessionSnapshot | undefined, SnapshotError> =>
      Effect.gen(function* () {
        const arr = yield* readList(state, sessionId)
        if (arr.length === 0) return undefined
        return arr.reduce((max, s) => (s.turnId > max.turnId ? s : max))
      })

    const restore = (
      sessionId: string,
    ): Effect.Effect<SessionSnapshot | null, SnapshotError> =>
      Effect.gen(function* () {
        // Live 版本：从内存 Map 返回最近快照（与 latest 同源，但返回 null 而非 undefined）。
        // 并发安全：read-only（仅 Ref.get，不修改状态）。
        const arr = yield* readList(state, sessionId)
        if (arr.length === 0) return null
        return arr.reduce((max, s) => (s.turnId > max.turnId ? s : max))
      })

    return SessionSnapshots.of({ capture, get, list, latest, restore })
  }),
)

// ============================================================================
// SessionSnapshotsPersistentLive — 带 SessionStore 的实现（读取 history + JSON 持久化）
// ============================================================================

/**
 * 构造 SessionSnapshotsPersistentLive Layer（Task P0-7）。
 * capture: 读 SessionStore history + 写内存 Map + 写 JSON 文件（覆盖式）。
 * restore: 从 JSON 文件读取（跨进程恢复）；文件不存在返回 null。
 * 并发安全：restore read-only；capture 用 Ref.update 原子更新内存 + 覆盖式写文件。
 *
 * @param options.baseDir 快照目录（默认 `~/.codepilot/snapshots/`）；测试可注入临时目录。
 */
export function makeSessionSnapshotsPersistentLive(
  options?: { readonly baseDir?: string },
): Layer.Layer<SessionSnapshots, never, SessionStore> {
  const baseDir = options?.baseDir
  return Layer.effect(
    SessionSnapshots,
    Effect.gen(function* () {
      const store = yield* SessionStore
      const state = yield* Ref.make<Map<string, SessionSnapshot[]>>(new Map())

      const capture = (
        sessionId: string,
        turnId: number,
        epochId: number,
      ): Effect.Effect<SessionSnapshot, SnapshotError> =>
        Effect.gen(function* () {
          const history = yield* store
            .context(makeSessionId(sessionId))
            .pipe(
              Effect.mapError(
                (e) =>
                  new SnapshotError({
                    message: `capture: 读取 history 失败: ${e instanceof Error ? e.message : String(e)}`,
                    sessionId,
                  }),
              ),
            )
          const snapshot: SessionSnapshot = {
            sessionId,
            turnId,
            epochId,
            capturedAt: Date.now(),
            history,
            metadata: { messageCount: history.length },
          }
          yield* upsertSnapshot(state, sessionId, snapshot)
          // 持久化到 JSON 文件（失败不阻断 capture 主流程，仅 log warning）
          yield* writeSnapshotFile(snapshot, baseDir).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning(
                `[SessionSnapshots] capture: writeSnapshotFile failed (sessionId=${sessionId})`,
                cause,
              ),
            ),
          )
          return snapshot
        })

      const get = (
        sessionId: string,
        turnId: number,
      ): Effect.Effect<SessionSnapshot | undefined, SnapshotError> =>
        Effect.gen(function* () {
          const list = yield* readList(state, sessionId)
          return list.find((s) => s.turnId === turnId)
        })

      const list = (
        sessionId: string,
      ): Effect.Effect<readonly SessionSnapshot[], SnapshotError> =>
        Effect.gen(function* () {
          const arr = yield* readList(state, sessionId)
          return [...arr].sort((a, b) => a.turnId - b.turnId)
        })

      const latest = (
        sessionId: string,
      ): Effect.Effect<SessionSnapshot | undefined, SnapshotError> =>
        Effect.gen(function* () {
          const arr = yield* readList(state, sessionId)
          if (arr.length === 0) return undefined
          return arr.reduce((max, s) => (s.turnId > max.turnId ? s : max))
        })

      const restore = (
        sessionId: string,
      ): Effect.Effect<SessionSnapshot | null, SnapshotError> =>
        Effect.gen(function* () {
          // Persistent 版本：从 JSON 文件读取（跨进程恢复）。
          // 并发安全：read-only（仅文件读取，不修改状态）。
          // 文件不存在返回 null（非错误）；JSON 损坏返回 SnapshotError。
          return yield* readSnapshotFile(sessionId, baseDir)
        })

      return SessionSnapshots.of({ capture, get, list, latest, restore })
    }),
  )
}

/**
 * SessionSnapshotsPersistentLive — 默认实例（baseDir=`~/.codepilot/snapshots/`）。
 * 等价于 `makeSessionSnapshotsPersistentLive()`；测试注入临时目录用工厂函数。
 */
export const SessionSnapshotsPersistentLive: Layer.Layer<SessionSnapshots, never, SessionStore> =
  makeSessionSnapshotsPersistentLive()

// ============================================================================
// makeSnapshots — 便捷工厂（SessionRunner 主循环用）
// ============================================================================

/**
 * 便捷工厂：创建独立的 in-memory snapshots 捕获器（无 SessionStore 依赖，history 为空数组）。
 * 用于 SessionRunner 主循环每 turn 调用，无需装配完整 Service。
 * 需完整 history 捕获时使用 `SessionSnapshotsPersistentLive`。
 */
export const makeSnapshots = (): {
  readonly capture: (
    sessionId: string,
    turnId: number,
    epochId: number,
  ) => Effect.Effect<SessionSnapshot, SnapshotError>
} => {
  const state = Effect.runSync(Ref.make<Map<string, SessionSnapshot[]>>(new Map()))

  const capture = (
    sessionId: string,
    turnId: number,
    epochId: number,
  ): Effect.Effect<SessionSnapshot, SnapshotError> =>
    Effect.gen(function* () {
      const snapshot: SessionSnapshot = {
        sessionId,
        turnId,
        epochId,
        capturedAt: Date.now(),
        history: [],
        metadata: {},
      }
      yield* upsertSnapshot(state, sessionId, snapshot)
      return snapshot
    })

  return { capture }
}
