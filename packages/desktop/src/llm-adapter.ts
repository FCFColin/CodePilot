// llm-adapter.ts - LLMProviderService → agent.Provider 适配器 (P1-2.1)
//
// 桥接 @codepilot/llm (LLMProviderService.generate → LLMEvent[]) 与
// @codepilot/core/agent (agent.Provider.chat → ProviderResponse)。
//
// 设计:
// - 通过 Effect Context 获取 LLMProviderRegistry, 在每次 chat() 调用时
//   解析激活的 LLMProviderService, 调用 generate() 并转换事件
// - 无激活 provider 时降级为友好错误消息 (不抛错, 不阻断流)
// - 零依赖修改 packages/core — 适配器完全在 desktop 层实现
//
// 用法:
//   const provider = makeChatAdapter()
//   const response = yield* provider.chat({ messages, systemPrompt, tools })
//
// 依赖: LLMProviderRegistry 必须在 Effect 上下文中可用
//   (sidecar Layer 已装配 LLMProviderRegistryFallbackLive / LLMProviderRegistryLive)

import { Effect } from "effect"
import { agent, provider as coreProvider } from "@codepilot/core"
import type { LLMProviderService, LLMEvent } from "@codepilot/llm"

// 引用 provider namespace 导出的 LLMProviderRegistry Tag
const { LLMProviderRegistry } = coreProvider

/**
 * 将 LLMEvent[] 累积为 ProviderResponse。
 */
function accumulateEvents(events: ReadonlyArray<LLMEvent>): agent.ProviderResponse {
  let text = ""
  let thinking = ""
  const toolCalls: agent.ToolCall[] = []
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
        inputTokens = ev.inputTokens
        outputTokens = ev.outputTokens
        break
      case "Done":
        stopReason = ev.stopReason
        break
    }
  }

  return { text, thinking, toolCalls, stopReason, usage: { inputTokens, outputTokens } }
}

/**
 * 创建适配 agent.Provider 接口的聊天适配器。
 *
 * chat() 从 Effect 上下文获取 LLMProviderRegistry, 调用 getActive() 获得
 * 激活的 LLMProviderService, 委托 generate() 并将 LLMEvent[] 转为 ProviderResponse。
 * 无激活 provider 时返回降级消息, 不抛错。
 */
export function makeChatAdapter(): agent.Provider {
  return {
    chat: (params) =>
      Effect.gen(function* () {
        const registry = yield* LLMProviderRegistry
        const llmSvc: LLMProviderService = yield* registry.getActive().pipe(
          Effect.catchAll(() =>
            Effect.succeed(null as unknown as LLMProviderService),
          ),
        )

        if (!llmSvc) {
          return {
            text: "[sidecar] 无激活的 LLM Provider — 请在配置中添加并激活一个 provider（如 openai/anthropic）",
            thinking: "",
            toolCalls: [],
            stopReason: "stop",
            usage: { inputTokens: 0, outputTokens: 0 },
          } satisfies agent.ProviderResponse
        }

        const events = yield* llmSvc.generate({
          model: { provider: llmSvc.id, model: "" },
          messages: params.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          systemPrompt: params.systemPrompt,
          tools: params.tools,
          stream: false,
          maxTokens: 4096,
          temperature: 0.7,
        }).pipe(
          Effect.catchAll((err) =>
            Effect.succeed([
              {
                _tag: "TextDelta" as const,
                text: `[LLM 调用失败] ${err instanceof Error ? err.message : String(err)}`,
              },
              { _tag: "Done" as const, stopReason: "stop" },
            ] as unknown as ReadonlyArray<LLMEvent>),
          ),
        )

        return accumulateEvents(events)
      }) as Effect.Effect<agent.ProviderResponse>,

    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<agent.ToolCall>): string =>
      JSON.stringify({ role: "assistant", text, toolCalls }),
  }
}
