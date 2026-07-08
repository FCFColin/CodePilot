// @codepilot/core — Provider 实现汇总入口
// 12 个 Provider 的工厂函数与辅助类型导出

// OpenAI 兼容基类 + Anthropic Provider
export {
  makeOpenAICompatProvider,
  makeAnthropicProvider,
  convertMessagesForOpenAI,
  convertMessagesForAnthropic,
  type OpenAICompatProviderOptions,
  type AnthropicProviderOptions,
} from "./base-openai"

// 12 个 Provider 工厂函数
export { openaiFactory, makeOpenAIProvider, OPENAI_DEFAULT_BASE_URL } from "./openai"
export { anthropicFactory, ANTHROPIC_DEFAULT_BASE_URL } from "./anthropic"
export { googleFactory, makeGoogleProvider } from "./google"
export { groqFactory, GROQ_DEFAULT_BASE_URL } from "./groq"
export { mistralFactory, MISTRAL_DEFAULT_BASE_URL } from "./mistral"
export { azureFactory, AZURE_API_VERSION } from "./azure"
export { openrouterFactory, OPENROUTER_DEFAULT_BASE_URL } from "./openrouter"
export { togetherFactory, TOGETHER_DEFAULT_BASE_URL } from "./together"
export { deepseekFactory, DEEPSEEK_DEFAULT_BASE_URL } from "./deepseek"
export { ollamaFactory, makeOllamaProvider } from "./ollama"
export { lmstudioFactory, LMSTUDIO_DEFAULT_BASE_URL } from "./lmstudio"
export {
  mockFactory,
  makeMockProvider,
  makeMockProviderWithResponse,
  parseMockBaseUrl,
  readMockEnv,
  resolveMockResponse,
  DEFAULT_MOCK_RESPONSE,
  type MockResponse,
} from "./mock"
