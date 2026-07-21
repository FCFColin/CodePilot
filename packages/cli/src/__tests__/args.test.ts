// packages/cli/src/__tests__/args.test.ts
// 测试命令行参数解析

import { describe, expect, it } from 'bun:test';
import { parseArgs } from '../args';

describe('parseArgs', () => {
  it('应解析位置参数为 prompt', () => {
    const args = parseArgs(['Hello world']);
    expect(args.prompt).toBe('Hello world');
  });

  it('应解析 --provider', () => {
    const args = parseArgs(['--provider', 'anthropic']);
    expect(args.provider).toBe('anthropic');
  });

  it('应解析 --model', () => {
    const args = parseArgs(['--model', 'claude-3-5-sonnet-20241022']);
    expect(args.model).toBe('claude-3-5-sonnet-20241022');
  });

  it('应解析 --api-key', () => {
    const args = parseArgs(['--api-key', 'sk-test123']);
    expect(args.apiKey).toBe('sk-test123');
  });

  it('应解析 --workspace', () => {
    const args = parseArgs(['--workspace', '/tmp/project']);
    expect(args.workspace).toBe('/tmp/project');
  });

  it('应解析布尔标志 --verbose', () => {
    const args = parseArgs(['--verbose']);
    expect(args.verbose).toBe(true);
  });

  it('应解析布尔标志 --json', () => {
    const args = parseArgs(['--json']);
    expect(args.json).toBe(true);
  });

  it('应解析布尔标志 --dry-run', () => {
    const args = parseArgs(['--dry-run']);
    expect(args.dryRun).toBe(true);
  });

  it('应解析布尔标志 --no-approve', () => {
    const args = parseArgs(['--no-approve']);
    expect(args.noApprove).toBe(true);
  });

  it('应解析布尔标志 --no-auto-commit', () => {
    const args = parseArgs(['--no-auto-commit']);
    expect(args.noAutoCommit).toBe(true);
  });

  it('应解析 -c 短选项', () => {
    const args = parseArgs(['-c']);
    expect(args.continueLast).toBe(true);
  });

  it('应解析 --continue 长选项', () => {
    const args = parseArgs(['--continue']);
    expect(args.continueLast).toBe(true);
  });

  it('应解析 -r <id> 短选项', () => {
    const args = parseArgs(['-r', 'session-123']);
    expect(args.resumeSession).toBe('session-123');
  });

  it('应解析 --resume <id> 长选项', () => {
    const args = parseArgs(['--resume', 'session-456']);
    expect(args.resumeSession).toBe('session-456');
  });

  it('应解析 -g <goal> 短选项', () => {
    const args = parseArgs(['-g', '实现用户认证']);
    expect(args.goal).toBe('实现用户认证');
  });

  it('应解析 --goal <goal> 长选项', () => {
    const args = parseArgs(['--goal', '修复所有测试']);
    expect(args.goal).toBe('修复所有测试');
  });

  it('应解析 --version', () => {
    const args = parseArgs(['--version']);
    expect(args.version).toBe(true);
  });

  it('应解析 -h 和 --help', () => {
    expect(parseArgs(['-h']).help).toBe(true);
    expect(parseArgs(['--help']).help).toBe(true);
  });

  it('应同时解析多个选项', () => {
    const args = parseArgs([
      '--provider',
      'anthropic',
      '--model',
      'claude-3',
      '--verbose',
      'Hello',
    ]);
    expect(args.provider).toBe('anthropic');
    expect(args.model).toBe('claude-3');
    expect(args.verbose).toBe(true);
    expect(args.prompt).toBe('Hello');
  });

  it('应在缺少值时抛出错误', () => {
    expect(() => parseArgs(['--provider'])).toThrow('需要一个值');
  });

  it('应在未知选项时抛出错误', () => {
    expect(() => parseArgs(['--unknown'])).toThrow('未知选项');
  });

  it('应解析空参数列表', () => {
    const args = parseArgs([]);
    expect(args.prompt).toBeUndefined();
    expect(args.verbose).toBeUndefined();
  });

  it('应解析 --config 选项', () => {
    const args = parseArgs(['--config', '/path/to/config.json']);
    expect(args.config).toBe('/path/to/config.json');
  });

  it('仅第一个位置参数为 prompt', () => {
    const args = parseArgs(['Hello', 'world']);
    expect(args.prompt).toBe('Hello');
  });
});
