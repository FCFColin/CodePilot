import { describe, it, expect, beforeAll } from 'bun:test';
import { Effect } from 'effect';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SandboxService } from '@codepilot/security';
import { Tool, type ToolContext } from '../../tool-framework';
import {
  buildRipgrepArgs,
  detectSystemRipgrep,
  execute,
  getRipgrepConfig,
  GrepToolV2,
  parseRipgrepOutput,
  resetRipgrepConfig,
  runRipgrep,
  type RipgrepConfig,
} from '../builtin/grep';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// packages/core/src/tools/__tests__ → packages/core/src
const CORE_SRC = path.resolve(__dirname, '..', '..');

// NUL 字节常量：用拼接避免 "\0" + 数字 被解析为八进制转义
const NUL = '\u0000';

const runEffect = <A, E>(eff: Effect.Effect<A, E>) => Effect.runPromise(Effect.either(eff));

// Mock SandboxService：所有路径/命令都允许（测试环境，无沙箱限制）
const mockSandbox: typeof SandboxService.Service = {
  validatePath: () => Effect.succeed({ isSafe: true, reason: 'OK' }),
  validateCommand: () => Effect.succeed({ isSafe: true, reason: 'OK' }),
};

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
  workdir: CORE_SRC,
};

/** 在 PATH 中查找任意 rg 二进制（绕过可信白名单，仅用于测试） */
async function findAnyRgBinary(): Promise<string | null> {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, ['rg'], { timeout: 5_000 });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return null;
    return lines[lines.length - 1];
  } catch {
    return null;
  }
}

// 注入 mock sandbox 后执行 execute
const run = (input: unknown) =>
  Effect.runPromise(
    Effect.either(execute(input, ctx).pipe(Effect.provideService(SandboxService, mockSandbox))),
  );

// ============================================================================
// GrepTool 定义与 execute 行为
// ============================================================================


describe('runRipgrep — real rg integration (test-only, bypasses trust whitelist)', () => {
  let rgPath: string | null;
  let config: RipgrepConfig;

  beforeAll(async () => {
    rgPath = await findAnyRgBinary();
    if (rgPath) {
      config = { mode: 'system', binaryPath: rgPath };
    }
  });

  it("should search 'Effect' via real rg and return matches in seconds", async () => {
    if (!rgPath) {
      console.log('[grep.test] no rg in PATH, skipping real integration');
      return;
    }
    const args = buildRipgrepArgs('Effect', CORE_SRC, '*.ts');
    const start = Date.now();
    const either = await runEffect(runRipgrep(config, args, CORE_SRC));
    const elapsed = Date.now() - start;
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const matches = parseRipgrepOutput(either.right, CORE_SRC);
      expect(matches.length).toBeGreaterThan(0);
      // 验证解析出的 file 是绝对路径、line 为正整数
      expect(path.isAbsolute(matches[0].file)).toBe(true);
      expect(matches[0].line).toBeGreaterThan(0);
      // 性能：秒级返回（ripgrep 应远小于 5s）
      expect(elapsed).toBeLessThan(10_000);
      console.log(
        `[grep.test] real rg 'Effect' in core/src: ${matches.length} matches in ${elapsed}ms (rg=${rgPath})`,
      );
    }
  });

  it('should return empty for non-existent string via real rg', async () => {
    if (!rgPath) return;
    // 用拼接构造独特字符串，确保不在任何源码/测试文件中出现
    const needle = 'QXZ_NOT_FOUND_' + 'ANYWHERE_42_XYZ';
    const args = buildRipgrepArgs(needle, CORE_SRC, '*.ts');
    const either = await runEffect(runRipgrep(config, args, CORE_SRC));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const matches = parseRipgrepOutput(either.right, CORE_SRC);
      expect(matches).toEqual([]);
    }
  });

  it('should respect .gitignore via real rg (no node_modules matches)', async () => {
    if (!rgPath) return;
    const root = path.resolve(CORE_SRC, '..', '..');
    const args = buildRipgrepArgs('Effect', root, '*.ts');
    const either = await runEffect(runRipgrep(config, args, root));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const matches = parseRipgrepOutput(either.right, root);
      const nodeModulesHits = matches.filter((m) =>
        m.file.includes(`${path.sep}node_modules${path.sep}`),
      );
      expect(nodeModulesHits).toEqual([]);
    }
  });

  it('should support -i (case-insensitive) via real rg', async () => {
    if (!rgPath) return;
    // 用拼接构造大写形式：测试源码中是 "EFF" + "ECT" 表达式，
    // 不含连续大写字面量，避免区分大小写搜索时自匹配测试文件
    const needle = 'EFF' + 'ECT';
    // 不区分大小写搜应匹配首字母大写形式（源码大量）
    const argsInsensitive = buildRipgrepArgs(needle, CORE_SRC, '*.ts', ['-i']);
    const insensitive = await runEffect(runRipgrep(config, argsInsensitive, CORE_SRC));
    expect(insensitive._tag).toBe('Right');
    if (insensitive._tag === 'Right') {
      const matches = parseRipgrepOutput(insensitive.right, CORE_SRC);
      expect(matches.length).toBeGreaterThan(0);
    }
    // 区分大小写搜全大写形式应无匹配（源码中只存在首字母大写形式）
    const argsUpper = buildRipgrepArgs(needle, CORE_SRC, '*.ts');
    const upper = await runEffect(runRipgrep(config, argsUpper, CORE_SRC));
    if (upper._tag === 'Right') {
      const upperMatches = parseRipgrepOutput(upper.right, CORE_SRC);
      expect(upperMatches).toEqual([]);
    }
  });

  it('should support --hidden via real rg', async () => {
    if (!rgPath) return;
    // --hidden 搜索隐藏文件；用 --files 模式列出文件（含隐藏）
    const args = ['--null', '--color', 'never', '--files', '--hidden', CORE_SRC];
    const either = await runEffect(runRipgrep(config, args, CORE_SRC));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // --files 输出每行是 path\0（仅路径，无 line:content）
      // 仅验证 rg 成功执行且返回非空（core/src 下应有文件）
      expect(either.right.length).toBeGreaterThan(0);
    }
  });
});

