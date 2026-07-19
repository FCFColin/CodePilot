// ipc.ts — WSL IPC handler 注册 (P8-2)
//
// 职责:
//   - registerWslIpc(): 注册 4 个 WSL IPC handler
//     · wsl:detect  (handle) — 检测 WSL 是否安装
//     · wsl:list    (handle) — 列出所有发行版
//     · wsl:start   (handle) — 启动指定发行版
//     · wsl:stop    (handle) — 停止指定发行版
//
// 设计:
//   - 仅 Windows 平台注册 (非 Windows 由 preload 层返回 undefined, renderer 降级)
//   - 所有 handler 通过 servers.ts / runtime.ts 执行实际操作
//   - 操作前经 policy.ts 校验 (servers.ts 内部已集成)
//   - handler 不抛错到 renderer, 错误通过返回值/日志传递 (与 sidecar handler 一致)
//
// 参考: terminal.ts registerTerminalIpcHandlers (相同注册模式)
//       main.ts registerIpcHandlers (handler 风格)

import { ipcMain } from "electron"
import { platform } from "node:process"

import { detectWsl, type WslDetectionResult } from "./runtime"
import { listWslDistros, startWslDistro, stopWslDistro, type WslDistro } from "./servers"
import { getLogger } from "../../logging"

const log = getLogger()

// ─── IPC 返回类型 (与 preload.ts / app types.ts 对齐) ──────────────────

/** wsl:detect 返回值。 */
export type WslDetectIpcResult = WslDetectionResult

/** wsl:list 返回值。 */
export type WslListIpcResult = WslDistro[]

/** wsl:start / wsl:stop 返回值。 */
export interface WslOperationResult {
  readonly ok: boolean
  readonly error?: string
}

// ─── IPC handler 注册 ─────────────────────────────────────────────────

/**
 * 注册 WSL IPC handlers (在 main() 中调用, 仅 Windows)。
 *
 * 注册的 channel:
 *   - wsl:detect  (handle) — 检测 WSL 是否安装 → WslDetectionResult
 *   - wsl:list    (handle) — 列出发行版 → WslDistro[]
 *   - wsl:start   (handle) — 启动发行版 { name } → { ok, error? }
 *   - wsl:stop    (handle) — 停止发行版 { name } → { ok, error? }
 *
 * 非 Windows 平台: 此函数不应被调用 (main.ts 中已做平台判断)。
 * 若被调用, 仅记录警告, 不注册任何 handler (renderer 侧 wsl API 为 undefined)。
 */
export function registerWslIpc(): void {
  if (platform !== "win32") {
    log.warn("[wsl] non-Windows platform, WSL IPC not registered")
    return
  }

  // ─── wsl:detect — 检测 WSL 是否安装 ──────────────────────────────
  ipcMain.handle("wsl:detect", async (): Promise<WslDetectIpcResult> => {
    try {
      return await detectWsl()
    } catch (err) {
      log.error("[wsl] detect failed:", err)
      return {
        installed: false,
        isWindows: true,
        exePath: null,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  })

  // ─── wsl:list — 列出所有发行版 ──────────────────────────────────
  ipcMain.handle("wsl:list", async (): Promise<WslListIpcResult> => {
    try {
      return await listWslDistros()
    } catch (err) {
      log.error("[wsl] list failed:", err)
      return []
    }
  })

  // ─── wsl:start — 启动指定发行版 ─────────────────────────────────
  ipcMain.handle(
    "wsl:start",
    async (_event, name: string): Promise<WslOperationResult> => {
      try {
        await startWslDistro(name)
        log.info("[wsl] distro started:", name)
        return { ok: true }
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        log.error("[wsl] start failed:", { name, error })
        return { ok: false, error }
      }
    },
  )

  // ─── wsl:stop — 停止指定发行版 ──────────────────────────────────
  ipcMain.handle(
    "wsl:stop",
    async (_event, name: string): Promise<WslOperationResult> => {
      try {
        await stopWslDistro(name)
        log.info("[wsl] distro stopped:", name)
        return { ok: true }
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        log.error("[wsl] stop failed:", { name, error })
        return { ok: false, error }
      }
    },
  )

  log.info("[wsl] IPC handlers registered (4 channels: wsl:detect/list/start/stop)")
}
