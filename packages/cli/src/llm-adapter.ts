// packages/cli/src/llm-adapter.ts
// LLMProviderService → AgentLoop.Provider 适配器
//
// AgentLoop.Provider.chat() 期望返回 Effect<ProviderResponse>（非流式累积），
// 而 LLMProviderService 有 generate() 返回 Effect<ReadonlyArray<LLMEvent>>。
// 本适配器将 LLM 事件数组收集为 ProviderResponse。

import { Effect } from "effect"
import type { LLMProviderService, LLMRequest, LLMEvent } from "@codepilot/llm"
import { agent } from "@codepilot/core"
type Provider = agent.Provider
type ProviderResponse = agent.ProviderResponse
type ToolCall = agent.ToolCall
const { AgentLoopError } = agent

// ============================================================================
// adaptLLMProvider — 将 LLMProviderService 适配为 AgentLoop.Provider
// ============================================================================

/**
 * 将 LLMProviderService 适配为 AgentLoop.Provider。
 *
 * chat() 流程:
 * 1. 构造 LLMRequest（将 AgentLoop 的 messages/systemPrompt/tools 转换）
 * 2. 调用 llm.generate(request) 获取 LLMEvent[]
 * 3. 遍历事件提取 text/toolCalls/thinking/usage 组装为 ProviderResponse
 *
 * formatAssistantMessage():
 * 委托 llm.formatAssistantMessage()，JSON 序列化为字符串（AgentLoop 期望 string）
 */
export function adaptLLMProvider(
  llm: LLMProviderService,
  config: { model: string; provider: string; maxTokens?: number; temperature?: number },
): Provider {
  const isOpenAICompat = config.provider !== "anthropic"

  return {
    chat: (params) =>
      Effect.gen(function* () {
        // 构造 LLMRequest — 转换工具格式
        const tools = isOpenAICompat
          ? convertToolsToOpenAI(params.tools)
          : params.tools

        const request: LLMRequest = {
          model: {
            provider: config.provider,
            model: config.model,
          },
          messages: params.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          systemPrompt: params.systemPrompt,
          tools,
          stream: false,
          maxTokens: config.maxTokens ?? 8192,
          temperature: config.temperature ?? 0,
        }

        // 调用 generate（非流式，返回事件数组）
        const events = yield* llm.generate(request).pipe(
          Effect.mapError(
            (e) =>
              new AgentLoopError({
                message: `LLM 调用失败: ${e instanceof Error ? e.message : String(e)}`,
              }),
          ),
        )

        // 从事件数组提取 ProviderResponse 字段
        return collectEventsToResponse(events)
      }),

    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>): string => {
      const msg = llm.formatAssistantMessage(text, toolCalls)
      // AgentLoop 期望 string，provider 返回 object 时序列化
      return typeof msg === "string" ? msg : JSON.stringify(msg)
    },
  }
}

// ============================================================================
// 内部：从 LLMEvent[] 组装 ProviderResponse
// ============================================================================

function collectEventsToResponse(events: ReadonlyArray<LLMEvent>): ProviderResponse {
  let text = ""
  let thinking = ""
  const toolCalls: ToolCall[] = []
  let stopReason = "stop"
  let inputTokens = 0
  let outputTokens = 0

  for (const ev of events) {
    switch (ev._tag) {
      case "TextDelta":
        text += ev.text
        break
      case "ThinkingDelta":
        thinking += ev.text
        break
      case "ToolCall":
        toolCalls.push({
          id: ev.id,
          name: ev.name,
          arguments: ev.arguments as Record<string, unknown>,
        })
        break
      case "Usage":
        inputTokens += ev.inputTokens
        outputTokens += ev.outputTokens
        break
      case "Done":
        stopReason = ev.stopReason
        break
    }
  }

  return {
    text,
    thinking,
    toolCalls,
    stopReason,
    usage: { inputTokens, outputTokens },
  }
}

// ============================================================================
// 内部：将 Anthropic 格式工具转换为 OpenAI 格式
// ============================================================================

/**
 * Anthropic 格式: { name, description, input_schema }
 * OpenAI 格式: { type: "function", function: { name, description, parameters } }
 */
function convertToolsToOpenAI(
  tools: ReadonlyArray<unknown>,
): unknown[] {
  return tools.map((t) => {
    const tool = t as Record<string, unknown>
    // 已经是 OpenAI 格式
    if (tool["type"] === "function" && tool["function"]) {
      return t
    }
    // 从 Anthropic 格式转换
    const fn: Record<string, unknown> = {
      name: tool["name"],
      description: tool["description"] ?? "",
    }
    if (tool["input_schema"]) {
      fn["parameters"] = tool["input_schema"]
    }
    return { type: "function", function: fn }
  })
}
