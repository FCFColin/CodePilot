// console-prompt.test.ts — T4.5: consolePrompt stdin 读取集成测试
// 验证 consolePrompt 从 stdin 读取用户输入并返回
//
// 测试策略:
// - 替换 process.stdin 为可读流, 注入预设输入
// - 验证 consolePrompt 返回 stdin 输入的内容
// - 测试结束后恢复原始 process.stdin

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { Readable } from 'node:stream';
import { consolePrompt, queuePrompt } from '../approval';

// ============================================================================
// stdin mock 辅助
// ============================================================================

/** 替换 process.stdin 为可读流, 返回恢复函数 */
function mockStdin(input: string): () => void {
  const originalStdin = process.stdin;
  // readline 需要 readable 且支持 'data' 事件; Readable.from 可满足
  // 注意: readline.createInterface 会监听 input 的 'data' 事件
  const readable = new Readable({
    read() {
      this.push(input);
      this.push(null); // EOF
    },
  });
  // readline 需要 input 为可读流且非 TTY 时也能工作
  Object.defineProperty(readable, 'isTTY', { value: false });
  Object.defineProperty(process, 'stdin', {
    value: readable,
    configurable: true,
    writable: true,
  });
  return () => {
    Object.defineProperty(process, 'stdin', {
      value: originalStdin,
      configurable: true,
      writable: true,
    });
  };
}

/** 静默 stdout (避免测试输出污染) */
function silenceStdout(): () => void {
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (() => true) as unknown as typeof process.stdout.write;
  return () => {
    process.stdout.write = originalWrite;
  };
}

// ============================================================================
// 测试
// ============================================================================

describe('consolePrompt stdin 读取', () => {
  let restoreStdin: () => void = () => {};
  let restoreStdout: () => void = () => {};

  beforeEach(() => {
    restoreStdout = silenceStdout();
  });

  afterEach(() => {
    restoreStdin();
    restoreStdout();
  });

  it('读取 stdin 输入并返回', async () => {
    restoreStdin = mockStdin('yes\n');
    const result = await Effect.runPromise(consolePrompt('批准? > '));
    expect(result).toBe('yes');
  });

  it('读取多字符输入', async () => {
    restoreStdin = mockStdin('I UNDERSTAND THE RISKS\n');
    const result = await Effect.runPromise(consolePrompt('确认 > '));
    expect(result).toBe('I UNDERSTAND THE RISKS');
  });

  it('空输入返回空字符串', async () => {
    restoreStdin = mockStdin('\n');
    const result = await Effect.runPromise(consolePrompt('提示 > '));
    expect(result).toBe('');
  });

  it('读取含空格的输入', async () => {
    restoreStdin = mockStdin('  trimmed  \n');
    const result = await Effect.runPromise(consolePrompt('输入 > '));
    // readline.question 返回原始输入 (含前后空格), 不自动 trim
    expect(result).toBe('  trimmed  ');
  });
});

// ============================================================================
// queuePrompt 对比 (确保 prompt 抽象可替换)
// ============================================================================

describe('consolePrompt 与 queuePrompt 抽象一致性', () => {
  it('queuePrompt 从队列读取', async () => {
    const { prompt } = queuePrompt(['y', 'n']);
    const r1 = await Effect.runPromise(prompt('q1 > '));
    const r2 = await Effect.runPromise(prompt('q2 > '));
    expect(r1).toBe('y');
    expect(r2).toBe('n');
  });
});
