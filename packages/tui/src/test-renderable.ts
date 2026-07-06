// 测试 Renderable - 验证 OpenTUI 渲染器可启动（ADR-023 FFI+Zig 全量路径）
// 参考 OpenCode packages/tui/src/ 下的 Renderable 用法

import { getRenderer } from "./renderer-detector"

export async function renderTest(): Promise<void> {
  const info = await getRenderer()
  console.log(`[OpenTUI] Renderer mode: ${info.mode}`)
  console.log(`[OpenTUI] Available: ${info.available}`)
  if (info.reason) {
    console.log(`[OpenTUI] Reason: ${info.reason}`)
  }
  
  if (info.mode === "ffi") {
    // FFI 路径:启动 OpenTUI 原生渲染器（ADR-023 全量）
    try {
      const opentui = await import("@opentui/core")
      console.log("[OpenTUI] FFI renderer loaded:", Object.keys(opentui).slice(0, 5))
    } catch (e) {
      console.error("[OpenTUI] FFI load failed:", (e as Error).message)
      throw new Error("FFI mode selected but @opentui/core load failed. Environment does not support ADR-023 full FFI path.")
    }
  } else {
    // unsupported:ADR-023 不降级,直接报错
    throw new Error(`OpenTUI renderer unsupported: ${info.reason}. ADR-023 requires FFI+Zig full path, no fallback.`)
  }
}

// 主入口(可独立运行)
if (import.meta.main) {
  renderTest().catch(console.error)
}