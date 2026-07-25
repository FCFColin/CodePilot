// packages/llm/src/route/protocols/index.ts
// Route Protocol 实现汇总（Task P0-6 / Task P3-9）
//
// 5 个 protocol 实现的 barrel 导出，按 wire format 分组：
// - openai-chat: OpenAI Chat Completions（/v1/chat/completions，兼容 DeepSeek/Groq/Together 等）
// - openai-responses: OpenAI Responses API（/v1/responses，stateful）
// - anthropic-messages: Anthropic Messages API（/v1/messages）
// - gemini: Google Gemini API（streamGenerateContent，parts 模型）
//
// 工厂模式：每个 make* 返回新实例，使流式 tool call 累积状态在每条 Route（即
// 每个请求）间隔离，避免并发流互相污染。
//
// bedrock-converse / bedrock-event-stream 已删除（bedrock 不再支持）。

export { makeOpenAIChatProtocol, makeOpenAICompatibleChatProtocol } from './openai-chat';
export { makeAnthropicMessagesProtocol } from './anthropic-messages';
export { makeOpenAIResponsesProtocol, chunkParsers } from './openai-responses';
export { makeGeminiProtocol } from './gemini';
