// @codepilot/llm — Azure OpenAI Provider
// Azure OpenAI API (OpenAI 兼容，不同 host + URL 格式 + 认证头)
// endpoint: {baseUrl}/openai/deployments/{deployment}/chat/completions?api-version=...
// auth: api-key header（非 Bearer）

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive, type OpenAICompatConfig } from "./openai-compat"
import type { LLMRequest } from "./types"

export interface AzureConfig {
  readonly apiKey: string
  readonly baseUrl: string
  readonly apiVersion?: string
}

export const AZURE_API_VERSION = "2024-10-21"

function buildAzureEndpoint(baseUrl: string, request: LLMRequest): string {
  const deployment = request.model.model
  return `${baseUrl}/openai/deployments/${deployment}/chat/completions?api-version=${AZURE_API_VERSION}`
}

function buildAzureHeaders(apiKey: string): Record<string, string> {
  return { "api-key": apiKey }
}

export function makeAzureLive(config: AzureConfig): Layer.Layer<LLMProvider> {
  const compatConfig: OpenAICompatConfig = {
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    id: "azure",
    buildEndpoint: buildAzureEndpoint,
    buildHeaders: buildAzureHeaders,
  }
  return makeOpenAICompatLive(compatConfig)
}

export const AzureLive: Layer.Layer<LLMProvider> = makeAzureLive({
  apiKey: process.env["AZURE_OPENAI_API_KEY"] ?? "",
  baseUrl: process.env["AZURE_OPENAI_ENDPOINT"] ?? "https://your-resource.openai.azure.com",
})
