#!/usr/bin/env bun
/**
 * Bun Standalone 二进制构建脚本 (Phase 7)
 *
 * 产出 12 个目标平台的 standalone 二进制 (内嵌 Bun 运行时, 无运行时依赖):
 *   - linux  arm64 / x64 / x64-baseline / arm64-musl / x64-musl / x64-musl-baseline
 *   - darwin  arm64 / x64 / x64-baseline
 *   - win32   arm64 / x64 / x64-baseline
 *
 * 依据:
 *   - ADR-022 Option 3 (Bun+Node 双栈): Bun 主进程提供 standalone compile
 *   - ADR-026 Option 1 (Electron): 桌面端 sidecar 复用此二进制
 *   - T2.12 §2.2: Bun.build({ compile }) 12 目标矩阵
 *
 * 用法:
 *   bun ./scripts/build-standalone.ts              # 全 12 目标
 *   bun ./scripts/build-standalone.ts --single      # 仅当前平台原生
 *   bun ./scripts/build-standalone.ts --sourcemaps   # 含 sourcemap (beta)
 *   bun ./scripts/build-standalone.ts --skip-install # 跳过原生依赖安装
 */

import { $ } from 'bun';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dir = path.resolve(__dirname, '..');
process.chdir(dir);

// 从环境变量读取版本与渠道 (由 CI version job 注入)
const VERSION = process.env.CODEPILOT_VERSION ?? '0.0.0-dev';
const CHANNEL = process.env.CODEPILOT_CHANNEL ?? 'dev';
const GH_REPO = process.env.GH_REPO ?? '';
const RELEASE = process.env.CODEPILOT_RELEASE === 'true';

const singleFlag = process.argv.includes('--single');
const baselineFlag = process.argv.includes('--baseline');
const skipInstall = process.argv.includes('--skip-install');
const sourcemapsFlag = process.argv.includes('--sourcemaps');

// 主包名 (与 packages/codepilot/package.json 一致)
const PKG_NAME = 'codepilot';

// ---------------------------------------------------------------------------
// 12 个目标平台矩阵 (3 OS × 多 arch × glibc/musl × avx2/baseline)
// 与 opencode-temp/repo/packages/codepilot/script/build.ts allTargets 对齐
// ---------------------------------------------------------------------------

interface BuildTarget {
  os: string;
  arch: 'arm64' | 'x64';
  abi?: 'musl';
  avx2?: false;
}

const allTargets: BuildTarget[] = [
  { os: 'linux', arch: 'arm64' },
  { os: 'linux', arch: 'x64' },
  { os: 'linux', arch: 'x64', avx2: false },
  { os: 'linux', arch: 'arm64', abi: 'musl' },
  { os: 'linux', arch: 'x64', abi: 'musl' },
  { os: 'linux', arch: 'x64', abi: 'musl', avx2: false },
  { os: 'darwin', arch: 'arm64' },
  { os: 'darwin', arch: 'x64' },
  { os: 'darwin', arch: 'x64', avx2: false },
  { os: 'win32', arch: 'arm64' },
  { os: 'win32', arch: 'x64' },
  { os: 'win32', arch: 'x64', avx2: false },
];

// --single 模式仅构建当前平台原生二进制 (跳过 baseline/musl 以减少 flaky)
const targets = singleFlag
  ? allTargets.filter((item) => {
      if (item.os !== process.platform || item.arch !== process.arch) return false;
      if (item.avx2 === false) return baselineFlag;
      if (item.abi !== undefined) return false;
      return true;
    })
  : allTargets;

console.log(`=== build-standalone ===`);
console.log(`version: ${VERSION}  channel: ${CHANNEL}`);
console.log(`targets: ${targets.length} (single=${singleFlag})\n`);

await $`rm -rf dist`;

// 安装跨平台原生依赖 (OpenTUI / parcel watcher / fff-bun)
if (!skipInstall) {
  console.log('installing native dependencies for all platforms...');
  await $`bun install --os="*" --cpu="*" @opentui/core`;
  await $`bun install --os="*" --cpu="*" @parcel/watcher`;
  await $`bun install --os="*" --cpu="*" @ff-labs/fff-bun`;
}

const binaries: Record<string, string> = {};

for (const item of targets) {
  const name = [
    PKG_NAME,
    // win32 在 npm 发布时改名为 windows (避免 npm 平台名校验)
    item.os === 'win32' ? 'windows' : item.os,
    item.arch,
    item.avx2 === false ? 'baseline' : undefined,
    item.abi === undefined ? undefined : item.abi,
  ]
    .filter(Boolean)
    .join('-');

  console.log(`building ${name}`);
  await $`mkdir -p dist/${name}/bin`;

  // Bun compile target 内嵌 Bun 运行时, 产出 standalone 可执行文件
  const bunfsRoot = item.os === 'win32' ? 'B:/~BUN/root/' : '/$bunfs/root/';

  await Bun.build({
    conditions: ['bun', 'node'],
    tsconfig: './tsconfig.json',
    external: ['node-gyp'],
    format: 'esm',
    minify: true,
    sourcemap: sourcemapsFlag ? 'linked' : 'none',
    splitting: true,
    compile: {
      autoloadBunfig: false,
      autoloadDotenv: false,
      autoloadTsconfig: true,
      autoloadPackageJson: true,
      target: name.replace(PKG_NAME, 'bun') as never,
      outfile: `dist/${name}/bin/codepilot`,
      execArgv: [`--user-agent=codepilot/${VERSION}`, '--use-system-ca', '--'],
      windows: {},
    },
    entrypoints: ['./packages/codepilot/src/index.ts'],
    define: {
      CODEPILOT_VERSION: `'${VERSION}'`,
      CODEPILOT_CHANNEL: `'${CHANNEL}'`,
      CODEPILOT_LIBC: item.os === 'linux' ? `'${item.abi ?? 'glibc'}'` : '',
      FFF_LIBC: JSON.stringify(item.abi === 'musl' ? 'musl' : 'gnu'),
      ...(item.os === 'linux'
        ? { 'process.env.OPENTUI_LIBC': JSON.stringify(item.abi ?? 'glibc') }
        : {}),
    },
  });

  // Smoke test: 仅对当前平台二进制验证 --version
  if (item.os === process.platform && item.arch === process.arch && !item.abi) {
    const binaryPath = `dist/${name}/bin/codepilot`;
    console.log(`smoke test: ${binaryPath} --version`);
    try {
      const out = await $`${binaryPath} --version`.text();
      console.log(`smoke test passed: ${out.trim()}`);
    } catch (e) {
      console.error(`smoke test failed for ${name}:`, e);
      process.exit(1);
    }
  }

  // 每个目标产出独立 package.json (声明 os/cpu/libc, 供 npm optionalDependencies 路由)
  await Bun.file(`dist/${name}/package.json`).write(
    JSON.stringify(
      {
        name,
        version: VERSION,
        preferUnplugged: true,
        os: [item.os],
        cpu: [item.arch],
        ...(item.abi ? { libc: [item.abi] } : {}),
      },
      null,
      2,
    ),
  );
  binaries[name] = VERSION;
}

// Release 模式: 归档并上传 GitHub Release
if (RELEASE) {
  console.log('\n=== archiving binaries ===');
  for (const key of Object.keys(binaries)) {
    if (key.includes('linux')) {
      await $`tar -czf ./dist/${key}.tar.gz *`.cwd(`dist/${key}/bin`);
    } else {
      await $`zip -r ./dist/${key}.zip *`.cwd(`dist/${key}/bin`);
    }
  }
  if (GH_REPO) {
    await $`gh release upload v${VERSION} ./dist/*.zip ./dist/*.tar.gz --clobber --repo ${GH_REPO}`;
  } else {
    console.log('GH_REPO not set, skipping release upload');
  }
}

console.log(`\n=== build-standalone done ===`);
console.log(`binaries: ${Object.keys(binaries).length}`);
export { binaries };
