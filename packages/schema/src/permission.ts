// permission 模块 Schema (P1-10)
// 定义权限审批四态 / 操作类型 / 请求与结果 Schema
// 与 core/src/schema/security.ts 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// 审批四态 + YOLO
// ============================================================================

export const ApprovalChoice = Schema.Literal("yes", "no", "always", "never", "yolo")
export type ApprovalChoice = Schema.Schema.Type<typeof ApprovalChoice>

// ============================================================================
// 操作类型与详情
// ============================================================================

export const OperationType = Schema.Literal(
  "file_write",
  "file_edit",
  "shell_exec",
  "mcp_tool",
  "read",
)
export type OperationType = Schema.Schema.Type<typeof OperationType>

export const OperationDetails = Schema.Struct({
  path: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  diff: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
  tool_name: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.Unknown),
  session_id: Schema.optional(Schema.String),
})
export type OperationDetails = typeof OperationDetails.Type

// ============================================================================
// 权限请求与结果
// ============================================================================

export const PermissionRequest = Schema.Struct({
  operation: OperationType,
  details: OperationDetails,
  session_id: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
})
export type PermissionRequest = typeof PermissionRequest.Type

export const PermissionResult = Schema.Struct({
  choice: ApprovalChoice,
  reason: Schema.optional(Schema.String),
  saved: Schema.optional(Schema.Boolean),
})
export type PermissionResult = typeof PermissionResult.Type

// ============================================================================
// 校验结果
// ============================================================================

export const ValidationResult = Schema.Struct({
  is_safe: Schema.Boolean,
  reason: Schema.String,
})
export type ValidationResult = typeof ValidationResult.Type
