import { describe, it, expect } from 'bun:test';
import { Clock, Console, Effect } from 'effect';
import { runTest, makeCapturingConsole, makeFixedClock, type CapturedLog } from '../test-effect';
import {
  EvalRunner,
  makeEvalCase,
  sampleConfig,
  sampleMessages,
  sampleToolContext,
} from '../fixtures';

describe('runTest', () => {
  it('should capture Console.log output', async () => {
    const program = Console.log('hello', 'world');
    const { value, logs, textLines } = await runTest(program);
    expect(value).toBeUndefined();
    expect(logs.length).toBe(1);
    expect(logs[0].level).toBe('log');
    expect(logs[0].text).toBe('hello world');
    expect(textLines[0]).toBe('[log] hello world');
  });

  it('should capture multiple log levels', async () => {
    const program = Effect.gen(function* () {
      yield* Console.log('log line');
      yield* Console.info('info line');
      yield* Console.warn('warn line');
      yield* Console.error('error line');
    });
    const { logs } = await runTest(program);
    expect(logs.map((l) => l.level)).toEqual(['log', 'info', 'warn', 'error']);
    expect(logs.map((l) => l.text)).toEqual(['log line', 'info line', 'warn line', 'error line']);
  });

  it('should serialize non-string args via JSON', async () => {
    const program = Console.log({ key: 'value' }, 42);
    const { logs } = await runTest(program);
    expect(logs[0].text).toContain('"key":"value"');
    expect(logs[0].text).toContain('42');
  });

  it('should provide a fixed Clock at given timeMillis', async () => {
    const program = Clock.currentTimeMillis;
    const { value } = await runTest(program, { timeMillis: 12345 });
    expect(value).toBe(12345);
  });

  it('should propagate effect failures', async () => {
    const program: Effect.Effect<string, Error, Console.Console> = Effect.fail(new Error('boom'));
    await expect(runTest(program)).rejects.toThrow('boom');
  });
});

describe('makeCapturingConsole', () => {
  it('should produce a Console implementation with getLines/clear', async () => {
    const cc = await Effect.runPromise(makeCapturingConsole);
    await Effect.runPromise(cc.console.log('first'));
    await Effect.runPromise(cc.console.error('second'));
    const lines = await Effect.runPromise(cc.getLines);
    expect(lines.length).toBe(2);
    expect(lines[0].text).toBe('first');
    expect(lines[1].level).toBe('error');

    await Effect.runPromise(cc.clear);
    const after = await Effect.runPromise(cc.getLines);
    expect(after.length).toBe(0);
  });
});

describe('makeFixedClock', () => {
  it('should return a Clock with fixed time', () => {
    const clock = makeFixedClock(9999);
    expect(clock).toBeDefined();
    // 不直接断言内部字段，仅确保不抛
  });
});

describe('fixtures', () => {
  it('sampleToolContext should have expected fields', () => {
    expect(sampleToolContext.sessionID).toBe('test-session-001');
    expect(sampleToolContext.toolCallID).toBe('test-call-001');
  });

  it('sampleConfig should have openai provider', () => {
    expect(sampleConfig.provider).toBe('openai');
    expect(sampleConfig.providers.openai.model).toBe('gpt-4o-mini');
  });

  it('sampleMessages should contain 3 entries', () => {
    expect(sampleMessages.length).toBe(3);
    expect(sampleMessages[0].role).toBe('system');
  });
});

describe('EvalRunner', () => {
  it('should pass when all expectations met', () => {
    const runner = new EvalRunner();
    const case_ = makeEvalCase('test-pass', 'do something', {
      expectedTools: ['bash', 'read'],
      expectedFiles: ['src/index.ts'],
      expectedOutputContains: ['done'],
    });
    const result = runner.evaluate(
      case_,
      ['bash', 'read', 'edit'],
      ['src/index.ts'],
      'Task done successfully',
      100,
    );
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1.0);
    expect(result.errors).toEqual([]);
  });

  it('should fail when expected tools missing', () => {
    const runner = new EvalRunner();
    const case_ = makeEvalCase('test-missing-tool', 'do something', {
      expectedTools: ['bash', 'write'],
    });
    const result = runner.evaluate(case_, ['bash'], [], 'output', 50);
    expect(result.passed).toBe(false);
    expect(result.score).toBeLessThan(1.0);
    expect(result.errors.some((e) => e.includes('write'))).toBe(true);
  });

  it('should fail when expected output missing', () => {
    const runner = new EvalRunner();
    const case_ = makeEvalCase('test-output', 'do something', {
      expectedOutputContains: ['SUCCESS'],
    });
    const result = runner.evaluate(case_, [], [], 'task failed', 50);
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes('SUCCESS'))).toBe(true);
  });

  it('should generate a Markdown report', () => {
    const runner = new EvalRunner();
    const passCase = makeEvalCase('pass-case', 'do', { expectedTools: ['bash'] });
    const failCase = makeEvalCase('fail-case', 'do', { expectedTools: ['bash'] });
    const results = [
      runner.evaluate(passCase, ['bash'], [], 'ok', 100),
      runner.evaluate(failCase, [], [], 'nope', 50),
    ];
    const report = runner.generateReport(results);
    expect(report).toContain('# 评估报告');
    expect(report).toContain('总用例数: 2');
    expect(report).toContain('pass-case');
    expect(report).toContain('fail-case');
    expect(report).toContain('✅');
    expect(report).toContain('❌');
  });

  it('should add and retrieve cases', () => {
    const runner = new EvalRunner();
    const case_ = makeEvalCase('c1', 'p1');
    runner.addCase(case_);
    expect(runner.getCases().length).toBe(1);
    expect(runner.getCases()[0].name).toBe('c1');
  });

  it('makeEvalCase should use defaults', () => {
    const case_ = makeEvalCase('default', 'prompt');
    expect(case_.maxTurns).toBe(10);
    expect(case_.category).toBe('general');
    expect(case_.expectedTools).toEqual([]);
  });
});
