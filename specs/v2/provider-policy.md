# Provider Policy & Resilience Spec

## Why
CodePilot 需统一 provider 故障切换（FailoverProvider）、韧性链（retry + rate-limit + backpressure）与权限规则（PermissionsConfig）的契约。明确三层韧性包装顺序、健康检查恢复、`Queue.dropping` 背压语义，与 OpenCode `experimental.policies` 的差异。

## What Changes
- **已实现**：`makeFailoverProvider(providers, options)` — 顺序故障切换 + `healthCheckIntervalMs` 自动恢复，实现 `LLMProviderService` 接口（`stream / generate / nativeTools / formatToolResult / formatAssistantMessage`）。
- **已实现**：`FailoverState` 状态机 — `getHealthy`（健康或 `now - lastFailure > interval` 自动恢复）→ `markFailure`（标记不健康 + 记录失败时间）→ `markSuccess`（标记健康 + 更新 `currentIndex`）。
- **已实现**：三层韧性链（由外到内）`backpressure → rate-limit → retry → provider 调用`：
  - `retry`：`retryEffect` 指数退避（默认 attempts=3, delay=500ms, factor=2, maxDelay=10000ms）。
  - `rate-limit`：`makeRateLimiter` token bucket（默认 count=10, periodMs=60000）。
  - `backpressure`：`Queue.dropping<symbol>` 容量默认 16，满则丢弃返回 `BackpressureError`。
- **已实现**：`BackpressureError`（`Schema.TaggedError`）— 与 T3.3 事件总线 `Queue.dropping` 语义一致（满则丢弃，不阻塞生产者）。
- **已实现**：`tryStreamInOrder / tryGenerateInOrder` — 首个 event 提交后 `committed=true`，后续失败不切换 provider；未 commit 时失败 `markFailure` + 递归尝试下一个。
- **已实现**：`FailoverProviderOptions` — `healthCheckIntervalMs? / now? / resilience? / backpressure?`，`resilience` 与 `backpressure` 未提供时透传（向后兼容）。
- **已实现**：`PermissionsConfig` — `rules: PermissionRuleSchema[]`，每条 `permission / pattern / action(allow|ask|deny)`；`auto_approve_read` / `auto_mode`（对应 Claude Code `--dangerously-skip-permissions`）。
- **已实现**：P1-D10.1.1 韧性链日志 — `tapError` 记录 retry 触发、rate-limit 命中、backpressure 拒绝、provider 故障切换、健康恢复。
- **部分实现**：`ConfigManager.validate` 仅校验 provider 存在与 api_key 非空，未实现 OpenCode 式 `experimental.policies` 通用 policy 评估器。
- **未实现 / Future**：`Policy.Service` 通用 evaluator、`provider.use` action 通配符匹配、organization-managed policy、plugin 不可增删 policy 语句约束。

## Impact
- `FailoverProvider` 是多 provider 场景的默认包装；`stream` 首个 event 提交后失败不切换（避免双写）。
- 韧性链为可选（`resilience` / `backpressure` 未提供则透传），保证 T4.3 向后兼容。
- `Queue.dropping` 容量 16（LLM 请求更重，与事件总线默认 256 不同）。

## ADDED Requirements

### Requirement: 三层韧性链顺序
`withResilienceChain(eff)` 必须按 `withBackpressure(withRateLimit(withRetry(eff)))` 组合；未启用的层直接透传 identity。

#### Scenario: backpressure 满则拒绝
- Given `backpressure.capacity=16`，已有 16 个 inflight 请求
- When 第 17 个请求进入
- Then 返回 `BackpressureError`，不调用 rate-limit / retry / provider

### Requirement: 首事件提交后不切换 provider
`tryStreamInOrder` 中 `committed=true` 后失败直接 `Stream.fail(err)`，不 `markFailure`、不递归下一个 provider。

#### Scenario: 流式中途失败不切换
- Given provider A 已发出至少一个 event（`committed=true`）
- When provider A 流式中途失败
- Then 错误传播给消费者，不切换到 provider B

### Requirement: 健康检查自动恢复
`getHealthy` 检查 `now - lastFailure > healthCheckIntervalMs` 时自动标记 provider 恢复健康（不修改 `lastFailureAt`）。

#### Scenario: 超过间隔恢复
- Given provider A 在 t=0 失败（`lastFailureAt=0`），`healthCheckIntervalMs=60000`
- When t=70000 时调用 `getHealthy`
- Then provider A 重新进入健康列表

### Requirement: PermissionRule action 三值
`action` 字段为 `"allow" | "ask" | "deny"`；`auto_mode=true` 时跳过所有权限检查（含 `ask`）。

#### Scenario: auto_mode 跳过 ask
- Given `permissions.auto_mode=true`，规则 `{ action: "ask", permission: "bash" }`
- When 执行 bash 工具
- Then 不弹出审批提示，直接执行
