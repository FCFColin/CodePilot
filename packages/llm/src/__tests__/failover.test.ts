import { describe, expect, it } from 'bun:test';
import { Effect, Stream } from 'effect';
import { makeFailoverProvider, type FailoverProviderService } from '../failover';
import { FailoverError, type LLMEvent, type LLMRequest, ProviderError } from '../types';
import { makeProviderDescription, type LLMProviderService } from '../provider';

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

function okProvider(id: string, text: string): LLMProviderService {
  return makeProviderDescription({
    id,
    stream: () =>
      Stream.fromIterable<LLMEvent>([
        { _tag: 'TextDelta', text },
        { _tag: 'Done', stopReason: 'stop' },
      ]),
    generate: () =>
      Effect.succeed([
        { _tag: 'TextDelta', text },
        { _tag: 'Done', stopReason: 'stop' },
      ] as ReadonlyArray<LLMEvent>),
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  });
}

function failProvider(id: string): LLMProviderService {
  return makeProviderDescription({
    id,
    stream: () => Stream.fail(new ProviderError({ message: `${id} down` })),
    generate: () => Effect.fail(new ProviderError({ message: `${id} down` })),
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  });
}

describe('makeFailoverProvider 构造', () => {
  it('空 provider 列表返回 FailoverError', async () => {
    // makeFailoverProvider 返回 Effect.fail（类型断言），运行时应失败
    const program = makeFailoverProvider([]);
    await expect(Effect.runPromise(program as never)).rejects.toThrow();
  });
});

describe('FailoverProvider generate', () => {
  it('第一个 provider 成功时直接返回', async () => {
    const fo = await Effect.runPromise(makeFailoverProvider([okProvider('a', 'hello')]));
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect(result.length).toBe(2);
    expect((result[0] as { text: string }).text).toBe('hello');
  });

  it('第一个失败时切换到第二个', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), okProvider('b', 'from-b')]),
    );
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('from-b');
  });

  it('全部失败时抛 FailoverError', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), failProvider('b')]),
    );
    await expect(Effect.runPromise(fo.generate(makeRequest()))).rejects.toThrow();
  });
});

describe('FailoverProvider stream', () => {
  it('第一个成功时返回其流', async () => {
    const fo = await Effect.runPromise(makeFailoverProvider([okProvider('a', 's1')]));
    const events = await Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())));
    const arr = Array.from(events);
    expect((arr[0] as { text: string }).text).toBe('s1');
  });

  it('第一个流失败时切换到第二个', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), okProvider('b', 's2')]),
    );
    const events = await Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())));
    const arr = Array.from(events);
    expect((arr[0] as { text: string }).text).toBe('s2');
  });

  it('已提交事件后不再切换（透传错误）', async () => {
    // 第一个 provider 发一个事件后失败：应透传错误而非切换
    const flaky: LLMProviderService = makeProviderDescription({
      id: 'flaky',
      stream: () =>
        Stream.fromIterable<LLMEvent>([{ _tag: 'TextDelta', text: 'partial' }]).pipe(
          Stream.concat(Stream.fail(new ProviderError({ message: 'mid-stream fail' }))),
        ),
      generate: () => Effect.fail(new ProviderError({ message: 'x' })),
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });
    const backup = okProvider('b', 'backup');
    const fo = await Effect.runPromise(makeFailoverProvider([flaky, backup]));
    // 流应失败（已提交后不切换）
    await expect(Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())))).rejects.toThrow();
  });
});
