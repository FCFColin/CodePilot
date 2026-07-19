// packages/llm/src/client/service.ts
// LLM Service + LLMError + RouteConfig + LLMLive
//
// LLM Service 是面向 AgentLoop 的高层 API：
// - request(input): 构建规范化的 LLMRequest
// - generate(req): 一次性调用返回 LLMResponse
// - stream(req): 返回 Stream<LLMStreamPart>
// - generateObject(opts): 强制 tool call 结构化输出，返回解码后的 A
//
// LLMLive 内部通过 RouteConfig.resolve(model) 解析 Route，再用 makeLLMClient(route)
// 执行实际调用。韧性服务（CircuitBreaker / RateLimiter）通过 Effect.serviceOption
// 可选注入：装配时启用熔断 + 限流保护，未装配时退化为直接 fetch（向后兼容）。

import { Context, Effect, Layer, Schema, Stream } from "effect"
import type { Route } from "../route"
import type {
  LLMMessage,
  LLMRequest,
  LLMRequestInput,
  LLMResponse,
  LLMStreamPart,
} from "./types"
import { makeLLMClient, type LLMClientResilience } from "./client"
import { CircuitBreaker } from "../circuit-breaker"
import { RateLimiter } from "../rate-limiter"
import {
  generateObjectImpl,
  runGenerateObject,
  GenerateObjectError,
  type GenerateObjectOptions,
  type GenerateObjectResponse,
} from "./generate-object"

// ============================================================================
// LLMError — TaggedError（V2 client 专用）
// ----------------------------------------------------------------------------
// V1/V2 双轨说明（ADR-009 阶段 2）：
// - V1 LLMError：packages/llm/src/types.ts 中的 Schema.Union(AuthError |
//   RateLimitError | TimeoutError | ProviderError | FailoverError)，由 V1
//   Provider（anthropic.ts / openai-compat.ts / ...）在 stream
//   方法中抛出，承载细粒度错误分类（retryable / retryAfterMs）。
// - V2 LLMError：此处 class 形式（TaggedError），由 V2 LLMClient / LLM Service
//   抛出，承载 Route+Client 层的运行时错误（fetch 失败 / HTTP 非 2xx /
//   protocol 同步抛错 / 熔断器开启 / schema 解码失败等）。
//
// 关系：V2 class 是 V1 Union 在 Route+Client 层的运行时载体——V1 Provider 抛出
// 的细粒度错误（如 AuthError / RateLimitError）在 V2 路径上经由 adaptLLMProvider
// 适配（V1 LLMProviderService → Provider）后由 AgentLoop 消费；V2 LLMClient
// 自身的错误通道则统一用 V2 class（cause 字段可携带原始 V1 错误作为底层信息）。
// 两者在 `export *` 时 TypeScript 静默忽略同名歧义，client 内部使用相对导入
// "./service" 显式引用 class 形式，避免歧义。
// ============================================================================

export class LLMError extends Schema.TaggedError<LLMError>()("LLMError", {
  message: Schema.String,
  model: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// RouteConfig — Route 解析 Service
// ============================================================================

export class RouteConfig extends Context.Tag("RouteConfig")<
  RouteConfig,
  {
    /** 根据 model id 解析对应的 Route（protocol + endpoint + auth + framing） */
    readonly resolve: (model: string) => Effect.Effect<Route, LLMError>
  }
>() {}

// ============================================================================
// LLM Service — 面向 AgentLoop 的高层 API
// ============================================================================

export class LLM extends Context.Tag("LLM")<
  LLM,
  {
    /** 构建规范化的 LLMRequest（合并 prompt + messages） */
    readonly request: (input: LLMRequestInput) => LLMRequest
    /** 一次性调用，返回完整 LLMResponse */
    readonly generate: (req: LLMRequest) => Effect.Effect<LLMResponse, LLMError>
    /** 流式调用，返回 Stream<LLMStreamPart> */
    readonly stream: (
      req: LLMRequest,
    ) => Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError>
    /**
     * 强制 tool call 结构化输出：
     * 内部构造 __generateObject__ tool，强制 toolChoice，从 toolCalls[0].args
     * 用 Schema.decodeUnknown 解码为 A。
     */
    readonly generateObject: <A>(opts: {
      readonly model: string
      readonly messages: readonly LLMMessage[]
      readonly schema: Schema.Schema<A>
      readonly systemPrompt?: string
    }) => Effect.Effect<A, LLMError>
    /**
     * Task P1-18: 带重试机制的结构化输出 API。
     *
     * 与 generateObject 的差异：
     * - 输入用 prompt: string（generateObject 用 messages 数组）
     * - 返回 GenerateObjectResponse<T>（含 object + usage + finishReason）
     * - 内置重试机制（toolCall 缺失 / schema 解码失败时重试，默认 3 次）
     * - 错误类型为 GenerateObjectError（独立于 LLMError）
     *
     * 对标 OpenCode llm/llm.ts:110-144 runGenerateObject。
     */
    readonly runGenerateObject: <T>(
      opts: GenerateObjectOptions<T>,
    ) => Effect.Effect<GenerateObjectResponse<T>, GenerateObjectError>
  }
>() {}

// ============================================================================
// buildRequest — LLMRequestInput → LLMRequest 规范化
// ============================================================================

export const buildRequest = (input: LLMRequestInput): LLMRequest => {
  const messages: LLMMessage[] = []
  if (input.messages) {
    for (const m of input.messages) messages.push(m)
  }
  // prompt 捷径：追加为最后一条 user 消息
  if (input.prompt !== undefined) {
    messages.push({ role: "user", content: input.prompt })
  }
  return {
    model: input.model,
    messages,
    systemPrompt: input.systemPrompt,
    tools: input.tools,
    toolChoice: input.toolChoice,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    stream: input.stream,
    signal: input.signal,
  }
}

// ============================================================================
// LLMLive — LLM Service 实现 Layer
// ----------------------------------------------------------------------------
// 依赖 RouteConfig：内部根据 req.model 解析 Route，再用 makeLLMClient(route) 执行。
// generateObject 通过 generateObjectImpl 委托，内部复用 generateFn。
//
// 韧性服务可选注入（Task 4.6 P3）：
// 通过 Effect.serviceOption(CircuitBreaker | RateLimiter) 解析可选韧性服务，
// 装配时返回 Some(Service)，未装配时返回 None。两者均 Some 时构造完整
// LLMClientResilience；任一 Some 时构造部分配置；均 None 时 resilience=undefined，
// makeLLMClient 退化为直接 fetch（向后兼容旧调用方）。
// 韧性服务在 LLMLive 构造期解析一次，所有 generate/stream 调用共享同一实例
// （CircuitBreaker 熔断状态 / RateLimiter 限流计数跨请求共享）。
// ============================================================================

export const LLMLive: Layer.Layer<LLM, never, RouteConfig> = Layer.effect(
  LLM,
  Effect.gen(function* () {
    const routeConfig = yield* RouteConfig

    // 可选注入韧性服务（CircuitBreaker / RateLimiter）
    // Effect.serviceOption 在服务未装配时返回 Option.none()，不阻断 Layer 构造
    const breakerOpt = yield* Effect.serviceOption(CircuitBreaker)
    const limiterOpt = yield* Effect.serviceOption(RateLimiter)

    // 构造 LLMClientResilience：任一服务存在则构造对象，均不存在则 undefined
    const resilience: LLMClientResilience | undefined =
      breakerOpt._tag === "Some" || limiterOpt._tag === "Some"
        ? {
            breaker:
              breakerOpt._tag === "Some" ? breakerOpt.value : undefined,
            limiter:
              limiterOpt._tag === "Some" ? limiterOpt.value : undefined,
          }
        : undefined

    const requestFn = (input: LLMRequestInput): LLMRequest => buildRequest(input)

    const generateFn = (
      req: LLMRequest,
    ): Effect.Effect<LLMResponse, LLMError> =>
      Effect.gen(function* () {
        const route = yield* routeConfig.resolve(req.model)
        const client = makeLLMClient(route, resilience)
        return yield* client.generate(req)
      })

    const streamFn = (
      req: LLMRequest,
    ): Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError> =>
      Effect.gen(function* () {
        const route = yield* routeConfig.resolve(req.model)
        const client = makeLLMClient(route, resilience)
        return yield* client.stream(req)
      })

    const generateObjectFn = <A>(opts: {
      readonly model: string
      readonly messages: readonly LLMMessage[]
      readonly schema: Schema.Schema<A>
      readonly systemPrompt?: string
    }): Effect.Effect<A, LLMError> =>
      generateObjectImpl<A>(opts, { generate: generateFn })

    // Task P1-18: runGenerateObject 委托给 runGenerateObject 实现，复用 generateFn
    // 作为 deps.generate（内部通过 RouteConfig 解析 Route + makeLLMClient 执行）。
    const runGenerateObjectFn = <T>(
      opts: GenerateObjectOptions<T>,
    ): Effect.Effect<GenerateObjectResponse<T>, GenerateObjectError> =>
      runGenerateObject<T>(opts, { generate: generateFn })

    return LLM.of({
      request: requestFn,
      generate: generateFn,
      stream: streamFn,
      generateObject: generateObjectFn,
      runGenerateObject: runGenerateObjectFn,
    })
  }),
)
