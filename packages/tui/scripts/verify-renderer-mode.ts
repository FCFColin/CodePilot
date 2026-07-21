// verify-renderer-mode.ts — Node/Bun 可运行的渲染器三态检测验证脚本
// 用途: CI 三态降级测试 (T2.4 / audit-v2 #13)
//
// 编译 (bun → node 兼容输出):
//   bun build packages/tui/scripts/verify-renderer-mode.ts \
//     --outfile packages/tui/scripts/out/verify-renderer-mode.js --target node
//
// 运行:
//   node packages/tui/scripts/out/verify-renderer-mode.js <expected-mode>
//
// expected-mode 取值:
//   - "bun-native": 期望 Bun 运行时检测到 bun:ffi
//   - "ffi":        期望 Node 26+ 检测到 node:ffi（需 --experimental-ffi flag）
//   - "fallback":   期望降级为 fallback ANSI 渲染器
//   - "any":        接受任意三态（仅打印检测结果）
//
// 降级容忍: 当 expected="ffi" 但实际 mode="fallback" 时判 PASS
// （node:ffi 在 Node 26 仍为 Stability:1-Experimental，可能因 flag/平台缺失降级）。

import { detectRenderer } from '../src/renderer-detector';

async function main(): Promise<void> {
  const expected = process.argv[2] ?? 'any';
  const info = await detectRenderer();

  const isBun = typeof process.versions.bun === 'string';
  const runtime = isBun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`;

  console.log(`[renderer] mode=${info.mode} available=${info.available} runtime=${runtime}`);
  if (info.reason) {
    console.log(`[renderer] reason=${info.reason}`);
  }

  if (expected === 'any') {
    console.log(`[renderer] PASS (any mode accepted, got ${info.mode})`);
    return;
  }

  // ffi 降级容忍: node:ffi 实验性，未加 --experimental-ffi 或平台不支持时降级为 fallback
  if (expected === 'ffi' && info.mode === 'fallback') {
    console.log(
      `[renderer] PASS (ffi degraded to fallback — node:ffi requires --experimental-ffi, ADR-023)`,
    );
    return;
  }

  if (info.mode === expected) {
    console.log(`[renderer] PASS (mode=${info.mode})`);
    return;
  }

  console.error(`[renderer] FAIL: expected ${expected}, got ${info.mode}`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.error(`[renderer] ERROR: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
