#!/usr/bin/env bun
/**
 * 版本号管理脚本 (Phase 7 Release Pipeline)
 *
 * 计算下一个版本号，写回所有 workspace 包的 package.json，
 * 并通过 GitHub Actions outputs 暴露 version/release/tag/repo。
 *
 * 被 .github/workflows/release.yml 的 version job 调用：
 *   bun ./scripts/version.ts --bump="${{ inputs.bump || 'patch' }}"
 *
 * 用法:
 *   bun ./scripts/version.ts                     # 仅输出当前版本
 *   bun ./scripts/version.ts --bump=patch        # patch +1 并写回所有包
 *   bun ./scripts/version.ts --bump=minor        # minor +1
 *   bun ./scripts/version.ts --bump=major        # major +1
 *
 * 环境变量:
 *   GH_TOKEN  — GitHub App token (用于 tag push)
 *   GH_REPO   — GitHub repository (owner/repo)
 *
 * GitHub Actions outputs:
 *   version  — 新版本号 (如 "0.1.0")
 *   release  — 非空表示是发布 (push 到 main/dev/beta 分支)
 *   tag      — git tag 名 (如 "v0.1.0")
 *   repo     — GitHub repository (如 "codepilot/cli")
 */
import { $ } from 'bun';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
process.chdir(repoRoot);

// ============================================================================
// 参数解析
// ============================================================================

type BumpType = 'patch' | 'minor' | 'major';

function parseArgs(argv: ReadonlyArray<string>): { bump?: BumpType } {
  const result: { bump?: BumpType } = {};
  for (const arg of argv) {
    if (arg.startsWith('--bump=')) {
      const value = arg.slice('--bump='.length);
      if (value !== 'patch' && value !== 'minor' && value !== 'major') {
        throw new Error(`--bump 仅支持 patch | minor | major, 收到: ${value}`);
      }
      result.bump = value;
    }
  }
  return result;
}

// ============================================================================
// Semver 工具 (复用 publish-npm.ts 的逻辑)
// ============================================================================

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/;

function parseSemver(version: string): [number, number, number, string?] | null {
  const m = version.match(SEMVER_RE);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4]];
}

function bumpVersion(version: string, type: BumpType): string {
  const parsed = parseSemver(version);
  if (!parsed) throw new Error(`无效的 semver 版本号: ${version}`);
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
// Monorepo 版本同步
// ============================================================================

interface PackageJson {
  name: string;
  version: string;
  [key: string]: unknown;
}

/** 列出所有 workspace 包目录 */
function listWorkspacePackages(): string[] {
  const packagesDir = path.join(repoRoot, 'packages');
  return fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(packagesDir, d.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'package.json')));
}

/** 读取 package.json */
function readPackageJson(dir: string): PackageJson {
  const file = path.join(dir, 'package.json');
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

/** 写入 package.json (保持 2 空格缩进 + 末尾换行) */
function writePackageJson(dir: string, pkg: PackageJson): void {
  const file = path.join(dir, 'package.json');
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
}

// ============================================================================
// GitHub Actions output
// ============================================================================

function setOutput(key: string, value: string): void {
  const ghOutput = process.env.GITHUB_OUTPUT;
  if (ghOutput) {
    fs.appendFileSync(ghOutput, `${key}=${value}\n`);
  }
  // 同时输出到 stdout 便于本地调试
  console.log(`::set-output name=${key}::${value}`);
}

// ============================================================================
// 主流程
// ============================================================================

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // 1. 读取当前版本
  const cliPkgDir = path.join(repoRoot, 'packages', 'cli');
  const cliPkg = readPackageJson(cliPkgDir);
  const currentVersion = cliPkg.version;

  console.log(`=== version ===`);
  console.log(`current version: ${currentVersion}`);

  // 2. 计算 bump（如果有）
  let newVersion = currentVersion;
  if (args.bump) {
    newVersion = bumpVersion(currentVersion, args.bump);
    console.log(`bump: ${currentVersion} → ${newVersion} (${args.bump})`);

    // 3. 写回所有 workspace 包
    const packages = listWorkspacePackages();
    console.log(`syncing version to ${packages.length} packages...`);
    for (const dir of packages) {
      const pkg = readPackageJson(dir);
      pkg.version = newVersion;
      writePackageJson(dir, pkg);
      console.log(`  ✓ ${pkg.name}`);
    }

    // 4. 更新根 package.json
    const rootPkg = readPackageJson(repoRoot);
    rootPkg.version = newVersion;
    writePackageJson(repoRoot, rootPkg);
    console.log(`  ✓ ${rootPkg.name} (root)`);
  }

  // 5. 确定 release/tag/repo
  const tagName = `v${newVersion}`;
  const ghRepo = process.env.GH_REPO ?? '';
  const refName = process.env.GITHUB_REF_NAME ?? '';
  const isReleaseBranch = ['main', 'dev', 'beta'].includes(refName);
  // workflow_dispatch 视为 release
  const isWorkflowDispatch = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  const isRelease = isReleaseBranch || isWorkflowDispatch;

  // 6. 设置 GitHub Actions outputs
  setOutput('version', newVersion);
  setOutput('release', isRelease ? tagName : '');
  setOutput('tag', tagName);
  setOutput('repo', ghRepo);

  // 7. 如果是 release 且有 GH_TOKEN，创建并推送 tag
  if (isRelease && args.bump && process.env.GH_TOKEN) {
    console.log(`\n=== creating tag ${tagName} ===`);
    try {
      await $`git tag ${tagName}`;
      await $`git push origin ${tagName}`;
      console.log(`tag ${tagName} pushed successfully`);
    } catch (e) {
      console.error(`failed to push tag ${tagName}:`, e);
      // tag 可能已存在，不阻断流程
    }
  }

  console.log(`\n=== version done ===`);
  console.log(`version: ${newVersion}  tag: ${tagName}  release: ${isRelease ? 'yes' : 'no'}`);
}

main().catch((e) => {
  console.error(`\n版本计算失败: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
