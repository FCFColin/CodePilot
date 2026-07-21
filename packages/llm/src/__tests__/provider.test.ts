import { describe, expect, it } from 'bun:test';
import { Effect, Stream } from 'effect';
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  OPENAI_TOOL_RESULT_ROLE,
  collectStream,
  makeProviderDescription,
  type LLMProviderService,
} from '../provider';
import { ProviderError, type LLMEvent, type LLMRequest } from '../types';

/** 构造一个最小 LLMRequest。 */
function makeRequest(): LLMRequest {
  return {
    model: { provider: 'test', model: 'm1' },
    messages: [{ role: 'user', content: 'hi' }],
    systemPrompt: '',
    tools: [],
    stream: true,
    maxTokens: 8,
    temperature: 0.7,
  } as unknown as LLMRequest;
}

/** 构造一个返回固定事件流的 stub provider。 */
function stubProvider(id: string, events: ReadonlyArray<LLMEvent>): LLMProviderService {
  return makeProviderDescription({
    id,
    stream: () => Stream.fromIterable(events),
    generate: collectStream(() => Stream.fromIterable(events)),
    formatToolResult: (role, id2, content) => ({ role, tool_call_id: id2, content }),
    formatAssistantMessage: (text) => ({ role: 'assistant', content: text }),
  });
}

describe('provider.makeProviderDescription', () => {
  it('填充默认 apiVersion 与 toolResultRole', () => {
    const p = stubProvider('x', []);
    expect(p.apiVersion).toBe('v1');
    expect(p.toolResultRole).toBe(OPENAI_TOOL_RESULT_ROLE);
  });

  it('nativeTools 默认返回空数组', () => {
    const p = stubProvider('x', []);
    expect(p.nativeTools()).toEqual([]);
  });

  it('formatToolResult 透传参数', () => {
    const p = stubProvider('x', []);
    expect(p.formatToolResult('tool', 'tc1', 'ok')).toEqual({
      role: 'tool',
      tool_call_id: 'tc1',
      content: 'ok',
    });
  });
});

describe('provider.collectStream', () => {
  it('把 Stream 收集为数组', async () => {
    const events: LLMEvent[] = [
      { _tag: 'TextDelta', text: 'a' },
      { _tag: 'TextDelta', text: 'b' },
      { _tag: 'Done', stopReason: 'stop' },
    ];
    const p = stubProvider('s', events);
    const result = await Effect.runPromise(p.generate(makeRequest()));
    expect(result.length).toBe(3);
    expect((result[0] as { text: string }).text).toBe('a');
  });
});

describe('provider 角色', () => {
  it('导出 OpenAI / Anthropic 角色常量', () => {
    expect(OPENAI_TOOL_RESULT_ROLE).toBe('tool');
    expect(ANTHROPIC_TOOL_RESULT_ROLE).toBe('user');
  });
});

describe('provider 错误传播', () => {
  it('stream 失败时抛 ProviderError', async () => {
    const p = makeProviderDescription({
      id: 'err',
      stream: () => Stream.fail(new ProviderError({ message: 'boom' })),
      generate: collectStream(() => Stream.fail(new ProviderError({ message: 'boom' }))),
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });
    await expect(Effect.runPromise(p.generate(makeRequest()))).rejects.toThrow();
  });
});
