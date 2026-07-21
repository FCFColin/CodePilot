// session 模块 Schema 定义 (T3.5 #86)
// 对应 session/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 V1 SessionRecord 兼容导出 + Checkpoint 持久化 + IPC 传输使用
import { Schema } from 'effect';

// ============================================================================
// Checkpoint 类型 (对应 session/types.ts CheckpointKind + CheckpointEntry)
// ============================================================================

export const CheckpointKind = Schema.Literal('STASH', 'COMMIT', 'INITIAL');
export type CheckpointKind = Schema.Schema.Type<typeof CheckpointKind>;

export class CheckpointEntry extends Schema.Class<CheckpointEntry>('CheckpointEntry')({
  ref: Schema.String,
  created_at: Schema.Number,
  run_count: Schema.Int.pipe(Schema.nonNegative()),
  kind: CheckpointKind,
  message: Schema.String,
}) {}

export class Checkpoint extends Schema.Class<Checkpoint>('Checkpoint')({
  id: Schema.String,
  ref: Schema.String,
  created_at: Schema.Number,
  run_count: Schema.Int.pipe(Schema.nonNegative()),
  kind: CheckpointKind,
  message: Schema.String,
}) {}

// ============================================================================
// V1 SessionRecord 兼容类型 (对应 session/types.ts MessageRecord / ToolCallRecord)
// ============================================================================

export class MessageRecord extends Schema.Class<MessageRecord>('MessageRecord')({
  role: Schema.String,
  content: Schema.Unknown,
  thinking: Schema.optional(Schema.String),
  tool_calls: Schema.optional(Schema.Array(Schema.Unknown)),
  tool_results: Schema.optional(Schema.Array(Schema.Unknown)),
  seq: Schema.optional(Schema.Int),
}) {}

export class ToolCallRecord extends Schema.Class<ToolCallRecord>('ToolCallRecord')({
  tool_name: Schema.String,
  arguments: Schema.Unknown,
  result: Schema.String,
  duration_ms: Schema.Number,
  timestamp: Schema.String,
}) {}

export class TokenUsage extends Schema.Class<TokenUsage>('TokenUsage')({
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
  total: Schema.Int,
}) {}

// ============================================================================
// V1 SessionRecord (对应 session/types.ts SessionRecord)
// ============================================================================

export const SESSION_SCHEMA_VERSION = 1;

export class SessionRecord extends Schema.Class<SessionRecord>('SessionRecord')({
  session_id: Schema.String,
  start_time: Schema.String,
  end_time: Schema.optional(Schema.String),
  workspace_root: Schema.String,
  messages: Schema.Array(MessageRecord),
  tool_calls: Schema.Array(ToolCallRecord),
  token_usage: TokenUsage,
  provider: Schema.String,
  model: Schema.String,
  schema_version: Schema.Int,
}) {}

// ============================================================================
// 导出格式 (对应 session/types.ts ExportFormat)
// ============================================================================

export const ExportFormat = Schema.Literal('markdown', 'json');
export type ExportFormat = Schema.Schema.Type<typeof ExportFormat>;
