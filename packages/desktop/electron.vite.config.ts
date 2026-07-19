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

import { defineConfig, externalizeDepsPlugin } from "electron-vite"
import { resolve } from "node:path"
import solidPlugin from "vite-plugin-solid"
import tailwindcss from "@tailwindcss/vite"

// IDE 环境 (如 CatPaw) 可能设置 ELECTRON_RUN_AS_NODE=1, 导致 Electron 以
// Node.js 模式运行而非应用模式。此处清除该变量, 确保 Electron 正常启动。
delete process.env.ELECTRON_RUN_AS_NODE

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        // ESM 依赖 (electron-context-menu → electron-dl) 使用
        // import { BrowserWindow } from 'electron' 命名导入,
        // 在 Node.js ESM 加载器中不兼容 CJS 的 electron 模块。
        // 将其打包进 bundle, 由 Vite 在构建时处理 CJS 互操作。
        exclude: ["electron-context-menu", "electron-dl", "electron-store"],
      }),
    ],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/main.ts"),
          "sidecar-entry": resolve(__dirname, "src/sidecar-entry.ts"),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, "src/preload.ts") },
      },
    },
  },
  renderer: {
    root: "src",
    plugins: [
      // P1-1.2: SolidJS 编译插件 (hot:false 避免 HMR 与 electron-vite 冲突)
      solidPlugin({ hot: false }),
      // P1-1.2: Tailwind CSS v4 Vite 插件
      tailwindcss(),
    ],
    build: {
      rollupOptions: {
        // P5-2: shared/image/* 导入 node: 内置模块, 在 renderer (browser) 上下文中
        // 会被 Vite 替换为空的 __vite-browser-external, 导致命名导入 (join/deflateSync 等) 失败。
        // 将这些模块标记为 external, 保留为 import 语句, 由 Electron renderer (nodeIntegration) 解析。
        external: [
          "node:path",
          "node:zlib",
          "node:child_process",
          "node:fs/promises",
          "node:os",
        ],
        input: { index: resolve(__dirname, "src/index.html") },
      },
    },
  },
})