// @codepilot/desktop - 渲染进程入口 (ADR-026 Option 1)
//
// 参考: OpenCode packages/desktop/src/renderer/index.tsx
// 设计: 渲染进程仅通过 window.api (preload 暴露) 与主进程通信 (AGENTS.md)。
//       渲染层未来若采用 SolidJS, 将与 @opencode-ai/app + @opencode-ai/ui 等价。
//
// 注意: 实际打包需 CI 环境 (electron + vite 安装), 本文件仅为代码骨架。
//       当前为最小 DOM 渲染骨架, 不依赖 React/SolidJS, 等待 Phase 4 后续 UI 设计。

import type { ElectronAPI } from "./preload"

declare global {
  interface Window {
    api: ElectronAPI
  }
}

const root = document.getElementById("root")
if (!(root instanceof HTMLElement)) {
  throw new Error("[renderer] #root element not found")
}

// ─── 启动: 等待主进程 sidecar 就绪后渲染首屏 ───────────────────────────
async function bootstrap() {
  // 监听 deep links (codepilot:// 协议)
  window.api.onDeepLink((urls) => {
    console.log("[renderer] deep links received", urls)
    // TODO: 路由到合适的页面 (Phase 4 后续)
  })

  // 监听菜单命令 (macOS application menu)
  window.api.onMenuCommand((id) => {
    console.log("[renderer] menu command", id)
    // TODO: 触发命令 (Phase 4 后续, 对接 @codepilot/core/commands)
  })

  // 等待 sidecar (utilityProcess.fork 内嵌, T2.6 §1.4) 就绪
  try {
    const server = await window.api.awaitInitialization()
    console.log("[renderer] sidecar ready", server.url)
    renderSplash(server.url)
  } catch (error) {
    console.error("[renderer] sidecar initialization failed", error)
    renderSplash("Initialization failed — see logs")
  }
}

function renderSplash(label: string) {
  if (!root) return
  root.innerHTML = `
    <div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0d1117;color:#e6edf3;font-family:system-ui,sans-serif">
      <h1 style="margin:0 0 0.5rem 0;font-size:1.5rem">CodePilot Desktop</h1>
      <p style="margin:0;opacity:0.7">${label}</p>
    </div>
  `
}

void bootstrap()
