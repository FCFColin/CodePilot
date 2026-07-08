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

// 6 个 OpenAI 兼容 Provider 工厂（数据驱动合并自 provider-factories.ts）
export {
  groqFactory, GROQ_DEFAULT_BASE_URL,
  deepseekFactory, DEEPSEEK_DEFAULT_BASE_URL,
  openrouterFactory, OPENROUTER_DEFAULT_BASE_URL,
  mistralFactory, MISTRAL_DEFAULT_BASE_URL,
  togetherFactory, TOGETHER_DEFAULT_BASE_URL,
  lmstudioFactory, LMSTUDIO_DEFAULT_BASE_URL,
} from "./provider-factories"

// 其余 Provider 工厂函数
export { openaiFactory, makeOpenAIProvider, OPENAI_DEFAULT_BASE_URL } from "./openai"
export { anthropicFactory, ANTHROPIC_DEFAULT_BASE_URL } from "./anthropic"
export { googleFactory, makeGoogleProvider } from "./google"
export { azureFactory, AZURE_API_VERSION } from "./azure"
export { ollamaFactory, makeOllamaProvider } from "./ollama"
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
