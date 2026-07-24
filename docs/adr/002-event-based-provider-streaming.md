# ADR-002: Provider 流式接口使用 Effect.Stream + typed events

## 状态

Accepted (Implemented)

## 决策

LLM Provider 的 `stream()` 返回 `Effect.Stream<AgentEvent>`，通过类型化事件联合体驱动 AgentLoop。

事件类型：`text_delta` / `thinking_delta` / `tool_call` / `tool_result` / `usage` / `error` / `turn_end` / `goal_achieved`。

## 理由

- 统一消费 OpenAI SSE 和 Anthropic SSE 两种不同协议
- Effect.Stream 提供背压、取消、组合能力，优于手写 async iterator
- 类型化事件让 AgentLoop 可以 pattern match 处理，编译期保证分支完整性
