// packages/cli/src/__tests__/llm-adapter.test.ts
// 测试 LLMProviderService → SessionRunnerLLM 流式适配器（P2-3: adaptLLMProviderToRunner）
//
// Phase 1 (流式化): 测试 stream() 而非 chat()
// - stream() 返回 Effect<Stream<AgentEvent>>
// - 消费 Stream 获取 AgentEvent 列表进行断言
//
// P2-3: adaptLLMProvider → adaptLLMProviderToRunner
// - 返回类型从 Provider（AgentLoopError 错误通道）变为 SessionRunnerLLM（never 错误通道）
// - 行为等价：LLMEvent → AgentEvent 映射逻辑不变

import { describe, expect, it } from 'bun:test';
import { Effect, Stream } from 'effect';
import { adaptLLMProviderToRunner } from '@codepilot/core';
import type { LLMProviderService, LLMEvent, LLMRequest } from '@codepilot/llm';
import { agent } from '@codepilot/core';
type ToolCall = agent.ToolCall;

// ============================================================================
// Mock LLMProviderService
// ============================================================================

function makeMockLLMProvider(events: LLMEvent[]): LLMProviderService {
  return {
    id: 'test',
    apiVersion: 'v1',
    toolResultRole: 'user',
    stream: () => Stream.fromIterable(events),
    generate: (_req: LLMRequest) => Effect.succeed(events),
    nativeTools: () => [],
    formatToolResult: () => ({}),
    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => ({
      role: 'assistant',
      content: [
        { type: 'text', text },
        ...toolCalls.map((tc) => ({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        })),
      ],
    }),
  };
}

/** 消费 AgentEvent Stream，收集为数组。 */
function collectStream(stream: Stream.Stream<unknown>): Promise<unknown[]> {
  return Effect.runPromise(Stream.runCollect(stream).pipe(Effect.map((arr) => Array.from(arr))));
}

// ============================================================================
// Tests
// ============================================================================

describe('adaptLLMProviderToRunner', () => {
  const config = { model: 'claude-3-5-sonnet-20241022', provider: 'anthropic' };

  it('stream 应将 TextDelta 事件映射为 text_delta AgentEvent', async () => {
    const events: LLMEvent[] = [
      { _tag: 'TextDelta', text: 'Hello ' },
      { _tag: 'TextDelta', text: 'world' },
      { _tag: 'Usage', inputTokens: 10, outputTokens: 20 },
      { _tag: 'Done', stopReason: 'stop' },
    ];
    const provider = adaptLLMProviderToRunner(makeMockLLMProvider(events), config);

    const stream = await Effect.runPromise(
      provider.stream({
        messages: [{ role: 'user', content: 'hi' }],
        systemPrompt: '',
        tools: [],
      }),
    );

    const agentEvents = (await collectStream(stream as Stream.Stream<unknown>)) as any[];
    const textEvents = agentEvents.filter((e) => e.type === 'text_delta');
    expect(textEvents).toHaveLength(2);
    expect(textEvents[0].text).toBe('Hello ');
    expect(textEvents[1].text).toBe('world');
  });

  it('stream 应将 ThinkingDelta 事件映射为 thinking_delta AgentEvent', async () => {
    const events: LLMEvent[] = [
      { _tag: 'ThinkingDelta', text: 'Let me think...' },
      { _tag: 'TextDelta', text: 'Answer' },
      { _tag: 'Usage', inputTokens: 10, outputTokens: 20 },
      { _tag: 'Done', stopReason: 'stop' },
    ];
    const provider = adaptLLMProviderToRunner(makeMockLLMProvider(events), config);

    const stream = await Effect.runPromise(
      provider.stream({
        messages: [{ role: 'user', content: 'hi' }],
        systemPrompt: '',
        tools: [],
      }),
    );

    const agentEvents = (await collectStream(stream as Stream.Stream<unknown>)) as any[];
    const thinkingEvents = agentEvents.filter((e) => e.type === 'thinking_delta');
    expect(thinkingEvents).toHaveLength(1);
    expect(thinkingEvents[0].text).toBe('Let me think...');
  });

  it('stream 应将 ToolCall 事件映射为 tool_call AgentEvent', async () => {
    const events: LLMEvent[] = [
      { _tag: 'ToolCall', id: 'tc-1', name: 'read_file', arguments: { path: '/tmp/test' } },
      {
        _tag: 'ToolCall',
        id: 'tc-2',
        name: 'write_file',
        arguments: { path: '/tmp/out', content: 'hello' },
      },
      { _tag: 'Usage', inputTokens: 10, outputTokens: 20 },
      { _tag: 'Done', stopReason: 'tool_calls' },
    ];
    const provider = adaptLLMProviderToRunner(makeMockLLMProvider(events), config);

    const stream = await Effect.runPromise(
      provider.stream({
        messages: [{ role: 'user', content: 'do something' }],
        systemPrompt: '',
        tools: [],
      }),
    );

    const agentEvents = (await collectStream(stream as Stream.Stream<unknown>)) as any[];
    const toolCallEvents = agentEvents.filter((e) => e.type === 'tool_call');
    expect(toolCallEvents).toHaveLength(2);
    expect(toolCallEvents[0].name).toBe('read_file');
    expect(toolCallEvents[1].name).toBe('write_file');
  });

  it('stream 应将 Usage 事件映射为 usage AgentEvent', async () => {
    const events: LLMEvent[] = [
      { _tag: 'TextDelta', text: 'done' },
      { _tag: 'Usage', inputTokens: 100, outputTokens: 50 },
      { _tag: 'Done', stopReason: 'stop' },
    ];
    const provider = adaptLLMProviderToRunner(makeMockLLMProvider(events), config);

    const stream = await Effect.runPromise(
      provider.stream({
        messages: [{ role: 'user', content: 'hi' }],
        systemPrompt: '',
        tools: [],
      }),
    );

    const agentEvents = (await collectStream(stream as Stream.Stream<unknown>)) as any[];
    const usageEvents = agentEvents.filter((e) => e.type === 'usage');
    expect(usageEvents).toHaveLength(1);
    expect(usageEvents[0].inputTokens).toBe(100);
    expect(usageEvents[0].outputTokens).toBe(50);
  });

  it('formatAssistantMessage 应委托给 LLM provider 并返回 JSON 字符串', () => {
    const provider = adaptLLMProviderToRunner(makeMockLLMProvider([]), config);
    const result = provider.formatAssistantMessage('Hello', [
      { id: 'tc-1', name: 'read_file', arguments: { path: '/tmp' } },
    ]);

    expect(typeof result).toBe('string');
    const parsed = JSON.parse(result);
    expect(parsed.role).toBe('assistant');
    expect(parsed.content).toHaveLength(2);
    expect(parsed.content[0]).toEqual({ type: 'text', text: 'Hello' });
    expect(parsed.content[1]).toEqual({
      type: 'tool_use',
      id: 'tc-1',
      name: 'read_file',
      input: { path: '/tmp' },
    });
  });
});
