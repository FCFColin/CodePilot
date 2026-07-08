// @codepilot/core — repomap Drizzle Schema + RepoMapLive Layer
// 对应 Python: codepilot/repomap/_cache.py(RepoCache SQLite)
//          + codepilot/repomap/mapper.py(RepoMapper._get_symbols + _render)
//          + codepilot/repomap/mapper.py(_compute_workspace_signature)
// 全盘 Effect-TS (ADR-024): Layer.scoped + acquireRelease/serviceOption (共享/独占 libsql client) + 闭包状态
// 全盘 Drizzle (ADR-027): repomap_cache 表持久化符号与 PageRank 分数
//
// 🔴 红色无等价物（自研）：
// - Python 使用 sqlite3 标准库 + 手工 SQL
// - TS 使用 Drizzle ORM + libsql client（ADR-027）
// - 三层架构：解析层(parser.ts) → 排序层(pagerank.ts) → 缓存层(本文件)
//
// 缓存设计：
// - 文件级缓存：path + mtime 为键（对应 Python key="{path}|{mtime}"）
// - 工作区级缓存：hash 为键（对应 Python _cached_signature/workspace_signature）
// - 表结构：repomap_cache(path, hash, mtime, symbols JSON, pagerank_scores JSON)

import { Effect, Layer, Option } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { createClient, type Client } from "@libsql/client"
import * as nodePath from "node:path"
import * as nodeFs from "node:fs/promises"
import type { Dirent } from "node:fs"
import * as nodeCrypto from "node:crypto"
import { RepoMapService } from "./service"
import { DrizzleDbService } from "../db/drizzle-db-service"
import {
  DEFAULT_REPOMAP_CONFIG,
  IGNORED_DIRS,
  RepoMapError,
  SUPPORTED_EXTENSIONS,
  type RepoMap,
  type RepoMapServiceConfig,
  type RepoMapEntry,
  type Symbol,
} from "./types"
import { parsePython } from "./parser"
import { rankFiles, orderForQuery, uniformScores } from "./pagerank"

// ============================================================================
// Drizzle Schema（ADR-027：repomap 模块自有表）
// ============================================================================

/**
 * RepoMap 缓存表（替代 Python symbols 表 key TEXT PRIMARY KEY + value TEXT）。
 *
 * 字段拆分对应 ADR-027 全盘 Drizzle 设计：
 * - path: 文件路径（用于按路径查询）
 * - mtime: 文件 mtime（缓存失效检测）
 * - hash: 工作区签名 hash（用于工作区级缓存）
 * - symbols: JSON 序列化的 Symbol 列表
 * - pagerank_scores: JSON 序列化的 PageRank 分数（仅 workspace 级缓存条目有值）
 */
export const repomapCache = sqliteTable("repomap_cache", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  path: text("path").notNull(),
  mtime: text("mtime").notNull(),
  hash: text("hash").notNull(),
  symbols: text("symbols").notNull(),
  pagerank_scores: text("pagerank_scores"),
})

// ============================================================================
// 内部辅助：token 估算（对应 Python _render 中 TokenCounter.count_text）
// ============================================================================

/**
 * 文本 token 数估算（对应 Python estimate：字符数 / 3.5）。
 *
 * 复用 context/tokenizer.ts 的 fallback 估算逻辑，避免引入 tiktoken 依赖。
 * 上下文模块的 Tokenizer 内部同样回退到此公式。
 */
function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.round(text.length / 3.5))
}

// ============================================================================
// 内部辅助：路径相对化（对应 Python _render 中 relative_to）
// ============================================================================

function relativePath(workspaceRoot: string, absPath: string): string {
  try {
    const rel = nodePath.relative(workspaceRoot, absPath)
    return rel || nodePath.basename(absPath)
  } catch {
    return absPath
  }
}

// ============================================================================
// 内部辅助：文件遍历（对应 Python RepoMapper._discover_files）
// ============================================================================

/**
 * 遍历 workspaceRoot 下所有支持扩展名的文件，忽略指定目录。
 *
 * 对应 Python RepoMapper._discover_files（os.walk + _IGNORED_DIRS 过滤）。
 * 递归遍历，返回相对 workspaceRoot 的绝对路径列表。
 */
async function discoverFiles(
  workspaceRoot: string,
  exts: ReadonlySet<string> = SUPPORTED_EXTENSIONS,
  ignored: ReadonlySet<string> = IGNORED_DIRS,
): Promise<Array<string>> {
  const result: Array<string> = []

  async function walk(dir: string): Promise<void> {
    let entries: Array<Dirent>
    try {
      entries = await nodeFs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (ignored.has(entry.name)) continue
        await walk(nodePath.join(dir, entry.name))
      } else if (entry.isFile()) {
        const ext = nodePath.extname(entry.name).toLowerCase()
        if (exts.has(ext)) {
          result.push(nodePath.join(dir, entry.name))
        }
      }
    }
  }

  await walk(workspaceRoot)
  return result
}

// ============================================================================
// 内部辅助：工作区签名（对应 Python RepoMapper._compute_workspace_signature）
// ============================================================================

/**
 * 计算工作区状态签名。
 *
 * 对应 Python _compute_workspace_signature：
 * - 优先用 git rev-parse HEAD + git status --porcelain 的 hash
 * - git 不可用时回退到所有 .py 文件路径 + mtime 的 sha256
 *
 * @param workspaceRoot 工作区根
 * @param files 已发现的文件列表（避免重复遍历）
 * @returns 签名字符串（git:... 或 files:...）
 */
async function computeWorkspaceSignature(
  workspaceRoot: string,
  files: ReadonlyArray<string>,
): Promise<string> {
  // 方案 1：基于文件路径 + mtime 的 sha256（与 Python 一致）
  // git 路径分离到 GitService（避免 repomap 依赖 git），此处仅用文件签名
  const h = nodeCrypto.createHash("sha256")
  for (const f of files) {
    try {
      const stat = await nodeFs.stat(f)
      h.update(`${f}|${stat.mtimeMs}`)
    } catch {
      // 文件可能在遍历后被删除，跳过
    }
  }
  return `files:${h.digest("hex").slice(0, 16)}`
}

// ============================================================================
// 内部辅助：文件 mtime 获取
// ============================================================================

async function getFileMtime(filePath: string): Promise<string | null> {
  try {
    const stat = await nodeFs.stat(filePath)
    return String(stat.mtimeMs)
  } catch {
    return null
  }
}

// ============================================================================
// 内部辅助：读取文件内容
// ============================================================================

async function readFileText(filePath: string): Promise<string | null> {
  try {
    return await nodeFs.readFile(filePath, "utf-8")
  } catch {
    return null
  }
}

// ============================================================================
// RepoMapLive — 生产 Layer
// ============================================================================

export interface RepoMapLiveOptions extends Partial<RepoMapServiceConfig> {}

/**
 * RepoMapLive — 生产 Layer。
 *
 * 三层架构（对应 ADR-027 全盘 Drizzle）：
 * 1. 解析层：parsePython(source) 提取符号
 * 2. 排序层：rankFiles(fileSymbols, fileContents) 计算 PageRank
 * 3. 缓存层：Drizzle repomap_cache 表持久化（文件级 + 工作区级双缓存）
 *
 * 对应 Python RepoMapper：
 * - workspace_root → workspaceRoot 闭包变量
 * - max_tokens → maxTokens（默认 1024）
 * - cache_db → dbUrl（Drizzle libsql）
 * - _cached_signature/_cached_file_symbols/_cached_scores → 闭包增量缓存
 */
export const RepoMapLive = (options: RepoMapLiveOptions = {}): Layer.Layer<RepoMapService, never> =>
  Layer.scoped(
    RepoMapService,
    Effect.gen(function* () {
      const config: RepoMapServiceConfig = {
        workspaceRoot: options.workspaceRoot ?? process.cwd(),
        maxTokens: options.maxTokens ?? DEFAULT_REPOMAP_CONFIG.maxTokens,
        dbUrl: options.dbUrl ?? DEFAULT_REPOMAP_CONFIG.dbUrl,
      }

      // 🔴 P0 修复 (Task 1.2.4): 优先共享 DrizzleDbService 的底层 libsql client,
      // 避免 per-method createClient 导致连接泄漏 (100 文件 → 100 泄漏连接).
      // serviceOption 不向 R 通道注入 DrizzleDbService (Layer 签名保持 never),
      // 未提供时回退到自建独占 client (acquireRelease 关闭).
      const drizzleOpt = yield* Effect.serviceOption(DrizzleDbService)
      let client: Client
      if (Option.isSome(drizzleOpt)) {
        // 共享路径: 复用 DrizzleDbService 的底层 libsql client
        // (db.session.client 模式, 与 layers/db-layer.ts:44-46 一致).
        // RepoMapLive 不拥有此 client, 不负责关闭 (由 DrizzleDbLive finalizer 管理).
        client = (
          drizzleOpt.value.db as unknown as {
            readonly session: { readonly client: Client }
          }
        ).session.client
      } else {
        // 独占路径: DrizzleDbService 未注入 (测试/独立使用场景),
        // 自建 client 并由 acquireRelease 在 scope 关闭时释放.
        client = yield* Effect.acquireRelease(
          Effect.sync(() => createClient({ url: config.dbUrl })),
          (c) => Effect.sync(() => c.close()),
        )
      }

      // 初始化表（失败不阻塞 Layer 构建）— 复用上方 client, 不再 per-call createClient
      yield* Effect.tryPromise({
        try: async () => {
          await client.execute(
            `CREATE TABLE IF NOT EXISTS repomap_cache (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              path TEXT NOT NULL,
              mtime TEXT NOT NULL,
              hash TEXT NOT NULL,
              symbols TEXT NOT NULL,
              pagerank_scores TEXT
            )`,
          )
        },
        catch: (e) =>
          new RepoMapError({
            message: "repomap_cache 表初始化失败",
            operation: "cache",
            cause: e,
          }),
      }).pipe(Effect.catchAll(() => Effect.succeed(undefined)))

      // 工作区级增量缓存（对应 Python _cached_signature/file_symbols/scores）
      let cachedSignature: string | null = null
      let cachedFileSymbols: Map<string, ReadonlyArray<Symbol>> | null = null
      let cachedScores: Map<string, number> | null = null
      let cachedFileContents: Map<string, string> | null = null

      // ----------------------------------------------------------------
      // 文件级缓存查询（对应 Python RepoCache.get）
      // ----------------------------------------------------------------
      const getSymbolsFromCache = (
        filePath: string,
        mtime: string,
      ): Effect.Effect<ReadonlyArray<Symbol> | null, RepoMapError> =>
        Effect.tryPromise({
          try: async () => {
            // 复用闭包内 client (共享或独占), 不再 per-call createClient
            const result = await client.execute({
              sql: `SELECT symbols FROM repomap_cache WHERE path = ? AND mtime = ? LIMIT 1`,
              args: [filePath, mtime],
            })
            if (result.rows.length === 0) return null
            const row = result.rows[0]
            const symbolsJson = row?.symbols
            if (typeof symbolsJson !== "string" || symbolsJson.length === 0) return null
            try {
              const parsed = JSON.parse(symbolsJson) as Array<Symbol>
              return parsed
            } catch {
              return null
            }
          },
          catch: (e) =>
            new RepoMapError({
              message: `缓存读取失败: ${String(e)}`,
              operation: "cache",
              cause: e,
            }),
        }).pipe(Effect.catchAll(() => Effect.succeed(null)))

      // ----------------------------------------------------------------
      // 文件级缓存写入（对应 Python RepoCache.put）
      // ----------------------------------------------------------------
      const putSymbolsToCache = (
        filePath: string,
        mtime: string,
        hash: string,
        symbols: ReadonlyArray<Symbol>,
      ): Effect.Effect<void, RepoMapError> =>
        Effect.tryPromise({
          try: async () => {
            // 复用闭包内 client (共享或独占), 不再 per-call createClient
            await client.execute({
              sql: `INSERT OR REPLACE INTO repomap_cache (path, mtime, hash, symbols, pagerank_scores)
                    VALUES (?, ?, ?, ?, NULL)`,
              args: [filePath, mtime, hash, JSON.stringify(symbols)],
            })
          },
          catch: (e) =>
            new RepoMapError({
              message: `缓存写入失败: ${String(e)}`,
              operation: "cache",
              cause: e,
            }),
        }).pipe(Effect.catchAll(() => Effect.succeed(undefined)))

      // ----------------------------------------------------------------
      // 单文件符号提取（对应 Python RepoMapper._get_symbols）
      // ----------------------------------------------------------------
      const getSymbols = (
        filePath: string,
        hash: string,
      ): Effect.Effect<ReadonlyArray<Symbol> | null, RepoMapError> =>
        Effect.gen(function* () {
          const mtime = yield* Effect.tryPromise({
            try: async () => await getFileMtime(filePath),
            catch: () => null as unknown as string | null,
          }).pipe(Effect.catchAll(() => Effect.succeed<string | null>(null)))

          if (mtime === null) return null

          // 缓存命中检查
          const cached = yield* getSymbolsFromCache(filePath, mtime)
          if (cached !== null) return cached

          // 缓存未命中 → 解析
          const source = yield* Effect.tryPromise({
            try: async () => await readFileText(filePath),
            catch: () => null as unknown as string | null,
          }).pipe(Effect.catchAll(() => Effect.succeed<string | null>(null)))

          if (source === null) return null

          // 仅解析 Python 文件（与 Python 实现一致；其他扩展名暂不支持）
          const ext = nodePath.extname(filePath).toLowerCase()
          if (ext !== ".py") return []

          const symbols = yield* parsePython(source).pipe(
            Effect.catchAll(() => Effect.succeed<ReadonlyArray<Symbol>>([])),
          )

          yield* putSymbolsToCache(filePath, mtime, hash, symbols)
          return symbols
        })

      // ----------------------------------------------------------------
      // 渲染（对应 Python RepoMapper._render）
      // ----------------------------------------------------------------
      const render = (
        ordered: ReadonlyArray<string>,
        fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>,
      ): string => {
        const lines: Array<string> = []
        let currentTokens = 0

        for (const f of ordered) {
          const syms = fileSymbols.get(f) ?? []
          const pathStr = relativePath(config.workspaceRoot, f)

          const entryLines = [pathStr]
          for (const s of syms) {
            entryLines.push(`  ${s.kind} ${s.name}${s.signature}: ...`)
          }
          const entry = entryLines.join("\n") + "\n"

          const entryTokens = estimateTokens(entry)
          if (lines.length > 0 && currentTokens + entryTokens > config.maxTokens) {
            break
          }
          lines.push(entry)
          currentTokens += entryTokens
        }
        return lines.join("")
      }

      // ----------------------------------------------------------------
      // build 实现（对应 Python RepoMapper._build_impl）
      // ----------------------------------------------------------------
      const buildImpl = (
        rootPath: string,
        query: string | null,
      ): Effect.Effect<RepoMap, RepoMapError> =>
        Effect.gen(function* () {
          const workspaceRoot = rootPath || config.workspaceRoot

          // 检测 workspace 是否存在
          const exists = yield* Effect.tryPromise({
            try: async () => {
              try {
                await nodeFs.access(workspaceRoot)
                return true
              } catch {
                return false
              }
            },
            catch: () => false,
          }).pipe(Effect.catchAll(() => Effect.succeed(false)))

          if (!exists) {
            return {
              text: "",
              entries: [],
              scores: new Map<string, number>(),
              hash: "",
            }
          }

          // 工作区级增量缓存检查
          const files = yield* Effect.tryPromise({
            try: async () => await discoverFiles(workspaceRoot),
            catch: (e) =>
              new RepoMapError({
                message: `文件遍历失败: ${String(e)}`,
                operation: "discover",
                cause: e,
              }),
          })

          if (files.length === 0) {
            return {
              text: "",
              entries: [],
              scores: new Map<string, number>(),
              hash: "",
            }
          }

          const sig = yield* Effect.tryPromise({
            try: async () => await computeWorkspaceSignature(workspaceRoot, files),
            catch: (e) =>
              new RepoMapError({
                message: `签名计算失败: ${String(e)}`,
                operation: "discover",
                cause: e,
              }),
          })

          let fileSymbols: Map<string, ReadonlyArray<Symbol>>
          let scores: Map<string, number>
          let fileContents: Map<string, string>

          if (
            cachedSignature === sig &&
            cachedFileSymbols !== null &&
            cachedScores !== null &&
            cachedFileContents !== null
          ) {
            // 增量缓存命中
            fileSymbols = cachedFileSymbols
            scores = cachedScores
            fileContents = cachedFileContents
          } else {
            // 增量缓存未命中 → 重新解析
            fileSymbols = new Map()
            fileContents = new Map()
            for (const f of files) {
              const syms = yield* getSymbols(f, sig).pipe(
                Effect.catchAll(() => Effect.succeed<ReadonlyArray<Symbol> | null>(null)),
              )
              if (syms !== null && syms.length > 0) {
                fileSymbols.set(f, syms)
                const content = yield* Effect.tryPromise({
                  try: async () => await readFileText(f),
                  catch: () => null as unknown as string | null,
                }).pipe(Effect.catchAll(() => Effect.succeed<string | null>(null)))
                if (content !== null) fileContents.set(f, content)
              }
            }

            if (fileSymbols.size === 0) {
              // 仍更新缓存状态避免重复探测
              cachedSignature = sig
              cachedFileSymbols = fileSymbols
              cachedScores = new Map()
              cachedFileContents = fileContents
              return { text: "", entries: [], scores: new Map(), hash: sig }
            }

            // PageRank 排序
            scores = rankFiles(fileSymbols, fileContents)
            cachedSignature = sig
            cachedFileSymbols = fileSymbols
            cachedScores = scores
            cachedFileContents = fileContents
          }

          // 排序：query 模式 or PageRank 降序
          let ordered: Array<string>
          if (query) {
            ordered = orderForQuery(fileSymbols, scores, query)
          } else {
            ordered = Array.from(fileSymbols.keys()).sort((a, b) => {
              const sa = scores.get(a) ?? 0
              const sb = scores.get(b) ?? 0
              return sb - sa
            })
          }

          const text = render(ordered, fileSymbols)
          const entries: Array<RepoMapEntry> = ordered.map((f) => ({
            path: relativePath(workspaceRoot, f),
            symbols: fileSymbols.get(f) ?? [],
          }))

          return { text, entries, scores, hash: sig }
        })

      return {
        build: (rootPath: string) => buildImpl(rootPath, null),
        getCached: (hash: string) =>
          Effect.gen(function* () {
            if (cachedSignature === hash && cachedFileSymbols !== null && cachedScores !== null) {
              const scoresSnapshot = cachedScores
              const fileSymbolsSnapshot = cachedFileSymbols
              const text = render(
                Array.from(fileSymbolsSnapshot.keys()).sort((a, b) => {
                  const sa = scoresSnapshot.get(a) ?? 0
                  const sb = scoresSnapshot.get(b) ?? 0
                  return sb - sa
                }),
                fileSymbolsSnapshot,
              )
              return {
                text,
                entries: Array.from(cachedFileSymbols.entries()).map(([path, symbols]) => ({
                  path: relativePath(config.workspaceRoot, path),
                  symbols,
                })),
                scores: cachedScores,
                hash,
              }
            }
            return null
          }),
        // 额外的便利方法（不在任务规范中，但便于测试和 Python API 等价）
        buildForQuery: (rootPath: string, query: string) => buildImpl(rootPath, query),
        rankFiles: (fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>, fileContents: ReadonlyMap<string, string>) =>
          rankFiles(fileSymbols, fileContents),
        uniformScores: (files: ReadonlyArray<string>) => uniformScores(files),
      }
    }),
  )

// ============================================================================
// 测试用 Layer（与 RepoMapLive 一致，便于测试覆盖）
// ============================================================================

export const RepoMapTestLive = (options: RepoMapLiveOptions = {}): Layer.Layer<RepoMapService, never> =>
  RepoMapLive({ ...options, dbUrl: options.dbUrl ?? "file::memory:" })
