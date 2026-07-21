/**
 * Provider 集成测试
 *
 * 验证:
 * - listProviderIds 完整性
 * - createProviderFromConfig (mock provider)
 * - isReasoningModel / supportsPromptCache / routeMessages 路由
 * - LLMProviderRegistry 状态管理 (setActive/getState/setModel/getModel)
 * - ProviderUnavailableError 路径 (Fallback registry 未注册时)
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { provider } from '../src';
const {
  listProviderIds,
  LLMProviderRegistry,
  LLMProviderRegistryFallbackLive,
  ProviderUnavailableError,
  isReasoningModel,
  supportsPromptCache,
  routeMessages,
  applyPromptCache,
  DEFAULT_PROVIDER_CONFIG,
} = provider;
import { createProviderFromConfig, LLMProvider, type LLMProviderService } from '@codepilot/llm';
import type { ProviderConfig, ProviderType } from '../src/provider/types';
import { ConfigManager } from '../src/config';

// ── Helpers ────────────────────────────────────────────────────────

function makeConfig(
  type: ProviderType,
  baseUrl = 'https://api.test.com',
  model = 'test-model',
): ProviderConfig {
  return {
    ...DEFAULT_PROVIDER_CONFIG,
    type,
    baseUrl,
    model,
  } as ProviderConfig;
}

// ── Tests ──────────────────────────────────────────────────────────

describe('Provider 集成测试', () => {
  describe('listProviderIds 完整性', () => {
    it('返回全部支持的 provider 类型', () => {
      const ids = listProviderIds();
      expect(ids.length).toBeGreaterThanOrEqual(15);
      expect(ids).toContain('openai');
      expect(ids).toContain('anthropic');
      expect(ids).toContain('mock');
    });
  });

  describe('createProviderFromConfig', () => {
    it('mock provider 可创建 Layer', async () => {
      const cfg = makeConfig('mock' as ProviderType);
      const layer = createProviderFromConfig(cfg);
      expect(layer).toBeDefined();
      const svc = await Effect.runPromise(
        Effect.gen(function* () {
          return yield* LLMProvider;
        }).pipe(Effect.provide(layer)),
      );
      expect(svc).toBeDefined();
      expect(typeof svc.generate).toBe('function');
    });
  });

  describe('模型能力路由', () => {
    it('isReasoningModel 识别 o1 系列', () => {
      expect(isReasoningModel('o1-preview')).toBe(true);
      expect(isReasoningModel('o3-mini')).toBe(true);
      expect(isReasoningModel('o4-mini')).toBe(true);
    });

    it('isReasoningModel 识别 deepseek-r1', () => {
      expect(isReasoningModel('deepseek-reasoner')).toBe(true);
      expect(isReasoningModel('deepseek-r1')).toBe(true);
    });

    it('isReasoningModel 识别 claude-sonnet-4', () => {
      expect(isReasoningModel('claude-sonnet-4')).toBe(true);
      expect(isReasoningModel('claude-3-7-sonnet')).toBe(true);
    });

    it('isReasoningModel 普通模型返回 false', () => {
      expect(isReasoningModel('gpt-4')).toBe(false);
      expect(isReasoningModel('gpt-3.5-turbo')).toBe(false);
    });

    it('supportsPromptCache anthropic 永远返回 true', () => {
      expect(supportsPromptCache('any-model', 'anthropic')).toBe(true);
    });

    it('supportsPromptCache gpt-4o 命中前缀', () => {
      expect(supportsPromptCache('gpt-4o', 'openai')).toBe(true);
      expect(supportsPromptCache('gpt-4-turbo', 'openai')).toBe(true);
    });

    it('supportsPromptCache 不支持时返回 false', () => {
      expect(supportsPromptCache('random-model', 'openai')).toBe(false);
    });

    it('routeMessages 返回 messages + extraParams', () => {
      const msgs = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi' },
      ];
      const result = routeMessages(msgs, 'openai', 'gpt-4o');
      expect(Array.isArray(result.messages)).toBe(true);
      expect(typeof result.extraParams).toBe('object');
    });

    it('applyPromptCache 不支持时返回原消息', () => {
      const msgs = [{ role: 'user', content: 'hello' }];
      const routed = applyPromptCache(msgs, 'openai', 'random-model');
      expect(routed).toBe(msgs);
    });

    it('applyPromptCache 支持 provider 时添加 cache_control', () => {
      const msgs = [{ role: 'user', content: 'hello' }];
      const routed = applyPromptCache(msgs, 'anthropic', 'claude-3-5-sonnet');
      expect(Array.isArray(routed)).toBe(true);
      expect(routed.length).toBe(1);
      const content = (routed[0] as Record<string, unknown>).content;
      expect(Array.isArray(content)).toBe(true);
    });
  });

  describe('LLMProviderRegistry Fallback', () => {
    it('FallbackLive 可创建 Layer', () => {
      expect(LLMProviderRegistryFallbackLive).toBeDefined();
    });

    it('未注册 provider 时 get 抛 ProviderUnavailableError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        return yield* reg.get('nonexistent');
      });
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, LLMProviderRegistryFallbackLive)),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left._tag).toBe('ProviderUnavailableError');
      }
    });

    it('list 返回空数组 (初始无注册)', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        return yield* reg.list();
      });
      const list = await Effect.runPromise(
        Effect.provide(program, LLMProviderRegistryFallbackLive),
      );
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBe(0);
    });

    it('getActive 无激活 provider 时抛 ProviderUnavailableError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        return yield* reg.getActive();
      });
      const result = await Effect.runPromise(
        Effect.either(Effect.provide(program, LLMProviderRegistryFallbackLive)),
      );
      expect(result._tag).toBe('Left');
    });
  });

  describe('LLMProviderRegistry 状态管理', () => {
    const mockSvc: LLMProviderService = {
      id: 'mock',
      apiVersion: 'v1',
      toolResultRole: 'tool',
      stream: () => Effect.never as any,
      generate: () => Effect.succeed([]),
      nativeTools: () => [],
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    };

    it('setActive/getActiveName 切换 provider', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        yield* reg.register('anthropic', mockSvc);
        yield* reg.setActive('anthropic');
        return yield* reg.getActiveName();
      });
      const name = await Effect.runPromise(
        Effect.provide(program, LLMProviderRegistryFallbackLive),
      );
      expect(name).toBe('anthropic');
    });

    it('setModel/getModel 切换模型', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        yield* reg.setModel('claude-3-7');
        return yield* reg.getModel();
      });
      const model = await Effect.runPromise(
        Effect.provide(program, LLMProviderRegistryFallbackLive),
      );
      expect(model).toBe('claude-3-7');
    });

    it('getState 返回 provider+model', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        yield* reg.register('openai', mockSvc);
        yield* reg.setActive('openai');
        yield* reg.setModel('gpt-4o');
        return yield* reg.getState();
      });
      const state = await Effect.runPromise(
        Effect.provide(program, LLMProviderRegistryFallbackLive),
      );
      expect(state.provider).toBe('openai');
      expect(state.model).toBe('gpt-4o');
    });

    it('setActive 未注册 provider 抛 ProviderUnavailableError', async () => {
      const program = Effect.gen(function* () {
        const reg = yield* LLMProviderRegistry;
        return yield* Effect.either(reg.setActive('nonexistent'));
      });
      const result = await Effect.runPromise(
        Effect.provide(program, LLMProviderRegistryFallbackLive),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left._tag).toBe('ProviderUnavailableError');
      }
    });
  });
});
