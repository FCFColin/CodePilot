// 测试 Renderable - 验证 OpenTUI 渲染器可启动（ADR-023 + T0.6 降级策略）
// 参考 OpenCode packages/tui/src/ 下的 Renderable 用法
//
// T0.6: 支持三态 (ffi / bun-native / fallback)
// - ffi / bun-native: 加载 @opentui/core 验证 native 路径
// - fallback: 验证基础 ANSI 渲染器可实例化（不加载 native addon）

import { getRenderer } from "./renderer-detector"

export async function renderTest(): Promise<void> {
  const info = await getRenderer()
  console.log(`[OpenTUI] Renderer mode: ${info.mode}`)
  console.log(`[OpenTUI] Available: ${info.available}`)
  if (info.reason) {
    console.log(`[OpenTUI] Reason: ${info.reason}`)
  }

  if (info.mode === "ffi" || info.mode === "bun-native") {
    // native 路径: 加载 @opentui/core 验证（ADR-023 全量）
    try {
      const opentui = await import("@opentui/core")
      console.log(`[OpenTUI] ${info.mode} renderer loaded:`, Object.keys(opentui).slice(0, 5))
    } catch (e) {
      console.error(`[OpenTUI] ${info.mode} load failed:`, (e as Error).message)
      throw new Error(
        `${info.mode} mode selected but @opentui/core load failed. Environment does not support ADR-023 full FFI path.`,
      )
    }
    return
  }

  // fallback 路径: 验证 FallbackRenderer 可实例化（T0.6.2）
  if (info.mode === "fallback") {
    try {
      const { FallbackRenderer } = await import("./renderers/fallback")
      const renderer = new FallbackRenderer()
      console.log("[OpenTUI] FallbackRenderer instantiated (fallback mode)")
      renderer.destroy()
      console.log("[OpenTUI] FallbackRenderer destroyed cleanly")
    } catch (e) {
      console.error("[OpenTUI] FallbackRenderer failed:", (e as Error).message)
      throw new Error(`Fallback renderer failed to initialize: ${(e as Error).message}`)
    }
    return
  }

  // 理论上不可达（T0.6 后 detectRenderer 永不返回 unsupported）
  throw new Error(`Unknown renderer mode: ${info.mode}`)
}

// 主入口(可独立运行)
if (import.meta.main) {
  renderTest().catch(console.error)
}
