// context/Platform.tsx — Platform 抽象 (包装 window.api)
// 对应 OpenCode renderer/index.tsx 的 createPlatform
//
// 设计:
//   - 将 window.api (contextBridge 暴露) 包装为 Platform 接口
//   - 提供 usePlatform() hook (基于 SolidJS createContext + useContext)
//   - window.api 不存在时抛错 (由 App.tsx 的 ErrorBoundary 捕获显示 FatalError)
//
// 解耦目的: renderer 不直接访问 window.api, 而是通过 Platform 接口。
// 未来可扩展 web 实现 (同一套 UI 跑 web/desktop)。

import { createContext, useContext, type ParentProps } from "solid-js"
import type { ElectronAPI } from "../../preload"

export interface Platform {
  readonly api: ElectronAPI
  readonly platform: "desktop"
}

const PlatformContext = createContext<Platform>()

/**
 * 获取当前 Platform。
 * 必须在 PlatformProvider 内部调用, 否则抛错。
 */
export function usePlatform(): Platform {
  const ctx = useContext(PlatformContext)
  if (!ctx) {
    throw new Error("usePlatform must be used within PlatformProvider")
  }
  return ctx
}

/**
 * 从 window.api 获取 ElectronAPI 实例。
 * 不存在时抛错 (含诊断信息), 由 ErrorBoundary 捕获。
 */
function resolveApi(): ElectronAPI {
  const api = (window as unknown as { api?: ElectronAPI }).api
  if (!api) {
    throw new Error(
      "window.api 不可用 — preload 脚本未加载或 contextBridge 失败。\n" +
        "可能原因:\n" +
        "1. preload 路径不匹配\n" +
        "2. sandbox 限制\n" +
        "3. contextBridge 异常\n\n" +
        "请检查主进程日志中 preload 相关错误。",
    )
  }
  return api
}

/**
 * Platform Provider — 注入 window.api 包装为 Platform 上下文。
 * 若 window.api 不存在, 初始化时抛错 (由 ErrorBoundary 捕获渲染 FatalError)。
 */
export function PlatformProvider(props: ParentProps) {
  const api = resolveApi()
  const value: Platform = { api, platform: "desktop" }
  return (
    <PlatformContext.Provider value={value}>{props.children}</PlatformContext.Provider>
  )
}
