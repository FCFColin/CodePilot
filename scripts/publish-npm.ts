#!/usr/bin/env bun
/**
 * npm 源码包发布脚本 (P8-3) — @codepilot/cli 发布到 npm registry
 *
 * 与 scripts/publish.ts (Phase 7 二进制编排) 互补:
 *   - publish.ts     → 编译二进制 + 12 平台子包 + Docker/AUR/Homebrew (CI 编排)
 *   - publish-npm.ts → @codepilot/cli 源码包 (dist/) 开发者本地发布
 *
 * 流程: 检查版本 → (可选 bump) → 构建 → 测试 → npm publish
 *
 * 用法:
 *   bun ./scripts/publish-npm.ts                           # 发布当前版本 (prod tag)
 *   bun ./scripts/publish-npm.ts --dry-run                 # 试运行 (npm publish --dry-run)
 *   bun ./scripts/publish-npm.ts --tag beta                # 发布到 beta dist-tag
 *   bun ./scripts/publish-npm.ts --bump patch              # patch +1 后发布
 *   bun ./scripts/publish-npm.ts --bump minor --tag beta   # minor +1, beta tag
 *   bun ./scripts/publish-npm.ts --skip-test               # 跳过测试
 *   bun ./scripts/publish-npm.ts --skip-build              # 跳过构建 (使用已有 dist/)
 *   bun ./scripts/publish-npm.ts --package packages/cli    # 指定包目录 (默认 packages/cli)
 *   bun ./scripts/publish-npm.ts --help                    # 显示帮助
 */

import { $ } from 'bun';
import { fileURLToPath } from 'url';
import path from 'path';

// ============================================================================
// 类型定义
// ============================================================================

export type BumpType = 'patch' | 'minor' | 'major';

export interface PublishArgs {
  /** 试运行 (不实际发布) */
  dryRun: boolean;
  /** npm dist-tag (默认 latest) */
  tag: string;
  /** 版本升级类型 */
  bump?: BumpType;
  /** 跳过构建步骤 */
  skipBuild: boolean;
  /** 跳过测试步骤 */
  skipTest: boolean;
  /** 目标包目录 (相对仓库根) */
  packageDir: string;
  /** 显示帮助 */
  help: boolean;
}

// ============================================================================
// 参数解析 (纯函数, 可测试)
// ============================================================================

const HELP_TEXT = `npm 源码包发布脚本 (P8-3)

用法:
  bun ./scripts/publish-npm.ts [options]

选项:
  --dry-run              试运行 (npm publish --dry-run, 不实际发布)
  --tag <name>           npm dist-tag (默认: latest)
  --bump <type>          版本升级: patch | minor | major
  --skip-build           跳过构建步骤
  --skip-test            跳过测试步骤
  --package <dir>        目标包目录 (默认: packages/cli)
  -h, --help             显示帮助`;

export function parsePublishArgs(argv: ReadonlyArray<string> = process.argv.slice(2)): PublishArgs {
  const args: {
    dryRun: boolean;
    tag: string;
    bump?: BumpType;
    skipBuild: boolean;
    skipTest: boolean;
    packageDir: string;
    help: boolean;
  } = {
    dryRun: false,
    tag: 'latest',
    bump: undefined,
    skipBuild: false,
    skipTest: false,
    packageDir: 'packages/cli',
    help: false,
  };

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i]!;
    switch (arg) {
      case '-h':
      case '--help':
        args.help = true;
        i++;
        break;
      case '--dry-run':
        args.dryRun = true;
        i++;
        break;
      case '--skip-build':
        args.skipBuild = true;
        i++;
        break;
      case '--skip-test':
        args.skipTest = true;
        i++;
        break;
      case '--tag': {
        const value = argv[i + 1];
        if (!value || value.startsWith('-')) {
          throw new Error(`选项 ${arg} 需要一个值`);
        }
        args.tag = value;
        i += 2;
        break;
      }
      case '--bump': {
        const value = argv[i + 1];
        if (!value || value.startsWith('-')) {
          throw new Error(`选项 ${arg} 需要一个值`);
        }
        if (value !== 'patch' && value !== 'minor' && value !== 'major') {
          throw new Error(`--bump 仅支持 patch | minor | major, 收到: ${value}`);
        }
        args.bump = value as BumpType;
        i += 2;
        break;
      }
      case '--package': {
        const value = argv[i + 1];
        if (!value || value.startsWith('-')) {
          throw new Error(`选项 ${arg} 需要一个值`);
        }
        args.packageDir = value;
        i += 2;
        break;
      }
      default:
        if (arg.startsWith('-')) {
          throw new Error(`未知选项: ${arg}`);
        }
        i++;
        break;
    }
  }

  return args as PublishArgs;
}

// ============================================================================
// 版本号管理 (纯函数, 可测试)
// ============================================================================

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/;

/**
 * 将 semver 字符串解析为组件.
 * @returns [major, minor, patch, prerelease?] 或 null (无效版本)
 */
export function parseSemver(version: string): [number, number, number, string?] | null {
  const m = version.match(SEMVER_RE);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4]];
}

/**
 * 升级 semver 版本号.
 *
 * - patch: 1.2.3 → 1.2.4
 * - minor: 1.2.3 → 1.3.0
 * - major: 1.2.3 → 2.0.0
 *
 * 预发布后缀 (-beta.1 等) 在升级时被清除.
 */
export function bumpVersion(version: string, type: BumpType): string {
  const parsed = parseSemver(version);
  if (!parsed) {
    throw new Error(`无效的 semver 版本号: ${version}`);
  }
  const [major, minor, patch] = parsed;
  switch (type) {
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'major':
      return `${major + 1}.0.0`;
  }
}

// ============================================================================
// package.json 读写
// ============================================================================

export interface PackageJson {
  name: string;
  version: string;
  [key: string]: unknown;
}

export async function readPackageJson(dir: string): Promise<PackageJson> {
  const file = path.join(dir, 'package.json');
  return Bun.file(file).json();
}

export async function writePackageJson(dir: string, pkg: PackageJson): Promise<void> {
  const file = path.join(dir, 'package.json');
  await Bun.write(file, JSON.stringify(pkg, null, 2) + '\n');
}

// ============================================================================
// npm registry 检查
// ============================================================================

/**
 * 检查指定版本的包是否已发布到 npm.
 * @returns true 表示已发布
 */
export async function isVersionPublished(name: string, version: string): Promise<boolean> {
  const result = await $`npm view ${name}@${version} version`.nothrow();
  return result.exitCode === 0;
}

// ============================================================================
// 构建 / 测试 / 发布
// ============================================================================

export async function runBuild(dir: string): Promise<void> {
  console.log(`\n=== build (${dir}) ===`);
  await $`bun run build`.cwd(dir);
}

export async function runTest(dir: string): Promise<void> {
  console.log(`\n=== test (${dir}) ===`);
  await $`bun run test`.cwd(dir);
}

export async function runPublish(
  dir: string,
  options: { dryRun: boolean; tag: string; access: string },
): Promise<void> {
  console.log(`\n=== npm publish (${dir}) ===`);
  console.log(`  tag: ${options.tag}  dry-run: ${options.dryRun}  access: ${options.access}`);
  const flags: string[] = ['--access', options.access, '--tag', options.tag];
  if (options.dryRun) {
    flags.push('--dry-run');
  }
  await $`npm publish ${flags}`.cwd(dir);
}

// ============================================================================
// 主流程
// ============================================================================

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

async function main(): Promise<void> {
  const args = parsePublishArgs();

  if (args.help) {
    console.log(HELP_TEXT);
    process.exit(0);
  }

  const pkgDir = path.resolve(repoRoot, args.packageDir);
  const pkg = await readPackageJson(pkgDir);

  console.log(`=== publish-npm ===`);
  console.log(`package: ${pkg.name}`);
  console.log(`version: ${pkg.version}`);
  console.log(`dir:     ${pkgDir}`);

  // --- Step 1: 版本号升级 (可选) ---
  if (args.bump) {
    const newVersion = bumpVersion(pkg.version, args.bump);
    console.log(`\n=== bump: ${pkg.version} → ${newVersion} (${args.bump}) ===`);
    pkg.version = newVersion;
    await writePackageJson(pkgDir, pkg);
  }

  // --- Step 2: 检查版本是否已发布 ---
  if (!args.dryRun) {
    const published = await isVersionPublished(pkg.name, pkg.version);
    if (published) {
      console.error(`\n错误: ${pkg.name}@${pkg.version} 已发布到 npm, 跳过.`);
      process.exit(1);
    }
  } else {
    console.log(`\n(dry-run: 跳过 npm registry 版本检查)`);
  }

  // --- Step 3: 构建 ---
  if (!args.skipBuild) {
    await runBuild(pkgDir);
  } else {
    console.log(`\n=== build (skipped) ===`);
  }

  // --- Step 4: 测试 ---
  if (!args.skipTest) {
    await runTest(pkgDir);
  } else {
    console.log(`\n=== test (skipped) ===`);
  }

  // --- Step 5: 发布 ---
  await runPublish(pkgDir, {
    dryRun: args.dryRun,
    tag: args.tag,
    access: 'public',
  });

  console.log(`\n=== publish-npm done ===`);
  console.log(`package: ${pkg.name}@${pkg.version}  tag: ${args.tag}  dry-run: ${args.dryRun}`);
}

// 入口
main().catch((e) => {
  console.error(`\n发布失败: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
