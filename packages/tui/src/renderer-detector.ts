// OpenTUI 渲染器探测（ADR-023 FFI+Zig 全量路径 + T0.6 降级策略）
// 三态: ffi (Node 26+ node:ffi) / bun-native (Bun bun:ffi) / fallback (基础 ANSI)
// T0.6: 不再返回 unsupported，环境不满足时降级为 fallback 模式（功能受限但可运行）。
// 详见 ADR-023 "降级策略" 章节。

export type RendererMode = "ffi" | "bun-native" | "fallback"

export interface RendererInfo {
  mode: RendererMode
  available: boolean
  reason?: string
}

/**
 * 探测当前运行时可用的最佳渲染器模式。
 *
 * 探测顺序（ADR-022 Bun+Node 双栈 + ADR-023 降级策略）:
 * 1. Bun 运行时 → 尝试 bun:ffi（GA，无 flag）→ bun-native；失败 → fallback
 * 2. Node >= 26 → 尝试 node:ffi（需 --experimental-ffi）→ ffi；失败 → fallback
 * 3. Node < 26（非 Bun）→ fallback（基础 ANSI 渲染，功能受限）
 *
 * 永不返回 "unsupported"：fallback 模式始终可用（T0.6.1 核心变更）。
 */
export async function detectRenderer(): Promise<RendererInfo> {
  // 1. Bun 运行时优先（ADR-022 Option 3: Bun+Node 双栈，ADR-023 Option 1: Bun 路径）
  const isBun = typeof process.versions.bun === "string"
  if (isBun) {
    try {
      // bun:ffi 为 GA 内置模块，无 flag 要求（ADR-023 §1）
      await import("bun:ffi")
      return { mode: "bun-native", available: true }
    } catch {
      return {
        mode: "fallback",
        available: true,
        reason: "Bun runtime detected but bun:ffi unavailable; using fallback ANSI renderer.",
      }
    }
  }

  // 2. Node 运行时：检查 node:ffi（Added in v26.1.0, Stability: 1 - Experimental, ADR-023 §1）
  try {
    const nodeVersion = process.versions.node
    const [major] = nodeVersion.split(".").map(Number)
    if (major >= 26) {
      try {
        // @ts-expect-error - node:ffi 类型定义仅在 Node 26+ 可用；运行时由 try-catch 守卫，降级为 fallback (P2-D11.5.2)
        await import("node:ffi")
        return { mode: "ffi", available: true }
      } catch {
        return {
          mode: "fallback",
          available: true,
          reason: `Node.js ${nodeVersion} >= 26 but node:ffi unavailable (needs --experimental-ffi flag); using fallback ANSI renderer.`,
        }
      }
    }
    // 3. Node < 26：优雅降级为 fallback（T0.6.1：不再返回 unsupported）
    return {
      mode: "fallback",
      available: true,
      reason: `Node.js ${nodeVersion} < 26; using fallback ANSI renderer. Upgrade to Node 26+ for full FFI rendering (ADR-023).`,
    }
  } catch (e) {
    // process.versions.node 不可用等异常情况：降级为 fallback
    return {
      mode: "fallback",
      available: true,
      reason: `Detection error, using fallback: ${(e as Error).message}`,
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

/** 重置缓存（测试用） */
export function resetRendererCache(): void {
  cachedRenderer = null
}
