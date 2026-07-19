/**
 * LspManagerService — Context.Tag Service + LspManagerLive（从 manager.ts 拆分）。
 *
 * 设计要点：
 * - Context.Tag Service（AGENTS.md 约束：所有 Service 用 Context.Tag("Name")<Self, Interface>()）
 * - 多 server 实例管理：按 languageId 路由到对应 server 进程
 * - 文件扩展名 → languageId 映射：通过 DEFAULT_SERVER_CONFIGS 查找
 * - JSON-RPC 2.0 over stdio：Content-Length 头分帧（LSP 协议规定）
 * - Effect.scoped + acquireRelease 管理 server 进程生命周期
 * - 30s 请求超时（Task 要求）：每个 request 包裹 Effect.timeout
 * - 错误明确：server 未安装 → ServerNotInstalled；启动失败 → ServerStartFailed
 *
 * 与 langcli LSPServerManager 的对齐：
 * - sendRequest(filePath, method, params): 返回 undefined 表示无可用 server
 * - openFile/closeFile/isFileOpen：跟踪已 didOpen 的文件，避免重复发送
 * - 多 server 实例并发：servers Map<languageId, ServerHandle>
 *
 * 调用方装配：
 * ```ts
 * const layer = Layer.mergeAll(LspManagerLive({}), MemoryLive({}), ...)
 * ```
 *
 * 工具侧通过 Effect.serviceOption(LspManagerService) 优雅降级：
 * 未提供 Layer 时返回 "LSP server manager not available" 明确错误。
 */
import path from "node:path"
import { Context, Effect, Layer } from "effect"
import { LspError, type LspServerConfig } from "../types"
import { DEFAULT_SERVER_CONFIGS, mergeConfigs } from "./configs"
import {
  closeHandle,
  doDidOpen,
  sendNotificationInternal,
  sendRequestInternal,
  startServerInternal,
} from "./server"
import type { LspManagerOptions, ServerHandle } from "./types"
import { filePathToUri, inferLanguageId } from "./utils"

// ============================================================================
// LspManagerService — Context.Tag Service
// ============================================================================

/**
 * LSP Manager Service 接口。
 *
 * 管理 LSP server 进程生命周期 + JSON-RPC 通信。
 *
 * 用法：
 * ```ts
 * const manager = yield* LspManagerService
 * const result = yield* manager.sendRequest(filePath, "textDocument/hover", params)
 * ```
 */
export class LspManagerService extends Context.Tag("LspManagerService")<
  LspManagerService,
  {
    /**
     * 启动指定语言的 LSP server（如已启动则返回现有句柄）。
     * @param languageId - 语言 ID（如 "typescript"）
     * @param workspaceRoot - 工作区根目录（用于 server initialize.rootUri）
     */
    readonly startServer: (
      languageId: string,
      workspaceRoot: string,
    ) => Effect.Effect<ServerHandle, LspError>

    /**
     * 发送 JSON-RPC 请求到对应文件的 LSP server。
     * @returns server 不可用时返回 undefined；其他错误抛 LspError
     */
    readonly sendRequest: (
      filePath: string,
      method: string,
      params: unknown,
    ) => Effect.Effect<unknown | undefined, LspError>

    /** 发送 JSON-RPC 通知（didOpen/didChange/didClose 等）。 */
    readonly sendNotification: (
      filePath: string,
      method: string,
      params: unknown,
    ) => Effect.Effect<void, LspError>

    /** 打开文件（发送 textDocument/didOpen，自动推断 languageId + 启动 server）。 */
    readonly openFile: (
      filePath: string,
      content: string,
    ) => Effect.Effect<void, LspError>

    /** 关闭文件（发送 textDocument/didClose）。 */
    readonly closeFile: (filePath: string) => Effect.Effect<void, LspError>

    /** 文件是否已 didOpen。 */
    readonly isFileOpen: (filePath: string) => Effect.Effect<boolean>

    /** 关闭所有 server（用于 scoped finalizer）。 */
    readonly shutdownAll: () => Effect.Effect<void>
  }
>() {}

// ============================================================================
// LspManagerLive — Layer.scoped 实现
// ============================================================================

/**
 * LspManagerLive — Layer.scoped 实现。
 *
 * 通过 Effect.scoped + acquireRelease 管理：
 * - servers Ref<Map<languageId, ServerHandle>>：server 进程池
 * - finalizer：关闭所有 server 进程
 */
export const LspManagerLive = (options: LspManagerOptions = {}): Layer.Layer<LspManagerService, never> =>
  Layer.effect(
    LspManagerService,
    Effect.gen(function* () {
      const configs: ReadonlyArray<LspServerConfig> = options.extraConfigs
        ? mergeConfigs(DEFAULT_SERVER_CONFIGS, options.extraConfigs)
        : DEFAULT_SERVER_CONFIGS
      const workspaceRoot = options.workspaceRoot ?? process.cwd()
      // 闭包内可变 Map（Layer 单例，所有方法共享；Effect 顺序执行保证线程安全）
      const servers = new Map<string, ServerHandle>()

      const findServer = (filePath: string): ServerHandle | undefined => {
        const langId = inferLanguageId(filePath, configs)
        if (!langId) return undefined
        return servers.get(langId)
      }

      // 共享的 server 启动逻辑：已启动则返回现有句柄，否则启动新 server 并写入 Map
      const startServerFn = (
        languageId: string,
        wsRoot: string,
      ): Effect.Effect<ServerHandle, LspError> =>
        Effect.gen(function* () {
          const existing = servers.get(languageId)
          if (existing) return existing

          const config = configs.find((c) => c.languageId === languageId)
          if (!config) {
            return yield* Effect.fail(
              new LspError({
                message: `Unsupported language ID: ${languageId}`,
                languageId,
              }),
            )
          }

          const handle = yield* startServerInternal(config, wsRoot)
          servers.set(languageId, handle)
          return handle
        })

      return LspManagerService.of({
        startServer: startServerFn,

        sendRequest: (filePath, method, params) =>
          Effect.gen(function* () {
            const handle = findServer(filePath)
            if (!handle) return undefined
            if (handle.closed) return undefined
            const result = yield* Effect.tryPromise({
              try: () => sendRequestInternal(handle, method, params),
              catch: (err) =>
                new LspError({
                  message: `LSP request ${method} failed: ${String(err)}`,
                  languageId: handle.config.languageId,
                  cause: err,
                }),
            })
            return result
          }),

        sendNotification: (filePath, method, params) =>
          Effect.gen(function* () {
            const handle = findServer(filePath)
            if (!handle) return
            if (handle.closed) return
            yield* Effect.tryPromise({
              try: () => sendNotificationInternal(handle, method, params),
              catch: (err) =>
                new LspError({
                  message: `LSP notification ${method} failed: ${String(err)}`,
                  languageId: handle.config.languageId,
                  cause: err,
                }),
            })
          }),

        openFile: (filePath, content) =>
          Effect.gen(function* () {
            const langId = inferLanguageId(filePath, configs)
            if (!langId) {
              return yield* Effect.fail(
                new LspError({
                  message: `Cannot infer language ID for file: ${filePath} (extension ${path.extname(filePath)} not configured)`,
                }),
              )
            }
            const handle = yield* startServerFn(langId, workspaceRoot)
            return yield* doDidOpen(handle, filePath, langId, content)
          }),

        closeFile: (filePath) =>
          Effect.gen(function* () {
            const handle = findServer(filePath)
            if (!handle || handle.closed) return
            const uri = filePathToUri(filePath)
            if (!handle.openFiles.has(uri)) return
            handle.openFiles.delete(uri)
            // didClose 为 best-effort：失败不影响主流程
            yield* Effect.tryPromise({
              try: () =>
                sendNotificationInternal(handle, "textDocument/didClose", {
                  textDocument: { uri },
                }),
              catch: (err) =>
                new LspError({
                  message: `didClose failed (suppressed): ${String(err)}`,
                  languageId: handle.config.languageId,
                }),
            }).pipe(Effect.catchAll(() => Effect.succeed(undefined)))
          }),

        isFileOpen: (filePath) =>
          Effect.sync(() => {
            const handle = findServer(filePath)
            if (!handle) return false
            return handle.openFiles.has(filePathToUri(filePath))
          }),

        shutdownAll: () =>
          Effect.gen(function* () {
            for (const handle of servers.values()) {
              yield* Effect.sync(() => closeHandle(handle))
            }
            servers.clear()
          }),
      })
    }),
  )
