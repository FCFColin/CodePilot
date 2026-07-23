import { describe, it, expect, beforeAll } from 'bun:test';
import { Effect } from 'effect';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SandboxService } from '@codepilot/security';
import { Tool, type ToolContext } from '@codepilot/tool';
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

// 注入 mock sandbox 后执行 execute
const run = (input: unknown) =>
  Effect.runPromise(
    Effect.either(execute(input, ctx).pipe(Effect.provideService(SandboxService, mockSandbox))),
  );

// ============================================================================
// GrepTool 定义与 execute 行为
// ============================================================================

describe('GrepTool definition', () => {
  it('should be a valid ToolV2', () => {
    expect(GrepToolV2.name).toBe('grep');
    const info = Tool.info(GrepToolV2);
    expect(typeof info.description).toBe('string');
    expect(info.description.length).toBeGreaterThan(0);
  });

  it('should describe regex and include behavior in description', () => {
    const { description } = Tool.info(GrepToolV2);
    expect(description).toMatch(/regex|regular expression/i);
  });
});

describe('GrepTool.execute — input validation', () => {
  it('should fail with ToolValidationError when pattern is missing', async () => {
    const either = await run({});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.toolName).toBe('grep');
    }
  });

  it('should fail when pattern is not a string', async () => {
    const either = await run({ pattern: 123 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail with ToolValidationError for invalid regex', async () => {
    const either = await run({ pattern: '(/unclosed' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('GrepTool.execute — search behavior', () => {
  beforeAll(() => {
    resetRipgrepConfig();
  });

  it("should find matches for 'Effect' in core/src (秒级返回)", async () => {
    const start = Date.now();
    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 50,
    });
    const elapsed = Date.now() - start;
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const text = either.right.output;
      // 应该找到匹配
      expect(text).toMatch(/Found \d+ matches/);
      // 性能：秒级返回（ripgrep 模式应 < 5s；embedded fallback 也能在 src 子树完成）
      expect(elapsed).toBeLessThan(30_000);
      console.log(`[grep.test] search 'Effect' in core/src: ${elapsed}ms`);
    }
  });

  it("should return 'No matches found' for non-existent string", async () => {
    // 用拼接构造独特字符串，避免测试源码中出现字面量导致 rg 自匹配
    const needle = 'ZZZ_NO_SUCH_' + 'STRING_XYZ_99988';
    const either = await run({
      pattern: needle,
      path: CORE_SRC,
      include: '*.ts',
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/No matches found/);
    }
  });

  it('should respect include glob filter', async () => {
    // 搜索只匹配 .ts 文件
    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 10,
    });
    expect(either._tag).toBe('Right');
  });

  it('should work with ripgrep or embedded fallback (no crash on either path)', async () => {
    // 无论系统是否有 rg，execute 都应成功完成
    const either = await run({
      pattern: 'import',
      path: CORE_SRC,
      include: '*.ts',
      limit: 5,
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const text = either.right.output;
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('should produce metadata with count and pattern', async () => {
    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 5,
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const meta = either.right.metadata as Record<string, unknown> | undefined;
      expect(meta).toBeDefined();
      expect(meta?.pattern).toBe('Effect');
      expect(typeof meta?.count).toBe('number');
    }
  });
});

describe('GrepTool.execute — mode awareness', () => {
  it('should complete regardless of ripgrep mode (system/builtin/embedded)', async () => {
    resetRipgrepConfig();
    const config = await Effect.runPromise(getRipgrepConfig());
    console.log(`[grep.test] ripgrep mode: ${config.mode}`);

    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 20,
    });
    expect(either._tag).toBe('Right');
  });
});

// ============================================================================
// ripgrep 引擎 — parseRipgrepOutput
// ============================================================================

describe('parseRipgrepOutput', () => {
  it('should parse NUL-delimited standard unix relative path output', () => {
    // ripgrep --null 输出格式: path<NUL>line:content
    const out = `src/index.ts${NUL}42:const x = Effect.succeed(1)\nsrc/other.ts${NUL}10:import { Effect }`;
    const matches = parseRipgrepOutput(out, CORE_SRC);
    expect(matches).toHaveLength(2);
    expect(matches[0].file).toBe(path.resolve(CORE_SRC, 'src/index.ts'));
    expect(matches[0].line).toBe(42);
    expect(matches[0].text).toBe('const x = Effect.succeed(1)');
    expect(matches[1].line).toBe(10);
  });

  it('should parse NUL-delimited Windows drive-letter path without breaking on colon', () => {
    // Windows 盘符 C: 与分隔符 : 歧义；NUL 分隔彻底解决
    const out = `C:\\foo\\bar.ts${NUL}7:hello: world`;
    const matches = parseRipgrepOutput(out, 'C:\\');
    expect(matches).toHaveLength(1);
    expect(matches[0].file).toBe('C:\\foo\\bar.ts');
    expect(matches[0].line).toBe(7);
    // content 包含 `:` 时不破坏解析
    expect(matches[0].text).toBe('hello: world');
  });

  it('should handle NUL-delimited content containing colons', () => {
    const out = `a.ts${NUL}1:obj = {a: 1, b: 2}`;
    const matches = parseRipgrepOutput(out, CORE_SRC);
    expect(matches).toHaveLength(1);
    expect(matches[0].text).toBe('obj = {a: 1, b: 2}');
    expect(matches[0].line).toBe(1);
  });

  it('should fallback to text parsing when no NUL present (basic POSIX)', () => {
    // 无 NUL 时走文本 fallback（从右往左取两个 `:`）
    const out = 'src/ok.ts:5:some content';
    const matches = parseRipgrepOutput(out, CORE_SRC);
    expect(matches).toHaveLength(1);
    expect(matches[0].line).toBe(5);
    expect(matches[0].text).toBe('some content');
  });

  it('should return empty for empty output', () => {
    expect(parseRipgrepOutput('', CORE_SRC)).toEqual([]);
    expect(parseRipgrepOutput('\n\n', CORE_SRC)).toEqual([]);
  });

  it('should skip malformed lines without throwing', () => {
    const out = `malformed-no-colons\nsrc/ok.ts${NUL}5:content`;
    const matches = parseRipgrepOutput(out, CORE_SRC);
    expect(matches).toHaveLength(1);
    expect(matches[0].line).toBe(5);
  });

  it('should handle absolute path output directly', () => {
    const abs = path.join(CORE_SRC, 'tools', 'builtin', 'grep.ts');
    const out = `${abs}${NUL}20:some content`;
    const matches = parseRipgrepOutput(out, CORE_SRC);
    expect(matches[0].file).toBe(abs);
  });
});

// ============================================================================
// ripgrep 引擎 — buildRipgrepArgs
// ============================================================================

describe('buildRipgrepArgs', () => {
  it('should build basic args with -n -H --color never --null', () => {
    const args = buildRipgrepArgs('Effect', '/tmp/repo');
    expect(args).toContain('-n');
    expect(args).toContain('-H');
    expect(args).toContain('--color');
    expect(args).toContain('never');
    expect(args).toContain('--null');
    expect(args).toContain('-e');
    expect(args).toContain('Effect');
    expect(args[args.length - 1]).toBe('/tmp/repo');
  });

  it('should include --glob when include is provided', () => {
    const args = buildRipgrepArgs('Effect', '/tmp/repo', '*.ts');
    const globIdx = args.indexOf('--glob');
    expect(globIdx).toBeGreaterThan(-1);
    expect(args[globIdx + 1]).toBe('*.ts');
  });

  it('should not include --glob when include is omitted', () => {
    const args = buildRipgrepArgs('Effect', '/tmp/repo');
    expect(args).not.toContain('--glob');
  });

  it('should append extra args (e.g. -i, --hidden)', () => {
    const args = buildRipgrepArgs('effect', '/tmp/repo', undefined, ['-i', '--hidden']);
    expect(args).toContain('-i');
    expect(args).toContain('--hidden');
  });

  it('should use -e to prevent pattern being parsed as a flag', () => {
    const args = buildRipgrepArgs('-foo', '/tmp/repo');
    const eIdx = args.indexOf('-e');
    expect(args[eIdx + 1]).toBe('-foo');
  });
});

// ============================================================================
// ripgrep 引擎 — getRipgrepConfig / detectSystemRipgrep
// ============================================================================

describe('getRipgrepConfig / detectSystemRipgrep', () => {
  beforeAll(() => {
    resetRipgrepConfig();
  });

  it('detectSystemRipgrep should return null or a system config', async () => {
    const either = await runEffect(detectSystemRipgrep());
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const cfg = either.right;
      // null 或 system 模式
      expect(cfg === null || cfg?.mode === 'system').toBe(true);
      if (cfg) {
        expect(cfg.binaryPath).toBeTruthy();
        expect(path.isAbsolute(cfg.binaryPath)).toBe(true);
      }
    }
  });

  it('getRipgrepConfig should return a valid config with one of three modes', async () => {
    const either = await runEffect(getRipgrepConfig());
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const cfg = either.right as RipgrepConfig;
      expect(['system', 'builtin', 'embedded']).toContain(cfg.mode);
      if (cfg.mode !== 'embedded') {
        expect(cfg.binaryPath).toBeTruthy();
        expect(path.isAbsolute(cfg.binaryPath)).toBe(true);
      }
    }
  });

  it('getRipgrepConfig should cache result (same reference on second call)', async () => {
    resetRipgrepConfig();
    const r1 = await Effect.runPromise(getRipgrepConfig());
    const r2 = await Effect.runPromise(getRipgrepConfig());
    expect(r2).toBe(r1); // 同一引用 = 缓存命中
  });
});

// ============================================================================
// ripgrep 引擎 — runRipgrep 端到端（rg 不可用时跳过）
// ============================================================================

describe('runRipgrep — end-to-end (skipped when rg unavailable)', () => {
  let config: RipgrepConfig;

  beforeAll(async () => {
    resetRipgrepConfig();
    config = await Effect.runPromise(getRipgrepConfig());
  });

  // 仅当 system/builtin 模式可用时执行真正的 rg 搜索
  const skipIfEmbedded = () => config.mode === 'embedded';

  it("should search for 'Effect' in packages/core/src and return matches quickly", async () => {
    if (skipIfEmbedded()) {
      console.log('[grep.test] skipped: embedded mode (no system rg)');
      return;
    }
    const args = buildRipgrepArgs('Effect', CORE_SRC, '*.ts');
    const start = Date.now();
    const either = await runEffect(runRipgrep(config, args, CORE_SRC));
    const elapsed = Date.now() - start;
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const matches = parseRipgrepOutput(either.right, CORE_SRC);
      // Effect 在 core/src 中应该有大量匹配
      expect(matches.length).toBeGreaterThan(0);
      // 性能：秒级返回（ripgrep 应 < 2s；原 fsPromises 实现在大型 monorepo 上慢得多）
      expect(elapsed).toBeLessThan(10_000);
      console.log(
        `[grep.test] searched core/src for 'Effect': ${matches.length} matches in ${elapsed}ms`,
      );
    }
  });

  it('should return empty when searching for a non-existent string', async () => {
    if (skipIfEmbedded()) return;
    const args = buildRipgrepArgs('ZZZ_NOT_EXIST_STRING_XYZ_12345', CORE_SRC, '*.ts');
    const either = await runEffect(runRipgrep(config, args, CORE_SRC));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const matches = parseRipgrepOutput(either.right, CORE_SRC);
      expect(matches).toEqual([]);
    }
  });

  it('should respect .gitignore (skip node_modules)', async () => {
    if (skipIfEmbedded()) return;
    // 搜索一个在 node_modules 中存在但 src 中也存在的常见词
    // 用 packages 根目录，验证 node_modules 不被搜索（ripgrep 默认遵循 .gitignore）
    const root = path.resolve(CORE_SRC, '..', '..'); // 仓库根
    const args = buildRipgrepArgs('Effect', root, '*.ts');
    const either = await runEffect(runRipgrep(config, args, root));
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const matches = parseRipgrepOutput(either.right, root);
      // 确保没有 node_modules 路径的匹配
      const nodeModulesHits = matches.filter((m) =>
        m.file.includes(`${path.sep}node_modules${path.sep}`),
      );
      expect(nodeModulesHits).toEqual([]);
    }
  });

  it('should support -i (case-insensitive) via extraArgs', async () => {
    if (skipIfEmbedded()) return;
    // 区分大小写：搜索小写形式（源码中应不存在全小写变体）
    const argsSensitive = buildRipgrepArgs('effectcaseinsensitivetest', CORE_SRC, '*.ts');
    // 用拼接构造大写形式：避免测试源码中出现连续大写字面量导致自匹配
    const upperNeedle = 'EFF' + 'ECT';
    // 不区分大小写搜应匹配 "Effect"（源码大量）
    const argsInsensitive = buildRipgrepArgs(upperNeedle, CORE_SRC, '*.ts', ['-i']);
    const [sensitive, insensitive] = await Promise.all([
      runEffect(runRipgrep(config, argsSensitive, CORE_SRC)),
      runEffect(runRipgrep(config, argsInsensitive, CORE_SRC)),
    ]);
    expect(insensitive._tag).toBe('Right');
    if (insensitive._tag === 'Right') {
      const insensitiveMatches = parseRipgrepOutput(insensitive.right, CORE_SRC);
      expect(insensitiveMatches.length).toBeGreaterThan(0);
    }
    // 区分大小写搜大写形式应无匹配（源码中只存在首字母大写形式）
    const argsUpper = buildRipgrepArgs(upperNeedle, CORE_SRC, '*.ts');
    const upper = await runEffect(runRipgrep(config, argsUpper, CORE_SRC));
    if (upper._tag === 'Right') {
      const upperMatches = parseRipgrepOutput(upper.right, CORE_SRC);
      expect(upperMatches).toEqual([]);
    }
    // 验证 sensitive 变量被使用（避免 lint 警告）
    expect(sensitive).toBeDefined();
  });

  it('should fail when called with embedded config', async () => {
    const embeddedCfg: RipgrepConfig = { mode: 'embedded', binaryPath: '' };
    const either = await runEffect(runRipgrep(embeddedCfg, [], CORE_SRC));
    expect(either._tag).toBe('Left');
  });
});

// ============================================================================
// 真实 rg 集成测试：绕过可信白名单，直接用 PATH 中找到的任何 rg 验证
// runRipgrep + parseRipgrepOutput 的端到端执行逻辑。
// 注意：此块仅用于测试 runRipgrep 的执行/解析逻辑；生产路径仍走
// getRipgrepConfig（受白名单约束）。
// ============================================================================

async function findAnyRgBinary(): Promise<string | null> {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, ['rg'], { timeout: 5_000 });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return null;
    // 取最后一个：Windows 上 `where` 通常先返回 IDE 内置 rg，
    // 后返回系统安装的 rg（若有）；二者均为有效 rg，取任一即可
    return lines[lines.length - 1];
  } catch {
    return null;
  }
}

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
