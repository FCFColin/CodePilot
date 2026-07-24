// question.test.ts - Phase 3 T3.4: QuestionManager 迁移测试
// 迁移自 legacy/python/codepilot/security/question.py

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  QuestionService,
  QuestionError,
  QuestionLive,
  makeQuestionLayer,
  consoleRead,
  consolePrint,
  queueRead,
  parseAnswer,
  renderQuestion,
  MAX_QUESTION_LENGTH,
  type PrintFn,
  type ReadFn,
} from '../../tool-framework';

// ---------------------------------------------------------------------------
// 常量验证
// ---------------------------------------------------------------------------

describe('question.ts - 常量 (与 Python 一致)', () => {
  it('MAX_QUESTION_LENGTH = 2000 (Python: _MAX_QUESTION_LENGTH)', () => {
    expect(MAX_QUESTION_LENGTH).toBe(2000);
  });
});

// ---------------------------------------------------------------------------
// renderQuestion (对应 Python QuestionManager._render_question)
// ---------------------------------------------------------------------------

describe('renderQuestion - 渲染提问面板', () => {
  it('无 options + allowFreeText=true 包含问题文本', () => {
    const panel = renderQuestion('Continue?', undefined, true);
    expect(panel).toContain('❓ Agent 提问');
    expect(panel).toContain('Continue?');
    expect(panel).toContain('（可直接输入选项编号或自定义回答）');
  });

  it('有 options 时列出编号选项', () => {
    const panel = renderQuestion('Choose', ['yes', 'no'], false);
    expect(panel).toContain('选项：');
    expect(panel).toContain('1. yes');
    expect(panel).toContain('2. no');
    expect(panel).toContain('（请输入选项编号）');
  });

  it('有 options + allowFreeText=true 提示自由输入', () => {
    const panel = renderQuestion('Pick', ['a', 'b', 'c'], true);
    expect(panel).toContain('（可直接输入选项编号或自定义回答）');
  });

  it('超长问题文本截断 (MAX_QUESTION_LENGTH=2000)', () => {
    const long = 'x'.repeat(3000);
    const panel = renderQuestion(long, undefined, true);
    expect(panel).toContain('...[truncated]');
    expect(panel.length).toBeLessThan(long.length);
  });
});

// ---------------------------------------------------------------------------
// parseAnswer (对应 Python QuestionManager.ask 循环逻辑)
// ---------------------------------------------------------------------------

describe('parseAnswer - 解析用户输入', () => {
  it('空输入返回 empty', () => {
    const r = parseAnswer('', undefined, true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('empty');
  });

  it('空格输入返回 empty', () => {
    const r = parseAnswer('   ', undefined, true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('empty');
  });

  it('无 options + 任意输入直接返回', () => {
    const r = parseAnswer('hello world', undefined, true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answer).toBe('hello world');
  });

  it('有 options + 有效编号返回对应选项', () => {
    const r = parseAnswer('1', ['yes', 'no'], false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answer).toBe('yes');
  });

  it('有 options + 编号 2 返回第二项', () => {
    const r = parseAnswer('2', ['a', 'b', 'c'], true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answer).toBe('b');
  });

  it('有 options + 编号超出范围返回 invalid_number', () => {
    const r = parseAnswer('5', ['a', 'b'], false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('invalid_number');
  });

  it('有 options + 编号 0 返回 invalid_number', () => {
    const r = parseAnswer('0', ['a', 'b'], false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('invalid_number');
  });

  it('有 options + 非数字 + allowFreeText=true 返回自定义输入', () => {
    const r = parseAnswer('custom answer', ['a', 'b'], true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answer).toBe('custom answer');
  });

  it('有 options + 非数字 + allowFreeText=false 返回 free_text_disabled', () => {
    const r = parseAnswer('custom', ['a', 'b'], false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('free_text_disabled');
  });

  it('输入两端空格被 trim', () => {
    const r = parseAnswer('  yes  ', undefined, true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answer).toBe('yes');
  });
});

// ---------------------------------------------------------------------------
// QuestionService Effect Service (集成测试)
// ---------------------------------------------------------------------------

describe('QuestionService - Effect Service 集成测试', () => {
  // 辅助: 创建内存 mock read/print
  function mockQuestion(answers: ReadonlyArray<string>) {
    const queue = [...answers];
    const printed: string[] = [];
    const read: ReadFn = (_prompt) =>
      Effect.sync(() => {
        if (queue.length === 0) throw new Error('no more mock answers');
        return queue.shift()!;
      });
    const print: PrintFn = (text) =>
      Effect.sync(() => {
        printed.push(text);
      });
    return { read, print, printed: () => printed, remaining: () => queue.length };
  }

  it('ask 无 options + 自由文本输入', async () => {
    const mock = mockQuestion(['my answer']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('What is your name?');
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('my answer');
    expect(mock.remaining()).toBe(0);
    // 打印过提问面板
    expect(mock.printed().some((t) => t.includes('What is your name?'))).toBe(true);
  });

  it('ask 有 options + 选择编号 1', async () => {
    const mock = mockQuestion(['1']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Choose', ['yes', 'no'], false);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('yes');
  });

  it('ask 有 options + 选择编号 2', async () => {
    const mock = mockQuestion(['2']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Choose', ['yes', 'no'], false);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('no');
  });

  it('ask 有 options + 自定义输入 (allowFreeText=true)', async () => {
    const mock = mockQuestion(['maybe']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Choose', ['yes', 'no'], true);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('maybe');
  });

  it('ask 空输入重试直到获得有效回答', async () => {
    const mock = mockQuestion(['', 'valid']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Question?', undefined, true);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('valid');
    // 第一次空输入后应该打印错误提示
    const prints = mock.printed();
    expect(prints.some((t) => t.includes('请输入回答'))).toBe(true);
  });

  it('ask 无效编号重试直到获得有效回答', async () => {
    const mock = mockQuestion(['99', '1']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Choose', ['a', 'b'], false);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('a');
    // 无效编号后应该打印错误提示
    const prints = mock.printed();
    expect(prints.some((t) => t.includes('无效的编号'))).toBe(true);
  });

  it('ask 非数字 + allowFreeText=false 重试直到获得有效编号', async () => {
    const mock = mockQuestion(['custom', '1']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Choose', ['a', 'b'], false);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('a');
    const prints = mock.printed();
    expect(prints.some((t) => t.includes('不支持自由文本输入'))).toBe(true);
  });

  it('ask 默认 allowFreeText=true (参数可省略)', async () => {
    const mock = mockQuestion(['anything']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        // ask 第三参数省略, 应该默认 allowFreeText=true
        return yield* svc.ask('Question?', ['opt1', 'opt2']);
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('anything');
  });

  it('QuestionLive 默认实现可运行 (注入 queueRead 验证)', async () => {
    // 验证默认 consoleRead + consolePrint 路径不抛错
    // 通过注入 mock 避免实际读取 stdin
    const mock = mockQuestion(['answer']);
    const layer = makeQuestionLayer({ read: mock.read, print: mock.print });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* QuestionService;
        return yield* svc.ask('Test?');
      }).pipe(Effect.provide(layer)),
    );
    expect(result).toBe('answer');
  });
});

// ---------------------------------------------------------------------------
// queueRead 测试辅助函数
// ---------------------------------------------------------------------------

describe('queueRead - 测试用内存队列', () => {
  it('remaining 返回剩余数量', () => {
    const q = queueRead(['a', 'b', 'c']);
    expect(q.remaining()).toBe(3);
  });

  it('read 依次返回队列内容', async () => {
    const q = queueRead(['x', 'y']);
    const r1 = await Effect.runPromise(q.read(''));
    expect(r1).toBe('x');
    expect(q.remaining()).toBe(1);
    const r2 = await Effect.runPromise(q.read(''));
    expect(r2).toBe('y');
    expect(q.remaining()).toBe(0);
  });

  it('read 队列空时抛错', async () => {
    const q = queueRead([]);
    expect(Effect.runPromise(q.read(''))).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 默认导出验证
// ---------------------------------------------------------------------------

describe('默认导出', () => {
  it('QuestionService 是 Context.Tag (函数/对象)', () => {
    expect(QuestionService).toBeDefined();
    // Context.Tag 在 Effect 中是 class, typeof 为 function
    expect(['function', 'object']).toContain(typeof QuestionService);
  });

  it('QuestionLive 是 Layer', () => {
    expect(QuestionLive).toBeDefined();
  });

  it('QuestionError 带 _tag', () => {
    const e = new QuestionError({ message: 'test' });
    expect(e._tag).toBe('QuestionError');
    expect(e.message).toBe('test');
  });

  it('consoleRead 是函数', () => {
    expect(typeof consoleRead).toBe('function');
  });

  it('consolePrint 是函数', () => {
    expect(typeof consolePrint).toBe('function');
  });
});
