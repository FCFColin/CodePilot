// security 模块 Schema 定义 (T3.5 #86)
// 对应 security/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 SecurityService 审批/校验 IPC 传输使用
import { Schema } from 'effect';

/** 路径/命令校验结果 (对应 security/types.ts ValidationResult)。 */
export class ValidationResult extends Schema.Class<ValidationResult>('ValidationResult')({
  is_safe: Schema.Boolean,
  reason: Schema.String,
}) {}

/** 审批四态 + YOLO (对应 security/types.ts ApprovalChoice)。 */
export const ApprovalChoice = Schema.Literal('yes', 'no', 'always', 'never', 'yolo');
export type ApprovalChoice = Schema.Schema.Type<typeof ApprovalChoice>;

/** 操作类型 (对应 security/types.ts OperationType)。 */
export const OperationType = Schema.Literal(
  'file_write',
  'file_edit',
  'shell_exec',
  'mcp_tool',
  'read',
);
export type OperationType = Schema.Schema.Type<typeof OperationType>;

/** 操作详情 (对应 security/types.ts OperationDetails)。 */
export class OperationDetails extends Schema.Class<OperationDetails>('OperationDetails')({
  path: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  diff: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
  tool_name: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.Unknown),
  session_id: Schema.optional(Schema.String),
}) {}
