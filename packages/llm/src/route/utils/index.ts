// packages/llm/src/route/utils/index.ts
// 协议共享 utils 桶导出（Task P1-19）
//
// 6 个 OpenAI-compat provider（deepseek / grok / groq / lmstudio / mistral / ollama）
// 与 route/protocol.ts 中的协议实现共用此 utils 层。
// 目标：让协议级 bug fix 一次提交传播到所有 provider，避免每个 provider
// 各自维护一份重复的 tool stream / tool schema / lifecycle / cache / options 逻辑。
//
// 当前为初始版本，仅 deepseek.ts 作为示范已迁移到此 utils。其余 provider
// （grok / groq / mistral / together / lmstudio / openrouter）保留旧实现，
// 后续按需增量迁移。

export * from './tool-stream';
export * from './tool-schema';
export * from './lifecycle';
export * from './cache';
