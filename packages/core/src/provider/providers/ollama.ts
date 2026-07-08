// @codepilot/core — Ollama 本地 Provider
// 对应 Ollama API (api/chat endpoint)
// 使用 NDJSON（换行分隔 JSON）流式格式，非 SSE

import { Effect, Stream } from "effect"
import {
  AuthError,
  collectStream,
  type LLMError,
  type LLMEvent,
  type LLMProviderService,
  type LLMRequest,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  ProviderError,
  type ToolCall,
} from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { streamReaderToChunks } from "./base-openai"

// ============================================================================
// Ollama NDJSON 响应解析
// ============================================================================

interface OllamaChunk {
  readonly message?: { readonly role?: string; readonly content?: string }
  readonly done?: boolean
  readonly error?: string
  readonly prompt_eval_count?: number
  readonly eval_count?: number
}

function parseOllamaLine(line: string): ReadonlyArray<LLMEvent> {
  const trimmed = line.trim()
  if (trimmed === "") return []
  const events: LLMEvent[] = []
  try {
    const chunk = JSON.parse(trimmed) as OllamaChunk
    if (chunk.error) {
      throw new ProviderError({ message: `Ollama error: ${chunk.error}` })
    }
    if (chunk.message?.content) {
      events.push({ _tag: "TextDelta", text: chunk.message.content })
    }
    if (chunk.done) {
      if (chunk.prompt_eval_count !== undefined || chunk.eval_count !== undefined) {
        events.push({
          _tag: "Usage",
          inputTokens: chunk.prompt_eval_count ?? 0,
          outputTokens: chunk.eval_count ?? 0,
        })
      }
      events.push({ _tag: "Done", stopReason: "stop" })
    }
  } catch {
    // 忽略解析失败的行
  }
  return events
}

/**
 * 将 ReadableStream (NDJSON) 转换为 LLMEvent Stream。
 * NDJSON: 每行一个 JSON 对象，换行分隔。
 */
function ndjsonStream(
  chunks: Stream.Stream<Uint8Array>,
): Stream.Stream<LLMEvent, LLMError> {
  return chunks.pipe(
    Stream.map((c) => new TextDecoder().decode(c)),
    Stream.mapAccum("", (buffer, chunk) => {
      const text = buffer + chunk
      const lines: string[] = []
      let cursor = 0
      while (true) {
        const nl = text.indexOf("\n", cursor)
        if (nl === -1) break
        lines.push(text.slice(cursor, nl))
        cursor = nl + 1
      }
      const remaining = text.slice(cursor)
      return [remaining, lines] as const
    }),
    Stream.flatMap((lines) => Stream.fromIterable(lines)),
    Stream.mapEffect((line) =>
      Effect.try({
        try: () => parseOllamaLine(line),
        catch: (e) =>
          new ProviderError({ message: `Ollama NDJSON 解析失败: ${String(e)}` }),
      }),
    ),
    Stream.flatMap((events) => Stream.fromIterable(events)),
    Stream.timeout(120_000),
  )
}

// ============================================================================
// makeOllamaProvider — 创建 Ollama Provider Service
// ============================================================================

/**
 * 创建 Ollama Provider 的 LLMProviderService。
 *
 * HTTP 调用流程:
 * 1. POST {baseUrl}/api/chat (stream=true)
 * 2. headers: content-type: application/json
 * 3. body: { model, messages, stream, tools }
 * 4. 响应 → NDJSON 解析 → LLMEvent Stream
 *
 * 错误映射:
 * - 404 → ProviderError（模型未找到）
 * - 其他 → ProviderError
 */
export function makeOllamaProvider(baseUrl: string): LLMProviderService {
  const url = `${baseUrl}/api/chat`

  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          // Ollama 格式: messages 含 system
          const messages: Record<string, unknown>[] = []
          if (request.systemPrompt) {
            messages.push({ role: "system", content: request.systemPrompt })
          }
          for (const msg of request.messages) {
            const content = msg.content
            if (content !== null && typeof content === "object" && "role" in content) {
              messages.push(content as Record<string, unknown>)
            } else {
              messages.push({ role: msg.role, content })
            }
          }

          const body: Record<string, unknown> = {
            model: request.model.model,
            messages,
            stream: true,
          }
          if (request.tools.length > 0) {
            body.tools = request.tools
          }

          // Task 5.2 (P2-D9.5.2): LLM endpoint 为配置驱动可信 URL（通常 localhost:11434），
          // 非 user-input URL，无需 SSRF 校验；加 PinnedDnsService 会破坏本地 Ollama 使用。
          const response = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60_000),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => "")
            throw new ProviderError({
              message: `Ollama API 错误 (${response.status}): ${errorText}`,
            })
          }

          if (!response.body) {
            throw new ProviderError({ message: "Ollama 响应无 body stream" })
          }

          const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>
          return streamReaderToChunks(reader).pipe(ndjsonStream)
        },
        catch: (e) => {
          if (
            e instanceof AuthError ||
            e instanceof ProviderError
          ) {
            return e as LLMError
          }
          return new ProviderError({
            message: `Ollama 请求失败: ${e instanceof Error ? e.message : String(e)}`,
          })
        },
      }),
    )

  const generateFn = collectStream(streamFn)

  return makeProviderDescription({
    id: "ollama",
    apiVersion: "v1",
    toolResultRole: OPENAI_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      return Array.isArray(registry) ? registry : []
    },
    formatToolResult: (role: string, toolCallId: string, content: string) => ({
      role,
      tool_call_id: toolCallId,
      content,
    }),
    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => {
      if (toolCalls.length === 0) {
        return { role: "assistant", content: text || "" }
      }
      return {
        role: "assistant",
        content: text || "",
        tool_calls: toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      }
    },
  })
}

// ============================================================================
// 工厂函数（供 registry 调用）
// ============================================================================

export function ollamaFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOllamaProvider(config.baseUrl || "http://localhost:11434"),
  )
}
