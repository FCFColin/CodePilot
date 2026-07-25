// P0-D1: validateServerArgs — host 参数校验测试
//
// 验证:
// 1. 非 localhost host 无 password → { ok: false, error: ... }
// 2. 非 localhost host 有 password → { ok: true, warning: ... }
// 3. localhost host 无 password → { ok: true }（无 warning）
// 4. host 未提供 → { ok: true }
// 5. ::1 视为 localhost

import { describe, it, expect } from 'bun:test';
import {
  validateServerArgs,
  parseArgs,
  BOOLEAN_FLAGS,
  VALUE_FLAGS,
  type CliArgs,
} from '../args';

describe('P0-D1: validateServerArgs', () => {
  it('非 localhost host 无 password → 失败', () => {
    const result = validateServerArgs({ host: '0.0.0.0' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('--password is required');
    }
  });

  it('非 localhost host 有 password → 通过 + warning', () => {
    const result = validateServerArgs({ host: '0.0.0.0', password: 'secret' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warning).toContain('WARNING');
      expect(result.warning).toContain('non-localhost');
    }
  });

  it('127.0.0.1 无 password → 通过（无 warning）', () => {
    const result = validateServerArgs({ host: '127.0.0.1' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warning).toBeUndefined();
    }
  });

  it('localhost 无 password → 通过（无 warning）', () => {
    const result = validateServerArgs({ host: 'localhost' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warning).toBeUndefined();
    }
  });

  it('::1 无 password → 通过（无 warning）', () => {
    const result = validateServerArgs({ host: '::1' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warning).toBeUndefined();
    }
  });

  it('host 未提供 → 通过', () => {
    const result = validateServerArgs({});
    expect(result.ok).toBe(true);
  });

  it('host 为空字符串 → 通过（视为未提供）', () => {
    const result = validateServerArgs({ host: '' });
    expect(result.ok).toBe(true);
  });

  it('192.168.1.1 无 password → 失败', () => {
    const result = validateServerArgs({ host: '192.168.1.1' });
    expect(result.ok).toBe(false);
  });

  it('192.168.1.1 有 password → 通过 + warning', () => {
    const result = validateServerArgs({ host: '192.168.1.1', password: 'pw' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warning).toBeDefined();
    }
  });
});


// ============================================================================
// P2-1 Task 7.2: 命令解析注册表测试
// ============================================================================
//
// 验证注册表完整性：每个已知 flag 都有对应的 parser 入口，
// 且 setter 写入正确的 CliArgs 字段。任何 flag 被意外删除都会被测出。

describe('P2-1 Task 7.2: 命令解析注册表', () => {
  // 期望的布尔 flag 全集（flag → 期望写入的 CliArgs 字段名）
  const EXPECTED_BOOLEAN_FLAGS: Readonly<Record<string, keyof CliArgs>> = {
    '-h': 'help',
    '--help': 'help',
    '--version': 'version',
    '-p': 'print',
    '--print': 'print',
    '--auto': 'auto',
    '--no-compaction': 'noCompaction',
    '--verbose': 'verbose',
    '--json': 'json',
    '--dry-run': 'dryRun',
    '--no-approve': 'noApprove',
    '--no-auto-commit': 'noAutoCommit',
    '--no-tui': 'noTui',
    '--server': 'server',
    '-c': 'continueLast',
    '--continue': 'continueLast',
  };

  // 期望的值 flag 全集
  const EXPECTED_VALUE_FLAGS: readonly string[] = [
    '--output-format',
    '--session',
    '--host',
    '--port',
    '--password',
    '--provider',
    '--model',
    '--api-key',
    '--workspace',
    '--config',
    '-r',
    '--resume',
    '-g',
    '--goal',
  ];

  it('BOOLEAN_FLAGS 注册表包含所有期望的布尔 flag', () => {
    for (const flag of Object.keys(EXPECTED_BOOLEAN_FLAGS)) {
      expect(BOOLEAN_FLAGS[flag]).toBeDefined();
    }
  });

  it('BOOLEAN_FLAGS 不含多余 flag（防止注册表意外膨胀）', () => {
    const expected = new Set(Object.keys(EXPECTED_BOOLEAN_FLAGS));
    for (const flag of Object.keys(BOOLEAN_FLAGS)) {
      expect(expected.has(flag)).toBe(true);
    }
  });

  it('VALUE_FLAGS 注册表包含所有期望的值 flag', () => {
    for (const flag of EXPECTED_VALUE_FLAGS) {
      expect(VALUE_FLAGS[flag]).toBeDefined();
    }
  });

  it('VALUE_FLAGS 不含多余 flag（防止注册表意外膨胀）', () => {
    const expected = new Set(EXPECTED_VALUE_FLAGS);
    for (const flag of Object.keys(VALUE_FLAGS)) {
      expect(expected.has(flag)).toBe(true);
    }
  });

  it('每个布尔 flag 经 parseArgs 后写入正确的字段 = true', () => {
    for (const [flag, field] of Object.entries(EXPECTED_BOOLEAN_FLAGS)) {
      const args = parseArgs([flag]);
      expect(args[field]).toBe(true);
    }
  });

  it('每个值 flag 经 parseArgs 后写入正确的字段', () => {
    const cases: ReadonlyArray<{ readonly flag: string; readonly value: string; readonly field: keyof CliArgs; readonly expected: string | number }> = [
      { flag: '--output-format', value: 'json', field: 'outputFormat', expected: 'json' },
      { flag: '--session', value: 'sess-1', field: 'session', expected: 'sess-1' },
      { flag: '--host', value: '0.0.0.0', field: 'host', expected: '0.0.0.0' },
      { flag: '--port', value: '8080', field: 'port', expected: 8080 },
      { flag: '--password', value: 'pw', field: 'password', expected: 'pw' },
      { flag: '--provider', value: 'anthropic', field: 'provider', expected: 'anthropic' },
      { flag: '--model', value: 'claude-3', field: 'model', expected: 'claude-3' },
      { flag: '--api-key', value: 'sk-x', field: 'apiKey', expected: 'sk-x' },
      { flag: '--workspace', value: '/tmp', field: 'workspace', expected: '/tmp' },
      { flag: '--config', value: '/c.json', field: 'config', expected: '/c.json' },
      { flag: '-r', value: 'rs-1', field: 'resumeSession', expected: 'rs-1' },
      { flag: '--resume', value: 'rs-2', field: 'resumeSession', expected: 'rs-2' },
      { flag: '-g', value: 'do it', field: 'goal', expected: 'do it' },
      { flag: '--goal', value: 'build x', field: 'goal', expected: 'build x' },
    ];
    for (const { flag, value, field, expected } of cases) {
      const args = parseArgs([flag, value]);
      expect(args[field]).toBe(expected);
    }
  });

  it('注册表与原 switch-case 行为等价：未知 flag 抛错', () => {
    expect(() => parseArgs(['--nonexistent-flag'])).toThrow(/未知选项/);
  });

  it('注册表与原 switch-case 行为等价：值 flag 缺值抛错', () => {
    for (const flag of EXPECTED_VALUE_FLAGS) {
      expect(() => parseArgs([flag])).toThrow(/需要一个值/);
    }
  });

  it('注册表与原 switch-case 行为等价：值 flag 以 - 开头抛错', () => {
    expect(() => parseArgs(['--provider', '-h'])).toThrow(/需要一个值/);
    expect(() => parseArgs(['-g', '--verbose'])).toThrow(/需要一个值/);
  });

  it('短选项别名与长选项写入同一字段', () => {
    expect(parseArgs(['-h']).help).toBe(parseArgs(['--help']).help);
    expect(parseArgs(['-p']).print).toBe(parseArgs(['--print']).print);
    expect(parseArgs(['-c']).continueLast).toBe(parseArgs(['--continue']).continueLast);
    expect(parseArgs(['-r', 'x']).resumeSession).toBe(parseArgs(['--resume', 'x']).resumeSession);
    expect(parseArgs(['-g', 'x']).goal).toBe(parseArgs(['--goal', 'x']).goal);
  });
});
