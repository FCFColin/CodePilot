// git 模块 Schema 定义 (T3.5 #86)
// 对应 git/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 GitService IPC 传输 + worktree 持久化使用
import { Schema } from 'effect';

/** Worktree 信息 (对应 git/types.ts WorktreeInfo)。 */
export class WorktreeInfo extends Schema.Class<WorktreeInfo>('WorktreeInfo')({
  path: Schema.String,
  branch: Schema.String,
  head: Schema.String,
  is_main: Schema.Boolean,
}) {}

/** git status 单文件条目 (对应 git/types.ts GitStatusEntry)。 */
export class GitStatusEntry extends Schema.Class<GitStatusEntry>('GitStatusEntry')({
  status: Schema.String,
  path: Schema.String,
  from_path: Schema.optional(Schema.String),
}) {}

/** git status 解析结果 (对应 git/types.ts GitStatus)。 */
export class GitStatus extends Schema.Class<GitStatus>('GitStatus')({
  entries: Schema.Array(GitStatusEntry),
  dirty_files: Schema.Array(Schema.String),
  raw: Schema.String,
}) {}

/** undoLastCommit 结果 (对应 git/types.ts UndoResult)。 */
export class UndoResult extends Schema.Class<UndoResult>('UndoResult')({
  success: Schema.Boolean,
  message: Schema.String,
}) {}

/** createWorktree 输入 (对应 git/types.ts CreateWorktreeInput)。 */
export class CreateWorktreeInput extends Schema.Class<CreateWorktreeInput>('CreateWorktreeInput')({
  name: Schema.String,
  branch: Schema.optional(Schema.String),
  base: Schema.optional(Schema.String),
}) {}
