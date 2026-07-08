// @codepilot/core — Azure OpenAI Provider
// 对应 Azure OpenAI API (OpenAI 兼容，不同 host + URL 格式 + 认证头)
// endpoint: {baseUrl}/openai/deployments/{deployment}/chat/completions?api-version=...
// auth: api-key header（非 Bearer）

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** Azure OpenAI API 版本 */
export const AZURE_API_VERSION = "2024-10-21"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function azureFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "azure",
      apiKey:
        config.apiKey ??
        process.env["AZURE_OPENAI_API_KEY"] ??
        "",
      baseUrl:
        config.baseUrl ||
        process.env["AZURE_OPENAI_ENDPOINT"] ||
        "https://your-resource.openai.azure.com",
      // Azure: URL 含 deployment name（来自 request.model.model）
      buildEndpoint: (baseUrl, request) =>
        `${baseUrl}/openai/deployments/${request.model.model}/chat/completions?api-version=${AZURE_API_VERSION}`,
      // Azure: 使用 api-key header 而非 Bearer
      buildHeaders: (apiKey) => ({ "api-key": apiKey }),
    }),
  )
}
