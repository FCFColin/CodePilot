// commands 模块类型定义 (Task 2.1)
// CommandV2 Service 的数据契约:CommandInfo 描述一条命令的元信息。
// 对应 opencode command.ts 的 Command.Info，仅保留轻量字段。

/** 命令元信息（对应 opencode Command.Info）。 */
export interface CommandInfo {
  /** 唯一标识，如 "init"。 */
  readonly name: string;
  /** frontmatter + body 模板。 */
  readonly template?: string;
  /** 命令描述。 */
  readonly description?: string;
  /** 关联的 agent id。 */
  readonly agent?: string;
  /** 关联的 model。 */
  readonly model?: string;
  /** 是否为子任务。 */
  readonly subtask?: boolean;
  /** 是否在 /help 中隐藏。 */
  readonly hidden?: boolean;
}
