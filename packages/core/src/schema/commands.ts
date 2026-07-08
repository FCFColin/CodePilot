// commands 模块 Schema 定义 (T3.5 #86)
// 对应 commands/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 CommandRegistry IPC 传输使用
import { Schema } from "effect"

/** 命令参数类型 (对应 commands/types.ts CommandArgType)。 */
export const CommandArgType = Schema.Literal(
  "string",
  "number",
  "boolean",
  "file",
  "directory",
)
export type CommandArgType = Schema.Schema.Type<typeof CommandArgType>

/** 命令参数定义 (对应 commands/types.ts CommandArg)。 */
export class CommandArg extends Schema.Class<CommandArg>("CommandArg")({
  name: Schema.String,
  type: CommandArgType,
  description: Schema.String,
  required: Schema.Boolean,
  default: Schema.optional(Schema.Unknown),
}) {}

/** 命令定义 (对应 commands/types.ts CommandSpec)。 */
export class CommandSpec extends Schema.Class<CommandSpec>("CommandSpec")({
  name: Schema.String,
  description: Schema.String,
  args: Schema.Array(CommandArg),
  handler_id: Schema.String,
}) {}

/** 命令调用结果 (对应 commands/types.ts CommandResult)。 */
export class CommandResult extends Schema.Class<CommandResult>("CommandResult")({
  success: Schema.Boolean,
  output: Schema.String,
  error: Schema.optional(Schema.String),
}) {}
