import { Context, Schema, Effect, Either, Layer, Ref } from 'effect';
import { ConfigManager } from '../config/service';
import { getSecretValue, type Config } from '../config/schema';
import {
  LLMProvider,
  createProviderFromConfig,
  type LLMProviderService,
  type LLMRequest,
  type LLMEvent,
  type ProviderConfig,
} from '@codepilot/llm';
import type { ProviderConfig as RuntimeProviderConfig, ProviderType } from './types';

// ============================================================================
// ProviderUnavailableError
// ============================================================================

export class ProviderUnavailableError extends Schema.TaggedError<ProviderUnavailableError>()(
  'ProviderUnavailableError',
  {
    providerName: Schema.String,
    reason: Schema.String,
  },
) {}

// ============================================================================
// ProviderState
// ============================================================================

export interface ProviderState {
  readonly provider: string;
  readonly model: string;
}

// ============================================================================
// LLMProviderRegistry — LLM Provider 实例注册表 + 模型管理
// ============================================================================

export class LLMProviderRegistry extends Context.Tag('LLMProviderRegistry')<
  LLMProviderRegistry,
  {
    /** 按 provider name 获取 LLMProviderService 实例 */
    readonly get: (
      providerName: string,
    ) => Effect.Effect<LLMProviderService, ProviderUnavailableError>;
    /** 注册 LLMProviderService 实例 */
    readonly register: (providerName: string, service: LLMProviderService) => Effect.Effect<void>;
    /** 列出已注册的 provider name */
    readonly list: () => Effect.Effect<ReadonlyArray<string>>;
    /** 当前激活的 provider 实例 */
    readonly getActive: () => Effect.Effect<LLMProviderService, ProviderUnavailableError>;
    /** 设置激活的 provider */
    readonly setActive: (providerName: string) => Effect.Effect<void, ProviderUnavailableError>;
    /** 获取当前激活的 provider name */
    readonly getActiveName: () => Effect.Effect<string>;
    /** 获取当前模型 */
    readonly getModel: () => Effect.Effect<string>;
    /** 设置当前模型 */
    readonly setModel: (model: string) => Effect.Effect<void>;
    /** 获取 { provider, model } 状态 */
    readonly getState: () => Effect.Effect<ProviderState>;
    /** 从 ConfigManager 重新加载 provider 配置（sidecar 启动后调用） */
    readonly reloadFromConfig: () => Effect.Effect<void>;
  }
>() {}

// ============================================================================
// Map-based Registry 工厂（消除 Live 与 Fallback 之间的重复）
// ============================================================================

function makeMapBasedProviderRegistry(errorLabel: string): Effect.Effect<
  {
    readonly registry: LLMProviderRegistry['Type'];
    readonly ref: Ref.Ref<Map<string, LLMProviderService>>;
    readonly activeRef: Ref.Ref<string>;
    readonly modelRef: Ref.Ref<string>;
  },
  never
> {
  return Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, LLMProviderService>>(new Map());
    const activeRef = yield* Ref.make<string>('');
    const modelRef = yield* Ref.make<string>('');

    const registry = LLMProviderRegistry.of({
      get: (providerName) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref);
          const svc = map.get(providerName);
          if (!svc) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({
                providerName,
                reason: `Provider '${providerName}' 未注册（${errorLabel}）`,
              }),
            );
          }
          return svc;
        }),
      register: (providerName, service) =>
        Ref.update(ref, (map) => {
          const next = new Map(map);
          next.set(providerName, service);
          return next;
        }).pipe(Effect.zipRight(Ref.update(activeRef, (current) => current || providerName))),
      list: () => Ref.get(ref).pipe(Effect.map((map) => Array.from(map.keys()))),
      getActive: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref);
          let active = yield* Ref.get(activeRef);
          if (!active && map.size > 0) {
            active = Array.from(map.keys())[0]!;
            yield* Ref.set(activeRef, active);
          }
          if (!active) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({
                providerName: '',
                reason: `无激活 provider（${errorLabel}）`,
              }),
            );
          }
          const svc = map.get(active);
          if (!svc) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({
                providerName: active,
                reason: `激活 provider '${active}' 未注册（${errorLabel}）`,
              }),
            );
          }
          return svc;
        }),
      setActive: (providerName) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref);
          if (!map.has(providerName)) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({
                providerName,
                reason: `Provider '${providerName}' 未注册`,
              }),
            );
          }
          yield* Ref.set(activeRef, providerName);
        }),
      getActiveName: () => Ref.get(activeRef),
      getModel: () => Ref.get(modelRef),
      setModel: (model) => Ref.set(modelRef, model),
      getState: () =>
        Effect.gen(function* () {
          const provider = yield* Ref.get(activeRef);
          const model = yield* Ref.get(modelRef);
          return { provider, model };
        }),
      reloadFromConfig: () => Effect.void,
    });
    return { registry, ref, activeRef, modelRef };
  });
}

// ============================================================================
// LLMProviderRegistryFallbackLive — 测试/兜底用
// ============================================================================

export const LLMProviderRegistryFallbackLive = Layer.effect(
  LLMProviderRegistry,
  makeMapBasedProviderRegistry('FallbackLive').pipe(Effect.map(({ registry }) => registry)),
);

// ============================================================================
// LLMProviderRegistryLive — 生产实现
// ============================================================================

const DEFAULT_PROVIDER = 'anthropic';
const DEFAULT_MODEL = 'claude-3-5-sonnet-20241022';

function toReasoningEffort(value: string): 'low' | 'medium' | 'high' {
  if (value === 'low' || value === 'medium' || value === 'high') return value;
  return 'high';
}

/** 从 Config 加载 providers 到 registry refs（LLMProviderRegistryLive 共享逻辑） */
const loadProvidersFromConfig = (
  cfg: Config,
  ref: Ref.Ref<Map<string, LLMProviderService>>,
  activeRef: Ref.Ref<string>,
  modelRef: Ref.Ref<string>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const [name, pcfg] of Object.entries(cfg.providers)) {
      const providerConfig: RuntimeProviderConfig = {
        type: pcfg.type as ProviderType,
        apiKey: getSecretValue(pcfg.api_key),
        baseUrl: pcfg.base_url,
        model: pcfg.model,
        maxTokens: pcfg.max_tokens,
        temperature: pcfg.temperature,
        topP: pcfg.top_p,
        stream: pcfg.stream,
        thinking: {
          enabled: pcfg.thinking.enabled,
          reasoningEffort: toReasoningEffort(pcfg.thinking.reasoning_effort),
        },
        connectTimeoutMs: Math.round(pcfg.connect_timeout * 1000),
        requestTimeoutMs: Math.round(pcfg.request_timeout * 1000),
      };
      const layer = createProviderFromConfig(providerConfig as ProviderConfig);
      const svcResult = yield* Effect.gen(function* () {
        return yield* LLMProvider;
      }).pipe(Effect.provide(layer), Effect.either);
      if (Either.isRight(svcResult)) {
        yield* Ref.update(ref, (map) => {
          const next = new Map(map);
          next.set(name, svcResult.right);
          return next;
        });
      }
    }
    if (cfg.provider && cfg.provider in cfg.providers) {
      yield* Ref.set(activeRef, cfg.provider);
    }
    const activeProvider = cfg.providers[cfg.provider];
    if (activeProvider?.model) {
      yield* Ref.set(modelRef, activeProvider.model);
    }
  });

export const LLMProviderRegistryLive = Layer.effect(
  LLMProviderRegistry,
  Effect.gen(function* () {
    const config = yield* ConfigManager;
    const { registry, ref, activeRef, modelRef } =
      yield* makeMapBasedProviderRegistry('LLMProviderRegistryLive');

    const cfgResult = yield* config.getCurrent().pipe(Effect.either);
    if (Either.isRight(cfgResult)) {
      yield* loadProvidersFromConfig(cfgResult.right, ref, activeRef, modelRef);
    }

    const registryWithReload = LLMProviderRegistry.of({
      ...registry,
      reloadFromConfig: () =>
        Effect.gen(function* () {
          yield* Ref.set(ref, new Map());
          yield* Ref.set(activeRef, '');
          yield* Ref.set(modelRef, '');
          const cfgResult = yield* config.getCurrent().pipe(Effect.either);
          if (Either.isRight(cfgResult)) {
            yield* loadProvidersFromConfig(cfgResult.right, ref, activeRef, modelRef);
          }
        }),
    });

    return registryWithReload;
  }),
);

// ============================================================================
// listProviderIds — 静态 Provider 类型列表
// ============================================================================

export function listProviderIds(): ReadonlyArray<ProviderType> {
  return [
    'anthropic',
    'openai-compat',
    'openai',
    'groq',
    'deepseek',
    'mistral',
    'together',
    'lmstudio',
    'azure',
    'ollama',
    'google-ai',
    'google',
    'grok',
    'openrouter',
    'mock',
  ];
}
