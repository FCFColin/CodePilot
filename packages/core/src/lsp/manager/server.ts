/**
 * LSP server 进程启动 + JSON-RPC 连接 + didOpen（从 manager.ts 拆分）。
 *
 * - startServerInternal: spawn 子进程 + initialize 握手 + stdout 监听
 * - sendRequestInternal: 发送 JSON-RPC 请求并等待响应（带超时）
 * - sendNotificationInternal: 发送 JSON-RPC 通知（无 id，无响应）
 * - closeHandle: 关闭 server 进程（best-effort）
 * - doDidOpen: 发送 didOpen 通知 + 跟踪已打开文件
 *
 * 关键约束（Task 要求）：
 * - LSP server 是外部进程（typescript-language-server 等需用户预装）
 * - 工具不可用时返回明确错误："LSP server for {language} not installed"
 */
import { spawn } from "node:child_process"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Effect } from "effect"
import { LspError, type LspServerConfig, type TextDocumentItem } from "../types"
import { dispatchMessage, encodeMessage, parseMessages } from "./json-rpc"
import {
  INITIALIZE_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  type ServerHandle,
} from "./types"
import { filePathToUri, isCommandAvailable } from "./utils"

// ============================================================================
// Server 进程启动 + JSON-RPC 连接
// ============================================================================

/**
 * 启动单个 LSP server 进程并完成 initialize 握手。
 *
 * 流程：
 * 1. 检查命令可用性（未安装 → ServerNotInstalled）
 * 2. spawn 子进程（stdio: pipe）
 * 3. 发送 initialize 请求（60s 超时）
 * 4. 发送 initialized 通知
 * 5. 注册 stdout 数据监听 → 解析 JSON-RPC → 派发到 pending 请求
 *
 * 返回 ServerHandle（caller 负责 finalizer kill）。
 */
export function startServerInternal(
  config: LspServerConfig,
  workspaceRoot: string,
): Effect.Effect<ServerHandle, LspError> {
  return Effect.gen(function* () {
    const available = yield* isCommandAvailable(config.command)
    if (!available) {
      return yield* Effect.fail(
        new LspError({
          message: `LSP server for ${config.languageId} not installed: ${config.command} not found in PATH`,
          languageId: config.languageId,
        }),
      )
    }

    return yield* Effect.async<ServerHandle, LspError>((resume) => {
      try {
        const child = spawn(config.command, [...(config.args ?? [])], {
          stdio: ["pipe", "pipe", "pipe"],
          cwd: workspaceRoot,
          env: { ...process.env },
        })

        const handle: ServerHandle = {
          config,
          child,
          openFiles: new Map(),
          nextId: 1,
          pending: new Map(),
          buffer: "",
          initialized: false,
          closed: false,
        }

        // stdout 数据监听：解析 JSON-RPC 消息
        child.stdout?.on("data", (chunk: Buffer) => {
          handle.buffer += chunk.toString("utf8")
          const { messages, remaining } = parseMessages(handle.buffer)
          handle.buffer = remaining
          for (const msg of messages) {
            dispatchMessage(handle, msg)
          }
        })

        // stderr 数据：仅输出到 debug 日志（避免污染主输出）
        child.stderr?.on("data", () => {
          // 静默消费，避免 LSP server 噪声干扰主进程
        })

        // 进程异常退出
        child.on("error", (err) => {
          // 拒绝所有 pending 请求
          for (const [id, entry] of handle.pending) {
            clearTimeout(entry.timeoutId)
            entry.reject(err)
            handle.pending.delete(id)
          }
          handle.closed = true
          if (!handle.initialized) {
            resume(
              Effect.fail(
                new LspError({
                  message: `LSP server ${config.languageId} failed to start: ${err.message}`,
                  languageId: config.languageId,
                  cause: err,
                }),
              ),
            )
          }
        })

        child.on("close", (code) => {
          for (const [id, entry] of handle.pending) {
            clearTimeout(entry.timeoutId)
            entry.reject(new Error(`LSP server exited with code ${code}`))
            handle.pending.delete(id)
          }
          handle.closed = true
          if (!handle.initialized && code !== null) {
            resume(
              Effect.fail(
                new LspError({
                  message: `LSP server ${config.languageId} exited before initialization (code ${code})`,
                  languageId: config.languageId,
                }),
              ),
            )
          }
        })

        // 发送 initialize 请求
        const initParams = {
          processId: process.pid,
          rootUri: pathToFileURL(workspaceRoot).href,
          capabilities: {
            textDocument: {
              synchronization: { didOpen: true, didChange: true, didClose: true },
              hover: { contentFormat: ["markdown", "plaintext"] },
              definition: { linkSupport: true },
              references: {},
              documentSymbol: { hierarchicalDocumentSymbolSupport: true },
              callHierarchy: { dynamicRegistration: false },
              implementation: { linkSupport: true },
            },
            workspace: {
              symbol: {},
            },
          },
          workspaceFolders: [
            { uri: pathToFileURL(workspaceRoot).href, name: path.basename(workspaceRoot) },
          ],
        }

        // 启动握手：发送 initialize，等待响应
        sendRequestInternal(handle, "initialize", initParams, INITIALIZE_TIMEOUT_MS)
          .then(() => {
            // 发送 initialized 通知
            sendNotificationInternal(handle, "initialized", {}).catch(() => {
              // 通知失败不阻塞（best-effort）
            })
            handle.initialized = true
            resume(Effect.succeed(handle))
          })
          .catch((err) => {
            resume(
              Effect.fail(
                new LspError({
                  message: `LSP server ${config.languageId} initialize failed: ${String(err)}`,
                  languageId: config.languageId,
                  cause: err,
                }),
              ),
            )
          })
      } catch (err) {
        resume(
          Effect.fail(
            new LspError({
              message: `LSP server ${config.languageId} spawn failed: ${String(err)}`,
              languageId: config.languageId,
              cause: err,
            }),
          ),
        )
      }
    })
  })
}

// ============================================================================
// JSON-RPC 请求 / 通知发送
// ============================================================================

/** 内部：发送 JSON-RPC 请求并等待响应（带超时）。 */
export function sendRequestInternal(
  handle: ServerHandle,
  method: string,
  params: unknown,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (handle.closed) {
      reject(new Error(`LSP server ${handle.config.languageId} is closed`))
      return
    }
    const id = handle.nextId++
    const request = { jsonrpc: "2.0" as const, id, method, params }
    const timeoutId = setTimeout(() => {
      handle.pending.delete(id)
      reject(new Error(`LSP request ${method} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    handle.pending.set(id, { resolve, reject, timeoutId })
    const frame = encodeMessage(request)
    handle.child.stdin?.write(frame, (err) => {
      if (err) {
        clearTimeout(timeoutId)
        handle.pending.delete(id)
        reject(new Error(`Failed to write LSP request ${method}: ${err.message}`))
      }
    })
  })
}

/** 内部：发送 JSON-RPC 通知（无 id，无响应）。 */
export function sendNotificationInternal(
  handle: ServerHandle,
  method: string,
  params: unknown,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (handle.closed) {
      reject(new Error(`LSP server ${handle.config.languageId} is closed`))
      return
    }
    const notification = { jsonrpc: "2.0" as const, method, params }
    const frame = encodeMessage(notification)
    handle.child.stdin?.write(frame, (err) => {
      if (err) reject(new Error(`Failed to write LSP notification ${method}: ${err.message}`))
      else resolve()
    })
  })
}

// ============================================================================
// Server 关闭
// ============================================================================

/** 关闭 server 进程（best-effort）。 */
export function closeHandle(handle: ServerHandle): void {
  if (handle.closed) return
  handle.closed = true
  // 拒绝所有 pending 请求
  for (const [id, entry] of handle.pending) {
    clearTimeout(entry.timeoutId)
    entry.reject(new Error("LSP server closed"))
    handle.pending.delete(id)
  }
  // 尝试发送 shutdown → exit（best-effort）
  try {
    handle.child.stdin?.end()
  } catch {
    // ignore
  }
  try {
    handle.child.kill("SIGTERM")
  } catch {
    // ignore
  }
}

// ============================================================================
// didOpen 辅助
// ============================================================================

/** 发送 didOpen 通知 + 跟踪已打开文件。 */
export function doDidOpen(
  handle: ServerHandle,
  filePath: string,
  languageId: string,
  content: string,
): Effect.Effect<void, LspError> {
  return Effect.gen(function* () {
    const uri = filePathToUri(filePath)
    if (handle.openFiles.has(uri)) return // 已打开，跳过
    const version = 1
    handle.openFiles.set(uri, version)
    const textDocument: TextDocumentItem = { uri, languageId, version, text: content }
    yield* Effect.tryPromise({
      try: () => sendNotificationInternal(handle, "textDocument/didOpen", { textDocument }),
      catch: (err) =>
        new LspError({
          message: `didOpen failed for ${filePath}: ${String(err)}`,
          languageId: handle.config.languageId,
          cause: err,
        }),
    })
  })
}
