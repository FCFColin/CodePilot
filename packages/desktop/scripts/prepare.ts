#!/usr/bin/env bun
/**
 * Desktop 构建前置准备脚本 (Phase 7 Release Pipeline)
 *
 * 在 electron-builder 之前运行，确保所有必需的源文件存在，
 * 并生成 build manifest 供后续构建步骤使用。
 *
 * 被 .github/workflows/release.yml 的 build-electron job 调用：
 *   working-directory: packages/desktop
 *   run: bun ./scripts/prepare.ts
 *
 * 环境变量:
 *   CODEPILOT_VERSION       — 当前发布版本号
 *   CODEPILOT_CLI_ARTIFACT  — CLI artifact 名称 (codepilot-cli 或 codepilot-cli-windows-signed)
 *   RUST_TARGET             — Rust 交叉编译目标 (如 x86_64-apple-darwin)
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgDir = path.resolve(__dirname, '..');
process.chdir(pkgDir);

// ============================================================================
// 构建前置检查
// ============================================================================

/** 必需的源文件列表（相对于 packages/desktop/） */
const REQUIRED_FILES = [
  'src/sidecar-entry.ts',
  'src/main.ts',
  'src/preload.ts',
  'src/renderer-entry.tsx',
  'src/index.html',
  'electron.vite.config.ts',
  'electron-builder.yml',
  'tsconfig.json',
  'package.json',
] as const;

interface BuildManifest {
  readonly version: string;
  readonly cliArtifact: string;
  readonly rustTarget: string;
  readonly timestamp: string;
  readonly files: ReadonlyArray<{ path: string; exists: boolean }>;
}

async function main(): Promise<void> {
  const version = process.env.CODEPILOT_VERSION ?? '0.0.0-dev';
  const cliArtifact = process.env.CODEPILOT_CLI_ARTIFACT ?? 'codepilot-cli';
  const rustTarget = process.env.RUST_TARGET ?? '';

  console.log('=== desktop prepare ===');
  console.log(`version:     ${version}`);
  console.log(`cliArtifact: ${cliArtifact}`);
  console.log(`rustTarget:  ${rustTarget}`);

  // 1. 检查所有必需文件
  console.log('\n--- checking required files ---');
  const fileChecks = REQUIRED_FILES.map((relPath) => {
    const absPath = path.join(pkgDir, relPath);
    const exists = existsSync(absPath);
    const status = exists ? '✓' : '✗';
    console.log(`  ${status} ${relPath}`);
    return { path: relPath, exists };
  });

  const missing = fileChecks.filter((f) => !f.exists);
  if (missing.length > 0) {
    console.error(`\n错误: 缺少 ${missing.length} 个必需文件:`);
    for (const f of missing) {
      console.error(`  - ${f.path}`);
    }
    process.exit(1);
  }

  // 2. 检查 CLI artifact 目录（如果是从 CI 下载的）
  const cliArtifactDir = path.resolve(pkgDir, '..', 'cli', 'dist');
  if (existsSync(cliArtifactDir)) {
    console.log(`\n--- CLI artifact directory ---`);
    console.log(`  ✓ ${path.relative(pkgDir, cliArtifactDir)}`);
  } else {
    console.log(`\n--- CLI artifact directory (not found, will use local build) ---`);
  }

  // 3. 生成 build manifest
  const manifest: BuildManifest = {
    version,
    cliArtifact,
    rustTarget,
    timestamp: new Date().toISOString(),
    files: fileChecks,
  };

  const manifestPath = path.join(pkgDir, 'build-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`\n--- build manifest ---`);
  console.log(`  written to: ${path.relative(pkgDir, manifestPath)}`);

  console.log('\n=== desktop prepare done ===');
}

main().catch((e) => {
  console.error(`\n准备失败: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
