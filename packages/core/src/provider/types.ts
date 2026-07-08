// @codepilot/core — provider 子模块类型定义
// 对应 Python: providers._config.ProviderConfig + routing 的模型能力路由

/** Provider 类型联合（12 个真实 Provider） */
export type ProviderType =
  | "openai"
  | "anthropic"
  | "google"
  | "groq"
  | "mistral"
  | "azure"
  | "openrouter"
  | "together"
  | "deepseek"
  | "ollama"
  | "lmstudio"
  | "mock"

/** Provider 配置（对应 Python ProviderConfig Pydantic 模型） */
export interface ProviderConfig {
  readonly type: ProviderType
  readonly apiKey?: string
  readonly baseUrl: string
  readonly model: string
  readonly maxTokens: number
  readonly temperature: number
  readonly topP: number
  readonly stream: boolean
  readonly thinking: ThinkingConfig
  readonly connectTimeoutMs: number
  readonly requestTimeoutMs: number
}

export interface ThinkingConfig {
  readonly enabled: boolean
  readonly reasoningEffort: "low" | "medium" | "high"
  readonly budgetTokens?: number
}

/** 默认配置（对应 Python ProviderConfig 的 Field 默认值） */
export const DEFAULT_PROVIDER_CONFIG: Omit<ProviderConfig, "type" | "baseUrl" | "model"> = {
  apiKey: undefined,
  maxTokens: 8192,
  temperature: 0.7,
  topP: 1.0,
  stream: true,
  thinking: { enabled: false, reasoningEffort: "high" },
  connectTimeoutMs: 10_000,
  requestTimeoutMs: 60_000,
}

// ============================================================================
// Provider 路由（对应 Python routing.py）
// ============================================================================

const REASONING_MODEL_PREFIXES = [
  "o1", "o3", "o4",
  "deepseek-reasoner", "deepseek-r1",
  "claude-sonnet-4", "claude-opus-4", "claude-3-7",
] as const

const PROMPT_CACHE_MODEL_PREFIXES = [
  "claude-3-5-sonnet", "claude-3-7", "claude-sonnet-4", "claude-opus-4",
  "gpt-4o", "gpt-4-turbo",
] as const

/** 检查模型是否支持推理/思考模式（对应 Python is_reasoning_model） */
export function isReasoningModel(model: string): boolean {
  const m = model.toLowerCase()
  return REASONING_MODEL_PREFIXES.some((p) => m.startsWith(p))
}

/** 检查模型是否支持 prompt cache（对应 Python supports_prompt_cache） */
export function supportsPromptCache(model: string, provider = ""): boolean {
  if (provider.toLowerCase() === "anthropic") return true
  const m = model.toLowerCase()
  return PROMPT_CACHE_MODEL_PREFIXES.some((p) => m.startsWith(p))
}

/** 路由推理内容配置（对应 Python route_reasoning_content） */
export function routeReasoningContent(
  thinking: ThinkingConfig | undefined,
  model: string,
  provider = "",
): Record<string, unknown> {
  if (!thinking?.enabled) return {}
  if (!isReasoningModel(model)) return {}
  const config: Record<string, unknown> = {}
  const lowerModel = model.toLowerCase()
  if (provider.toLowerCase() === "anthropic" || lowerModel.startsWith("claude")) {
    config.thinking = {
      type: "enabled",
      budget_tokens: thinking.budgetTokens ?? 10000,
    }
  } else if (isReasoningModel(model)) {
    if (lowerModel.startsWith("o1") || lowerModel.startsWith("o3") || lowerModel.startsWith("o4")) {
      config.reasoning_effort = thinking.reasoningEffort
    }
    if (lowerModel.startsWith("deepseek")) {
      config.enable_reasoning = true
    }
  }
  return config
}

/** 统一消息路由入口（对应 Python route_messages） */
export function routeMessages(
  messages: ReadonlyArray<Record<string, unknown>>,
  provider = "",
  model = "",
  thinking?: ThinkingConfig,
): { messages: ReadonlyArray<Record<string, unknown>>; extraParams: Record<string, unknown> } {
  const routed = applyPromptCache(messages, provider, model)
  const extraParams = routeReasoningContent(thinking, model, provider)
  return { messages: routed, extraParams }
}

/** Anthropic prompt cache 路由（对应 Python apply_prompt_cache_to_last_text_part） */
export function applyPromptCache(
  messages: ReadonlyArray<Record<string, unknown>>,
  provider = "",
  model = "",
): ReadonlyArray<Record<string, unknown>> {
  if (!supportsPromptCache(model, provider)) return messages
  const routed = messages.map((m) => ({ ...m })) as Array<Record<string, unknown>>
  for (let i = routed.length - 1; i >= 0; i--) {
    const msg = routed[i]
    if (msg.role !== "user") continue
    const content = msg.content
    if (typeof content === "string") {
      routed[i] = {
        ...msg,
        content: [{ type: "text", text: content, cache_control: { type: "ephemeral" } }],
      }
    } else if (Array.isArray(content) && content.length > 0) {
      for (let j = content.length - 1; j >= 0; j--) {
        const block = content[j] as Record<string, unknown>
        if (block && typeof block === "object" && block.type === "text") {
          if (!("cache_control" in block)) {
            // 深克隆 block 避免修改原始引用
            routed[i] = {
              ...msg,
              content: (content as Record<string, unknown>[]).map((b, idx) =>
                idx === j ? { ...b, cache_control: { type: "ephemeral" } } : { ...b },
              ),
            }
          }
          break
        }
      }
    }
    break
  }
  return routed
}