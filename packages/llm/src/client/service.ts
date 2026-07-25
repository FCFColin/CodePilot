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
// 执行实际调用。

import { Context, Effect, Layer, Schema, Stream } from 'effect';
import type { Route } from '../route';
import type { LLMMessage, LLMRequest, LLMRequestInput, LLMResponse, LLMStreamPart } from './types';
import { makeLLMClient } from './client';
// P1-2-2: LLMError 已移至 ./errors.ts，此处导入并 re-export 以保持外部 API 兼容
import { LLMError } from './errors';
export { LLMError } from './errors';
import {
  generateObjectImpl,
  runGenerateObject,
  GenerateObjectError,
  type GenerateObjectOptions,
  type GenerateObjectResponse,
} from './generate-object';

// ============================================================================
// LLMError — 已移至 ./errors.ts（P1-2-2: 消除 client.ts ↔ service.ts 循环依赖）
// 此处通过上方 import + re-export 保持外部 API 兼容（v2-adapter/converters.ts 等）
// ============================================================================

// ============================================================================
// RouteConfig — Route 解析 Service
// ============================================================================

export class RouteConfig extends Context.Tag('RouteConfig')<
  RouteConfig,
  {
    /** 根据 model id 解析对应的 Route（protocol + endpoint + auth + framing） */
    readonly resolve: (model: string) => Effect.Effect<Route, LLMError>;
  }
>() {}

// ============================================================================
// LLM Service — 面向 AgentLoop 的高层 API
// ============================================================================

export class LLM extends Context.Tag('LLM')<
  LLM,
  {
    /** 构建规范化的 LLMRequest（合并 prompt + messages） */
    readonly request: (input: LLMRequestInput) => LLMRequest;
    /** 一次性调用，返回完整 LLMResponse */
    readonly generate: (req: LLMRequest) => Effect.Effect<LLMResponse, LLMError>;
    /** 流式调用，返回 Stream<LLMStreamPart> */
    readonly stream: (req: LLMRequest) => Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError>;
    /**
     * 强制 tool call 结构化输出：
     * 内部构造 __generateObject__ tool，强制 toolChoice，从 toolCalls[0].args
     * 用 Schema.decodeUnknown 解码为 A。
     */
    readonly generateObject: <A>(opts: {
      readonly model: string;
      readonly messages: readonly LLMMessage[];
      readonly schema: Schema.Schema<A>;
      readonly systemPrompt?: string;
    }) => Effect.Effect<A, LLMError>;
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
    ) => Effect.Effect<GenerateObjectResponse<T>, GenerateObjectError>;
  }
>() {}

// ============================================================================
// buildRequest — LLMRequestInput → LLMRequest 规范化
// ============================================================================

export const buildRequest = (input: LLMRequestInput): LLMRequest => {
  const messages: LLMMessage[] = [];
  if (input.messages) {
    for (const m of input.messages) messages.push(m);
  }
  // prompt 捷径：追加为最后一条 user 消息
  if (input.prompt !== undefined) {
    messages.push({ role: 'user', content: input.prompt });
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
  };
};

// ============================================================================
// LLMLive — LLM Service 实现 Layer
// ----------------------------------------------------------------------------
// 依赖 RouteConfig：内部根据 req.model 解析 Route，再用 makeLLMClient(route) 执行。
// generateObject 通过 generateObjectImpl 委托，内部复用 generateFn。
// ============================================================================

export const LLMLive: Layer.Layer<LLM, never, RouteConfig> = Layer.effect(
  LLM,
  Effect.gen(function* () {
    const routeConfig = yield* RouteConfig;

    const requestFn = (input: LLMRequestInput): LLMRequest => buildRequest(input);

    const generateFn = (req: LLMRequest): Effect.Effect<LLMResponse, LLMError> =>
      Effect.gen(function* () {
        const route = yield* routeConfig.resolve(req.model);
        const client = makeLLMClient(route);
        return yield* client.generate(req);
      });

    const streamFn = (req: LLMRequest): Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError> =>
      Effect.gen(function* () {
        const route = yield* routeConfig.resolve(req.model);
        const client = makeLLMClient(route);
        return yield* client.stream(req);
      });

    const generateObjectFn = <A>(opts: {
      readonly model: string;
      readonly messages: readonly LLMMessage[];
      readonly schema: Schema.Schema<A>;
      readonly systemPrompt?: string;
    }): Effect.Effect<A, LLMError> => generateObjectImpl<A>(opts, { generate: generateFn });

    // Task P1-18: runGenerateObject 委托给 runGenerateObject 实现，复用 generateFn
    // 作为 deps.generate（内部通过 RouteConfig 解析 Route + makeLLMClient 执行）。
    const runGenerateObjectFn = <T>(
      opts: GenerateObjectOptions<T>,
    ): Effect.Effect<GenerateObjectResponse<T>, GenerateObjectError> =>
      runGenerateObject<T>(opts, { generate: generateFn });

    return LLM.of({
      request: requestFn,
      generate: generateFn,
      stream: streamFn,
      generateObject: generateObjectFn,
      runGenerateObject: runGenerateObjectFn,
    });
  }),
);
