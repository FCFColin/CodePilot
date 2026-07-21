# CodePilot Session V2 — 未来设计与已实现约束

> **文档定位**: CodePilot TS 的未来设计意图与已实现约束摘要。
> **当前实现状态**: 以 `docs/CURRENT-STATE.md` 为单一真相源。
> **来源**: 改造自原 CONTEXT.md（OpenCode 上游对齐文档），删除所有"[未实现]"规则，保留"[已实现]"与"[约束]"规则。
> **上游来源**: `https://github.com/sst/opencode/blob/dev/CONTEXT.md`

---

## §1 7 核心概念落地状态

| 概念 | 上游定义 | 落地状态 | 实现位置 |
|------|---------|---------|---------|
| System Context | R1 | 完整落地 | `packages/core/src/context/{types,service}.ts` + `providers/impl/` |
| Context Source | R3 | 完整落地（6 内置 provider） | `packages/core/src/context/providers/impl/{diff,file,git,web,directory,search}.ts` |
| Context Epoch | R6 | 部分落地（仅压缩触发，无 Epoch 标识） | `packages/core/src/context/compress-llm.ts` |
| Provider Turn | R13 | 部分落地（与 Drain 耦合） | `packages/core/src/agent/loop.ts` + 拆分文件 |
| Session Drain | R14 | 部分落地（近似为 AgentLoop 主循环） | `packages/core/src/agent/loop.ts` + `loop-runner.ts` |
| Mid-Conversation System Message | R5 | 未落地 | — |
| Prompt Promotion | R12 | 未落地（无 inbox 概念） | — |
| Managed Tool Output File | R16 | 未落地（仅 `isToolOutput()` 检测） | `packages/core/src/context/strategies.ts` |

完整上游术语与关系陈述见 OpenCode `CONTEXT.md`。

---

## §2 核心约束（已实现，必须保持）

### §2.1 Effect-TS 范式（10 条）
- 所有 Session V2 Service 必须使用 `Context.Tag("X")<Service, Interface>()` 模式声明
- 所有 Live 实现必须通过 `Layer.effect` / `Layer.scoped` 装配；禁止 `Layer.succeed` 装配有副作用的 Service
- 所有错误必须使用 `Schema.TaggedError<Self>()("Tag", { ... })` 声明
- Service 依赖必须通过 `Layer.mergeAll` 装配；禁止 `Layer.provide` 消费依赖
- 长生命周期资源（Queue / Stream / Fiber）必须通过 `Effect.scoped` + `Effect.addFinalizer` 管理
- 异步协调必须通过 `Queue.dropping` + `Stream.takeUntilEffect` 实现
- 错误吞噬必须使用 `Effect.catchAllCause((cause) => Effect.logError(msg, cause))`；禁止 `catchAllCause(() => Effect.void)`
- 测试必须通过 `TestLive` Layer 提供 in-memory 实现
- `Context.Tag` 标识符必须全项目唯一
- Effect API 调用必须显式声明错误通道类型；禁止 `any` / `unknown` 错误通道

### §2.2 SQLite 持久化（Drizzle ORM）
- 持久化通过 `SessionStoreLive` 实现 Drizzle SQLite 真实写入
- `SessionStoreInterface` 含 7 方法：`append` / `list` / `get` / `update` / `delete` / `archive` / `restore`
- 使用 `session` + `sessionMessage` 两张表；禁止裸 SQL 字符串拼接
- 测试 Layer `SessionStoreTestLive` 必须保留 in-memory 实现

### §2.3 安全与权限
- Provider API Key 必须通过 `SecretBranded` brand 包装；禁止裸 string
- API Key 运行时保护通过 `SafeSecret` 类的 `toString()` / `toJSON()` / `inspect()` 三拦截返回 `[REDACTED]`
- HTTP 出站请求必须通过 `validateUrlAgainstSsrf()` + `resolveAndPin()` 两步校验
- 敏感字段必须通过 `sanitizeArguments()` 脱敏
- 命令行执行必须通过 `ruleset.ts` + `evaluator.ts` + `filter.ts` 三层安全检查

### §2.4 Provider Turn / Session Drain
- Provider Turn 失败时，已纳入的 Mid-Conversation System Message 保持持久化并在重试时按原样重放
- Provider Turn 响应通过 `Stream.Stream<AgentEvent>` 流式返回；不允许缓冲完整响应再返回
- Provider Turn 期间抛出的错误必须由 `Effect.catchAllCause` 结构化降级
- Provider Turn 的请求与响应必须经过 `packages/security/src/` 安全检查
- Session Drain 是进程局部协调，无持久化身份；崩溃恢复必须从 prompts、投影 history、provider 尝试与工具状态推导
- Session Drain 内的 AgentEvent 通过 `AgentEventBus` 发布；使用 `Queue.dropping` 背压策略，容量默认 256
- Session Drain 结束时必须 emit `turn_end` 事件

### §2.5 Context Epoch / Prompt Promotion
- 压缩完成时必须清除当前 Context Epoch 并在下次 Provider 调用前重新渲染完整 System Context
- 模型/Provider 切换不重置当前 Context Epoch
- Context Epoch 切换必须发生在 Safe Provider-Turn Boundary（Provider 调用前一刻）
- Context Epoch 切换是原子的：要么完全切换到新基线，要么保留旧基线
- Prompt Promotion 必须原子；必须按 inbox 入队顺序（FIFO）；必须通过 `SessionStore.append()` 持久化

---

## §3 未来设计意图（未落地，按优先级）

### §3.1 Mid-Conversation System Message（R5, R28-R34, R62, R63）
System Context 变更应产生独立持久化消息，含新有效状态。当前 `refreshSystemContext()` 仅刷新整个上下文，不生成增量消息。未来需引入 Context Snapshot 比对机制与 Mid-Conversation System Message 持久化路径。

### §3.2 Prompt Promotion / Admitted Prompt（R11, R12, R35-R38）
用户输入应通过 inbox 暂存与原子提升进入 Session History。当前用户输入直接进入 AgentLoop，无 pending 队列、无 steering prompt、无配额重置语义。未来需引入 `session_input` 表或 `is_admitted` 字段与 FIFO 提升路径。

### §3.3 Managed Tool Output File（R16, R118, R160, R162）
超大工具输出应通过临时文件保留并向模型发出可见引用。当前超大输出直接截断，无文件旁路。未来需引入共享 tool-output 目录与内容脱敏校验入口。

### §3.4 Context Epoch / Baseline / Snapshot（R6, R7, R8, R40, R42, R53, R65-R69）
应显式建模 Epoch 标识、持久化基线与 Snapshot 比对。当前压缩仅触发重新渲染，无 Epoch 边界、无跨进程重启逐字复用、无 provider-cache 前缀持久化。未来需引入 `ContextEpochId` 与基线持久化路径。

### §3.5 Session Drain 独立标识（R14, R37-R39, R61）
应将 Drain 作为进程局部协调概念与 Provider Turn 分离。当前 AgentLoop 同时承担两职责。未来需引入独立 Drain 标识与崩溃恢复推导路径。

### §3.6 Safe Provider-Turn Boundary 自动检测（R10, R33, R34, R43, R61）
应在 Provider 调用前一刻自动纳入上下文变更。当前需显式调用 `refreshSystemContext()`。未来需引入 boundary 钩子机制。

### §3.7 Native Continuation Metadata（R19, R70）
应在精确匹配原 Provider/模型时保留 reasoning signature 等不透明元数据。当前全部降级为普通 assistant 文本。

### §3.8 Unavailable Context（R9, R49, R50）
应支持 stale-while-revalidate 语义。当前 loader 失败直接返回默认值，无 stale 状态保留。

---

## §4 维护约定

1. **修改触发**: 任何对 `packages/core/src/session/` / `packages/core/src/agent/` / `packages/core/src/context/` / `packages/db/src/schema.ts` 中 Session V2 相关代码的修改，必须同步复核本文档对应规则。
2. **状态更新**: 每条规则的状态标签必须随实现进度更新；不允许标签与代码事实脱节。
3. **上游同步**: OpenCode 上游 CONTEXT.md 更新时，§1 状态表必须同步。
4. **审计追溯**: 本文档每次修改必须在 git commit message 中引用 audit-v2 #29 / DP-09 / ARCH-004 之一。
5. **路径维护**: 所有文件路径引用必须经过 Glob 验证实际存在；路径失真时立即修正。
