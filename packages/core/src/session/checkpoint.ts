// CheckpointService — 基于 Git stash/commit 的检查点管理
// 对应 Python: codepilot/session/checkpoint.py (CheckpointManager, 260 LoC)
// 全盘 Effect-TS (ADR-024): Context.Tag Service + Layer.effect + Ref 状态
//
// 设计要点 (参考 Python CheckpointManager + cline CheckpointEntry):
// - 每轮 Agent 执行前 create() 检查点 (Git stash 或 commit)
// - 工作区无变更时记录为 INITIAL 类型 (ref="HEAD")
// - 工作区有变更时优先 `git stash create` (创建悬挂 stash 对象), 失败 fallback 到 HEAD
// - 检查点历史存储在内存 (Ref<ReadonlyArray<Checkpoint>>, 随会话生命周期)
// - 与 GitService 集成: 复用 isGitRepo / getDirtyFiles / currentWorkspaceRoot
// - stash/checkout 等原生 git 命令通过 simple-git 直接调用 (与 GitService 内部模式一致)
import simpleGit from "simple-git"
import { Context, Effect, Layer, Ref } from "effect"
import { GitService } from "../git/service"
import {
  type Checkpoint,
  type CheckpointKind,
  SessionError,
} from "./types"

// ============================================================================
// CheckpointService — Context.Tag Effect Service (任务规范 API)
// ============================================================================

/**
 * CheckpointService — 检查点管理服务。
 *
 * API (与任务规范一致):
 * - create(label?): 创建检查点, 返回 Checkpoint (含 id)
 * - restore(id): 恢复到指定检查点 (通过 id 查找)
 * - list(): 列出所有检查点 (按创建顺序)
 *
 * 依赖: GitService (用于 isGitRepo / getDirtyFiles / currentWorkspaceRoot)
 */
export class CheckpointService extends Context.Tag("CheckpointService")<
  CheckpointService,
  {
    /** 创建检查点 (对应 Python create_checkpoint)。 */
    readonly create: (label?: string) => Effect.Effect<Checkpoint, SessionError, GitService>
    /** 恢复到指定检查点 (对应 Python restore_checkpoint, 通过 id 而非对象)。 */
    readonly restore: (id: string) => Effect.Effect<void, SessionError, GitService>
    /** 列出所有检查点 (对应 Python list_checkpoints)。 */
    readonly list: () => Effect.Effect<ReadonlyArray<Checkpoint>, SessionError, GitService>
  }
>() {}

// ============================================================================
// 内部辅助: simple-git 包装 (与 git/service.ts 的 runGit 模式一致)
// ============================================================================

/**
 * 执行 git 命令, 返回 stdout (已 trim), 失败返回 null。
 *
 * 对应 Python GitManager._run_git: returncode != 0 → None; 否则返回 stdout.strip()。
 *
 * 注意: 空字符串 ("") 是合法的成功输出 (git checkout 等无 stdout),
 * 不可转为 null, 否则会被误判为失败。
 */
function runGit(
  args: ReadonlyArray<string>,
  cwd: string,
): Effect.Effect<string | null, never, never> {
  return Effect.tryPromise(async () => {
    const git = simpleGit(cwd)
    const out = await git.raw(Array.from(args) as string[])
    return out.trim()
  }).pipe(
    Effect.catchAll(() => Effect.succeed<string | null>(null)),
  )
}

// ============================================================================
// CheckpointLive — 生产 Layer (依赖 GitService)
// ============================================================================

interface CheckpointState {
  readonly checkpoints: ReadonlyArray<Checkpoint>
  readonly idCounter: number
  readonly runCount: number
}

/**
 * CheckpointLive — 基于 GitService 的检查点服务 Layer。
 *
 * 状态: Ref<CheckpointState> (Fiber 安全的原子引用)
 * 依赖: GitService (须由调用方提供, 通常与 GitLive 一起装配)
 *
 * 用法:
 * ```ts
 * const program = Effect.gen(function* () {
 *   const cp = yield* CheckpointService
 *   const entry = yield* cp.create("before refactor")
 *   // ... agent 执行 ...
 *   yield* cp.restore(entry.id)
 * })
 * await Effect.runPromise(program.pipe(Effect.provide(Layer.merge(CheckpointLive, GitLive({...})))))
 * ```
 */
export const CheckpointLive = Layer.effect(
  CheckpointService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<CheckpointState>({
      checkpoints: [],
      idCounter: 0,
      runCount: 0,
    })

    // ------------------------------------------------------------------
    // create: 创建检查点 (对应 Python create_checkpoint)
    // ------------------------------------------------------------------
    const create = (label?: string): Effect.Effect<Checkpoint, SessionError, GitService> =>
      Effect.gen(function* () {
        const git = yield* GitService
        const isRepo = yield* git.isGitRepo().pipe(Effect.catchAll(() => Effect.succeed(false)))
        if (!isRepo) {
          return yield* Effect.fail(
            new SessionError({ message: "非 Git 仓库, 跳过检查点创建" }),
          )
        }

        const workspaceRoot = git.currentWorkspaceRoot()
        const dirtyFiles = yield* git.getDirtyFiles().pipe(Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<string>)))

        // 自增计数器与 runCount (对应 Python self._run_count += 1)
        const { idCounter, runCount } = yield* Ref.modify(
          stateRef,
          (s) => {
            const newIdCounter = s.idCounter + 1
            const newRunCount = s.runCount + 1
            return [
              { idCounter: newIdCounter, runCount: newRunCount },
              { ...s, idCounter: newIdCounter, runCount: newRunCount },
            ] as const
          },
        )

        const id = `cp-${idCounter}-${Date.now()}`
        const now = Date.now()
        const message = label ?? `Checkpoint ${runCount}`

        let kind: CheckpointKind
        let ref: string

        if (dirtyFiles.length === 0) {
          // 工作区无变更 → INITIAL (对应 Python INITIAL 分支)
          kind = "INITIAL"
          ref = "HEAD"
        } else {
          // 工作区有变更 → 尝试 git stash create (对应 Python STASH 分支)
          const stashHash = yield* runGit(["stash", "create"], workspaceRoot)
          if (!stashHash) {
            // stash create 失败 (已暂存 / 冲突等) → fallback 到 HEAD commit (对应 Python COMMIT 分支)
            const head = yield* runGit(["rev-parse", "HEAD"], workspaceRoot)
            kind = "COMMIT"
            ref = head ?? "HEAD"
          } else {
            kind = "STASH"
            ref = stashHash
          }
        }

        const checkpoint: Checkpoint = {
          id,
          ref,
          createdAt: now,
          runCount,
          kind,
          message,
        }

        yield* Ref.update(stateRef, (s) => ({
          ...s,
          checkpoints: [...s.checkpoints, checkpoint],
        }))

        return checkpoint
      })

    // ------------------------------------------------------------------
    // restore: 恢复到指定检查点 (对应 Python restore_checkpoint)
    // ------------------------------------------------------------------
    const restore = (id: string): Effect.Effect<void, SessionError, GitService> =>
      Effect.gen(function* () {
        const git = yield* GitService
        const isRepo = yield* git.isGitRepo().pipe(Effect.catchAll(() => Effect.succeed(false)))
        if (!isRepo) {
          return yield* Effect.fail(
            new SessionError({ message: "非 Git 仓库, 无法恢复检查点" }),
          )
        }

        const state = yield* Ref.get(stateRef)
        const cp = state.checkpoints.find((c) => c.id === id)
        if (!cp) {
          return yield* Effect.fail(
            new SessionError({ message: `检查点不存在: ${id}` }),
          )
        }

        const workspaceRoot = git.currentWorkspaceRoot()

        if (cp.kind === "INITIAL") {
          // INITIAL: checkout -- . (恢复到 HEAD 状态)
          yield* runGit(["checkout", "--", "."], workspaceRoot)
        } else if (cp.kind === "STASH") {
          // STASH: 先 checkout . 清空工作区, 再 stash apply 应用 stash
          yield* runGit(["checkout", "."], workspaceRoot)
          yield* runGit(["stash", "apply", cp.ref], workspaceRoot)
        } else if (cp.kind === "COMMIT") {
          // COMMIT: checkout <ref> -- . (恢复到指定 commit 的文件状态)
          yield* runGit(["checkout", cp.ref, "--", "."], workspaceRoot)
        }
      })

    // ------------------------------------------------------------------
    // list: 列出所有检查点 (对应 Python list_checkpoints)
    // ------------------------------------------------------------------
    const list = (): Effect.Effect<ReadonlyArray<Checkpoint>, SessionError, GitService> =>
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef)
        return state.checkpoints
      })

    return CheckpointService.of({ create, restore, list })
  }),
)

// ============================================================================
// InMemoryCheckpointLive — 测试用内存 Layer (不依赖 GitService)
// ============================================================================

/**
 * InMemoryCheckpointLive — 测试用 Layer。
 *
 * 不依赖 GitService, 所有 create() 都生成 INITIAL 类型检查点 (ref="HEAD")。
 * 用于不需要真实 git 仓库的单元测试场景。
 *
 * 用法:
 * ```ts
 * const program = Effect.gen(function* () {
 *   const cp = yield* CheckpointService
 *   const entry = yield* cp.create("test")
 *   return entry.id
 * })
 * await Effect.runPromise(program.pipe(Effect.provide(InMemoryCheckpointLive)))
 * ```
 */
export const InMemoryCheckpointLive = Layer.effect(
  CheckpointService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<CheckpointState>({
      checkpoints: [],
      idCounter: 0,
      runCount: 0,
    })

    const create = (label?: string): Effect.Effect<Checkpoint, SessionError, GitService> =>
      Effect.gen(function* () {
        const { idCounter, runCount } = yield* Ref.modify(
          stateRef,
          (s) => {
            const newIdCounter = s.idCounter + 1
            const newRunCount = s.runCount + 1
            return [
              { idCounter: newIdCounter, runCount: newRunCount },
              { ...s, idCounter: newIdCounter, runCount: newRunCount },
            ] as const
          },
        )

        const checkpoint: Checkpoint = {
          id: `cp-${idCounter}-${Date.now()}`,
          ref: "HEAD",
          createdAt: Date.now(),
          runCount,
          kind: "INITIAL",
          message: label ?? `Checkpoint ${runCount}`,
        }

        yield* Ref.update(stateRef, (s) => ({
          ...s,
          checkpoints: [...s.checkpoints, checkpoint],
        }))

        return checkpoint
      })

    const restore = (_id: string): Effect.Effect<void, SessionError, GitService> =>
      Effect.gen(function* () {
        // 内存实现: no-op (无 git 操作)
      })

    const list = (): Effect.Effect<ReadonlyArray<Checkpoint>, SessionError, GitService> =>
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef)
        return state.checkpoints
      })

    return CheckpointService.of({ create, restore, list })
  }),
)

// ============================================================================
// 辅助函数 (纯函数, 对应 Python find_checkpoint_for_run)
// ============================================================================

/**
 * 按 run_count 查找检查点 (对应 Python find_checkpoint_for_run)。
 *
 * 查找 runCount 最接近且不超过指定值的检查点。
 *
 * @param checkpoints 检查点列表
 * @param runCount 目标运行轮次
 * @returns 匹配的 Checkpoint 或 undefined
 */
export function findCheckpointForRun(
  checkpoints: ReadonlyArray<Checkpoint>,
  runCount: number,
): Checkpoint | undefined {
  const candidates = checkpoints.filter((cp) => cp.runCount <= runCount)
  if (candidates.length === 0) return undefined
  return candidates.reduce((max, cp) => (cp.runCount > max.runCount ? cp : max))
}
