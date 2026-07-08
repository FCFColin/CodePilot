// @codepilot/core — git 子模块类型定义
// 对应 Python: codepilot/git/_protocols.py(GitManagerProtocol)
//          + codepilot/git/manager.py(WorktreeInfo + 常量)
//          + codepilot/git/commit.py(_CODEPILOT_PREFIX / _ACTION_KEYWORDS / _FILE_PATTERN)
// 全盘 Effect-TS (ADR-024): Schema.Class / Schema.TaggedErrorClass / interface

import { Schema } from "effect"

// ============================================================================
// 常量（对应 Python manager._CODEPILOT_PREFIX / _DEFAULT_TIMEOUT / _WORKTREE_DIR
//                + commit._CODEPILOT_PREFIX）
// ============================================================================

/** codepilot 提交信息前缀（对应 Python _CODEPILOT_PREFIX）。 */
export const CODEPILOT_PREFIX = "[codepilot]"

/** 默认子进程超时（毫秒，对应 Python _DEFAULT_TIMEOUT=30s）。 */
export const DEFAULT_GIT_TIMEOUT_MS = 30_000

/** worktree 默认存储目录名（对应 Python _WORKTREE_DIR）。 */
export const WORKTREE_DIR = ".worktrees"

/** 提交信息默认最大长度（对应 Python generate(max_length=72)）。 */
export const DEFAULT_COMMIT_MAX_LENGTH = 72

// ============================================================================
// 操作类型关键词映射（对应 Python commit._ACTION_KEYWORDS，按优先级排序）
// ============================================================================

export const ACTION_KEYWORDS: ReadonlyArray<readonly [string, string]> = [
  ["add", "add"],
  ["create", "create"],
  ["new", "add"],
  ["modify", "modify"],
  ["update", "update"],
  ["change", "modify"],
  ["delete", "delete"],
  ["remove", "delete"],
  ["fix", "fix"],
  ["refactor", "refactor"],
]

/** 文件名提取正则（对应 Python commit._FILE_PATTERN）。 */
export const FILE_PATTERN = /[\w\-./\\]+\.\w+/g

// ============================================================================
// WorktreeInfo（对应 Python manager.WorktreeInfo dataclass）
// ============================================================================

export interface WorktreeInfo {
  readonly path: string
  readonly branch: string
  readonly head: string
  readonly isMain: boolean
}

// ============================================================================
// GitStatus（对应 Python get_dirty_files + git status --porcelain 解析）
// ============================================================================

/** 单个文件的 git 状态条目（porcelain 一行解析结果）。 */
export interface GitStatusEntry {
  /** XY 状态码（如 " M", "M ", "A ", "??", "D " 等）。 */
  readonly status: string
  /** 文件路径。 */
  readonly path: string
  /** 重命名时的原路径。 */
  readonly fromPath?: string
}

/** git status 解析结果。 */
export interface GitStatus {
  /** 全部状态条目。 */
  readonly entries: ReadonlyArray<GitStatusEntry>
  /** 已修改（含未跟踪）文件路径列表（对应 Python get_dirty_files）。 */
  readonly dirtyFiles: ReadonlyArray<string>
  /** porcelain 原始输出。 */
  readonly raw: string
}

// ============================================================================
// 操作结果类型
// ============================================================================

/** autoCommit 返回值：成功时为 short hash，无变更或非 git 仓库时为 null。 */
export type AutoCommitResult = string | null

/** undoLastCommit 结果（对应 Python undo_last_commit 返回的元组）。 */
export interface UndoResult {
  readonly success: boolean
  readonly message: string
}

/** createWorktree 输入参数。 */
export interface CreateWorktreeInput {
  readonly name: string
  readonly branch?: string
  readonly base?: string
}

// ============================================================================
// 错误类型（对应 codepilot_foundation.exceptions + GitOperationError）
// ============================================================================

export class GitError extends Schema.TaggedError<GitError>()("GitError", {
  message: Schema.String,
  operation: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

export class CommitGenError extends Schema.TaggedError<CommitGenError>()("CommitGenError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}
