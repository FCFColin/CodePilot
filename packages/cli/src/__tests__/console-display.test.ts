// packages/cli/src/__tests__/console-display.test.ts
// 测试控制台 DisplayManager

import { describe, expect, it } from 'bun:test';
import { createConsoleDisplay } from '../console-display';
import { agent } from '@codepilot/core';
type UICallback = agent.UICallback;

describe('createConsoleDisplay', () => {
  function makeBuffers() {
    const stdout: string[] = [];
    const stderr: string[] = [];
    return {
      stdout: { write: (s: string) => stdout.push(s) },
      stderr: { write: (s: string) => stderr.push(s) },
      stdoutArr: stdout,
      stderrArr: stderr,
    };
  }

  it('onTextDelta 应写入 stdout', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr });
    display.onTextDelta('Hello world');
    expect(buf.stdoutArr).toContain('Hello world');
  });

  it('onToolCall 应写入 stderr 带工具名', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr, noColor: true });
    display.onToolCall('read_file', { path: '/tmp/test' });
    expect(buf.stderrArr.length).toBe(1);
    expect(buf.stderrArr[0]).toContain('read_file');
    expect(buf.stderrArr[0]).toContain('⚙');
  });

  it('onToolResult 成功时应带 ✅ 图标', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr, noColor: true });
    display.onToolResult('read_file', 'file content here', true);
    expect(buf.stderrArr.length).toBe(1);
    expect(buf.stderrArr[0]).toContain('✅');
    expect(buf.stderrArr[0]).toContain('read_file');
  });

  it('onToolResult 失败时应带 ❌ 图标', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr, noColor: true });
    display.onToolResult('write_file', 'Error: permission denied', false);
    expect(buf.stderrArr.length).toBe(1);
    expect(buf.stderrArr[0]).toContain('❌');
  });

  it('onError 应写入 stderr', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr, noColor: true });
    display.onError('Something went wrong');
    expect(buf.stderrArr.length).toBe(1);
    expect(buf.stderrArr[0]).toContain('Something went wrong');
    expect(buf.stderrArr[0]).toContain('✗');
  });

  it('onUsage 在非 verbose 模式应不输出', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({
      stdout: buf.stdout,
      stderr: buf.stderr,
      verbose: false,
    });
    display.onUsage(100, 50);
    expect(buf.stderrArr.length).toBe(0);
  });

  it('onUsage 在 verbose 模式应输出到 stderr', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({
      stdout: buf.stdout,
      stderr: buf.stderr,
      verbose: true,
      noColor: true,
    });
    display.onUsage(100, 50);
    expect(buf.stderrArr.length).toBe(1);
    expect(buf.stderrArr[0]).toContain('100');
    expect(buf.stderrArr[0]).toContain('50');
  });

  it('onThinkingDelta 在非 verbose 模式应不输出', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({
      stdout: buf.stdout,
      stderr: buf.stderr,
      verbose: false,
    });
    display.onThinkingDelta('Let me think...');
    expect(buf.stderrArr.length).toBe(0);
  });

  it('onThinkingDelta 在 verbose 模式应输出到 stderr', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({
      stdout: buf.stdout,
      stderr: buf.stderr,
      verbose: true,
      noColor: true,
    });
    display.onThinkingDelta('Let me think...');
    expect(buf.stderrArr.length).toBe(1);
    expect(buf.stderrArr[0]).toContain('Let me think...');
  });

  it('onTurnEnd 应写入 stdout 换行', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr });
    display.onTurnEnd();
    expect(buf.stdoutArr).toContain('\n');
  });

  it('应正确实现 UICallback 接口', () => {
    const display = createConsoleDisplay({ noColor: true });
    expect(typeof display.onTextDelta).toBe('function');
    expect(typeof display.onThinkingDelta).toBe('function');
    expect(typeof display.onToolCall).toBe('function');
    expect(typeof display.onToolResult).toBe('function');
    expect(typeof display.onUsage).toBe('function');
    expect(typeof display.onError).toBe('function');
    expect(typeof display.onTurnEnd).toBe('function');
  });

  it('长结果应被截断到 200 字符', () => {
    const buf = makeBuffers();
    const display = createConsoleDisplay({ stdout: buf.stdout, stderr: buf.stderr, noColor: true });
    const longResult = 'x'.repeat(300);
    display.onToolResult('read_file', longResult, true);
    expect(buf.stderrArr[0]).toContain('...');
    expect(buf.stderrArr[0].length).toBeLessThan(longResult.length + 50);
  });
});
