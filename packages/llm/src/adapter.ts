// 共享 LLM 适配工具函数
//
// 提供 CLI 和 Desktop 适配器共享的工具函数:
// - convertToolsToOpenAI: Anthropic → OpenAI 工具格式转换
//
// ProviderResponse 类型定义已统一到 types.ts（单一来源）。

/**
 * Anthropic 格式: { name, description, input_schema }
 * OpenAI 格式: { type: "function", function: { name, description, parameters } }
 */
export function convertToolsToOpenAI(tools: ReadonlyArray<unknown>): unknown[] {
  return tools.map((t) => {
    const tool = t as Record<string, unknown>
    if (tool["type"] === "function" && tool["function"]) {
      return t
    }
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
