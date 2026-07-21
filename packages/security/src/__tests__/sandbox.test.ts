import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { SandboxService, SandboxLive } from '../sandbox';
import * as path from 'node:path';

const WORKSPACE = process.cwd();
const sandboxLayer = SandboxLive({ workspaceRoot: WORKSPACE });

const runValidateCommand = (cmd: string) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* SandboxService;
        return yield* s.validateCommand(cmd);
      }),
      sandboxLayer,
    ),
  );

const runValidatePath = (p: string, op = 'read') =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* SandboxService;
        return yield* s.validatePath(p, op);
      }),
      sandboxLayer,
    ),
  );

describe('SandboxService.validateCommand', () => {
  it('rejects empty command', async () => {
    const r = await runValidateCommand('');
    expect(r.isSafe).toBe(false);
  });

  it('approves safe command (echo)', async () => {
    const r = await runValidateCommand('echo hello');
    expect(r.isSafe).toBe(true);
    expect(r.reason).toBe('OK');
  });

  it('rejects blacklisted rm -rf /', async () => {
    const r = await runValidateCommand('rm -rf /');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('blacklisted');
  });

  it('rejects privilege escalation (sudo)', async () => {
    const r = await runValidateCommand('sudo ls');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('privilege');
  });

  it('rejects interactive command (vim)', async () => {
    const r = await runValidateCommand('vim file.txt');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('interactive');
  });

  it('rejects command executor with -c (bash -c)', async () => {
    const r = await runValidateCommand("bash -c 'echo hi'");
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('executor');
  });

  it('rejects command substitution $()', async () => {
    const r = await runValidateCommand('echo $(whoami)');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('substitution');
  });

  it('rejects backtick substitution', async () => {
    const r = await runValidateCommand('echo `whoami`');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('substitution');
  });

  it('rejects destructive rm -rf ~', async () => {
    const r = await runValidateCommand('rm -rf ~');
    expect(r.isSafe).toBe(false);
  });

  it('rejects chain command with bad segment', async () => {
    const r = await runValidateCommand('echo hi; sudo ls');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('chain segment');
  });

  it('approves git command', async () => {
    const r = await runValidateCommand('git status');
    expect(r.isSafe).toBe(true);
  });

  it('rejects mkfs (blacklist)', async () => {
    const r = await runValidateCommand('mkfs /dev/sda');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('blacklisted');
  });

  it('rejects heredoc', async () => {
    const r = await runValidateCommand('cat << EOF');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('heredoc');
  });

  it('rejects process substitution', async () => {
    const r = await runValidateCommand('cat <(ls)');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('process substitution');
  });
});

describe('SandboxService.validatePath', () => {
  it('rejects empty path', async () => {
    const r = await runValidatePath('');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toBe('empty path');
  });

  it('rejects null byte in path (%00)', async () => {
    const r = await runValidatePath('file%00.txt');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('null byte');
  });

  it('rejects path too long', async () => {
    const r = await runValidatePath('a'.repeat(4097));
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('too long');
  });

  it('approves path inside workspace', async () => {
    const r = await runValidatePath('packages/core/src/index.ts');
    expect(r.isSafe).toBe(true);
  });

  it('rejects path escaping workspace', async () => {
    const r = await runValidatePath('../../../etc/passwd');
    expect(r.isSafe).toBe(false);
    expect(r.isSafe).toBe(false);
  });

  it('rejects write to .env (sensitive)', async () => {
    const r = await runValidatePath('.env', 'write');
    expect(r.isSafe).toBe(false);
    expect(r.reason).toContain('sensitive');
  });

  it('allows read of .env (only write blocked)', async () => {
    const r = await runValidatePath('.env', 'read');
    // read 操作不检查敏感文件，应该通过 (除非路径逃逸)
    // 注意: .env 在 workspace 内，read 操作放行
    expect(r.isSafe).toBe(true);
  });
});
