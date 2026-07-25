// @codepilot/llm — Ollama Provider (local)
// Ollama API: NDJSON 流式格式（非 SSE），独立实现
// Endpoint: {baseUrl}/api/chat (stream=true)

import { Effect, Layer, Stream } from "effect"
import {
  collectStream,
  handleStreamError,
  LLMProvider,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  streamFromResponse,
  type LLMProviderService,
} from "./provider"
import {
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  ProviderError,
  type ToolCall,
} from "./types"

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
// makeOllamaLive — 创建 Ollama Provider Layer
// ============================================================================

export interface OllamaConfig {
  readonly baseUrl?: string
}

const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434"

export function makeOllamaLive(config: OllamaConfig = {}): Layer.Layer<LLMProvider> {
  const baseUrl = config.baseUrl ?? OLLAMA_DEFAULT_BASE_URL
  const url = `${baseUrl}/api/chat`

  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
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
          return ndjsonStream(
            Stream.async<Uint8Array>((emit) => {
              void (async () => {
                try {
                  while (true) {
                    const { done, value } = await reader.read()
                    if (done) break
                    emit.single(value!)
                  }
                  emit.end()
                } catch (e) {
                  emit.fail((e instanceof Error ? e : new Error(String(e))) as never)
                }
              })()
            }),
          )
        },
        catch: (e) => handleStreamError(e, "Ollama"),
      }),
    )

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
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

  return Layer.effect(LLMProvider, Effect.sync(() => service))
}

export const OllamaLive: Layer.Layer<LLMProvider> = makeOllamaLive({
  baseUrl: process.env["OLLAMA_BASE_URL"],
})
