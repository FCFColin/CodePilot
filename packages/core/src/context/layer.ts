// ContextLive Layer 实现
// 对应 Python: manager.py + _messages.py + _compression.py + compressor.py
//          + layered_compressor.py + _strategies.py + _strategy_*.py + utils.py
//          + providers/base.py(SystemContext) + providers/registry.py
// 全盘 Effect-TS（ADR-024）：Layer.effect + 闭包状态
// 全盘 Drizzle（ADR-027）：context_history 表持久化对话历史
import { Effect, Layer } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { drizzle } from "drizzle-orm/libsql"
import { createClient } from "@libsql/client"
import { Tokenizer } from "./tokenizer"
import { ContextService } from "./service"
import {
  CompressionStats,
  ContextError,
  DEFAULT_CONTEXT_CONFIG,
  LAYERED_PARAMS,
  type BuildContext,
  type ContextRuntimeConfig,
  type ContextStats,
  type Message,
  type SystemContextProvider,
} from "./types"
import { CompressLLM, CompressLLMFallbackLive } from "./compress-llm"
import {
  contentToText,
  splitMessages,
  compressTruncate,
  compressSummary,
  compressHybrid,
  compressL2,
  compressLayered,
} from "./strategies"

// ============================================================================
// Drizzle Schema（ADR-027：context 模块自有表，不修改共享 db/schema.ts）
// ============================================================================

/**
 * sqliteTable 定义 — 作为 Drizzle ORM schema 文档/参考保留。
 *
 * 实际表结构由下方 raw SQL `CREATE TABLE IF NOT EXISTS` 在运行时创建，
 * 与 sqliteTable 定义保持同步。双方式共存的原因：
 * - sqliteTable 提供 TypeScript 类型推导和 IDE 自动补全
 * - raw SQL 确保 Layer 构建时表必然存在，不受 migrations 状态影响
 *
 * 如需迁移至纯 Drizzle schema 驱动，删掉 raw SQL 并将
 * `createContextDb` 使用的 schema 注册到全局 db/schema.ts 即可。
 */
const contextHistorySchema = sqliteTable("context_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  session_id: text("session_id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  timestamp: text("timestamp").notNull(),
  compression_id: integer("compression_id"),
})

/** 上下文快照表（对应 OpenCode session_context_epoch）。 */
const contextSnapshotSchema = sqliteTable("context_snapshot", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  session_id: text("session_id").notNull(),
  baseline: text("baseline").notNull(),
  snapshot: text("snapshot").notNull(),
  created_at: text("created_at").notNull(),
})

type ContextDb = ReturnType<typeof drizzle<{ contextHistory: typeof contextHistorySchema; contextSnapshot: typeof contextSnapshotSchema }>>

/** 创建 context 模块专用 Drizzle 实例（libsql 内存库）。 */
function createContextDb(url = "file::memory:"): ContextDb {
  const client = createClient({ url })
  return drizzle(client, { schema: { contextHistory: contextHistorySchema, contextSnapshot: contextSnapshotSchema } })
}

// ============================================================================
// SystemContext 聚合器（对应 Python providers/base.py SystemContext）
// ============================================================================

function renderProviders(
  providers: Map<string, SystemContextProvider>,
  cache: Map<string, string>,
): Effect.Effect<string, ContextError> {
  return Effect.gen(function* () {
    const sections: string[] = []
    for (const [, provider] of providers) {
      let content = cache.get(provider.name)
      if (content === undefined) {
        content = yield* provider.getContent().pipe(
          Effect.catchAll(() => Effect.succeed("")),
        )
        cache.set(provider.name, content)
      }
      if (content) sections.push(content)
    }
    return sections.join("\n\n")
  })
}

// ============================================================================
// ContextLive Layer
// ============================================================================

export interface ContextLiveOptions {
  readonly config?: Partial<ContextRuntimeConfig>
  readonly sessionId?: string
  readonly systemPrompt?: string
  readonly dbUrl?: string
}

/**
 * ContextLive — 生产 Layer。
 *
 * 状态用闭包可变变量（与 Security 模块一致）；
 * 持久化用 Drizzle libsql（ADR-027）；
 * 压缩用四策略 + 分层压缩（对应 Python ContextCompressor + LayeredCompressor）。
 *
 * T1.D.6 修复：
 * - 集成 CompressLLM Context.Tag（依赖 T1.D.1 完成后接入真实 LLM）
 * - summary/hybrid/L2 策略不再降级为 truncate
 * - CompressLLM 不可用时自动降级为 extractive 摘要（仍非 truncate）
 *
 * 使用 Layer.provide 合并 CompressLLMFallbackLive 作为默认 LLM 来源，
 * 调用方可通过 Effect.provide 注入真实 CompressLLM Layer 覆盖默认行为。
 */
const ContextLiveInner = (options: ContextLiveOptions = {}): Layer.Layer<ContextService, never, CompressLLM> =>
  Layer.effect(
    ContextService,
    Effect.gen(function* () {
      const config: ContextRuntimeConfig = { ...DEFAULT_CONTEXT_CONFIG, ...options.config }
      const sessionId = options.sessionId ?? "default"
      const systemPrompt = options.systemPrompt ?? ""
      const tokenizer = new Tokenizer()
      // T1.D.6: 获取 CompressLLM 服务（由 Layer.provide 注入）
      const compressLLM = yield* CompressLLM

      // 闭包可变状态
      let messages: Message[] = []
      let compressedSummary = ""
      let compressionCount = 0
      let usage = { input: 0, output: 0 }
      const providers = new Map<string, SystemContextProvider>()
      const providerCache = new Map<string, string>()

      // 初始化 Drizzle 表（失败不阻塞 Layer 构建）
      yield* Effect.tryPromise({
        try: async () => {
          const client = createClient({ url: options.dbUrl ?? "file::memory:" })
          await client.execute(
            `CREATE TABLE IF NOT EXISTS context_history (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, compression_id INTEGER)`,
          )
          await client.execute(
            `CREATE TABLE IF NOT EXISTS context_snapshot (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, baseline TEXT NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL)`,
          )
        },
        catch: (e) => new ContextError({ message: "Drizzle 表初始化失败", cause: e }),
      }).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("[ContextLayer] Drizzle 表初始化失败（降级：不阻塞 Layer 构建）", { cause }).pipe(
            Effect.andThen(Effect.succeed(undefined)),
          ),
        ),
      )

      const recalculateTokens = (): number => {
        let total = 0
        if (systemPrompt) total += tokenizer.countText(systemPrompt)
        if (compressedSummary) {
          total += tokenizer.countText("[Previous conversation summary]\n" + compressedSummary)
          total += LAYERED_PARAMS.ROLE_OVERHEAD_TOKENS
        }
        total += tokenizer.countMessages(messages)
        return total
      }

      const buildEffectivePrompt: () => Effect.Effect<string, ContextError> = () =>
        Effect.gen(function* () {
          if (providers.size === 0) return systemPrompt
          const providerContent = yield* renderProviders(providers, providerCache)
          return providerContent ? `${systemPrompt}\n\n${providerContent}` : systemPrompt
        })

      const doCompress = (opts: { force: boolean }): Effect.Effect<CompressionStats | null, ContextError> =>
        Effect.gen(function* () {
          if (config.maxTokens <= 0) return null
          const totalTokens = recalculateTokens()
          const usageRatio = totalTokens / config.maxTokens
          if (!opts.force && usageRatio < config.compressionThreshold) return null
          if (messages.length === 0) {
            return new CompressionStats({
              before_tokens: totalTokens,
              after_tokens: totalTokens,
              messages_compressed: 0,
              strategy: "none",
              layers_applied: [],
              messages_removed: 0,
            })
          }
          const beforeTokens = totalTokens
          const snapshot = messages.slice()
          const snapshotLen = snapshot.length
          const originalPreserve = config.preserveRecentTurns
          let effectivePreserve = originalPreserve
          if (usageRatio >= config.criticalThreshold) {
            effectivePreserve = Math.max(1, Math.floor(originalPreserve / 2))
          }

          // 持久化完整历史到 Drizzle（对应 Python _append_history，失败不阻塞压缩）
          if (config.saveFullHistory) {
            yield* Effect.tryPromise({
              try: async () => {
                const client = createClient({ url: options.dbUrl ?? "file::memory:" })
                const now = new Date().toISOString()
                for (const msg of snapshot) {
                  await client.execute({
                    sql: `INSERT INTO context_history (session_id, role, content, timestamp, compression_id) VALUES (?, ?, ?, ?, ?)`,
                    args: [sessionId, msg.role, typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content), now, compressionCount],
                  })
                }
              },
              catch: (e) => new ContextError({ message: "历史持久化失败", cause: e }),
            }).pipe(
              Effect.catchAllCause((cause) =>
                Effect.logWarning("[ContextLayer] 历史持久化失败（降级：跳过写入）", { sessionId, cause }).pipe(
                  Effect.andThen(Effect.succeed(undefined)),
                ),
              ),
            )
          }

          let newMessages: Message[]
          let summaryText: string
          let stats: CompressionStats

          if (config.compressionStrategy === "layered") {
            // T1.D.6 修复：compressLayered 现在是 Effect-based，调用 compressL2（非 forceTruncate）
            const result = yield* compressLayered(
              snapshot,
              systemPrompt,
              beforeTokens,
              config.maxTokens,
              { tokenizer },
              compressLLM,
            )
            newMessages = result.messages.filter((m) => !m._compressed)
            const summaryParts = result.messages.filter((m) => m._compressed).map((m) => contentToText(m.content))
            summaryText = summaryParts.join("\n\n")
            const stratLabel =
              result.stats.layers_applied.length > 0
                ? `layered:${result.stats.layers_applied.join("+")}`
                : "layered:none"
            stats = new CompressionStats({ ...result.stats, strategy: stratLabel })
          } else {
            const [compressible, preserved] = splitMessages(snapshot, effectivePreserve, tokenizer, 0.1)
            if (compressible.length === 0) {
              return new CompressionStats({
                before_tokens: beforeTokens,
                after_tokens: tokenizer.countMessages(preserved),
                messages_compressed: 0,
                strategy: "none",
                layers_applied: [],
                messages_removed: 0,
              })
            }
            // T1.D.6 修复：summary/hybrid 不再降级为 truncate
            // - truncate: 直接 compressTruncate
            // - summary: 调用 compressSummary（LLM + extractive 降级）
            // - hybrid: 调用 compressHybrid（3-bucket：重要保留 + 次要摘要 + 最旧截断）
            let hybridPreserved: Message[] = []
            if (config.compressionStrategy === "truncate") {
              summaryText = compressTruncate(compressible, tokenizer)
              newMessages = preserved
            } else if (config.compressionStrategy === "hybrid") {
              const hybridResult = yield* compressHybrid(compressible, tokenizer, compressLLM)
              summaryText = hybridResult.summary
              hybridPreserved = hybridResult.preservedMessages
              newMessages = [...hybridPreserved, ...preserved]
            } else {
              // summary 策略（默认）
              summaryText = yield* compressSummary(compressible, tokenizer, compressLLM, compressedSummary)
              newMessages = preserved
            }
            const summaryTokens = summaryText ? tokenizer.countText(summaryText) : 0
            const preservedTokens = tokenizer.countMessages(newMessages)
            stats = new CompressionStats({
              before_tokens: beforeTokens,
              after_tokens: summaryTokens + preservedTokens,
              messages_compressed: compressible.length,
              strategy: config.compressionStrategy,
              layers_applied: [],
              messages_removed: 0,
            })
          }

          // 合并：保留压缩期间新增的消息
          const newDuringCompress = messages.length > snapshotLen ? messages.slice(snapshotLen) : []
          messages = [...newMessages, ...newDuringCompress]
          if (summaryText) {
            compressedSummary = compressedSummary ? `${compressedSummary}\n\n${summaryText}` : summaryText
          }
          compressionCount += 1
          stats = new CompressionStats({ ...stats, before_tokens: beforeTokens, after_tokens: recalculateTokens() })
          return stats
        })

      return {
        build: (inputMessages: ReadonlyArray<Message>) =>
          Effect.gen(function* () {
            // 同步输入消息到内部状态（便于后续 compress）
            messages = inputMessages.slice()
            yield* doCompress({ force: false })
            const effectivePrompt = yield* buildEffectivePrompt()
            return {
              systemPrompt: effectivePrompt,
              messages: messages.slice(),
              compressedSummary,
              totalTokens: recalculateTokens(),
              maxTokens: config.maxTokens,
              compressionCount,
            }
          }),

        compress: (context: BuildContext) =>
          Effect.gen(function* () {
            messages = context.messages.slice()
            compressedSummary = context.compressedSummary
            compressionCount = context.compressionCount
            yield* doCompress({ force: true })
            const effectivePrompt = yield* buildEffectivePrompt()
            return {
              systemPrompt: effectivePrompt,
              messages: messages.slice(),
              compressedSummary,
              totalTokens: recalculateTokens(),
              maxTokens: config.maxTokens,
              compressionCount,
            }
          }),

        maybeCompress: () => doCompress({ force: false }),
        forceCompress: () => doCompress({ force: true }),

        addMessage: (role: string, content: Message["content"]) =>
          Effect.sync(() => {
            messages.push({ role, content })
          }),

        addMessageObj: (message: Message) =>
          Effect.sync(() => {
            messages.push(message)
          }),

        getStats: () =>
          Effect.sync(() => {
            const totalTokens = recalculateTokens()
            return {
              totalTokens,
              maxTokens: config.maxTokens,
              utilization: config.maxTokens > 0 ? totalTokens / config.maxTokens : 0,
              messageCount: messages.length,
              compressionCount,
            }
          }),

        updateUsage: (inputTokens: number, outputTokens: number) =>
          Effect.sync(() => {
            usage = { input: usage.input + inputTokens, output: usage.output + outputTokens }
          }),

        truncateToTurn: (turn: number) =>
          Effect.sync(() => {
            const keepCount = Math.max(0, turn * 2)
            if (keepCount >= messages.length) return 0
            const removed = messages.length - keepCount
            messages = keepCount > 0 ? messages.slice(-keepCount) : []
            return removed
          }),

        clear: () =>
          Effect.sync(() => {
            messages = []
            compressedSummary = ""
          }),

        refreshSystemContext: () =>
          Effect.gen(function* () {
            for (const [, provider] of providers) {
              const shouldRefresh = provider.shouldRefresh
                ? yield* provider.shouldRefresh().pipe(Effect.catchAll(() => Effect.succeed(true)))
                : true
              if (shouldRefresh) providerCache.delete(provider.name)
            }
          }),

        registerProvider: (provider: SystemContextProvider) =>
          Effect.sync(() => {
            providers.set(provider.name, provider)
            providerCache.delete(provider.name)
          }),

        unregisterProvider: (name: string) =>
          Effect.sync(() => {
            providers.delete(name)
            providerCache.delete(name)
          }),

        getConfig: () => config,
      }
    }),
  )

/**
 * ContextLive — 公共生产 Layer。
 *
 * T1.D.6: 默认提供 CompressLLMFallbackLive（LLM 不可用时降级 extractive）。
 * 调用方如需启用真实 LLM 摘要，应使用 ContextLiveInner 并提供真实 CompressLLM Layer。
 */
export const ContextLive = (options: ContextLiveOptions = {}): Layer.Layer<ContextService, never> =>
  Layer.provide(ContextLiveInner(options), CompressLLMFallbackLive)

// ============================================================================
// 测试用 Layer（无 Drizzle，纯内存）
// ============================================================================

export const ContextTestLive = (options: ContextLiveOptions = {}): Layer.Layer<ContextService, never> =>
  ContextLive({ ...options, dbUrl: "file::memory:" })

/**
 * ContextTestLiveWithCompressLLM — 注入自定义 CompressLLM 的测试 Layer。
 * 用于测试 summary/hybrid/L2 策略的真实 LLM 路径。
 */
export const ContextTestLiveWithCompressLLM = (
  options: ContextLiveOptions = {},
  compressLLMLayer: Layer.Layer<CompressLLM>,
): Layer.Layer<ContextService, never> =>
  Layer.provide(ContextLiveInner({ ...options, dbUrl: "file::memory:" }), compressLLMLayer)
