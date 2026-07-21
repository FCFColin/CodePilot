// @codepilot/desktop - electron-vite 配置 (ADR-026 Option 1, Electron 42+)
//
// 修复: P1-C01 (audit-findings.md L241-246) — electron-vite build 因配置缺失而失败。
// 参考: electron-vite 5.x (https://electron-vite.org/guide/)
//
// 入口适配本包扁平结构 (非 OpenCode 的 src/main/index.ts 嵌套式):
//   - main:     src/main.ts           (Electron 主进程)
//   - main:     src/sidecar-entry.ts  (sidecar 子进程入口, T5.2 / #23)
//   - preload:  src/preload.ts        (contextBridge 预加载脚本)
//   - renderer: src/index.html        (渲染进程 HTML 入口, 加载 src/renderer.ts)

import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import tailwindcss from '@tailwindcss/vite';

// IDE 环境 (如 CatPaw) 可能设置 ELECTRON_RUN_AS_NODE=1, 导致 Electron 以
// Node.js 模式运行而非应用模式。此处清除该变量, 确保 Electron 正常启动。
delete process.env.ELECTRON_RUN_AS_NODE;

// P5-2/fix-launcher-rendering: @codepilot/core 的 bundled skills 直接 import './xxx.md',
// 依赖 tsup/esbuild text loader 将 .md 作为字符串内联.
// electron-vite 默认 Rollup 解析器把 .md 当作 JS 解析会抛 "left-hand side of assignment" 错误.
// 此插件在 load 阶段拦截 .md 文件, 返回 default export 字符串, 跳过 JS 解析.
function rawMarkdownPlugin(): Plugin {
  return {
    name: 'codepilot-raw-markdown',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('.md')) return null;
      const content = readFileSync(id, 'utf-8');
      return `export default ${JSON.stringify(content)}`;
    },
  };
}

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        // ESM 依赖 (electron-context-menu → electron-dl) 使用
        // import { BrowserWindow } from 'electron' 命名导入,
        // 在 Node.js ESM 加载器中不兼容 CJS 的 electron 模块。
        // 将其打包进 bundle, 由 Vite 在构建时处理 CJS 互操作。
        exclude: [
          'electron-context-menu',
          'electron-dl',
          'electron-store',
          // P5-2/fix-launcher-rendering: @codepilot/* 为 ESM-only workspace 包,
          // CJS bundle require() 一个仅导出 ESM 的包会抛 ERR_PACKAGE_PATH_NOT_EXPORTED.
          // 将其打包进 bundle, 避免 main/sidecar 入口 require() 失败.
          '@codepilot/core',
          '@codepilot/llm',
          '@codepilot/server',
          '@codepilot/db',
          '@codepilot/shared',
          '@codepilot/security',
          '@codepilot/tool',
          '@codepilot/mcp',
        ],
      }),
      rawMarkdownPlugin(),
    ],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main.ts'),
          'sidecar-entry': resolve(__dirname, 'src/sidecar-entry.ts'),
        },
        // P5-2/fix-launcher-rendering: libsql native binding 通过动态 require 加载
        // `@libsql/${target}` (libsql/index.js:26), rollup 无法静态解析,
        // 被 @rollup/plugin-commonjs 转为 commonjsRequire() 后运行时找不到模块.
        // 这里将 libsql 加载器及所有 @libsql/* 平台子包强制 external,
        // 由 Node.js 运行时从 node_modules 解析.
        external: ['libsql', '@libsql/client', /^@libsql\//],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload.ts') },
      },
    },
  },
  renderer: {
    root: 'src',
    plugins: [
      // P1-1.2: SolidJS 编译插件 (hot:false 避免 HMR 与 electron-vite 冲突)
      solidPlugin({ hot: false }),
      // P1-1.2: Tailwind CSS v4 Vite 插件
      tailwindcss(),
    ],
    build: {
      rollupOptions: {
        // P5-2: shared/image/* 中的 node:* 导入已改为懒加载动态 import (await import),
        // renderer 构建产物顶层不再携带 node:* 引用, 无需 external 配置。
        // BrowserWindow 配置为 sandbox: true + nodeIntegration: false + contextIsolation: true,
        // renderer 是纯浏览器上下文, 无法 import node:* 模块;
        // 由 sandbox preload 通过 contextBridge 暴露所需能力。
        input: { index: resolve(__dirname, 'src/index.html') },
      },
    },
  },
});
