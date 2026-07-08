// @codepilot/core — repomap Effect Service + RepoMapLive Layer
// 对应 Python: codepilot/repomap/mapper.py(RepoMapper) + _cache.py(RepoCache SQLite)
// 全盘 Effect-TS (ADR-024): Layer.scoped + acquireRelease/serviceOption + 闭包状态
// 全盘 Drizzle (ADR-027): repomap_cache 表持久化符号与 PageRank 分数
import { Context, Effect, Layer, Option } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { createClient, type Client } from "@libsql/client"
import * as nodePath from "node:path"
import * as nodeFs from "node:fs/promises"
import type { Dirent } from "node:fs"
import * as nodeCrypto from "node:crypto"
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
// Drizzle Schema
// ============================================================================

const repomapCache = sqliteTable("repomap_cache", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  path: text("path").notNull(),
  mtime: text("mtime").notNull(),
  hash: text("hash").notNull(),
  symbols: text("symbols").notNull(),
  pagerank_scores: text("pagerank_scores"),
})

// ============================================================================
// 内部辅助
// ============================================================================

function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.round(text.length / 3.5))
}

function relativePath(workspaceRoot: string, absPath: string): string {
  try {
    const rel = nodePath.relative(workspaceRoot, absPath)
    return rel || nodePath.basename(absPath)
  } catch {
    return absPath
  }
}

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

async function computeWorkspaceSignature(
  workspaceRoot: string,
  files: ReadonlyArray<string>,
): Promise<string> {
  const h = nodeCrypto.createHash("sha256")
  for (const f of files) {
    try {
      const stat = await nodeFs.stat(f)
      h.update(`${f}|${stat.mtimeMs}`)
    } catch {
    }
  }
  return `files:${h.digest("hex").slice(0, 16)}`
}

async function getFileMtime(filePath: string): Promise<string | null> {
  try {
    const stat = await nodeFs.stat(filePath)
    return String(stat.mtimeMs)
  } catch {
    return null
  }
}

async function readFileText(filePath: string): Promise<string | null> {
  try {
    return await nodeFs.readFile(filePath, "utf-8")
  } catch {
    return null
  }
}

// ============================================================================
// RepoMapService — Effect Context Service
// ============================================================================

export class RepoMapService extends Context.Tag("RepoMapService")<
  RepoMapService,
  {
    readonly build: (
      rootPath: string,
    ) => Effect.Effect<RepoMap, RepoMapError>

    readonly getCached: (
      hash: string,
    ) => Effect.Effect<RepoMap | null, RepoMapError>

    readonly buildForQuery: (
      rootPath: string,
      query: string,
    ) => Effect.Effect<RepoMap, RepoMapError>

    readonly rankFiles: (
      fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>,
      fileContents: ReadonlyMap<string, string>,
    ) => Map<string, number>

    readonly uniformScores: (
      files: ReadonlyArray<string>,
    ) => Map<string, number>
  }
>() {}

// ============================================================================
// RepoMapLive Layer
// ============================================================================

export interface RepoMapLiveOptions extends Partial<RepoMapServiceConfig> {}

export const RepoMapLive = (options: RepoMapLiveOptions = {}): Layer.Layer<RepoMapService, never> =>
  Layer.scoped(
    RepoMapService,
    Effect.gen(function* () {
      const config: RepoMapServiceConfig = {
        workspaceRoot: options.workspaceRoot ?? process.cwd(),
        maxTokens: options.maxTokens ?? DEFAULT_REPOMAP_CONFIG.maxTokens,
        dbUrl: options.dbUrl ?? DEFAULT_REPOMAP_CONFIG.dbUrl,
      }

      const drizzleOpt = yield* Effect.serviceOption(DrizzleDbService)
      let client: Client
      if (Option.isSome(drizzleOpt)) {
        client = (
          drizzleOpt.value.db as unknown as {
            readonly session: { readonly client: Client }
          }
        ).session.client
      } else {
        client = yield* Effect.acquireRelease(
          Effect.sync(() => createClient({ url: config.dbUrl })),
          (c) => Effect.sync(() => c.close()),
        )
      }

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

      let cachedSignature: string | null = null
      let cachedFileSymbols: Map<string, ReadonlyArray<Symbol>> | null = null
      let cachedScores: Map<string, number> | null = null
      let cachedFileContents: Map<string, string> | null = null

      const getSymbolsFromCache = (
        filePath: string,
        mtime: string,
      ): Effect.Effect<ReadonlyArray<Symbol> | null, RepoMapError> =>
        Effect.tryPromise({
          try: async () => {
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

      const putSymbolsToCache = (
        filePath: string,
        mtime: string,
        hash: string,
        symbols: ReadonlyArray<Symbol>,
      ): Effect.Effect<void, RepoMapError> =>
        Effect.tryPromise({
          try: async () => {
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

          const cached = yield* getSymbolsFromCache(filePath, mtime)
          if (cached !== null) return cached

          const source = yield* Effect.tryPromise({
            try: async () => await readFileText(filePath),
            catch: () => null as unknown as string | null,
          }).pipe(Effect.catchAll(() => Effect.succeed<string | null>(null)))

          if (source === null) return null

          const ext = nodePath.extname(filePath).toLowerCase()
          if (ext !== ".py") return []

          const symbols = yield* parsePython(source).pipe(
            Effect.catchAll(() => Effect.succeed<ReadonlyArray<Symbol>>([])),
          )

          yield* putSymbolsToCache(filePath, mtime, hash, symbols)
          return symbols
        })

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

      const buildImpl = (
        rootPath: string,
        query: string | null,
      ): Effect.Effect<RepoMap, RepoMapError> =>
        Effect.gen(function* () {
          const workspaceRoot = rootPath || config.workspaceRoot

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
            fileSymbols = cachedFileSymbols
            scores = cachedScores
            fileContents = cachedFileContents
          } else {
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
              cachedSignature = sig
              cachedFileSymbols = fileSymbols
              cachedScores = new Map()
              cachedFileContents = fileContents
              return { text: "", entries: [], scores: new Map(), hash: sig }
            }

            scores = rankFiles(fileSymbols, fileContents)
            cachedSignature = sig
            cachedFileSymbols = fileSymbols
            cachedScores = scores
            cachedFileContents = fileContents
          }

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
        buildForQuery: (rootPath: string, query: string) => buildImpl(rootPath, query),
        rankFiles: (fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>, fileContents: ReadonlyMap<string, string>) =>
          rankFiles(fileSymbols, fileContents),
        uniformScores: (files: ReadonlyArray<string>) => uniformScores(files),
      }
    }),
  )

export const RepoMapTestLive = (options: RepoMapLiveOptions = {}): Layer.Layer<RepoMapService, never> =>
  RepoMapLive({ ...options, dbUrl: options.dbUrl ?? "file::memory:" })
