/**
 * @deprecated 直接从 `@codepilot/llm/v2-adapter` 导入已废弃（P1-C-4）。
 *
 * 生产代码应使用 `createProviderFromConfig`（`@codepilot/llm` 包入口的唯一外部工厂）。
 * 测试工具（`makeMockLive` / `makeMockLiveFromConfig`）仍通过 `@codepilot/llm` re-export 支持。
 *
 * 本模块为 V2 → V1 LLMProviderService 适配层内部实现，后续 P3 周期将随 V1 接口移除而重构。
 * 不要新增对本模块的直接 import；如需扩展 Provider，请通过 `createProviderFromConfig` 或
 * 预设配置表（`OPENAI_COMPAT_PRESETS`）接入。
 */
// packages/llm/src/v2-adapter/index.ts
// V2 → V1 LLMProviderService 适配层入口
//
// 从 v2-adapter.ts 拆出（Task 6.2）。本文件为 v2-adapter/ 目录的公共入口，
// 聚合 routes / converters / metadata 三个职责模块，并定义：
// - adaptLLMClientToProvider：V2 LLMClient → V1 LLMProviderService
// - makeV2ProviderLayer：由 ProviderConfig 构造 V2 路径的 LLMProvider Layer
// - makeMockLive / makeMockLiveFromConfig：V2 Mock Provider Layer
//
// 适配点（详见同包 v2-adapter.ts 原 header 注释，已分散到子模块）：
// 1. LLMRequest 类型转换（converters.toV2Request）
// 2. LLMResponse / LLMStreamPart → V1 LLMEvent 转换（converters.partToEvents）
// 3. V2 LLMError → V1 LLMError 映射（converters.mapV2Error）
// 4. 保留 V1 service 元数据（metadata.metadataForConfig）
//
// 公共 API（exports）与原 v2-adapter.ts 完全一致：
// configToRoute / mapV2Error / adaptLLMClientToProvider / makeV2ProviderLayer /
// isV2Supported / makeMockLive / makeMockLiveFromConfig / metadataForConfig / AdapterOptions

import { Effect, Layer, Stream } from 'effect';
import { makeLLMClient, type LLMClient } from '../client/client';
import {
  makeMockClient,
  makeMockClientFromConfig,
  DEFAULT_MOCK_RESPONSE,
  type MockResponse,
} from '../client/mock';
import {
  LLMProvider,
  OPENAI_TOOL_RESULT_ROLE,
  DEFAULT_API_VERSION,
  makeProviderDescription,
  type LLMProviderService,
} from '../provider';
import type {
  LLMError as V1LLMError,
  LLMEvent,
  LLMRequest as V1LLMRequest,
  ProviderConfig,
} from '../types';
import { ProtocolError } from '../route/protocol';
import { configToRoute } from './routes';
import { mapV2Error, toV2Request, partToEvents } from './converters';
import { METADATA_BY_FAMILY, metadataForConfig, type AdapterOptions } from './metadata';

// ============================================================================
// adaptLLMClientToProvider — V2 LLMClient → V1 LLMProviderService
// ============================================================================
//
// 将 V2 LLMClient 适配为 V1 LLMProviderService 接口，保留 V1 service 元数据。
//
// 适配后 service 行为：
// - stream(request): V1 LLMRequest → V2 LLMRequest → V2 client.stream
//   → Stream<LLMStreamPart> → Stream<LLMEvent>（映射 part → event）
//   → 错误通道用 mapV2Error 映射 V2 LLMError → V1 LLMError
// - generate(request): 用 V2 client.generate（一次性）
//   → LLMResponse → LLMEvent[]（合成 TextDelta + ToolCall* + Usage? + Done）
// - id / apiVersion / toolResultRole / nativeTools / formatToolResult /
//   formatAssistantMessage: 由 opts 传入（调用方从 V1 preset 推断）

export function adaptLLMClientToProvider(
  client: LLMClient,
  opts: AdapterOptions,
): LLMProviderService {
  const streamFn = (request: V1LLMRequest): Stream.Stream<LLMEvent, V1LLMError> =>
    Stream.unwrap(
      Effect.mapError(client.stream(toV2Request(request)), mapV2Error).pipe(
        Effect.map((partStream) =>
          partStream.pipe(
            Stream.flatMap((part): Stream.Stream<LLMEvent, V1LLMError> => {
              if (part.type === 'error') {
                return Stream.fail(mapV2Error(part.error));
              }
              return Stream.fromIterable(partToEvents(part));
            }),
          ),
        ),
      ),
    );

  const generateFn = (request: V1LLMRequest): Effect.Effect<ReadonlyArray<LLMEvent>, V1LLMError> =>
    Effect.mapError(client.generate(toV2Request(request)), mapV2Error).pipe(
      Effect.map((resp): LLMEvent[] => {
        const events: LLMEvent[] = [];
        if (resp.content) {
          events.push({ _tag: 'TextDelta', text: resp.content });
        }
        for (const tc of resp.toolCalls) {
          events.push({
            _tag: 'ToolCall',
            id: tc.id,
            name: tc.name,
            arguments: tc.args as Record<string, unknown>,
          });
        }
        if (resp.usage) {
          events.push({
            _tag: 'Usage',
            inputTokens: resp.usage.promptTokens,
            outputTokens: resp.usage.completionTokens,
          });
        }
        events.push({ _tag: 'Done', stopReason: resp.finishReason });
        return events;
      }),
    );

  return makeProviderDescription({
    id: opts.id,
    apiVersion: opts.apiVersion ?? DEFAULT_API_VERSION,
    toolResultRole: opts.toolResultRole ?? OPENAI_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools:
      opts.nativeTools ?? ((registry?: unknown) => (Array.isArray(registry) ? registry : [])),
    formatToolResult: opts.formatToolResult,
    formatAssistantMessage: opts.formatAssistantMessage,
  });
}

// ============================================================================
// makeV2ProviderLayer — 由 ProviderConfig 构造 V2 路径的 LLMProvider Layer
// ============================================================================
//
// 高层入口：从 ProviderConfig 构造 V2 Route + LLMClient + 适配为 V1 service。
// 内部根据 config.type 推断 V1 元数据（id / formatToolResult /
// formatAssistantMessage / nativeTools），确保与 V1 实现行为等价
// （仅 stream/generate 走 V2 Route 路径）。
//
// 返回 Layer<LLMProvider>：无错误通道（ProtocolError 经 Effect.orDie 转为
// defect，仅在 ProtocolType 未知时发生；此处所有 protocol type 均已实现）。
//
// 调用方应在 configToRoute 返回 null 且 config.type !== "mock" 时回退到 V1 路径。
// 正常情况下所有剩余 provider 均已支持 V2，不会回退。

export function makeV2ProviderLayer(config: ProviderConfig): Layer.Layer<LLMProvider> {
  // ── mock 特殊处理：不走 Route，直接用 makeMockClient ──
  if (config.type === 'mock') {
    const client = makeMockClientFromConfig({ baseUrl: config.baseUrl });
    const opts = metadataForConfig(config);
    if (opts === null) {
      return Layer.effect(
        LLMProvider,
        Effect.die(
          new ProtocolError({
            message: `V2 mock path metadata unavailable for type: ${config.type}`,
            protocol: 'openai-compatible-chat',
          }),
        ),
      );
    }
    return Layer.effect(
      LLMProvider,
      Effect.sync(() => adaptLLMClientToProvider(client, opts)),
    );
  }

  const routeEff = configToRoute(config);
  if (routeEff === null) {
    // 不支持的类型（bedrock/vertex 已删除，不应到达）：返回 defect Layer
    return Layer.effect(
      LLMProvider,
      Effect.die(
        new ProtocolError({
          message: `V2 path does not support provider type: ${config.type}`,
          protocol: 'openai-compatible-chat',
        }),
      ),
    );
  }

  const opts = metadataForConfig(config);
  if (opts === null) {
    return Layer.effect(
      LLMProvider,
      Effect.die(
        new ProtocolError({
          message: `V2 metadata unavailable for provider type: ${config.type}`,
          protocol: 'openai-compatible-chat',
        }),
      ),
    );
  }

  return Layer.effect(
    LLMProvider,
    Effect.gen(function* () {
      // makeRoute 仅在 ProtocolType 未知时失败，此处所有 protocol 均已实现；
      // Effect.orDie 把 ProtocolError 转为 defect，使 Layer 错误通道为 never
      const route = yield* routeEff.pipe(Effect.orDie);
      const client = makeLLMClient(route);
      return adaptLLMClientToProvider(client, opts);
    }),
  );
}

// ============================================================================
// makeMockLive / makeMockLiveFromConfig — V2 Mock Provider Layer（替代 V1 mock.ts）
// ============================================================================
//
// Task P2-4：V1 mock.ts 已删除，此处提供等价的 V2 路径 Mock Provider Layer。
// 内部用 makeMockClient（V2 LLMClient）+ adaptLLMClientToProvider 适配为
// V1 LLMProviderService，行为与 V1 makeMockLive 完全一致。
//
// 供测试代码使用（如 core/src/provider/__tests__/side-query.test.ts）。

export function makeMockLive(
  response: MockResponse = DEFAULT_MOCK_RESPONSE,
): Layer.Layer<LLMProvider> {
  const client = makeMockClient(response);
  const opts: AdapterOptions = { id: 'mock', ...METADATA_BY_FAMILY.openai };
  return Layer.effect(
    LLMProvider,
    Effect.sync(() => adaptLLMClientToProvider(client, opts)),
  );
}

export function makeMockLiveFromConfig(opts: {
  readonly baseUrl?: string;
}): Layer.Layer<LLMProvider> {
  return makeV2ProviderLayer({ type: 'mock', apiKey: '', baseUrl: opts.baseUrl });
}

// ============================================================================
// Re-export — 保持公共 API 与原 v2-adapter.ts 完全一致
// ============================================================================

export { configToRoute, isV2Supported } from './routes';
export { mapV2Error, toV2Request, partToEvents } from './converters';
export {
  metadataForConfig,
  METADATA_BY_FAMILY,
  type FamilyMetadata,
  type AdapterOptions,
} from './metadata';
