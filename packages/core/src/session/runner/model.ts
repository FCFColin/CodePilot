/**
 * SessionRunnerModel — V2 durable Session 的模型解析服务（bridge-benchmark-gaps-v1 Task 3.6）。
 *
 * 职责：从模型目录（CatalogModel）解析出可执行的 Model，含 variant 解析与 API 支持判定。
 *
 * 设计参考：opencode/packages/core/src/session/runner/model.ts
 * CodePilot 化简：不依赖 @opencode-ai/llm 的 route/auth 体系，使用本地 CatalogModel + Model 类型；
 * catalog 由 makeSessionRunnerModelLive(catalog) 注入（与 makeAgentLoopLive(config) 风格一致）。
 *
 * - Schema.TaggedError（AGENTS.md 强制约束，非 Data.TaggedError / class extends Error）
 * - Context.Tag + Service 模式
 * - Live 实现用 Layer.effect（非 Layer.succeed，含闭包副作用）
 * - 错误通道类型显式声明
 */
import { Context, Effect, Layer, Schema } from 'effect';

// ============================================================================
// Model / CatalogModel 类型
// ============================================================================

/** 已解析的可执行模型（fromCatalogModel + withVariant 产出）。 */
export interface Model {
  readonly provider: string;
  readonly id: string;
  readonly variant?: string;
  readonly api: string;
  readonly contextLimit: number;
  readonly outputLimit: number;
}

/** 模型变体（覆盖 headers / body）。 */
export interface ModelVariant {
  readonly id: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

/** 目录中的模型条目（makeSessionRunnerModelLive 输入）。 */
export interface CatalogModel {
  readonly id: string;
  readonly provider: string;
  readonly api: string;
  readonly contextLimit: number;
  readonly outputLimit: number;
  readonly variants: ReadonlyArray<ModelVariant>;
}

// ============================================================================
// 错误类型 — Schema.TaggedError（AGENTS.md 强制约束）
// ============================================================================

/** Session 未选择模型（modelId 为空）。 */
export class ModelNotSelectedError extends Schema.TaggedError<ModelNotSelectedError>()(
  'SessionRunnerModel.ModelNotSelectedError',
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
) {}

/** 模型在目录中不可用（modelId 非空但未找到）。 */
export class ModelUnavailableError extends Schema.TaggedError<ModelUnavailableError>()(
  'SessionRunnerModel.ModelUnavailableError',
  {
    modelId: Schema.String,
    message: Schema.String,
  },
) {}

/** 请求的 variant 在模型中不可用。 */
export class VariantUnavailableError extends Schema.TaggedError<VariantUnavailableError>()(
  'SessionRunnerModel.VariantUnavailableError',
  {
    modelId: Schema.String,
    variant: Schema.String,
    message: Schema.String,
  },
) {}

/** 模型的 API 类型不被支持。 */
export class UnsupportedApiError extends Schema.TaggedError<UnsupportedApiError>()(
  'SessionRunnerModel.UnsupportedApiError',
  {
    modelId: Schema.String,
    api: Schema.String,
    message: Schema.String,
  },
) {}

/** SessionRunnerModel 错误联合。 */
export type SessionRunnerModelError =
  ModelNotSelectedError | ModelUnavailableError | VariantUnavailableError | UnsupportedApiError;

// ============================================================================
// 支持的 API 列表
// ============================================================================

/** 当前支持的 LLM API 协议类型。 */
const SUPPORTED_APIS: ReadonlyArray<string> = ['anthropic', 'openai', 'openai-compat'];

// ============================================================================
// SessionRunnerModel Service
// ============================================================================

/**
 * SessionRunnerModel Service — 模型解析。
 *
 * - `fromCatalogModel`: 在 catalog 中查找 modelId；空 modelId → ModelNotSelectedError；
 *   非空未找到 → ModelUnavailableError。
 * - `withVariant`: 在 model.variants 中查找 variant id；"default"/undefined → 原样返回；
 *   未找到 → VariantUnavailableError。
 * - `supported`: 返回 api 是否在 SUPPORTED_APIS 中（错误通道声明但本切片不失败）。
 */
export class SessionRunnerModel extends Context.Tag('SessionRunnerModel')<
  SessionRunnerModel,
  {
    readonly fromCatalogModel: (
      modelId: string,
    ) => Effect.Effect<Model, ModelNotSelectedError | ModelUnavailableError>;
    readonly withVariant: (
      model: Model,
      variant: string,
    ) => Effect.Effect<Model, VariantUnavailableError>;
    readonly supported: (api: string) => Effect.Effect<boolean, UnsupportedApiError>;
  }
>() {}

// ============================================================================
// SessionRunnerModelLive — Layer.effect 工厂（catalog 注入）
// ============================================================================

/**
 * 构造 SessionRunnerModel Live Layer。
 *
 * 与 makeAgentLoopLive(config) 风格一致：catalog 由调用方注入，
 * Layer.effect 持有 catalog 闭包（含副作用捕获，非 Layer.succeed）。
 *
 * 生产环境：makeSessionRunnerModelLive(catalog)；
 * 测试环境：SessionRunnerModelTestLive（空 catalog，所有查找失败）。
 */
export function makeSessionRunnerModelLive(
  catalog: ReadonlyArray<CatalogModel>,
): Layer.Layer<SessionRunnerModel> {
  return Layer.effect(
    SessionRunnerModel,
    Effect.gen(function* () {
      const fromCatalogModel = (
        modelId: string,
      ): Effect.Effect<Model, ModelNotSelectedError | ModelUnavailableError> =>
        Effect.gen(function* () {
          if (!modelId) {
            return yield* Effect.fail(
              new ModelNotSelectedError({
                sessionId: '',
                message: 'No model is selected for this session',
              }),
            );
          }
          const entry = catalog.find((m) => m.id === modelId);
          if (!entry) {
            return yield* Effect.fail(
              new ModelUnavailableError({
                modelId,
                message: `Model unavailable: ${modelId}`,
              }),
            );
          }
          return {
            provider: entry.provider,
            id: entry.id,
            api: entry.api,
            contextLimit: entry.contextLimit,
            outputLimit: entry.outputLimit,
          } as Model;
        });

      const withVariant = (
        model: Model,
        variant: string,
      ): Effect.Effect<Model, VariantUnavailableError> =>
        Effect.gen(function* () {
          if (variant === 'default' || variant === undefined) return model;
          const entry = catalog.find((m) => m.id === model.id);
          const found = entry?.variants.find((v) => v.id === variant);
          if (!found) {
            return yield* Effect.fail(
              new VariantUnavailableError({
                modelId: model.id,
                variant,
                message: `Variant unavailable for ${model.id}: ${variant}`,
              }),
            );
          }
          return { ...model, variant: found.id };
        });

      const supported = (api: string): Effect.Effect<boolean, UnsupportedApiError> =>
        Effect.succeed(SUPPORTED_APIS.includes(api));

      return SessionRunnerModel.of({ fromCatalogModel, withVariant, supported });
    }),
  );
}

/**
 * SessionRunnerModelTestLive — 空目录测试实现（无可用模型）。
 *
 * 用于 SessionRunnerLive 装配占位；生产环境应使用 makeSessionRunnerModelLive(catalog)。
 */
export const SessionRunnerModelTestLive = makeSessionRunnerModelLive([]);

// ============================================================================
// catalogFromBuiltinModels — 从 BUILTIN_MODELS 构建 CatalogModel[]（P0-4 SubTask 4.5）
// ============================================================================

/**
 * 从 models/registry.ts 的 BUILTIN_MODELS 构建 SessionRunner 可消费的 CatalogModel[]。
 *
 * Provider → API 映射：
 * - "anthropic" → "anthropic"
 * - "openai" → "openai"
 * - 其余（deepseek/xunfei/sensenova 等）→ "openai-compat"
 *
 * 内置模型无 variants，故 variants 为空数组。
 *
 * 用于替代 SessionRunnerModelTestLive（空目录），使 makeAgentLoopLive 装配真实模型目录。
 */
export function catalogFromBuiltinModels(
  models: ReadonlyArray<{
    readonly name: string;
    readonly provider: string;
    readonly context_window: number;
    readonly max_output_tokens: number;
  }>,
): ReadonlyArray<CatalogModel> {
  const apiForProvider = (provider: string): string => {
    if (provider === 'anthropic') return 'anthropic';
    if (provider === 'openai') return 'openai';
    return 'openai-compat';
  };
  return models.map((m) => ({
    id: m.name,
    provider: m.provider,
    api: apiForProvider(m.provider),
    contextLimit: m.context_window,
    outputLimit: m.max_output_tokens,
    variants: [],
  }));
}
