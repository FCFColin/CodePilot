# Provider & Model Spec

## Why
CodePilot 需统一 LLM Provider 注册表、模型路由（LangRouter）、ProviderResponse 单一来源与 Route 模型适配的契约。消除 `@codepilot/llm` 与 `@codepilot/core/provider` 两套类型定义的歧义，明确 16+ provider 的适配边界。

## What Changes
- **已实现**：`LLMProviderRegistry`（`Context.Tag("LLMProviderRegistry")`）— `get / register / list / getActive / setActive / getActiveName / getModel / setModel / getState`，`Ref<Map<string, LLMProviderService>>` 持有状态。
- **已实现**：`LLMProviderRegistryLive` 从 `ConfigManager.getCurrent()` 读取 `cfg.providers`，逐个 `createProviderFromConfig` 构造 `LLMProviderService` 并注册；`cfg.provider` 设为 active，`cfg.providers[cfg.provider].model` 设为当前模型。
- **已实现**：`ProviderType` 19 种 — `anthropic / openai-compat / bedrock / vertex / google-ai / grok / openrouter / openai / google / groq / mistral / azure / together / deepseek / ollama / lmstudio / mock`（前 7 种为 LLM 适配器类型，后 12 种为 Provider 工厂类型）。
- **已实现**：`ProviderConfig`（`@codepilot/llm`）— `type / apiKey / baseUrl? / region? / projectId? / location? / model? / maxTokens? / temperature? / topP? / stream? / thinking? / connectTimeoutMs? / requestTimeoutMs?`，`core/provider/types.ts` re-export 消除重复定义。
- **已实现**：`ProviderResponse`（`@codepilot/llm/src/types.ts`）— `text / thinking / toolCalls / stopReason / usage`，为 AgentLoop 消费单一来源；`core/agent/types.ts` re-export。
- **已实现**：`LangRouterService`（`Context.Tag("LangRouterService")`）— 4 种路由策略 `auto / cost / latency / capability`，`route / setActiveModel / getActiveModel / listAvailable / setStrategy / getStrategy / recordLatency`。
- **已实现**：`LangRouterLive` 依赖 `ModelRegistryService + LLMProviderRegistry`，按 provider 已注册过滤可用模型，priority = 过滤后列表索引；`makeLangRouterTestLayer` 测试用注入 `ProviderInfo[]`。
- **已实现**：`routeMessages / routeReasoningContent / applyPromptCache` — Anthropic prompt cache 注入 `cache_control: { type: "ephemeral" }`，reasoning model 前缀匹配（o1/o3/o4/deepseek-r1/claude-sonnet-4 等）。
- **已实现**：`ModelRegistryService`（`models/registry.ts`）— 模型元信息 / 定价 / 能力 / 别名解析。
- **部分实现**：`createProviderFromConfig` 仍为 16-case switch，未完全迁移到 Route 四轴（`makeLLMClient` 已设计但未完成）。
- **未实现 / Future**：provider plugin 化（provider 作为 plugin 注册）、`models.dev` catalog 自动发现、account-based 认证、Google/Azure/Bedrock 签名认证。

## Impact
- `LLMProviderRegistry` 是 AgentLoop 获取 provider 的唯一入口；`getActive()` 在无 active 时回退第一个已注册 provider。
- `LangRouterService.setActiveModel` 会话内立即生效（下一次 `route()` 读取最新值），不中断当前流。
- `ProviderResponse` 是 `agent/types.ts` 与 `llm/types.ts` 的单一来源，禁止在 core 重新定义。

## ADDED Requirements

### Requirement: ProviderResponse 单一来源
`ProviderResponse` 仅在 `@codepilot/llm/src/types.ts` 定义；`@codepilot/core` 必须 re-export，禁止重新定义。

#### Scenario: core 引用 ProviderResponse
- Given `core/agent/types.ts` 需要 `ProviderResponse` 类型
- When `import type { ProviderResponse } from "@codepilot/llm"`
- Then 编译通过，类型与 llm 包一致

### Requirement: LangRouter 策略语义
- `auto`：返回 active model（若已设置且可用），否则按 priority 选第一个可用。
- `cost`：选 `(input+output)` 定价最低；有 `tokenEstimate` 时计算实际成本。
- `latency`：选已记录 `avgLatencyMs` 最低；无记录回退 active / 第一个。
- `capability`：按 `requiredCapabilities` 过滤，选第一个匹配（priority 序）。

#### Scenario: cost 策略选最低价
- Given available=[A(input=1,output=2), B(input=0.5,output=1)]，strategy=cost
- When `route({})`
- Then 选中 B（input+output=1.5 < A 的 3）

### Requirement: setActiveModel 立即生效
`setActiveModel(name)` 通过 `ModelRegistryService.resolveAlias` 解析别名，在可用列表中查找；下一次 `route()` 反映新 active model，当前正在进行的流不中断。

#### Scenario: 别名解析
- Given `ModelRegistryService` 注册了 `deepseek-v4` 别名指向 `deepseek-chat`
- When `setActiveModel("deepseek-v4")`
- Then `getActiveModel()` 返回 `name="deepseek-chat"`

### Requirement: Anthropic prompt cache 注入
`applyPromptCache` 对最后一个 user message 的最后一个 text block 注入 `cache_control: { type: "ephemeral" }`；非 Anthropic provider 且模型不支持 prompt cache 时原样返回。

#### Scenario: Anthropic 用户消息缓存
- Given provider=anthropic，最后一条 user 消息为 string content
- When `applyPromptCache(messages, "anthropic", "claude-3-5-sonnet")`
- Then 该消息 content 转为 `[{ type: "text", text: <原文>, cache_control: { type: "ephemeral" } }]`
