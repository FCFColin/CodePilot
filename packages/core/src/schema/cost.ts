// cost 模块 Schema 定义 (T3.5 #86)
// 对应 cost/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 CostService 持久化 + IPC 传输使用
import { Schema } from 'effect';

/** 单次 LLM 调用的 token 用量记录 (对应 cost/types.ts UsageRecord)。 */
export class UsageRecord extends Schema.Class<UsageRecord>('UsageRecord')({
  model: Schema.String,
  input_tokens: Schema.Int.pipe(Schema.nonNegative()),
  output_tokens: Schema.Int.pipe(Schema.nonNegative()),
  timestamp: Schema.Number,
}) {}

/** 单次成本计算输入 (对应 cost/types.ts TokenUsage)。 */
export class CostTokenUsage extends Schema.Class<CostTokenUsage>('CostTokenUsage')({
  model: Schema.String,
  input_tokens: Schema.Int.pipe(Schema.nonNegative()),
  output_tokens: Schema.Int.pipe(Schema.nonNegative()),
}) {}

/** 单模型累计用量 (对应 cost/types.ts ModelUsageSummary)。 */
export class ModelUsageSummary extends Schema.Class<ModelUsageSummary>('ModelUsageSummary')({
  model: Schema.String,
  input_tokens: Schema.Int.pipe(Schema.nonNegative()),
  output_tokens: Schema.Int.pipe(Schema.nonNegative()),
  cost: Schema.Number,
}) {}

/** 模型定价快照 (对应 cost/types.ts ModelPricingSnapshot, $/1M tokens)。 */
export class ModelPricingSnapshot extends Schema.Class<ModelPricingSnapshot>(
  'ModelPricingSnapshot',
)({
  input: Schema.Number,
  output: Schema.Number,
}) {}

/** 会话级累计统计 (对应 cost/types.ts CostInfo)。 */
export class CostInfo extends Schema.Class<CostInfo>('CostInfo')({
  total_input: Schema.Int.pipe(Schema.nonNegative()),
  total_output: Schema.Int.pipe(Schema.nonNegative()),
  total_cost: Schema.Number,
  by_model: Schema.Array(ModelUsageSummary),
  num_calls: Schema.Int.pipe(Schema.nonNegative()),
}) {}
