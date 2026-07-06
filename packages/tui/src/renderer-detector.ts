// OpenTUI 渲染器探测（ADR-023 FFI+Zig 全量路径）
// 不降级,要求 FFI 必须可用。环境不满足时报错而非降级纯 JS。

export type RendererMode = "ffi" | "unsupported"

export interface RendererInfo {
  mode: RendererMode
  available: boolean
  reason?: string
}

export async function detectRenderer(): Promise<RendererInfo> {
  // 探测 Node 26+ node:ffi(ADR-022 Bun+Node 双栈,Node 子进程承载 FFI)
  try {
    const nodeVersion = process.versions.node
    const [major] = nodeVersion.split(".").map(Number)
    if (major < 26) {
      return {
        mode: "unsupported",
        available: false,
        reason: `Node.js ${nodeVersion} < 26, FFI requires Node 26+ (ADR-022). Please upgrade Node or use Bun+Node dual-stack.`,
      }
    }
    // 尝试动态导入 node:ffi
    try {
      await import("node:ffi")
      return { mode: "ffi", available: true }
    } catch {
      return {
        mode: "unsupported",
        available: false,
        reason: "node:ffi module not available. Ensure Node 26+ is installed (ADR-022 Bun+Node dual-stack).",
      }
    }
  } catch (e) {
    return {
      mode: "unsupported",
      available: false,
      reason: `Detection error: ${(e as Error).message}`,
    }
  }
}

// 全局单例
let cachedRenderer: RendererInfo | null = null

export async function getRenderer(): Promise<RendererInfo> {
  if (!cachedRenderer) {
    cachedRenderer = await detectRenderer()
  }
  return cachedRenderer
}