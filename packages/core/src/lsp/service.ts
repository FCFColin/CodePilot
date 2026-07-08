// LspService Effect Service
// 对应 Python: src/codepilot/lsp/manager.py(LSPManager)
// 全盘 Effect-TS (ADR-024): Context.Tag Service + Layer.effect + LspBackend 注入
//
// 迁移要点（🟡 重新设计）：
// - Python LSPManager 直接持有 multilspy SyncLanguageServer，并通过
//   run_in_executor 转异步；TS 不直接依赖具体 LSP 客户端库，改为通过
//   LspBackend（Context.Tag）抽象层注入。默认 LspDegradedLive 始终降级。
// - workspace_root 解析由调用方提供（保留 Python 行为）。
// - 诊断管理（update/getNew）保留 Python 增量 diff 语义。
// - LspLive 接收可选的 LspBackendLive Layer，未提供时退化为 Degraded。
//
// 设计文档：docs/migration/adr/ADR-024-effect-ts.md
//
// ⚠️ 永久降级声明（audit-v2 #35 / Phase 7 T7.1）：
// 本模块默认装配 `LspDegradedLive`，**永远降级**，不注入真实 LSP 后端
// （vscode-languageclient / vscode-languageserver-protocol / multilspy）。
// 详见 `docs/degradation-notice.md` §一（LSP 模块 — 永远降级）。
// 抽象层（LspBackend 接口 + LspBackendTag）保留，未来需要时由调用方
// 注入真实 Backend Layer（重新评估触发条件见 degradation-notice.md §1.3）。

import { Context, Effect, Layer, Ref } from "effect"
import * as nodePath from "node:path"
import {
  DEFAULT_LSP_REQUEST_TIMEOUT_MS,
  LANGUAGE_MAP,
  LspError,
  type LSPDiagnostic,
  type LSPHover,
  type LSPSymbol,
  type LSPLocation,
  type LspBackend,
} from "./types"

// ============================================================================
// 配置（对应 Python LSPManager.__init__ 参数）
// ============================================================================

export interface LspConfig {
  /** 工作区根目录（对应 Python workspace_root）。 */
  readonly workspaceRoot: string
  /** 请求超时（毫秒），默认 DEFAULT_LSP_REQUEST_TIMEOUT_MS。 */
  readonly requestTimeoutMs?: number
}

// ============================================================================
// 工具：根据文件路径推断语言（对应 Python LSPManager.get_language 静态方法）
// ============================================================================

/** 根据文件扩展名返回语言名（对应 Python LSPManager.get_language）。 */
export function getLanguage(filePath: string): string | null {
  const ext = nodePath.extname(filePath).toLowerCase()
  return LANGUAGE_MAP[ext] ?? null
}

// ============================================================================
// LspBackend Context.Tag — 抽象 LSP 客户端实现
// ============================================================================

export class LspBackendTag extends Context.Tag("LspBackend")<
  LspBackendTag,
  LspBackend
>() {}

// ============================================================================
// LspService — Effect Context Service
// 对应 Python LSPManager（不含 multilspy 直接集成，改为依赖 LspBackend）
// ============================================================================

export class LspService extends Context.Tag("LspService")<
  LspService,
  {
    /** 返回 LSP 功能是否可用（对应 Python LSPManager.available）。 */
    readonly available: () => Effect.Effect<boolean>

    /** 跳转到定义（对应 Python goto_definition）。 */
    readonly gotoDefinition: (
      filePath: string,
      line: number,
      column: number,
    ) => Effect.Effect<ReadonlyArray<LSPLocation>, LspError>

    /** 获取悬停信息（对应 Python hover）。 */
    readonly hover: (
      filePath: string,
      line: number,
      column: number,
    ) => Effect.Effect<LSPHover | null, LspError>

    /** 查找引用（对应 Python find_references）。 */
    readonly findReferences: (
      filePath: string,
      line: number,
      column: number,
    ) => Effect.Effect<ReadonlyArray<LSPLocation>, LspError>

    /** 工作区符号搜索（对应 Python workspace_symbols）。 */
    readonly workspaceSymbols: (
      query: string,
    ) => Effect.Effect<ReadonlyArray<LSPSymbol>, LspError>

    /** 获取诊断信息（对应 Python get_diagnostics）。 */
    readonly getDiagnostics: (
      filePath?: string,
    ) => Effect.Effect<ReadonlyArray<LSPDiagnostic>>

    /** 更新文件诊断信息（对应 Python update_diagnostics）。 */
    readonly updateDiagnostics: (
      filePath: string,
      diagnostics: ReadonlyArray<LSPDiagnostic>,
    ) => Effect.Effect<void>

    /** 增量诊断：返回新增的诊断（对应 Python get_new_diagnostics）。 */
    readonly getNewDiagnostics: (
      filePath: string,
      newDiagnostics: ReadonlyArray<LSPDiagnostic>,
    ) => Effect.Effect<ReadonlyArray<LSPDiagnostic>>

    /** 关闭所有 LSP server（对应 Python shutdown）。 */
    readonly shutdown: () => Effect.Effect<void, LspError>
  }
>() {}

// ============================================================================
// 辅助：诊断三元组 key（line + column + message，对应 Python get_new_diagnostics）
// ============================================================================

function diagnosticKey(d: LSPDiagnostic): string {
  return `${d.line}:${d.column}:${d.message}`
}

// ============================================================================
// LspLive — 默认 Layer（通过 LspBackend 注入；超时由 Effect.timeout 控制）
// ============================================================================

export const LspLive = (config: LspConfig): Layer.Layer<LspService, never, LspBackendTag> =>
  Layer.effect(
    LspService,
    Effect.gen(function* () {
      const timeoutMs = config.requestTimeoutMs ?? DEFAULT_LSP_REQUEST_TIMEOUT_MS
      const diagnosticsRef = yield* Ref.make<Map<string, ReadonlyArray<LSPDiagnostic>>>(
        new Map(),
      )

      // 解析为绝对路径（对应 Python Path(file_path).resolve()）
      const resolveAbs = (filePath: string): string =>
        nodePath.isAbsolute(filePath)
          ? filePath
          : nodePath.resolve(config.workspaceRoot, filePath)

      const backend = yield* LspBackendTag

      // 后端调用包装：超时 + 错误转换（对应 Python _with_server）
      const withTimeout = <A>(
        effect: Effect.Effect<A, LspError, never>,
      ): Effect.Effect<A, LspError, never> =>
        effect.pipe(Effect.timeoutFail({
          duration: timeoutMs,
          onTimeout: () => new LspError({ message: "LSP 操作超时" }),
        }))

      return LspService.of({
        available: () =>
          Effect.succeed(backend.available).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`LSP availability check failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.succeed(false)),
              ),
            ),
          ),

        gotoDefinition: (filePath, line, column) => {
          if (!backend.available) return Effect.succeed([])
          const absPath = resolveAbs(filePath)
          const lang = getLanguage(filePath)
          if (lang === null) return Effect.succeed([])
          return withTimeout(backend.gotoDefinition(absPath, line, column))
        },

        hover: (filePath, line, column) => {
          if (!backend.available) return Effect.succeed(null)
          const absPath = resolveAbs(filePath)
          const lang = getLanguage(filePath)
          if (lang === null) return Effect.succeed(null)
          return withTimeout(backend.hover(absPath, line, column))
        },

        findReferences: (filePath, line, column) => {
          if (!backend.available) return Effect.succeed([])
          const absPath = resolveAbs(filePath)
          const lang = getLanguage(filePath)
          if (lang === null) return Effect.succeed([])
          return withTimeout(backend.findReferences(absPath, line, column))
        },

        workspaceSymbols: (query) => {
          if (!backend.available) return Effect.succeed([])
          return withTimeout(backend.workspaceSymbols(query))
        },

        getDiagnostics: (filePath) =>
          Effect.gen(function* () {
            const map = yield* Ref.get(diagnosticsRef)
            if (filePath === undefined) {
              const all: LSPDiagnostic[] = []
              for (const diags of map.values()) all.push(...diags)
              return all
            }
            return map.get(filePath) ?? []
          }),

        updateDiagnostics: (filePath, diagnostics) =>
          Ref.update(diagnosticsRef, (m) => {
            const next = new Map(m)
            next.set(filePath, diagnostics)
            return next
          }),

        getNewDiagnostics: (filePath, newDiagnostics) =>
          Effect.gen(function* () {
            const map = yield* Ref.get(diagnosticsRef)
            const old = map.get(filePath) ?? []
            const oldKeys = new Set(old.map(diagnosticKey))
            return newDiagnostics.filter((d) => !oldKeys.has(diagnosticKey(d)))
          }),

        shutdown: () =>
          backend.shutdown().pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`LSP shutdown failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),
      })
    }),
  )

// ============================================================================
// LspDegradedLive — 始终降级的 Layer（对应 Python multilspy 不可用时的行为）
// ============================================================================

/**
 * LSP 始终降级的 Layer：available=false，所有操作返回空结果。
 *
 * ⚠️ 永久降级（audit-v2 #35 / Phase 7 T7.1）：
 * 这是本模块的默认 Live Layer，不注入真实 LSP 后端。
 * 详见 `docs/degradation-notice.md` §一。
 */
export const LspDegradedLive: Layer.Layer<LspService, never> = Layer.effect(
  LspService,
  Effect.gen(function* () {
    const diagnosticsRef = yield* Ref.make<Map<string, ReadonlyArray<LSPDiagnostic>>>(
      new Map(),
    )

    return LspService.of({
      available: () => Effect.succeed(false),

      gotoDefinition: () => Effect.succeed([]),
      hover: () => Effect.succeed(null),
      findReferences: () => Effect.succeed([]),
      workspaceSymbols: () => Effect.succeed([]),

      getDiagnostics: (filePath) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(diagnosticsRef)
          if (filePath === undefined) {
            const all: LSPDiagnostic[] = []
            for (const diags of map.values()) all.push(...diags)
            return all
          }
          return map.get(filePath) ?? []
        }),

      updateDiagnostics: (filePath, diagnostics) =>
        Ref.update(diagnosticsRef, (m) => {
          const next = new Map(m)
          next.set(filePath, diagnostics)
          return next
        }),

      getNewDiagnostics: (filePath, newDiagnostics) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(diagnosticsRef)
          const old = map.get(filePath) ?? []
          const oldKeys = new Set(old.map(diagnosticKey))
          return newDiagnostics.filter((d) => !oldKeys.has(diagnosticKey(d)))
        }),

      shutdown: () => Effect.void,
    })
  }),
)

// ============================================================================
// 测试用 LspBackend Layer：内存 mock，用于单元测试
// ============================================================================

/** Mock LspBackend 配置：可注入预定义的返回值。 */
export interface MockLspBackendConfig {
  readonly available?: boolean
  readonly definitions?: ReadonlyArray<LSPLocation>
  readonly hoverResult?: LSPHover | null
  readonly references?: ReadonlyArray<LSPLocation>
  readonly symbols?: ReadonlyArray<LSPSymbol>
}

/** Mock LspBackend Live Layer（用于测试）。 */
export const MockLspBackendLive = (
  cfg: MockLspBackendConfig,
): Layer.Layer<LspBackendTag, never> =>
  Layer.succeed(LspBackendTag, {
    available: cfg.available ?? true,

    gotoDefinition: () => Effect.succeed(cfg.definitions ?? []),
    hover: () => Effect.succeed(cfg.hoverResult ?? null),
    findReferences: () => Effect.succeed(cfg.references ?? []),
    workspaceSymbols: () => Effect.succeed(cfg.symbols ?? []),
    shutdown: () => Effect.void,
  })
