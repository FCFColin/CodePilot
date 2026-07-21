// hook 模块 Schema 定义 (T3.5 #86)
// 对应 hook/types.ts 中的 Hook 域/事件/动作类型，提供 Effect Schema 可解码版本
// 供 HookService IPC 传输 + 持久化使用
import { Schema } from 'effect';

/** Hook 域 (对应 hook/types.ts HookDomain)。 */
export const HookDomain = Schema.Literal('tool', 'agent', 'session', 'error');
export type HookDomain = Schema.Schema.Type<typeof HookDomain>;

/** Hook 动作判别联合 (对应 hook/types.ts HookAction)。 */
export class HookActionPass extends Schema.Class<HookActionPass>('HookActionPass')({
  kind: Schema.Literal('pass'),
}) {}

export class HookActionRetry extends Schema.Class<HookActionRetry>('HookActionRetry')({
  kind: Schema.Literal('retry'),
  message: Schema.String,
}) {}

export class HookActionModifyInput extends Schema.Class<HookActionModifyInput>(
  'HookActionModifyInput',
)({
  kind: Schema.Literal('modify_input'),
  input: Schema.Unknown,
}) {}

export class HookActionModifyContext extends Schema.Class<HookActionModifyContext>(
  'HookActionModifyContext',
)({
  kind: Schema.Literal('modify_context'),
  patch: Schema.Unknown,
}) {}

export class HookActionReviewRequired extends Schema.Class<HookActionReviewRequired>(
  'HookActionReviewRequired',
)({
  kind: Schema.Literal('review_required'),
  reason: Schema.String,
}) {}

export class HookActionCancel extends Schema.Class<HookActionCancel>('HookActionCancel')({
  kind: Schema.Literal('cancel'),
  reason: Schema.optional(Schema.String),
}) {}

export const HookAction = Schema.Union(
  HookActionPass,
  HookActionRetry,
  HookActionModifyInput,
  HookActionModifyContext,
  HookActionReviewRequired,
  HookActionCancel,
);
export type HookAction = Schema.Schema.Type<typeof HookAction>;

/** Hook 注册信息。 */
export class HookRegistration extends Schema.Class<HookRegistration>('HookRegistration')({
  name: Schema.String,
  domain: HookDomain,
  priority: Schema.Int,
  enabled: Schema.Boolean,
}) {}
