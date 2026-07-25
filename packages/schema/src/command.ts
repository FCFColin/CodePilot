// command 模块 Schema (P1-10)
// 定义命令参数 / 定义 / 调用结果 Schema
// 与 core/src/schema/commands.ts 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// 命令参数
// ============================================================================

export const CommandArgType = Schema.Literal(
  "string",
  "number",
  "boolean",
  "file",
  "directory",
)
export type CommandArgType = Schema.Schema.Type<typeof CommandArgType>

export const CommandArg = Schema.Struct({
  name: Schema.String,
  type: CommandArgType,
  description: Schema.String,
  required: Schema.Boolean,
  default: Schema.optional(Schema.Unknown),
})
export type CommandArg = typeof CommandArg.Type

// ============================================================================
// 命令定义 (CommandSchema)
// ============================================================================

export const CommandSchema = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  args: Schema.Array(CommandArg),
  handler_id: Schema.String,
})
export type CommandSchema = typeof CommandSchema.Type

// ============================================================================
// 命令调用结果
// ============================================================================

export const CommandResult = Schema.Struct({
  success: Schema.Boolean,
  output: Schema.String,
  error: Schema.optional(Schema.String),
})
export type CommandResult = typeof CommandResult.Type
