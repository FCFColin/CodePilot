#!/usr/bin/env bun
/**
 * 顶层发布编排脚本 (Phase 7)
 *
 * 职责: 协调 6 个发布渠道的全量推送
 *   1. npm (主包 + 12 平台子包 optionalDependencies)
 *   2. GitHub Releases (二进制归档 .zip / .tar.gz)
 *   3. GHCR Docker (linux/amd64, linux/arm64 multi-arch)
 *   4. AUR (codepilot-bin PKGBUILD)
 *   5. Homebrew tap (Codepilot.rb formula)
 *   6. Nix derivation (由 nix-hashes.yml 工作流单独维护 hash)
 *
 * 依据:
 *   - ADR-022 Option 3: Bun compile 12 目标 + Electron 6 矩阵
 *   - ADR-026 Option 1: Electron 桌面端 finalize-latest yml/json
 *   - T2.12 §7.1: 顶层 publish.ts 编排模式
 *   - T2.12 §7.3: NPM + Docker + AUR + Homebrew 推送
 *
 * 触发: 由 .github/workflows/release.yml 的 publish job 调用
 *   环境: CODEPILOT_VERSION / CODEPILOT_RELEASE / GH_REPO / AUR_KEY / GITHUB_TOKEN
 */

import { $ } from 'bun';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = fileURLToPath(new URL('..', import.meta.url));
process.chdir(__dirname);

const VERSION = process.env.CODEPILOT_VERSION ?? '';
const RELEASE = process.env.CODEPILOT_RELEASE === 'true';
const CHANNEL = process.env.CODEPILOT_CHANNEL ?? 'prod';
const GH_REPO = process.env.GH_REPO ?? '';
const AUR_KEY = process.env.AUR_KEY ?? '';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? '';
const PREVIEW = process.env.CODEPILOT_PREVIEW === 'true';

const tag = `v${VERSION}`;

if (!VERSION) {
  console.error('CODEPILOT_VERSION is required');
  process.exit(1);
}

console.log(`=== publish orchestration ===`);
console.log(`version: ${VERSION}  channel: ${CHANNEL}  release: ${RELEASE}\n`);

// ---------------------------------------------------------------------------
// Step 1: 同步全 workspace 的 version 字段
// ---------------------------------------------------------------------------

async function prepareReleaseFiles() {
  console.log('=== syncing workspace versions ===');
  const pkgjsons = await Array.fromAsync(
    new Bun.Glob('**/package.json').scan({ absolute: true }),
  ).then((arr) => arr.filter((x) => !x.includes('node_modules') && !x.includes('dist')));

  for (const file of pkgjsons) {
    let pkg = await Bun.file(file).text();
    pkg = pkg.replaceAll(/"version": "[^"]+"/g, `"version": "${VERSION}"`);
    await Bun.file(file).write(pkg);
  }
  console.log(`synced ${pkgjsons.length} package.json files`);
  await $`bun install`;
}

// ---------------------------------------------------------------------------
// Step 2: 子包发布 (npm)
// ---------------------------------------------------------------------------

async function published(name: string, version: string): Promise<boolean> {
  return (await $`npm view ${name}@${version} version`.nothrow()).exitCode === 0;
}

async function publishNpm(dir: string, name: string, version: string) {
  if (process.platform !== 'win32') await $`chmod -R 755 .`.cwd(dir);
  if (await published(name, version)) {
    console.log(`already published ${name}@${version}`);
    return;
  }
  await $`bun pm pack`.cwd(dir);
  await $`npm publish *.tgz --access public --tag ${CHANNEL}`.cwd(dir);
  console.log(`published ${name}@${version}`);
}

// ---------------------------------------------------------------------------
// Step 3: 主包 (codepilot) 聚合 + 12 平台子包
// ---------------------------------------------------------------------------

async function publishCliBinaries() {
  console.log('\n=== cli binaries ===');
  // 触发 build-standalone.ts 产出 12 目标二进制
  await $`bun ./scripts/build-standalone.ts`;

  const binaries: Record<string, string> = {};
  for (const filepath of new Bun.Glob('*/package.json').scanSync({
    cwd: './packages/codepilot/dist',
  })) {
    const pkg = await Bun.file(`./packages/codepilot/dist/${filepath}`).json();
    binaries[pkg.name] = pkg.version;
  }
  console.log('binaries:', binaries);
  const version = Object.values(binaries)[0] ?? VERSION;

  // 主包 postinstall 路由到平台子包
  await $`mkdir -p ./packages/codepilot/dist/Codepilot/bin`;
  await $`cp ./packages/codepilot/script/postinstall.mjs ./packages/codepilot/dist/Codepilot/postinstall.mjs`;
  await Bun.file(`./packages/codepilot/dist/Codepilot/LICENSE`).write(
    await Bun.file('./LICENSE').text(),
  );
  // 占位 .exe (postinstall 未运行时报错提示)
  await Bun.file(`./packages/codepilot/dist/Codepilot/bin/codepilot.exe`).write(
    [
      `echo "Error: codepilot's postinstall script was not run." >&2`,
      'echo "" >&2',
      'echo "This occurs when using --ignore-scripts during installation." >&2',
      `echo "To fix: cd node_modules/codepilot && node postinstall.mjs" >&2`,
      'exit 1',
      '',
    ].join('\n'),
  );

  await Bun.file(`./packages/codepilot/dist/Codepilot/package.json`).write(
    JSON.stringify(
      {
        name: 'codepilot',
        bin: { Codepilot: './bin/codepilot.exe' },
        scripts: { postinstall: 'node ./postinstall.mjs' },
        version,
        license: 'MIT',
        os: ['darwin', 'linux', 'win32'],
        cpu: ['arm64', 'x64'],
        optionalDependencies: binaries,
      },
      null,
      2,
    ),
  );

  // 并行发布 12 个平台子包 + 主包
  const tasks = Object.entries(binaries).map(async ([name]) => {
    await publishNpm(`./packages/codepilot/dist/${name}`, name, binaries[name]);
  });
  await Promise.all(tasks);
  await publishNpm(`./packages/codepilot/dist/Codepilot`, 'codepilot', version);
}

// ---------------------------------------------------------------------------
// Step 4: GHCR Docker multi-arch 镜像
// ---------------------------------------------------------------------------

async function publishDocker() {
  if (PREVIEW) {
    console.log('\n=== docker (skipped: preview) ===');
    return;
  }
  console.log('\n=== docker ghcr ===');
  const image = 'ghcr.io/codepilot/codepilot';
  const platforms = 'linux/amd64,linux/arm64';
  const tags = [`${image}:${VERSION}`, `${image}:${CHANNEL}`];
  const tagFlags = tags.flatMap((t) => ['-t', t]);
  await $`docker buildx build --platform ${platforms} ${tagFlags} --push .`;
  console.log(`pushed ${image}:${VERSION}`);
}

// ---------------------------------------------------------------------------
// Step 5: 计算 SHA256 (供 AUR / Homebrew 模板使用)
// ---------------------------------------------------------------------------

async function computeShas() {
  const arm64Sha =
    await $`sha256sum ./packages/codepilot/dist/Codepilot-linux-arm64.tar.gz | cut -d' ' -f1`
      .text()
      .then((x) => x.trim());
  const x64Sha =
    await $`sha256sum ./packages/codepilot/dist/Codepilot-linux-x64.tar.gz | cut -d' ' -f1`
      .text()
      .then((x) => x.trim());
  const macX64Sha =
    await $`sha256sum ./packages/codepilot/dist/Codepilot-darwin-x64.zip | cut -d' ' -f1`
      .text()
      .then((x) => x.trim());
  const macArm64Sha =
    await $`sha256sum ./packages/codepilot/dist/Codepilot-darwin-arm64.zip | cut -d' ' -f1`
      .text()
      .then((x) => x.trim());
  return { arm64Sha, x64Sha, macX64Sha, macArm64Sha };
}

// ---------------------------------------------------------------------------
// Step 6: AUR PKGBUILD push (codepilot-bin)
// ---------------------------------------------------------------------------

async function publishAur(shas: { arm64Sha: string; x64Sha: string }) {
  if (PREVIEW || !AUR_KEY) {
    console.log('\n=== aur (skipped) ===');
    return;
  }
  console.log('\n=== aur codepilot-bin ===');
  const [pkgver, _subver = ''] = VERSION.split(/(-.*)/, 2);
  const pkgbuild = [
    '# Maintainer: codepilot-team',
    '',
    "pkgname='codepilot-bin'",
    `pkgver=${pkgver}`,
    `_subver=${_subver}`,
    "options=('!debug' '!strip')",
    'pkgrel=1',
    "pkgdesc='AI coding agent built for the terminal.'",
    "url='https://github.com/codepilot/cli'",
    "arch=('aarch64' 'x86_64')",
    "license=('MIT')",
    "provides=('Codepilot')",
    "conflicts=('Codepilot')",
    "depends=('ripgrep')",
    '',
    `source_aarch64=("\${pkgname}_\${pkgver}_aarch64.tar.gz::https://github.com/codepilot/cli/releases/download/v\${pkgver}\${_subver}/Codepilot-linux-arm64.tar.gz")`,
    `sha256sums_aarch64=('${shas.arm64Sha}')`,
    '',
    `source_x86_64=("\${pkgname}_\${pkgver}_x86_64.tar.gz::https://github.com/codepilot/cli/releases/download/v\${pkgver}\${_subver}/Codepilot-linux-x64.tar.gz")`,
    `sha256sums_x86_64=('${shas.x64Sha}')`,
    '',
    'package() {',
    '  install -Dm755 ./Codepilot "${pkgdir}/usr/bin/Codepilot"',
    '}',
    '',
  ].join('\n');

  for (let i = 0; i < 30; i++) {
    try {
      await $`rm -rf ./packages/codepilot/dist/aur-codepilot-bin`;
      await $`git clone ssh://aur@aur.archlinux.org/codepilot-bin.git ./packages/codepilot/dist/aur-codepilot-bin`;
      await $`cd ./packages/codepilot/dist/aur-codepilot-bin && git checkout master`;
      await Bun.file(`./packages/codepilot/dist/aur-codepilot-bin/PKGBUILD`).write(pkgbuild);
      await $`cd ./packages/codepilot/dist/aur-codepilot-bin && makepkg --printsrcinfo > .SRCINFO`;
      await $`cd ./packages/codepilot/dist/aur-codepilot-bin && git add PKGBUILD .SRCINFO`;
      if (
        (
          await $`cd ./packages/codepilot/dist/aur-codepilot-bin && git diff --cached --quiet`.nothrow()
        ).exitCode === 0
      )
        break;
      await $`cd ./packages/codepilot/dist/aur-codepilot-bin && git commit -m "Update to v${VERSION}"`;
      await $`cd ./packages/codepilot/dist/aur-codepilot-bin && git push`;
      break;
    } catch {
      continue;
    }
  }
  console.log('aur codepilot-bin updated');
}

// ---------------------------------------------------------------------------
// Step 7: Homebrew formula push (Codepilot.rb)
// ---------------------------------------------------------------------------

async function publishHomebrew(shas: {
  arm64Sha: string;
  x64Sha: string;
  macX64Sha: string;
  macArm64Sha: string;
}) {
  if (PREVIEW || !GITHUB_TOKEN) {
    console.log('\n=== homebrew (skipped) ===');
    return;
  }
  console.log('\n=== homebrew tap ===');
  const formula = [
    '# typed: false',
    '# frozen_string_literal: true',
    '',
    'class Codepilot < Formula',
    `  desc "AI coding agent built for the terminal."`,
    `  homepage "https://github.com/codepilot/cli"`,
    `  version "${VERSION.split('-')[0]}"`,
    '',
    `  depends_on "ripgrep"`,
    '',
    '  on_macos do',
    '    if Hardware::CPU.intel?',
    `      url "https://github.com/codepilot/cli/releases/download/v${VERSION}/Codepilot-darwin-x64.zip"`,
    `      sha256 "${shas.macX64Sha}"`,
    '      def install',
    '        bin.install "Codepilot"',
    '      end',
    '    end',
    '    if Hardware::CPU.arm?',
    `      url "https://github.com/codepilot/cli/releases/download/v${VERSION}/Codepilot-darwin-arm64.zip"`,
    `      sha256 "${shas.macArm64Sha}"`,
    '      def install',
    '        bin.install "Codepilot"',
    '      end',
    '    end',
    '  end',
    '',
    '  on_linux do',
    '    if Hardware::CPU.intel? and Hardware::CPU.is_64_bit?',
    `      url "https://github.com/codepilot/cli/releases/download/v${VERSION}/Codepilot-linux-x64.tar.gz"`,
    `      sha256 "${shas.x64Sha}"`,
    '      def install',
    '        bin.install "Codepilot"',
    '      end',
    '    end',
    '    if Hardware::CPU.arm? and Hardware::CPU.is_64_bit?',
    `      url "https://github.com/codepilot/cli/releases/download/v${VERSION}/Codepilot-linux-arm64.tar.gz"`,
    `      sha256 "${shas.arm64Sha}"`,
    '      def install',
    '        bin.install "Codepilot"',
    '      end',
    '    end',
    '  end',
    'end',
    '',
  ].join('\n');

  const tap = `https://x-access-token:${GITHUB_TOKEN}@github.com/codepilot/homebrew-tap.git`;
  await $`rm -rf ./packages/codepilot/dist/homebrew-tap`;
  await $`git clone ${tap} ./packages/codepilot/dist/homebrew-tap`;
  await Bun.file('./packages/codepilot/dist/homebrew-tap/Codepilot.rb').write(formula);
  await $`cd ./packages/codepilot/dist/homebrew-tap && git add Codepilot.rb`;
  if (
    (await $`cd ./packages/codepilot/dist/homebrew-tap && git diff --cached --quiet`.nothrow())
      .exitCode !== 0
  ) {
    await $`cd ./packages/codepilot/dist/homebrew-tap && git commit -m "Update to v${VERSION}"`;
    await $`cd ./packages/codepilot/dist/homebrew-tap && git push`;
    console.log('homebrew tap updated');
  } else {
    console.log('homebrew tap unchanged');
  }
}

// ---------------------------------------------------------------------------
// Step 8: Electron updater 元数据 (latest.yml / latest-mac.yml / latest-linux.yml)
// ---------------------------------------------------------------------------

async function finalizeElectronLatest() {
  if (!RELEASE) return;
  console.log('\n=== electron latest yml/json ===');
  await $`bun ./packages/desktop/scripts/finalize-latest-json.ts`;
  await $`bun ./packages/desktop/scripts/finalize-latest-yml.ts`;
}

// ---------------------------------------------------------------------------
// Step 9: Git tag + dev 分支同步 + 取消 draft
// ---------------------------------------------------------------------------

async function finalizeGitTag() {
  if (!RELEASE || PREVIEW) return;
  console.log('\n=== git tag + dev sync ===');
  await $`git fetch origin --tags`;
  await $`git switch --detach`;
  await $`git commit -am "release: ${tag}"`;
  await $`git tag -d ${tag}`.nothrow();
  await $`git tag ${tag}`;
  await $`git push origin refs/tags/${tag} --force-with-lease --no-verify`;
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  await $`git fetch origin`;
  await $`git checkout -B dev origin/dev`;
  await prepareReleaseFiles();
  await $`git commit -am "sync release versions for ${tag}"`;
  await $`git push origin HEAD:dev --no-verify`;
  if (GH_REPO) {
    await $`gh release edit ${tag} --draft=false --repo ${GH_REPO}`;
  }
}

// ---------------------------------------------------------------------------
// 主流程编排
// ---------------------------------------------------------------------------

if (RELEASE && !PREVIEW) {
  await $`git fetch origin --tags`;
  await $`git switch --detach`;
}

await prepareReleaseFiles();
await publishCliBinaries();
await publishDocker();

const shas = await computeShas();
await publishAur(shas);
await publishHomebrew(shas);
await finalizeElectronLatest();
await finalizeGitTag();

console.log(`\n=== publish orchestration done ===`);
console.log(`version: ${VERSION}  channels: npm + github + ghcr + aur + homebrew + nix`);
