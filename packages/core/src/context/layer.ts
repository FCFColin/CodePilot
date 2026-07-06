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
  LAYER_THRESHOLDS,
  LAYERED_PARAMS,
  type BuildContext,
  type ContentBlock,
  type ContextRuntimeConfig,
  type ContextStats,
  type Message,
  type SystemContextProvider,
} from "./types"

// ============================================================================
// Drizzle Schema（ADR-027：context 模块自有表，不修改共享 db/schema.ts）
// ============================================================================

/** 上下文历史记录表（替代 Python history_file JSONL）。 */
export const contextHistory = sqliteTable("context_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  session_id: text("session_id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  timestamp: text("timestamp").notNull(),
  compression_id: integer("compression_id"),
})

/** 上下文快照表（对应 OpenCode session_context_epoch）。 */
export const contextSnapshot = sqliteTable("context_snapshot", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  session_id: text("session_id").notNull(),
  baseline: text("baseline").notNull(),
  snapshot: text("snapshot").notNull(),
  created_at: text("created_at").notNull(),
})

type ContextDb = ReturnType<typeof drizzle<{ contextHistory: typeof contextHistory; contextSnapshot: typeof contextSnapshot }>>

/** 创建 context 模块专用 Drizzle 实例（libsql 内存库）。 */
function createContextDb(url = "file::memory:"): ContextDb {
  const client = createClient({ url })
  return drizzle(client, { schema: { contextHistory, contextSnapshot } })
}

// ============================================================================
// 辅助函数（对应 Python utils.py + _strategy_helpers.py）
// ============================================================================

function getRole(msg: Message): string {
  return msg.role
}

function getContent(msg: Message): Message["content"] {
  return msg.content
}

function blockToText(block: ContentBlock | string): string | null {
  if (typeof block === "string") return block
  const text = block.text ?? (typeof block.content === "string" ? block.content : undefined)
  if (typeof text === "string") return text
  if (Array.isArray(block.content)) return contentToText(block.content)
  if (block.type) return `[${block.type}]`
  return null
}

function contentToText(content: Message["content"]): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const block of content) {
      const t = blockToText(block)
      if (t !== null) parts.push(t)
    }
    return parts.join("\n")
  }
  return ""
}

function messagesToText(messages: ReadonlyArray<Message>): string {
  const lines: string[] = []
  for (const msg of messages) {
    lines.push(`[${msg.role}]: ${contentToText(msg.content)}`)
  }
  return lines.join("\n\n")
}

function isToolOutput(content: Message["content"]): boolean {
  if (typeof content === "string") return content.includes("Result:") || content.length > 500
  if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block === "string" && (block.includes("Result:") || block.length > 500)) return true
      if (typeof block === "object" && block !== null) {
        const t = block.text ?? (typeof block.content === "string" ? block.content : undefined)
        if (typeof t === "string" && (t.includes("Result:") || t.length > 500)) return true
      }
    }
  }
  return false
}

/** 将消息列表分为（可压缩区, 保留区）（对应 Python split_messages）。 */
function splitMessages(
  messages: ReadonlyArray<Message>,
  preserveRecentTurns: number,
  tokenizer?: Tokenizer,
  minPreserveRatio = 0,
): [Message[], Message[]] {
  if (preserveRecentTurns <= 0 || messages.length === 0) {
    return [messages.slice(), []]
  }
  // 从末尾向前找 preserveRecentTurns 个 user 消息的位置
  const userIndices: number[] = []
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === "user") userIndices.push(i)
  }
  if (userIndices.length < preserveRecentTurns) {
    return [[], messages.slice()]
  }
  let splitIdx = userIndices[userIndices.length - preserveRecentTurns]
  // 检查保留区 token 是否达到 minPreserveRatio
  if (tokenizer && minPreserveRatio > 0) {
    const totalTokens = tokenizer.countMessages(messages)
    const minPreserveTokens = Math.floor(totalTokens * minPreserveRatio)
    let preservedTokens = tokenizer.countMessages(messages.slice(splitIdx))
    while (preservedTokens < minPreserveTokens && splitIdx > 0) {
      splitIdx = Math.max(0, splitIdx - 1)
      preservedTokens = tokenizer.countMessages(messages.slice(splitIdx))
    }
  }
  return [messages.slice(0, splitIdx), messages.slice(splitIdx)]
}

/** 截断超大工具结果（对应 Python _truncate_large_tool_results）。 */
function truncateLargeToolResults(
  messages: ReadonlyArray<Message>,
  maxSingleResultTokens = LAYERED_PARAMS.MAX_SINGLE_RESULT_TOKENS,
): Message[] {
  const result: Message[] = []
  for (const msg of messages) {
    if (msg.role === "tool" && typeof msg.content === "string" && msg.content.length > maxSingleResultTokens * 4) {
      const lines = msg.content.split("\n")
      if (lines.length > 30) {
        const head = lines.slice(0, 20).join("\n")
        const tail = lines.slice(-10).join("\n")
        result.push({ ...msg, content: `${head}\n[... ${lines.length - 30} lines truncated ...]\n${tail}` })
        continue
      }
    }
    result.push(msg)
  }
  return result
}

// ============================================================================
// 压缩策略（对应 Python _strategy_truncate.py + _strategy_summary.py + _strategy_hybrid.py）
// ============================================================================

/** truncate 策略：丢弃可压缩区，生成简短摘要。 */
function compressTruncate(compressible: ReadonlyArray<Message>, tokenizer: Tokenizer): string {
  const n = compressible.length
  const tokens = tokenizer.countMessages(compressible)
  return `[Earlier conversation truncated: ${n} messages, ${tokens} tokens]`
}

// ============================================================================
// 分层压缩（对应 Python LayeredCompressor）
// ============================================================================

interface LayeredConfig {
  readonly tokenizer: Tokenizer
}

/** 分层压缩（四层渐进压缩：40/60/75/88%）。 */
function compressLayered(
  messages: ReadonlyArray<Message>,
  systemPrompt: string,
  currentTokens: number,
  maxTokens: number,
  cfg: LayeredConfig,
): { messages: Message[]; stats: CompressionStats } {
  const { tokenizer } = cfg
  const usageRatio = maxTokens > 0 ? currentTokens / maxTokens : 0
  const stats = new CompressionStats({
    before_tokens: currentTokens,
    after_tokens: currentTokens,
    messages_compressed: 0,
    strategy: "layered",
    layers_applied: [],
    messages_removed: 0,
  })
  if (usageRatio < LAYER_THRESHOLDS.LAYER_0) {
    return { messages: messages.slice(), stats }
  }

  let compressed = messages.slice()

  // Layer 0: Observation Masking
  if (usageRatio >= LAYER_THRESHOLDS.LAYER_0) {
    compressed = maskObservations(compressed, maxTokens, tokenizer)
    stats.layers_applied = [...stats.layers_applied, "observation_masking"]
    const newTokens = tokenizer.countMessages(compressed)
    if (maxTokens > 0 && newTokens / maxTokens < LAYER_THRESHOLDS.LAYER_1) {
      stats.after_tokens = newTokens
      return { messages: compressed, stats }
    }
  }

  // Layer 1: 工具结果截断
  if (usageRatio >= LAYER_THRESHOLDS.LAYER_1) {
    compressed = truncateToolResults(compressed)
    stats.layers_applied = [...stats.layers_applied, "tool_result_truncation"]
    const newTokens = tokenizer.countMessages(compressed)
    if (maxTokens > 0 && newTokens / maxTokens < LAYER_THRESHOLDS.LAYER_2) {
      stats.after_tokens = newTokens
      return { messages: compressed, stats }
    }
  }

  // Layer 3: 强制截断（Layer 2 LLM 摘要需要 provider，此处降级为截断）
  compressed = forceTruncate(compressed, maxTokens, tokenizer)
  stats.layers_applied = [...stats.layers_applied, "force_truncation"]
  stats.after_tokens = tokenizer.countMessages(compressed)
  return { messages: compressed, stats }
}

function splitPreserveTail(
  messages: ReadonlyArray<Message>,
  preserveTokens: number,
  tokenizer: Tokenizer,
): [Message[], Message[]] {
  let preservedCount = 0
  let preservedTokens = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const msgTokens = tokenizer.countMessage(messages[i])
    if (preservedTokens + msgTokens > preserveTokens) break
    preservedTokens += msgTokens
    preservedCount++
  }
  const splitIdx = messages.length - preservedCount
  return [messages.slice(0, splitIdx), messages.slice(splitIdx)]
}

function maskObservations(
  messages: ReadonlyArray<Message>,
  maxTokens: number,
  tokenizer: Tokenizer,
): Message[] {
  const preserveTokens = Math.floor(maxTokens * LAYERED_PARAMS.PRESERVE_TAIL_RATIO)
  const [old, recent] = splitPreserveTail(messages, preserveTokens, tokenizer)
  const result: Message[] = []
  for (const msg of old) {
    if (msg.role === "tool" || msg.role === "ipython") {
      const content = msg.content
      if (typeof content === "string" && content.length > LAYERED_PARAMS.MAX_SINGLE_RESULT_CHARS) {
        const lines = content.split("\n")
        if (lines.length > LAYERED_PARAMS.OBSERVATION_HEAD_LINES + LAYERED_PARAMS.OBSERVATION_TAIL_LINES) {
          const head = lines.slice(0, LAYERED_PARAMS.OBSERVATION_HEAD_LINES).join("\n")
          const tail = lines.slice(-LAYERED_PARAMS.OBSERVATION_TAIL_LINES).join("\n")
          const folded = lines.length - LAYERED_PARAMS.OBSERVATION_HEAD_LINES - LAYERED_PARAMS.OBSERVATION_TAIL_LINES
          result.push({ ...msg, content: `${head}\n[... ${folded} lines folded ...]\n${tail}` })
          continue
        }
      }
    }
    result.push(msg)
  }
  result.push(...recent)
  return result
}

function truncateToolResults(messages: ReadonlyArray<Message>): Message[] {
  const result: Message[] = []
  for (const msg of messages) {
    if (msg.role === "tool" || msg.role === "ipython") {
      const content = msg.content
      if (typeof content === "string" && content.length > LAYERED_PARAMS.MAX_SINGLE_RESULT_CHARS * 2) {
        const lines = content.split("\n")
        if (lines.length > 30) {
          const head = lines.slice(0, 10).join("\n")
          const tail = lines.slice(-5).join("\n")
          result.push({ ...msg, content: `${head}\n[... ${lines.length - 15} lines truncated ...]\n${tail}` })
          continue
        }
      }
    }
    result.push(msg)
  }
  return result
}

function forceTruncate(
  messages: ReadonlyArray<Message>,
  maxTokens: number,
  tokenizer: Tokenizer,
): Message[] {
  const targetTokens = Math.floor(maxTokens * 0.7)
  const preserveTokens = Math.floor(maxTokens * LAYERED_PARAMS.PRESERVE_TAIL_RATIO)
  const [oldMsgs, recentMsgs] = splitPreserveTail(messages, preserveTokens, tokenizer)
  let total = tokenizer.countMessages(messages)
  const old = oldMsgs.slice()
  while (old.length > 0 && total > targetTokens) {
    const removed = old.shift()!
    total -= tokenizer.countMessage(removed)
  }
  return [...old, ...recentMsgs]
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
 */
export const ContextLive = (options: ContextLiveOptions = {}): Layer.Layer<ContextService, never> =>
  Layer.effect(
    ContextService,
    Effect.gen(function* () {
      const config: ContextRuntimeConfig = { ...DEFAULT_CONTEXT_CONFIG, ...options.config }
      const sessionId = options.sessionId ?? "default"
      const systemPrompt = options.systemPrompt ?? ""
      const tokenizer = new Tokenizer()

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
      }).pipe(Effect.catchAll(() => Effect.succeed(undefined)))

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

      const doCompress = (force: boolean): Effect.Effect<CompressionStats | null, ContextError> =>
        Effect.gen(function* () {
          if (config.maxTokens <= 0) return null
          const totalTokens = recalculateTokens()
          const usageRatio = totalTokens / config.maxTokens
          if (!force && usageRatio < config.compressionThreshold) return null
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
            }).pipe(Effect.catchAll(() => Effect.succeed(undefined)))
          }

          let newMessages: Message[]
          let summaryText: string
          let stats: CompressionStats

          if (config.compressionStrategy === "layered") {
            const result = compressLayered(snapshot, systemPrompt, beforeTokens, config.maxTokens, { tokenizer })
            newMessages = result.messages.filter((m) => !m._compressed)
            const summaryParts = result.messages.filter((m) => m._compressed).map((m) => contentToText(m.content))
            summaryText = summaryParts.join("\n\n")
            stats = result.stats
            stats.strategy = stats.layers_applied.length > 0 ? `layered:${stats.layers_applied.join("+")}` : "layered:none"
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
            // summary/hybrid 策略需要 provider，此处无 provider 时降级为 truncate
            if (config.compressionStrategy === "truncate") {
              summaryText = compressTruncate(compressible, tokenizer)
            } else {
              // summary / hybrid：无 provider 时降级 truncate
              summaryText = compressTruncate(compressible, tokenizer)
            }
            newMessages = preserved
            const summaryTokens = summaryText ? tokenizer.countText(summaryText) : 0
            const preservedTokens = tokenizer.countMessages(preserved)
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
          stats.before_tokens = beforeTokens
          stats.after_tokens = recalculateTokens()
          return stats
        })

      return {
        build: (inputMessages: ReadonlyArray<Message>) =>
          Effect.gen(function* () {
            // 同步输入消息到内部状态（便于后续 compress）
            messages = inputMessages.slice()
            yield* doCompress(false)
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
            yield* doCompress(true)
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

        maybeCompress: () => doCompress(false),
        forceCompress: () => doCompress(true),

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

// ============================================================================
// 测试用 Layer（无 Drizzle，纯内存）
// ============================================================================

export const ContextTestLive = (options: ContextLiveOptions = {}): Layer.Layer<ContextService, never> =>
  ContextLive({ ...options, dbUrl: "file::memory:" })
