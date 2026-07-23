// packages/llm/src/__tests__/providers.test.ts
// 测试 Provider：V2 Route 路径 + OPENAI_COMPAT_PRESETS 预设表
//
// Task P2-4：V1 provider 实现已删除（anthropic/google-ai/ollama/mock），
// 所有 provider 通过 createProviderFromConfig → makeV2ProviderLayer 走 V2 Route 路径。
// 此测试覆盖：
// - OPENAI_COMPAT_PRESETS 预设表完整性
// - createProviderFromConfig 路由（各 provider type 返回有效 Layer + 正确 service id）
// - V2 adapter 元数据（formatToolResult / formatAssistantMessage / toolResultRole）

import { describe, expect, it } from 'bun:test';
import { Effect } from 'effect';
import { OPENAI_COMPAT_PRESETS } from '../openai-compat';
import { createProviderFromConfig, type ProviderConfig, type ProviderType } from '../index';
import { LLMProvider } from '../provider';

// ============================================================================
// OPENAI_COMPAT_PRESETS 预设表测试
// ============================================================================

describe('OPENAI_COMPAT_PRESETS', () => {
  it('应含 10 个 OpenAI 兼容预设', () => {
    const keys = Object.keys(OPENAI_COMPAT_PRESETS).sort();
    expect(keys).toEqual([
      'azure',
      'deepseek',
      'grok',
      'groq',
      'lmstudio',
      'mistral',
      'openai',
      'openrouter',
      'sensenova',
      'together',
    ]);
  });

  for (const key of Object.keys(OPENAI_COMPAT_PRESETS)) {
    it(`preset "${key}" 应有 baseUrl 与 id`, () => {
      const preset = OPENAI_COMPAT_PRESETS[key];
      expect(typeof preset.baseUrl).toBe('string');
      expect(preset.baseUrl.length).toBeGreaterThan(0);
      expect(preset.id).toBe(key);
    });
  }
});

// ============================================================================
// createProviderFromConfig — V2 路由测试
// ============================================================================

describe('createProviderFromConfig', () => {
  const allTypes: ProviderType[] = [
    'anthropic',
    'openai-compat',
    'google-ai',
    'grok',
    'openrouter',
    'openai',
    'groq',
    'deepseek',
    'mistral',
    'together',
    'lmstudio',
    'azure',
    'ollama',
    'mock',
  ];

  for (const type of allTypes) {
    it(`type="${type}" 应返回有效 Layer`, () => {
      const config: ProviderConfig = {
        type,
        apiKey: 'test-key',
      };
      const layer = createProviderFromConfig(config);
      expect(layer).toBeDefined();
    });
  }

  it('grok layer 应提供 id="grok" 的 service', () => {
    const layer = createProviderFromConfig({
      type: 'grok',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.id).toBe('grok');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('openrouter layer 应提供 id="openrouter" 的 service', () => {
    const layer = createProviderFromConfig({
      type: 'openrouter',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.id).toBe('openrouter');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('google-ai layer 应提供 id="google-ai" 的 service', () => {
    const layer = createProviderFromConfig({
      type: 'google-ai',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.id).toBe('google-ai');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('anthropic layer 应提供 id="anthropic" 的 service', () => {
    const layer = createProviderFromConfig({
      type: 'anthropic',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.id).toBe('anthropic');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('mock layer 应提供 id="mock" 的 service', () => {
    const layer = createProviderFromConfig({
      type: 'mock',
      apiKey: '',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.id).toBe('mock');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });
});

// ============================================================================
// V2 adapter 元数据测试 — 验证 formatToolResult / formatAssistantMessage
// ============================================================================

describe('V2 adapter 元数据', () => {
  it('anthropic layer 的 formatToolResult 应生成 tool_result 格式', () => {
    const layer = createProviderFromConfig({
      type: 'anthropic',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.toolResultRole).toBe('user');
      const result = svc.formatToolResult('user', 'tool-123', 'result text') as {
        role: string;
        content: Array<{ type: string; tool_use_id: string; content: string }>;
      };
      expect(result.role).toBe('user');
      expect(result.content[0].type).toBe('tool_result');
      expect(result.content[0].tool_use_id).toBe('tool-123');
      expect(result.content[0].content).toBe('result text');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('anthropic layer 的 formatAssistantMessage 应生成 text + tool_use blocks', () => {
    const layer = createProviderFromConfig({
      type: 'anthropic',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      const result = svc.formatAssistantMessage('Hello', [
        { id: 'tc-1', name: 'read_file', arguments: { path: '/tmp/test' } },
      ]) as { role: string; content: Array<Record<string, unknown>> };
      expect(result.role).toBe('assistant');
      expect(result.content).toHaveLength(2);
      expect(result.content[0]).toEqual({ type: 'text', text: 'Hello' });
      expect(result.content[1]).toEqual({
        type: 'tool_use',
        id: 'tc-1',
        name: 'read_file',
        input: { path: '/tmp/test' },
      });
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('grok layer 的 formatToolResult 应生成 OpenAI tool 消息格式', () => {
    const layer = createProviderFromConfig({
      type: 'grok',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.toolResultRole).toBe('tool');
      const result = svc.formatToolResult('tool', 'tc-1', 'result');
      expect(result).toEqual({
        role: 'tool',
        tool_call_id: 'tc-1',
        content: 'result',
      });
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('grok layer 的 formatAssistantMessage 有工具调用时应包含 tool_calls', () => {
    const layer = createProviderFromConfig({
      type: 'grok',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      const result = svc.formatAssistantMessage('Thinking', [
        { id: 'tc-1', name: 'read_file', arguments: { path: '/tmp/test' } },
      ]) as {
        role: string;
        tool_calls: Array<{
          id: string;
          type: string;
          function: { name: string; arguments: string };
        }>;
      };
      expect(result.role).toBe('assistant');
      expect(result.tool_calls).toHaveLength(1);
      expect(result.tool_calls[0].function.name).toBe('read_file');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('google-ai layer 的 formatToolResult 应生成 functionResponse 格式', () => {
    const layer = createProviderFromConfig({
      type: 'google-ai',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.toolResultRole).toBe('user');
      const result = svc.formatToolResult('user', 'search_tool', 'result text') as {
        role: string;
        parts: Array<{ functionResponse: { name: string; response: { content: string } } }>;
      };
      expect(result.role).toBe('function');
      expect(result.parts[0].functionResponse.name).toBe('search_tool');
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('google-ai layer 的 formatAssistantMessage 应生成 model + parts 格式', () => {
    const layer = createProviderFromConfig({
      type: 'google-ai',
      apiKey: 'test-key',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      const result = svc.formatAssistantMessage('Hello', [
        { id: 'tc-1', name: 'search', arguments: { q: 'test' } },
      ]) as { role: string; parts: Array<Record<string, unknown>> };
      expect(result.role).toBe('model');
      expect(result.parts).toHaveLength(2);
      expect(result.parts[0]).toEqual({ text: 'Hello' });
      expect(result.parts[1]).toEqual({
        functionCall: { name: 'search', args: { q: 'test' } },
      });
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });

  it('mock layer 的 formatToolResult 应生成 OpenAI tool 消息格式', () => {
    const layer = createProviderFromConfig({
      type: 'mock',
      apiKey: '',
    });
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      expect(svc.toolResultRole).toBe('tool');
      const result = svc.formatToolResult('tool', 'tc-1', 'result');
      expect(result).toEqual({
        role: 'tool',
        tool_call_id: 'tc-1',
        content: 'result',
      });
    }).pipe(Effect.provide(layer), Effect.runPromise);
  });
});
