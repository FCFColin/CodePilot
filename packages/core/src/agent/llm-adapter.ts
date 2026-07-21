// packages/core/src/agent/llm-adapter.ts
// LLM 事件映射 + ProviderResponse 累积逻辑 + V2 LLMClient → SessionRunnerLLM 直接适配
//
// P2-3 重构后：
// - mapLLMEventToAgentEvent / accumulateLLMEvent / collectEventsFromLLMEvents：
//   V1 LLMEvent → AgentEvent 映射与累积（保留供非流式场景使用）
// - adaptLLMClientToRunner / makeRunnerProvider：
//   V2 LLMClient → SessionRunnerLLM 直接适配（替代 adaptLLMProvider 双重适配链）
//   旧路径 V2 LLMClient → LLMStreamPart → LLMEvent → AgentEvent
//   新路径 V2 LLMClient → LLMStreamPart → AgentEvent（跳过 LLMEvent 中间表示）

import { Effect, Stream, Option, Either } from 'effect';
import type { LLMEvent, LLMProviderService, LLMRequest } from '@codepilot/llm';
import { convertToolsToOpenAI } from '@codepilot/llm';
import {
  configToRoute,
  makeLLMClient,
  makeMockClientFromConfig,
  metadataForConfig,
  ProtocolError,
  type AdapterOptions,
  type LLMClient,
  type LLMStreamPart,
  type ProviderConfig,
} from '@codepilot/llm';
import type { ProviderResponse, ToolCall, AgentEvent } from './types';
import type { SessionRunnerLLM } from '../session/runner/llm/types';

/**
 * 将单个 LLMEvent 映射为 AgentEvent（用于流式消费）。
 *
 * 返回 null 表示该事件不产生 AgentEvent（如 Done 事件仅用于累积 stopReason）。
 */
export function mapLLMEventToAgentEvent(event: LLMEvent): AgentEvent | null {
  switch (event._tag) {
    case 'TextDelta':
      return { type: 'text_delta', text: event.text };
    case 'ThinkingDelta':
      return { type: 'thinking_delta', text: event.text };
    case 'ToolCall':
      return {
        type: 'tool_call',
        name: event.name,
        arguments: event.arguments as Record<string, unknown>,
      };
    case 'Usage':
      return {
        type: 'usage',
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
      };
    case 'Done':
      return null;
  }
}

/**
 * 累积型 ProviderResponse 构建器（用于 loop-runner.ts 在流式消费时累积状态）。
 *
 * 每收到一个 LLMEvent 就调用此函数更新累积状态。
 */
export interface AccumulatedResponse {
  readonly text: string;
  readonly thinking: string;
  readonly toolCalls: ReadonlyArray<ToolCall>;
  readonly stopReason: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
}

export function initialAccumulatedResponse(): AccumulatedResponse {
  return {
    text: '',
    thinking: '',
    toolCalls: [],
    stopReason: 'stop',
    usage: { inputTokens: 0, outputTokens: 0 },
  };
}

export function accumulateLLMEvent(acc: AccumulatedResponse, event: LLMEvent): AccumulatedResponse {
  switch (event._tag) {
    case 'TextDelta':
      return { ...acc, text: acc.text + event.text };
    case 'ThinkingDelta':
      return { ...acc, thinking: acc.thinking + event.text };
    case 'ToolCall':
      return {
        ...acc,
        toolCalls: [
          ...acc.toolCalls,
          { id: event.id, name: event.name, arguments: event.arguments as Record<string, unknown> },
        ],
      };
    case 'Usage':
      return {
        ...acc,
        usage: {
          inputTokens: acc.usage.inputTokens + event.inputTokens,
          outputTokens: acc.usage.outputTokens + event.outputTokens,
        },
      };
    case 'Done':
      return { ...acc, stopReason: event.stopReason };
  }
}

/** 将累积结果转为 ProviderResponse（供 handleContinuation 使用）。 */
export function toProviderResponse(acc: AccumulatedResponse): ProviderResponse {
  return acc;
}

/**
 * 将 LLMEvent[] 累积为 ProviderResponse（非流式场景，如 summary 压缩）。
 *
 * 保留供非流式路径使用，AgentLoop 主路径不再调用此函数。
 */
export function collectEventsFromLLMEvents(events: ReadonlyArray<LLMEvent>): ProviderResponse {
  let acc = initialAccumulatedResponse();
  for (const ev of events) {
    acc = accumulateLLMEvent(acc, ev);
  }
  return toProviderResponse(acc);
}

// ============================================================================
// adaptLLMProviderToRunner — V1 LLMProviderService → SessionRunnerLLM
// ============================================================================
//
// 用于 desktop sidecar 等延迟解析场景：从 LLMProviderRegistry.getActive() 获取
// LLMProviderService 后，适配为 SessionRunnerLLM 供 AgentLoop 消费。
//
// 与 adaptLLMClientToRunner 的区别：
// - adaptLLMClientToRunner：V2 LLMClient → SessionRunnerLLM（直接路径，跳过 LLMEvent）
// - adaptLLMProviderToRunner：V1 LLMProviderService → SessionRunnerLLM（经 LLMEvent，
//   用于 registry 延迟解析场景，无 ProviderConfig 可构造 V2 LLMClient）
//
// stream() 流程：
// 1. 构造 V1 LLMRequest（model 为 ProviderModel 对象）
// 2. 调用 llm.stream(request) → Stream<LLMEvent, LLMError>
// 3. 逐事件 mapLLMEventToAgentEvent 映射为 AgentEvent
// 4. 流式错误转为 AgentEvent.error（Stream.catchAll）
//
// 错误通道：gen 内无 yield*（llm.stream 返回 Stream 非 Effect），
// 故 Effect 错误通道为 never，匹配 SessionRunnerLLM 契约。

/**
 * 将 V1 LLMProviderService 适配为 SessionRunnerLLM（P2-3）。
 *
 * 用于 desktop sidecar 的延迟解析：LLMProviderRegistry.getActive() 返回
 * LLMProviderService 后，经此函数适配为 SessionRunnerLLM。
 *
 * @param llm    V1 LLMProviderService 实例（来自 LLMProviderRegistry）
 * @param config model / provider / maxTokens / temperature
 */
export function adaptLLMProviderToRunner(
  llm: LLMProviderService,
  config: { model: string; provider: string; maxTokens?: number; temperature?: number },
): SessionRunnerLLM {
  const isOpenAICompat = config.provider !== 'anthropic';

  return {
    stream: (params) =>
      Effect.gen(function* () {
        const tools = isOpenAICompat ? convertToolsToOpenAI(params.tools) : params.tools;

        const request: LLMRequest = {
          model: {
            provider: config.provider,
            model: config.model,
          },
          messages: params.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          systemPrompt: params.systemPrompt,
          tools,
          stream: true,
          maxTokens: config.maxTokens ?? 8192,
          temperature: config.temperature ?? 0,
        };

        // llm.stream 返回 Stream<LLMEvent, LLMError>（非 Effect），gen 无 yield* 故错误通道为 never
        const llmStream = llm.stream(request);

        return llmStream.pipe(
          Stream.map((ev: LLMEvent) => mapLLMEventToAgentEvent(ev)),
          Stream.filterMap((v) => Option.fromNullable(v)),
          Stream.catchAll((err) =>
            Stream.succeed({
              type: 'error' as const,
              error: `[LLM 流式错误] ${err instanceof Error ? err.message : String(err)}`,
            }),
          ),
        );
      }),

    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>): string => {
      const msg = llm.formatAssistantMessage(text, toolCalls);
      return typeof msg === 'string' ? msg : JSON.stringify(msg);
    },
  };
}

// ============================================================================
// P2-3: V2 LLMClient → SessionRunnerLLM 直接适配（跳过 LLMEvent 中间表示）
// ============================================================================
//
// 消除 adaptLLMProvider + adaptLLMClientToProvider 双重适配：
// 旧路径：V2 LLMClient → LLMStreamPart → (v2-adapter) LLMEvent → (adaptLLMProvider) AgentEvent
// 新路径：V2 LLMClient → LLMStreamPart → (adaptLLMClientToRunner) AgentEvent
//
// 行为等价说明：
// - 工具格式转换（convertToolsToOpenAI）：与 adaptLLMProvider 一致
// - 错误处理：V2 LLMError 在 Effect 通道 → 转为单元素 AgentEvent.error 流
//   （与 adaptLLMProvider 的 Stream.catchAll 行为等价）；
//   V2 error part 在 Stream 内 → 映射为 AgentEvent.error（与 adaptLLMProvider
//   经 LLMEvent 路径等价）
// - thinking/images：V2 LLMRequest 无此字段，与当前 V2 路径（toV2Request 已剥离）
//   行为一致。后续 V2 扩展时在此补充。
// - formatAssistantMessage：复用 metadataForConfig 的 provider family 工厂

/**
 * V2 LLMStreamPart → AgentEvent 直接映射（跳过 LLMEvent 中间表示）。
 *
 * 与 mapLLMEventToAgentEvent 的对应关系：
 * - text-delta  → { type: "text_delta", text }
 * - tool-call   → { type: "tool_call", name, arguments }
 * - finish      → null（Done 不产生 AgentEvent，与 mapLLMEventToAgentEvent 一致）
 * - usage       → { type: "usage", inputTokens, outputTokens }
 * - error       → { type: "error", error }（V2 error part 内联映射，无需 Stream.fail）
 */
function streamPartToAgentEvent(part: LLMStreamPart): AgentEvent | null {
  switch (part.type) {
    case 'text-delta':
      return { type: 'text_delta', text: part.text };
    case 'tool-call':
      return {
        type: 'tool_call',
        name: part.toolCall.name,
        arguments: part.toolCall.args as Record<string, unknown>,
      };
    case 'finish':
      // Done 不产生 AgentEvent（stopReason 由 SessionRunner 从流结束推断）
      return null;
    case 'usage':
      return {
        type: 'usage',
        inputTokens: part.usage.promptTokens,
        outputTokens: part.usage.completionTokens,
      };
    case 'error':
      return {
        type: 'error',
        error: `[LLM 流式错误] ${part.error.message}`,
      };
  }
}

/**
 * 将 V2 LLMClient 直接适配为 SessionRunnerLLM（P2-3）。
 *
 * 替代 adaptLLMProvider + adaptLLMClientToProvider 双重适配链：
 * V2 LLMClient.stream() → Stream<LLMStreamPart> → Stream<AgentEvent>
 *
 * stream() 流程：
 * 1. 构造 V2 LLMRequest（model 为 string，工具经 convertToolsToOpenAI 转换）
 * 2. 调用 client.stream(v2Request) → Effect<Stream<LLMStreamPart>, LLMError>
 * 3. Effect.either 吸收 LLMError → 成功时映射 part → AgentEvent；
 *    失败时返回单元素 AgentEvent.error 流
 *
 * @param client  V2 LLMClient 实例（由 makeLLMClient / makeMockClient 构造）
 * @param opts    provider family 元数据（formatAssistantMessage 等，由 metadataForConfig 推断）
 * @param config  model / provider / maxTokens / temperature
 */
export function adaptLLMClientToRunner(
  client: LLMClient,
  opts: AdapterOptions,
  config: { model: string; provider: string; maxTokens?: number; temperature?: number },
): SessionRunnerLLM {
  const isOpenAICompat = config.provider !== 'anthropic';

  return {
    stream: (params) =>
      Effect.gen(function* () {
        const tools = isOpenAICompat ? convertToolsToOpenAI(params.tools) : params.tools;

        // 构造 V2 LLMRequest（model 为 string，provider 信息由 Route 持有）
        const v2Request = {
          model: config.model,
          messages: params.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          systemPrompt: params.systemPrompt,
          tools: tools as unknown as readonly {
            readonly name: string;
            readonly description: string;
            readonly inputSchema: unknown;
          }[],
          stream: true as const,
          maxTokens: config.maxTokens ?? 8192,
          temperature: config.temperature ?? 0,
        };

        // client.stream 返回 Effect<Stream<LLMStreamPart>, LLMError>。
        // 用 Effect.either 吸收错误通道 → Effect<Either<LLMError, Stream>, never>，
        // 使 SessionRunnerLLM.stream 的错误通道为 never（与接口契约一致）。
        const result = yield* client.stream(v2Request).pipe(Effect.either);

        if (Either.isLeft(result)) {
          // V2 LLMError 在 Effect 通道 → 单元素错误流
          // （与 adaptLLMProvider 的 Effect.mapError → AgentLoopError 行为等价，
          //  但直接内联为 AgentEvent.error 事件，无需 AgentLoopError 中间类型）
          return Stream.succeed<AgentEvent>({
            type: 'error',
            error: `[LLM 调用失败] ${result.left.message}`,
          });
        }

        // 成功：映射 LLMStreamPart → AgentEvent 直接（跳过 LLMEvent）
        return result.right.pipe(
          Stream.map((part) => streamPartToAgentEvent(part)),
          Stream.filterMap((v) => Option.fromNullable(v)),
        );
      }),

    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>): string => {
      const msg = opts.formatAssistantMessage(text, toolCalls);
      return typeof msg === 'string' ? msg : JSON.stringify(msg);
    },
  };
}

/**
 * 由 ProviderConfig 构造 SessionRunnerLLM（P2-3 工厂入口）。
 *
 * 内部：configToRoute + makeLLMClient + metadataForConfig + adaptLLMClientToRunner。
 * mock 特殊处理：makeMockClientFromConfig（不走 Route）。
 *
 * 替代 cli/app.ts 与 cli/commands/server.ts 中的
 * `createProviderFromConfig + 提取 LLMProviderService + adaptLLMProvider` 三步链。
 *
 * @param config       Provider 配置（type + apiKey + baseUrl）
 * @param runnerConfig model / provider / maxTokens / temperature
 * @returns Effect<SessionRunnerLLM, ProtocolError>（Route 解析失败时 fail）
 */
export function makeRunnerProvider(
  config: ProviderConfig,
  runnerConfig: { model: string; provider: string; maxTokens?: number; temperature?: number },
): Effect.Effect<SessionRunnerLLM, ProtocolError> {
  // mock 特殊处理：不走 Route，直接用 makeMockClientFromConfig
  if (config.type === 'mock') {
    const client = makeMockClientFromConfig({ baseUrl: config.baseUrl });
    const opts = metadataForConfig(config);
    if (opts === null) {
      return Effect.die(
        new ProtocolError({
          message: `metadata unavailable for type: ${config.type}`,
          protocol: 'openai-compatible-chat',
        }),
      );
    }
    return Effect.succeed(adaptLLMClientToRunner(client, opts, runnerConfig));
  }

  const routeEff = configToRoute(config);
  if (routeEff === null) {
    return Effect.die(
      new ProtocolError({
        message: `unsupported provider type: ${config.type}`,
        protocol: 'openai-compatible-chat',
      }),
    );
  }
  const opts = metadataForConfig(config);
  if (opts === null) {
    return Effect.die(
      new ProtocolError({
        message: `metadata unavailable for type: ${config.type}`,
        protocol: 'openai-compatible-chat',
      }),
    );
  }

  return Effect.gen(function* () {
    const route = yield* routeEff;
    const client = makeLLMClient(route);
    return adaptLLMClientToRunner(client, opts, runnerConfig);
  });
}
