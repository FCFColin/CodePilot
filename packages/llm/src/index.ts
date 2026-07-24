// @codepilot/llm — 包入口
// 统一 Provider 系统：所有 Provider 均返回 Layer<LLMProvider>，无工厂函数双系统

export * from './types';
export * from './provider';
export * from './sse';
export { isTransientError, retryEffect, type RetryOptions } from './retry';
export { convertToolsToOpenAI } from './route/utils/tool-schema';
export * from './thinking';

// ── Provider 预设配置表（Task P2-4：V1 provider 实现已删除，仅保留预设数据）──

export {
  OPENAI_COMPAT_PRESETS,
  AZURE_API_VERSION,
  type OpenAICompatPreset,
  getPreset,
} from './openai-compat';

// ── Mock Provider 工具（Task P2-4：从 client/mock 导出，替代 V1 mock.ts）──
// makeMockLive / makeMockLiveFromConfig 在下方 v2-adapter 导出块中。
// MockResponse / DEFAULT_MOCK_RESPONSE / resolveMockResponse 等类型与工具从 client/mock 导出。
export {
  makeMockClient,
  makeMockClientFromConfig,
  DEFAULT_MOCK_RESPONSE,
  resolveMockResponse,
  parseMockBaseUrl,
  readMockEnv,
  type MockResponse,
} from './client/mock';

// ── V2 → V1 适配层（Task 4.6 批次 3 / P4 阶段 2 / P2-1c 扩展 / P2-4 完成）──
// 将 V2 LLMClient（Route 四轴）适配为 V1 LLMProviderService，使 V2 路径可被
// createProviderFromConfig 透明使用。Task P2-4 后所有 provider 均走 V2 路径，
// V1 provider 实现已全部删除。
export {
  configToRoute,
  mapV2Error,
  adaptLLMClientToProvider,
  makeV2ProviderLayer,
  isV2Supported,
  makeMockLive,
  makeMockLiveFromConfig,
  metadataForConfig,
  type AdapterOptions,
} from './v2-adapter';

// ── 统一 Provider 工厂 ──

import { Layer } from 'effect';
import { LLMProvider } from './provider';
import { makeV2ProviderLayer, isV2Supported } from './v2-adapter';
import type { ProviderConfig } from './types';

/**
 * 根据配置创建对应的 LLMProvider Layer。
 *
 * 统一入口：所有 Provider 类型走此函数，返回 Layer<LLMProvider>。
 * CLI 和 Desktop 共用此路径，消除双系统并存。
 *
 * ── Task P2-2 / P2-4 改造说明 ──
 * 所有 provider 均走 V2 Route LLMClient 路径（makeV2ProviderLayer），
 * 无混合模式。V1 provider 实现已全部删除（anthropic / openai-compat /
 * google-ai / ollama / mock），仅保留预设配置表（openai-compat.ts）。
 *
 * V2 路径内部根据 ProviderType 构造对应的 Route（protocol + endpoint +
 * auth + framing + streamFormat），再用 makeLLMClient 执行实际调用，
 * 最后通过 adaptLLMClientToProvider 适配为 V1 LLMProviderService 接口。
 *
 * 详见 v2-adapter.ts 的 configToRoute 与 metadataForConfig.
 */
export function createProviderFromConfig(config: ProviderConfig): Layer.Layer<LLMProvider> {
  if (!isV2Supported(config.type)) {
    throw new Error(`Unsupported provider type: ${config.type}`);
  }
  return makeV2ProviderLayer(config);
}

// ── Route 四轴（Task 9）──
// Protocol + Endpoint + Auth + Framing 的协议中性抽象。
// Task 10 实现 LLM Client 时消费 Route，Task 11 改造 createProviderFromConfig 时桥接。
export * from './route';

// ── Cache utils（Task P1-5 / P1-19）──
// 显式具名导出，避免 protocols/utils 桶内其他模块与 ./types 同名冲突
// （如 Message / ToolDefinition 等）。仅暴露 cache 相关公共 API。
export {
  computeCacheKey,
  computeCacheKeyFromSafeParams,
  extractCacheSafeParams,
  applyCacheSafeParams,
  newBreakpoints,
  ttlBucket,
  type CacheSafeParams,
  type Breakpoints,
} from './route/utils/cache';

// ── LLM Client（Task 10）──
// LLM Service + LLMClient + generateObject，基于 Route 执行实际调用。
//
// 注意命名冲突处理：
// - client/types.ts 的 LLMRequest 与 types.ts 的 LLMRequest（Schema.Struct）同名
// - client/service.ts 的 LLMError（class）与 types.ts 的 LLMError（Union）同名
// 用显式命名导出避免 TS2308 歧义错误：LLMError / LLMRequest 仅从 ./types 导出
// （保持向后兼容），client 内部的 class/interface 通过相对导入引用。
// Task 11 改造时统一两套类型定义。
export {
  LLM,
  RouteConfig,
  LLMLive,
  buildRequest,
  makeLLMClient,
  generateObjectImpl,
  runGenerateObject,
  GenerateObjectError,
  GENERATE_OBJECT_TOOL_NAME,
} from './client';
export type {
  LLMClient,
  LLMMessage,
  LLMContentPart,
  LLMTool,
  LLMToolCall,
  LLMResponse,
  LLMStreamPart,
  LLMRequestInput,
  GenerateObjectOptions,
  GenerateObjectDeps,
  GenerateObjectResponse,
  TokenUsage,
} from './client';

// ── Failover 轻量版（Task 5）──
// retry-http: HTTP 状态码层重试 + 指数退避 + retry-after 解析
// provider-error: context overflow 检测（24 个正则模式）
export {
  RETRYABLE_STATUS,
  DEFAULT_RETRY_CONFIG,
  HttpRetryExhausted,
  retryHttp,
  isRetryableStatus,
  parseRetryAfter,
  computeBackoffDelay,
  type RetryHttpConfig,
  type HttpErrorShape,
} from './retry-http';

export {
  CONTEXT_OVERFLOW_PATTERNS,
  isContextOverflow,
  isContextOverflowFailure,
  type ProviderError,
} from './provider-error';
