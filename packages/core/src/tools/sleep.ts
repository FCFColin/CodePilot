import { Effect, Schema } from 'effect';
import { Tool, type ToolV2, textResult } from '../tool-framework';
import { SleepInput } from '../schema';

/**
 * sleep tool — 阻塞当前 fiber 指定毫秒（上限 60s）。
 *
 * 用于轮询间隔、限速退避、等待异步副作用。仅阻塞工具执行 fiber，其他 fiber 继续。
 */
export const SleepToolV2: ToolV2<typeof SleepInput.Type, unknown> = Tool.make({
  name: 'sleep',
  description:
    'Sleep (block) for the given number of milliseconds, up to 60000. Use for polling intervals, rate-limit backoff, or waiting on asynchronous side effects. Blocks the tool execution fiber only — other fibers continue.',
  input: SleepInput,
  output: Schema.Unknown,
  execute: (input) =>
    Effect.gen(function* () {
      yield* Effect.sleep(`${input.ms} millis`);
      return textResult(`Slept for ${input.ms}ms.`, { metadata: { ms: input.ms } });
    }),
});
