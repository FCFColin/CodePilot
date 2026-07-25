# CodePilot Session V2 — 未来设计与已实现约束

> **文档定位**: CodePilot TS 实现的未来设计意图与已实现约束。
> **重要声明**: 本文档描述尚未实现的未来设计。当前项目实际状态以 docs/CURRENT-STATE.md 为准。
> **来源**: 改造自原 CONTEXT.md（OpenCode 上游对齐文档），已删除所有"[未实现]"规则，保留"[已实现]"与"[约束]"规则。
> **维护约定**: 新增"未来设计意图"应追加到对应 §3 小节末尾的"未来设计"子章节。
> **上游来源**: `https://github.com/sst/opencode/blob/dev/CONTEXT.md`
> **审计关联**: audit-v2 #29（P1）/ risk-register ARCH-004 / DP-09 Session V2 设计落地
> **改造说明**: 原文档 R1-R200 共 200 条规则，本次改造删除 30 条"[未实现]"规则（R89/R90/R91/R94/R97/R98/R99/R102/R103/R106/R107/R114/R118/R124/R125/R127/R129/R134-R137/R141/R142/R145/R146/R149-R151/R156/R160），保留 6 条"[部分实现]"规则并补充实际实现位置注释，保留 7 条"[已实现]"规则与 78 条"[约束]"规则，并修正全部失真文件路径引用。R1-R80 上游术语与关系陈述作为未来设计意图的概念基础保留在第二部分。

---

# 第一部分：已实现约束

> 本部分含原标注 `[已实现]` 与 `[约束]` 的规则，反映 CodePilot TS 仓库当前实际状态。
> 所有文件路径引用均已修正至实际位置（已验证存在）。
> 路径规范：
> - SessionStore / SessionStoreLive / SessionStoreTestLive 实际位于 `packages/core/src/session/store.ts`（非 `packages/core/src/agent/session.ts`，该文件不存在）
> - 数据库 schema 实际位于 `packages/db/src/schema.ts`（非 `packages/core/src/db/schema.ts`）
> - 安全模块实际位于 `packages/security/src/`（非 `packages/core/src/security/`）
> - Tool 执行器实际位于 `packages/tool/src/executor.ts`（非 `packages/core/src/tool/executor.ts`）
> - `packages/core/src/agent/loop.ts` 仍然存在，但循环逻辑已拆分至 `loop-runner.ts` / `pipeline.ts` / `recovery.ts` / `compaction.ts` / `context-epoch.ts` / `event-bus.ts` / `stream-reducer.ts` / `overflow-recovery.ts` / `loop-helpers.ts` 等多个文件，故移除所有具体行号引用

## §1 CodePilot TS 已实现约束规则

### §1.1 System Context Registry 实现（原 R81-R95，保留 9 条）

- **R81.** `[已实现]` CodePilot TS 通过 `packages/core/src/context/types.ts` 的 `SystemContextProvider` 接口实现 OpenCode 上游 **Context Source** 概念；每个 provider 暴露 `key`、`load()`、`render()` 三个核心字段。
- **R82.** `[已实现]` `packages/core/src/context/service.ts` 的 `ContextService` 暴露 `refreshSystemContext()` 与 `registerProvider()` / `unregisterProvider()` 三个方法，对应上游 `SystemContext.combine` + `SystemContext Registry` 装配能力。
- **R83.** `[已实现]` CodePilot TS 当前已注册的 ContextProvider 实现：`packages/core/src/context/providers/impl/{diff,file,git,web,directory,search}.ts` 共 6 个内置实现（在原 4 个基础上扩展 directory/search）。
- **R84.** `[约束]` ContextProvider 的 `key` 必须全项目唯一；重复 key 注册时 `registerProvider()` 抛出 `ContextError`（与上游 R44 一致）。
- **R85.** `[约束]` ContextProvider 的 `load()` 必须是 `Effect.Effect<T, never, never>`（never 错误通道），与上游"不可失败加载器"约束对齐；I/O 失败由 provider 内部 `Effect.catchAll` 转为默认值。
- **R86.** `[约束]` ContextProvider 的 `render()` 必须是纯函数（无副作用、无 I/O、无随机源），仅依赖 `load()` 返回的值生成模型可见文本。
- **R92.** `[约束]` ContextProvider 注册顺序决定渲染顺序（与上游 R44 `SystemContext.combine` 保留调用者顺序一致）；CodePilot TS 不做并发评估，按注册顺序串行渲染。
- **R93.** `[约束]` ContextProvider 渲染结果必须为 `string`（模型可见文本）；不支持二进制、表格等结构化输出（与上游 R45 "纯渲染器生成模型可见文本"一致）。
- **R95.** `[约束]` 任何新增 ContextProvider 必须在 `packages/core/src/context/providers/impl/index.ts` 中注册导出，并通过 `packages/core/src/context/layer.ts` 的 `ContextLive` 装配进 Effect Layer；禁止绕过注册表直接调用 provider。

### §1.2 Context Epoch 生命周期（原 R96-R108，保留 5 条）

- **R100.** `[约束]` 压缩完成时，CodePilot TS 必须清除当前 Context Epoch 并在下次 Provider 调用前重新渲染完整 System Context（对齐上游 R68）；当前由 `LayeredCompressor` 间接实现（压缩后 SystemContext 自动重新拼接）。
- **R101.** `[约束]` 模型/Provider 切换不重置当前 Context Epoch（对齐上游 R69）；CodePilot TS 通过 `packages/core/src/provider/service.ts` 的 `switchProvider()` 实现，不动 System Context。
- **R104.** `[约束]` Context Epoch 切换必须发生在 **Safe Provider-Turn Boundary**（上游 R10），即 Provider 调用前一刻；不允许在 Provider 调用过程中切换 Epoch。
- **R105.** `[约束]` Context Epoch 切换是原子的：要么完全切换到新基线，要么保留旧基线；不存在"半切换"中间状态。
- **R108.** `[约束]` Context Epoch 不变性约束的违反应作为 `ContextError` 抛出，由 `Effect.catchAll` 转为日志与降级，不中断主流程。

### §1.3 Provider Turn 执行（原 R109-R121，保留 10 条）

- **R110.** `[约束]` Provider Turn 在开始时采样所选 agent 与模型（对齐上游 R58）；变更在该 Turn 之后生效，不重启当前 Turn。
- **R111.** `[约束]` Provider Turn 的请求体由 `Model Request Options`（Provider 语义）+ `Generation Controls`（采样参数）+ 兼容性 wire 字段三部分组成（对齐上游 R71/R72）；CodePilot TS 通过 `packages/core/src/provider/types.ts` 类型化。
- **R112.** `[约束]` Provider Turn 失败时，已纳入的 **Mid-Conversation System Message** 保持持久化并在重试时按原样重放（对齐上游 R62）。
- **R113.** `[约束]` Native Continuation Metadata（如 reasoning signature）仅在精确匹配原 Provider/模型时投影（对齐上游 R70）；CodePilot TS 当前未实现该机制，全部按普通 assistant 文本处理。
- **R115.** `[约束]` Provider Turn 的响应通过 `Stream.Stream<AgentEvent>` 流式返回（见 `packages/core/src/agent/loop.ts`）；不允许缓冲完整响应再返回。
- **R116.** `[约束]` Provider Turn 期间抛出的错误必须由 `Effect.catchAllCause` 结构化降级；禁止 `catchAllCause(() => Effect.void)` 静默吞噬。
- **R117.** `[约束]` Provider Turn 的工具调用结果通过 `Model Tool Output`（上游 R15）有界投影回模型；CodePilot TS 通过 `packages/tool/src/executor.ts` 的 `ToolExecutorService.execute()` 强制大小上限。
- **R119.** `[约束]` Provider Turn 的本地工具授权与 pending 权限请求保留发起调用的 Provider Turn 的有效 agent（对齐上游 R60）；后续 agent 切换不改变该调用的策略。
- **R120.** `[约束]` Provider Turn 不在 Epoch 切换中重启；上游 R58 "在该 boundary 之后纳入的变更应用于下一个 Provider Turn" 在 CodePilot TS 中通过 `Effect.fork` 隔离实现。
- **R121.** `[约束]` Provider Turn 的请求与响应必须经过 `packages/security/src/` 安全检查（SSRF / 路径遍历 / 命令注入）；禁止绕过安全层直接调用 Provider。

### §1.4 Session Drain 协调（原 R122-R133，保留 7 条）

- **R123.** `[约束]` Session Drain 是进程局部协调，无持久化身份（对齐上游 R39）；崩溃恢复必须从 prompts、投影 history、provider 尝试与工具状态推导。
- **R126.** `[约束]` Session Drain 内的 Provider Turn 数量受 `agent.info.steps` 配额约束（对齐上游 R37 末段"任何新提升输入重置 provider-turn 配额"）；CodePilot TS 通过 `maxIterations` 与 `maxSessionTokens` 双重限制实现。
- **R128.** `[约束]` Session Drain 不向空闲 Session 推送上下文变更（对齐上游 R61）；上下文变更在下一个自然调度的 Safe Provider-Turn Boundary 惰性加载。
- **R130.** `[约束]` Session Drain 内的 AgentEvent 通过 `packages/core/src/agent/event-bus.ts` 的 `AgentEventBus` 发布；使用 `Queue.dropping` 背压策略，容量默认 256。
- **R131.** `[约束]` Session Drain 的取消信号通过 `Stream.takeUntilEffect` 优雅关闭事件流；谓词在元素处理前求值（inclusive 语义）。
- **R132.** `[约束]` Session Drain 内的 `sessionStore.append` 失败由 `Effect.catchAllCause` + `Effect.logError` 结构化降级，不中断主流程。
- **R133.** `[约束]` Session Drain 结束时必须 emit `turn_end` 事件（见 `packages/core/src/agent/loop.ts` 测试覆盖）；任何中途异常都不应阻止 `turn_end` 发出。

### §1.5 Mid-Conversation System Message 持久化（原 R134-R144，保留 5 条）

- **R138.** `[约束]` 一旦实现，Mid-Conversation System Message 必须作为持久化 Session-message 历史存储（对齐上游 R63），通过 `packages/db/src/schema.ts` 的 `sessionMessage` 表持久化。
- **R139.** `[约束]` Mid-Conversation System Message 在面向用户的常规 transcript 表面应被隐藏（对齐上游 R63 末段）；CodePilot TS 通过 `packages/core/src/session/manager.ts` 的 `sanitizeArguments()` 脱敏机制部分覆盖。
- **R140.** `[约束]` 已纳入的 Mid-Conversation System Message 即使下一次 Provider 尝试失败也保持持久化，并在重试时按原样重放（对齐上游 R62）。
- **R143.** `[约束]` Mid-Conversation System Message 的 `_tag` 必须为 `system`（与 `packages/db/src/schema.ts` 的 `sessionMessage.role` 字段一致），便于 transcript 过滤。
- **R144.** `[约束]` Mid-Conversation System Message 的实现必须复用 `packages/core/src/session/store.ts` 的 `SessionStore.append()` 持久化路径，禁止旁路写入。

### §1.6 Prompt Promotion 顺序（原 R145-R155，保留 6 条）

- **R147.** `[约束]` 一旦实现，Prompt Promotion 必须原子（对齐上游 R36）；要么完全消费 inbox 条目并追加 user 消息，要么完全不动。
- **R148.** `[约束]` Prompt Promotion 必须在 Safe Provider-Turn Boundary 处发生（对齐上游 R10 / R33）。
- **R152.** `[约束]` Prompt Promotion 的顺序必须按 inbox 入队顺序（FIFO），与上游 R44 `SystemContext.combine` 保留调用者顺序的语义一致。
- **R153.** `[约束]` Prompt Promotion 必须通过 `packages/core/src/session/store.ts` 的 `SessionStore.append()` 持久化；未持久化的 promotion 视为未发生。
- **R154.** `[约束]` Prompt Promotion 失败时（如 `sessionStore.append` 抛错）必须由 `Effect.catchAllCause` + `Effect.logError` 降级（用户输入落库失败路径），不中断 AgentLoop。具体失败处理逻辑现分布于 `packages/core/src/agent/loop.ts` 与 `loop-runner.ts` 等拆分文件中。
- **R155.** `[约束]` 一旦实现，Admitted Prompt 必须有独立的 schema 字段（建议在 `session_message` 表新增 `is_admitted` 列或在 `session_input` 表存储 pending 状态）；不允许复用普通 user 消息字段混淆语义。

### §1.7 Managed Tool Output File 投影（原 R156-R166，保留 8 条）

- **R158.** `[约束]` Tool Registry 强制最终大小上限（对齐上游 R15）；CodePilot TS 通过 `packages/tool/src/executor.ts` 的 `ToolExecutorService.execute()` 在结果序列化阶段强制截断。
- **R159.** `[约束]` 工具可以语义性地塑造其输出投影（对齐上游 R15）；CodePilot TS 通过 `ToolOutput` 类型允许工具自定义 `summary` 字段。
- **R161.** `[约束]` Model Tool Output 必须可重放给模型（对齐上游 R15）；CodePilot TS 通过 `packages/db/src/schema.ts` 的 `sessionMessage` 表 `content` 字段 JSON 持久化。
- **R162.** `[约束]` Managed Tool Output File 的生命周期与所属 Session 绑定；Session 删除时必须级联清理（与 `packages/db/src/schema.ts` 外键约束一致）。
- **R163.** `[约束]` Model Tool Output 的截断阈值由 `ToolRegistry` 配置（建议默认 32KB 文本 / 1MB 二进制）；不允许工具自行决定截断点。
- **R164.** `[约束]` Managed Tool Output File 的引用必须通过模型可见文本（如 `See /tmp/tool-output/xxx.txt for full output`）告知模型；不允许透明引用。
- **R165.** `[约束]` Managed Tool Output File 必须有内容校验（防止敏感信息泄露）；写入前调用脱敏函数。**待确认实际位置**：原引用的 `packages/core/src/security/redact.ts` 与 `redactSensitiveValues()` 函数在当前仓库中不存在；现有相关实现在 `packages/security/src/secret.ts` 的 `SafeSecret` 类，但无针对工具输出文件内容的统一脱敏入口。
- **R166.** `[约束]` Managed Tool Output File 的清理时机：Session 归档 / 进程退出 / 配置的 TTL 过期三选一；当前 CodePilot TS 未实现，建议采用 Session 归档时清理（与 `packages/core/src/session/manager.ts` 的归档逻辑对齐）。

### §1.8 Effect-TS 范式约束（原 R167-R176，保留 10 条）

- **R167.** `[约束]` 所有 Session V2 Service 必须使用 `Context.Tag("X")<Service, Interface>()` 模式声明（对齐 OpenCode 上游 Effect 范式）；CodePilot TS 通过 `packages/core/src/session/store.ts` 的 `SessionStore` Service 实现示范。
- **R168.** `[约束]` 所有 Session V2 Live 实现必须通过 `Layer.effect` / `Layer.scoped` 装配；禁止使用 `Layer.succeed` 装配有副作用的 Service。
- **R169.** `[约束]` 所有 Session V2 错误必须使用 `Schema.TaggedError<Self>()("Tag", { ... })` 声明；禁止 `Data.TaggedError` 或 `class extends Error`（Bun 1.3.14 兼容性）。
- **R170.** `[约束]` 所有 Session V2 Service 的依赖必须通过 `Layer.mergeAll` 装配；禁止 `Layer.provide` 消费依赖（会破坏 Service 在环境中的可见性）。
- **R171.** `[约束]` 所有 Session V2 长生命周期资源（Queue / Stream / Fiber）必须通过 `Effect.scoped` + `Effect.addFinalizer` 管理。
- **R172.** `[约束]` 所有 Session V2 异步协调必须通过 `Queue.dropping`（背压丢弃，不阻塞生产者）+ `Stream.takeUntilEffect`（优雅关闭）实现。
- **R173.** `[约束]` 所有 Session V2 错误吞噬必须使用 `Effect.catchAllCause((cause) => Effect.logError(msg, cause))` 结构化降级；禁止 `catchAllCause(() => Effect.void)`。
- **R174.** `[约束]` 所有 Session V2 Service 测试必须通过 `TestLive` Layer 提供 in-memory 实现（`packages/core/src/session/store.ts` 的 `SessionStoreTestLive` 范式）；禁止测试中直接 mock Service 方法。
- **R175.** `[约束]` 所有 Session V2 Context.Tag 标识符必须全项目唯一；新增 Tag 前 Grep 验证唯一性。
- **R176.** `[约束]` 所有 Session V2 Effect API 调用必须显式声明错误通道类型（`Effect.Effect<Success, Error, Requirements>`）；禁止使用 `any` 或 `unknown` 错误通道。

### §1.9 SQLite 持久化（Drizzle ORM）（原 R177-R184，保留 8 条）

- **R177.** `[已实现]` Session V2 持久化通过 `packages/core/src/session/store.ts` 的 `SessionStoreLive` 实现 Drizzle SQLite 真实写入；不再使用 in-memory 占位。
- **R178.** `[已实现]` `SessionStoreInterface` 含 7 方法：`append` / `list` / `get` / `update` / `delete` / `archive` / `restore`（audit-v2 §K.2 已确认全实现）。
- **R179.** `[约束]` Session V2 持久化使用 `packages/db/src/schema.ts` 的 `session` + `sessionMessage` 两张表（对齐 ADR-027 §1 #1 修正声明）；禁止使用 `session_input` 或 `session_context_epoch` 表（CodePilot 实际 schema 无此二表）。
- **R180.** `[约束]` Session V2 写入必须通过 Drizzle ORM `db.insert(schema.table).values(row).run()`；禁止裸 SQL 字符串拼接。
- **R181.** `[约束]` Session V2 数据完整性校验通过 `verifySessionMessageIntegrity()` 3 维校验（字段非空率 + 顺序完整性 + 时间戳单调性）；Session V2 写入测试必须验证此 3 维。**待确认实际位置**：原引用的 `packages/core/src/migration/tool.ts:1199-1368` 在当前仓库中不存在；`packages/core/src/migration/` 目录不存在；`verifySessionMessageIntegrity()` 函数全仓库搜索无实现落地。
- **R182.** `[约束]` Session V2 路径字段校验通过 `verifyPathBackslashResidue()` 扫描反斜杠残留；CodePilot 路径必须使用 POSIX 风格。**待确认实际位置**：原引用的 `packages/core/src/migration/tool.ts` 不存在；`verifyPathBackslashResidue()` 函数全仓库搜索无实现落地。
- **R183.** `[约束]` Session V2 数据迁移通过 `migrateSessionTable()` 从 telemetry 反查回填 tokenUsage 5 字段；禁止全硬编码 0。**待确认实际位置**：原引用的 `packages/core/src/migration/tool.ts` 不存在；`migrateSessionTable()` 函数全仓库搜索无实现落地。
- **R184.** `[约束]` Session V2 测试 Layer `SessionStoreTestLive` 必须保留 in-memory 实现（`packages/core/src/session/store.ts` 已实现）；测试中禁止依赖真实 SQLite 文件。

### §1.10 安全与权限（原 R185-R191，保留 7 条）

- **R185.** `[约束]` Session V2 涉及的 Provider API Key 必须通过 `packages/core/src/config/schema.ts` 的 `SecretBranded` brand 包装；禁止使用裸 string。
- **R186.** `[约束]` Provider API Key 的运行时保护通过 `packages/security/src/secret.ts` 的 `SafeSecret` 类的 `toString()` / `toJSON()` / `inspect()` 三拦截返回 `[REDACTED]`；禁止明文泄露。
- **R187.** `[约束]` Session V2 涉及的 HTTP 出站请求必须通过 `packages/security/src/ssrf.ts` 的 `validateUrlAgainstSsrf()` + `resolveAndPin()` 两步校验；禁止绕过 SSRF 校验直接 fetch。
- **R188.** `[约束]` Session V2 工具调用的本地授权与 pending 权限请求保留发起调用的 Provider Turn 的有效 agent（对齐上游 R60）；后续 agent 切换不改变该调用的策略。
- **R189.** `[约束]` Session V2 涉及的敏感字段（api_key / password / token）必须通过 `packages/core/src/session/manager.ts` 的 `sanitizeArguments()` 脱敏；禁止日志输出明文。
- **R190.** `[约束]` Session V2 涉及的命令行执行必须通过 `packages/security/src/ruleset.ts` + `packages/security/src/evaluator.ts` + `packages/security/src/filter.ts` 三层安全检查；禁止绕过安全层直接 spawn。
- **R191.** `[约束]` Session V2 的路径遍历防护必须实现 `resolveWorkspacePath()` 解析。**待确认实际位置**：原引用的 `packages/core/src/security/paths.ts` 不存在；`resolveWorkspacePath()` 函数全仓库搜索仅在 `packages/core/integration-test/core-paths.test.ts` 测试中出现，未找到生产代码实现。

### §1.11 AgentLoop 集成（原 R192-R196，保留 5 条）

- **R192.** `[已实现]` AgentLoop 通过 `packages/core/src/agent/loop.ts` 的 `yield* SessionStore` 注入 SessionStore 依赖；AgentLoop 不直接持有 store 实例。
- **R193.** `[已实现]` AgentLoop 通过 `packages/core/src/agent/loop.ts` 的 `Context.getOption(AgentEventBus)` + `Stream.tap` 发布事件；AgentEventBus 缺失时向后兼容。
- **R194.** `[约束]` AgentLoop 的 `run()` 签名必须为 `Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore | AgentEventBus>`（见 `packages/core/src/agent/loop.ts`）；错误通道为 `never`（错误以 defect 形式抛出，由 catchAllCause 降级）。
- **R195.** `[约束]` AgentLoop 的 `sessionStore.append` 失败路径与 `AgentEventBus.publish` 失败路径必须由 `Effect.catchAllCause` + `Effect.logError` 结构化降级；Grep `catchAllCause\(.*Effect\.void` 必须无匹配。具体失败路径现分布于 `packages/core/src/agent/loop.ts` / `loop-runner.ts` / `recovery.ts` 等拆分文件中，原行号 `loop.ts:181/208/253/367/441/514` 已失效。
- **R196.** `[约束]` AgentLoop 的工具调用结果落库 seq 必须使用 messages 数组下标；`tool_call.messageId` 必须关联到正确 `session_message`，禁止使用硬编码下标。

### §1.12 测试与验证（原 R197-R200，保留 4 条）

- **R197.** `[约束]` Session V2 测试必须覆盖 7 核心概念：SystemContext（已覆盖）/ Context Epoch（部分覆盖）/ Provider Turn（已覆盖）/ Session Drain（部分覆盖）/ Mid-Conversation System Message（未覆盖）/ Prompt Promotion（未覆盖）/ Managed Tool Output File（未覆盖）；新增概念实现时必须同步新增测试。
- **R198.** `[约束]` Session V2 测试必须使用 `TestLive` Layer（in-memory）+ 真实 Layer（Drizzle SQLite）双路径验证；禁止仅用 in-memory 测试覆盖持久化逻辑。
- **R199.** `[约束]` Session V2 集成测试必须通过 `packages/core/test-utils/recorded-tests.ts` 的 VCR strict 模式回放真实 Provider 响应；禁止 mock Provider 行为。
- **R200.** `[约束]` Session V2 性能基准必须通过 `packages/core/bench/startup.bench.ts` 的"AgentLayer 热启动装配"用例验证 Layer 装配开销 ≤ 100ms；任何 Session V2 Layer 改动后必须运行该基准。

---

# 第二部分：未来设计意图

> 本部分含原标注 `[部分实现]` 的规则（说明已实现部分与未实现部分），以及 R1-R80 上游概念在 CodePilot TS 中尚未完整落地的设计意图。
> 当前实现状态以 docs/CURRENT-STATE.md 为准。
> **本地化状态摘要**: 7 核心概念落地 1 完整（SystemContext）+ 2 部分（Context Epoch / Provider Turn / Session Drain / Managed Tool Output File）+ 5 缺失（Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File 完整版 / 上游 R20-R24 PTY/SDK 相关概念）。

## §2 上游术语定义（OpenCode CONTEXT.md R1-R24）

> 本节为 OpenCode 上游 CONTEXT.md 的术语定义原文，作为 CodePilot TS 实现的概念基础。每条规则定义一个核心术语并标注应避免的歧义别名。
> 这些术语在 CodePilot TS 中部分已实现（如 R1 System Context / R3 Context Source），部分仅作为未来设计意图保留（如 R5 Mid-Conversation System Message / R11 Admitted Prompt / R12 Prompt Promotion / R14 Session Drain / R16 Managed Tool Output File / R20-R24 PTY/SDK 相关）。

- **R1. System Context** — 呈现给模型的初始指令与按时间顺序更新的结构化上下文事实集合。_避免别名_: System prompt。
- **R2. Session History** — 在应用活动压缩策略与 **Context Epoch** 截断后，为本轮 Provider 调用所选的按时间顺序排列的对话投影。_避免别名_: Session Context。
- **R3. Context Source** — **System Context** 中一个独立观测的强类型值，由稳定 key、JSON 编解码器、不可失败加载器、纯 baseline/update 渲染器与可选 removal 渲染器（用于动态源）共同表示。_避免别名_: Prompt fragment。
- **R4. System Context Registry** — Location 作用域的注册表，按稳定 key 与作用域收集所有有序生产者以装配当前 **System Context**。
- **R5. Mid-Conversation System Message** — 一条持久化的按时间顺序指令，告知模型某个已变更 **Context Source** 的新有效状态。_避免别名_: System update / system notification / raw text diff。
- **R6. Context Epoch** — 一段连续区间，在此区间内一份初始渲染的 **System Context** 保持为不可变的 provider-cache 基线；该区间在压缩完成、Session 移动或不兼容上下文切换（需新基线）时结束。
- **R7. Baseline System Context** — 在 **Context Epoch** 起点处完整渲染的 **System Context**。_避免别名_: Live system prompt。
- **R8. Context Snapshot** — 可覆写的、模型不可见的 JSON 状态，用于将每个 **Context Source** 与上一次进入 Provider 轮次的值做比对。
- **R9. Unavailable Context** — 一种预期的临时性"无法观测 **Context Source** 当前值"状态；运行时保留先前有效状态且不发出更新，或在首次成功加载前完全省略该源。
- **R10. Safe Provider-Turn Boundary** — Provider 调用之前的那一刻（持久化输入提升与必要的工具结算之后），上下文变更可以按时间顺序在此处被纳入。
- **R11. Admitted Prompt** — 已被接受进 Session inbox、但尚未进入 **Session History** 的持久化用户输入。
- **R12. Prompt Promotion** — 一条持久化转换：从 pending 输入中移除 **Admitted Prompt** 并将其 user 消息追加到 **Session History**。
- **R13. Provider Turn** — 一次向模型 Provider 发起的请求及其响应投影。
- **R14. Session Drain** — 一个进程局部的执行区间：提升合格输入并执行必要的 **Provider Turn**，直到没有立即的续行需要为止。Session Drain 没有持久化身份或 transcript 边界。
- **R15. Model Tool Output** — Core 执行工具结果的有界投影，持久化进 Session history 并重放给模型。工具可以语义性地塑造该投影，但 Tool Registry 强制最终大小上限。
- **R16. Managed Tool Output File** — 在 OpenCode 共享 tool-output 目录下创建的临时文件，用于保留因过大而无法进入 Session history 的完整输出。
- **R17. Model Request Options** — 从 Catalog 与活动 Session 变体中选取的、Provider 语义的模型设置；这些设置在 LLM 协议适配器将其编码为 Provider 请求体之前生效。_避免别名_: Request body / wire options。
- **R18. Generation Controls** — 与 Provider 语义解耦的采样与输出控制，在模型元数据进入 Catalog 时与协议语义 **Model Request Options** 与兼容性 wire 字段分区。
- **R19. Native Continuation Metadata** — 附着在 assistant 内容上的不透明协议形数据，是原生续行该内容所必需的（兼容模型情况下），如 reasoning signature 或 Provider 托管 item 标识符。
- **R20. PTY Environment** — 服务端创建 PTY 时施加的宿主环境覆盖层，按请求 Location 与解析后的 PTY 工作目录观测。
- **R21. OpenCode Client** — 从公开 `HttpApi` 派生的 Promise 与 Effect API；**Embedded OpenCode** 通过针对相同 router 与 handler 的内存 `HttpClient` 共享 Effect API。_避免别名_: Remote client。
- **R22. SDK Contract IR** — 权威 `HttpApi` 的运行时中立编译表示，保留编码与解码的类型投影以及传输元数据，使独立 SDK emitter 可以选择各自的公开值模型与运行时解释器。
- **R23. Embedded OpenCode** — 一个作用域内的进程内 host，结构上扩展 **OpenCode Client**、提供内存 HTTP transport，并直接暴露额外的同进程能力。_避免别名_: Local implementation。
- **R24. Page** — 一种有界有序结果，含 `items` 与不透明的 `previous`/`next` 游标链接，用于在任一方向上导航同一查询。_避免别名_: Response envelope。

## §3 上游关系规则（OpenCode CONTEXT.md R25-R80）

> 本节为 OpenCode 上游 CONTEXT.md 的关系陈述原文，描述各术语之间的不变约束。CodePilot TS 应将这些作为目标不变量；当前未实现的部分在 §4 与 §5 中明确标注。

- **R25.** 一个 **System Context** 是由零个或多个 **Context Sources** 装配的不透明载体。
- **R26.** **Session History** 包含投影后的对话消息与已纳入的 **Mid-Conversation System Messages**；活动 **Baseline System Context** 仍作为独立的 Provider 请求状态存在。
- **R27.** **System Context Registry** 使用稳定 key 的作用域贡献者装配当前 **System Context**；贡献者移除会在下一个 **Safe Provider-Turn Boundary** 自然移除其来源。
- **R28.** 一个变更的 **Context Source** 可以产生一条 **Mid-Conversation System Message**，含其新有效状态。
- **R29.** 一条 **Mid-Conversation System Message** 持久化发送给模型的精确组合渲染文本。
- **R30.** 当前 **Context Snapshot** 与对应的持久化 **Mid-Conversation System Message** 原子推进。
- **R31.** 一个 **Context Snapshot** 为每个稳定的 **Context Source** key 存储一个 codec 编码的 JSON 值，对于可移除的动态源，还存储一份预渲染的 removal 消息。
- **R32.** 在一个 safe boundary 处纳入的多个 **Context Sources** 变更合并为一条 **Mid-Conversation System Message**。
- **R33.** 上下文变更在 **Safe Provider-Turn Boundary** 处惰性采样与纳入，绝不异步推送至源变更时。
- **R34.** 在 **Safe Provider-Turn Boundary** 处，新提升的用户输入或已结算的工具结果先于任何合并的 **Mid-Conversation System Message**。
- **R35.** 一条 **Admitted Prompt** 是可重放的 pending 输入，而非已模型可见的 **Session History**。
- **R36.** **Prompt Promotion** 原子消费 pending inbox 条目并追加其模型可见的 user 消息。
- **R37.** Steering prompts 在下一个 **Safe Provider-Turn Boundary** 提升时，当前 **Session Drain** 仍需要续行；任何新提升的用户输入会重置所选 agent 的 provider-turn 配额；在同一 boundary 提升的多条 prompt 只重置一次。
- **R38.** 当当前 **Session Drain** 仍需要续行时，队列中的 prompt 不会提升。当 Session 否则会空闲时，runner 提升一条队列 prompt，然后在提升下一条前重新评估续行需要。
- **R39.** **Session Drain** 是进程局部协调，而非持久化领域实体。持久化恢复必须从 prompts、投影 history、provider 尝试与工具状态推导，而非发明一个外层执行身份。
- **R40.** 首次 Provider 轮次渲染最新完整的 **Baseline System Context** 并初始化其 **Context Snapshot**，不发出冗余的 **Mid-Conversation System Message**；不可用的初始上下文阻塞该轮次，而非持久化不完整基线。
- **R41.** 初始 **System Context** 准备先于首次持久化输入提升，因此不可用基线让该输入保持 pending 且可重试；常规 reconcile 仍在提升之后进行。
- **R42.** 压缩启动一个新 **Context Epoch**，含新渲染的 **Baseline System Context** 与 **Context Snapshot**；先前的 **Mid-Conversation System Messages** 仍是持久化审计历史，但离开投影的模型 history。
- **R43.** 一个新注册的 core 或 plugin 定义的 **Context Source**，若当前 snapshot 缺失，在下一个 **Safe Provider-Turn Boundary** 发出其 baseline 渲染一次。
- **R44.** **Context Source** keys 稳定且命名空间化；重复 key 使装配失败。`SystemContext.combine(...)` 保留调用者顺序；**System Context Registry** 并发评估生产者并按稳定贡献 key 顺序合并，以保持渲染上下文确定性。
- **R45.** 每个 **Context Source** loader 返回一个一致的强类型值。`SystemContext.make(...)` 隐藏该值类型以使不同类型源统一组合。其 codec 比较并存储该值；其纯渲染器仅在需要时生成模型可见的 baseline/update/removal 文本。
- **R46.** `SystemContext.initialize(...)` 观测一次组合后的 **System Context** 并产出新鲜的 **Baseline System Context** 与其 **Context Snapshot**。
- **R47.** `SystemContext.reconcile(...)` 观测一次组合后的 **System Context** 并精确返回下一个动作之一：unchanged / updated / replacement ready / replacement blocked。
- **R48.** `SystemContext.replace(...)` 在压缩完成或另一基线替换转换后渲染新生成；当先前纳入的上下文不可用时报告 replacement blocked。
- **R49.** **Unavailable Context** 使用 stale-while-revalidate 语义，与成功加载的"缺失"不同——后者可能发出 removal 文本。
- **R50.** 普通 **Context Source** loaders 直接返回值；有意使用 stale-while-revalidate 的 loaders 可以显式返回 **Unavailable Context**。
- **R51.** 成功读取后的嵌套项目指令发现仍是 follow-up；实现时，发现的指令必须在下一个 **Safe Provider-Turn Boundary** 持久化纳入。
- **R52.** Location 作用域服务在已移动的 session 下次在其目标 Location 运行时，自然重新解析有效上下文。
- **R53.** 移动 Session 清除其活动 **Context Epoch**，因此目标必须在另一 prompt 可以提升之前初始化完整基线。
- **R54.** 指令发现、源身份、持久化与文件加载属于指令服务；**System Context** 抽象仅组合有副作用的生产者并渲染加载的值。
- **R55.** 首个指令服务 slice 在每个 **Safe Provider-Turn Boundary** 将全局与向上查找的项目 `AGENTS.md` 文件观测为一个有序聚合 **Context Source**。
- **R56.** 内置与指令上下文生产者通过 **System Context Registry** 注册并使用稳定贡献 key。Plugin 定义的上下文注册与热重载生命周期仍是构建在同一作用域注册接口之上的 follow-up。
- **R57.** 所选 agent 的可用 skill 指南是一个 **Context Source**，在 Context Epoch 纳入之前与 Location 范围 registry 源组合。它仅列出该 agent 允许的名称与描述；skill 体与位置仅通过权限校验过的 `skill` 工具暴露。
- **R58.** 所选 agent 与模型在 Provider 轮次开始时采样。在该 boundary 之后纳入的变更应用于下一个 Provider 轮次，不重启当前轮次。
- **R59.** 所选 agent 的可用 skill 指南保持为 **Context Source**。改变该指南的 agent 切换产生 **Mid-Conversation System Message**，同时保留当前基线。
- **R60.** 本地工具授权与 pending 权限请求保留发起调用的 Provider 轮次的有效 agent；后续 agent 切换不能改变该调用的策略。
- **R61.** 上下文源变更从不唤醒空闲 session；下一个自然调度的 **Safe Provider-Turn Boundary** 惰性加载并比较当前值。
- **R62.** 一旦纳入，**Mid-Conversation System Message** 保持持久化，即使下一次 Provider 尝试失败并在重试时按原样重放。
- **R63.** **Mid-Conversation System Messages** 保持为持久化 Session-message 历史；面向用户的常规 transcript 表面可以隐藏它们。
- **R64.** 日期 **Context Source** 初始保留宿主本地日历日期行为；后续可由配置的用户时区替换该默认。
- **R65.** 一个 **Context Epoch** 以一个不可变的 **Baseline System Context** 开始。
- **R66.** **Baseline System Context** 持久化存储，并在其 **Context Epoch** 内跨进程重启逐字复用。
- **R67.** **Baseline System Context** 持久化保留用于活动 provider-cache 前缀的精确拼接文本。
- **R68.** 完成压缩在下一个 Provider 尝试上启动新 **Context Epoch**，将当前完整 **System Context** 折叠进新基线，并从活动模型 history 中移除早期 **Mid-Conversation System Messages**。
- **R69.** 模型/Provider 切换保留当前 **Context Epoch** 与按时间顺序的对话历史；新选择应用于下一个 Provider 轮次。
- **R70.** **Native Continuation Metadata** 保留在持久化 history 中。Provider 轮次投影仅在成功且精确匹配原 Provider/模型时包含它；失败轮次与不兼容模型省略不透明元数据，而非空可见推理在模型切换后降级为普通 assistant 文本。该保守关系仅在记录的 provider 测试建立兼容性时放宽。
- **R71.** **Model Request Options** 通过 Catalog 解析保持 Provider 语义。Session runner 将其映射到 LLM 包的 Provider 选项命名空间；所选协议适配器独占 Provider wire 编码。
- **R72.** **Generation Controls**、协议语义的 **Model Request Options** 与兼容性请求体字段是分离的 Catalog 域。共享摄取适配器在路由前分区 legacy 与 models.dev AI-SDK 形选项。
- **R73.** **PTY Environment** 是服务端关注点，而非 Core PTY 关注点。PTY 创建合并调用者值，再合并 host 覆盖层，再合并 Core 强制的终端不变量（如 `TERM` 与 `OPENCODE_TERMINAL`）。
- **R74.** 联网与 **Embedded OpenCode** 使用相同 **OpenCode Client** 并保留完整 HTTP 编码、路由、中间件与解码边界；仅 `HttpClient` transport 不同。
- **R75.** Effect 原生网络构造器从其环境获取 `HttpClient.HttpClient`，使调用者独占 transport 选择、记录、追踪、重试与测试。便捷运行时可以单独提供 fetch transport。
- **R76.** 创建 **Embedded OpenCode** 是作用域化的。关闭其所属 Scope 释放进程内服务端资源、数据库资源、注册与 fiber。
- **R77.** **Embedded OpenCode** 在一个对象上暴露共享 client 能力与仅 embedded 能力；消费者不需要通过嵌套 `.client` 属性导航。
- **R78.** beta 阶段 **OpenCode Client** 当前使用复数消费者能力组（如 `sessions`）；稳定 Session 命名空间是否应为单数 `session` 必须在稳定化前确定。内部服务端标识符不隐式定义公开 client 名称。
- **R79.** 服务端具体 `HttpApi` 对共享 **OpenCode Client** 能力是权威的。Codegen 直接编译其 Session 组；Effect 运行时使用等效的 Protocol-only 投影，使生成工件独立于 Core 与 Server。
- **R80.** SDK 生成将公开 `HttpApi` 反射一次到 **SDK Contract IR**。Promise 与 Effect emitter 共享端点结构与传输元数据，但不必暴露相同公开值：emitter 可以独立选择编码 wire 类型、解码域类型、编译时 brand、运行时校验与其自身执行抽象。

## §4 [部分实现] 规则与未实现部分说明

> 本节含原标注 `[部分实现]` 的 6 条规则，每条规则在原描述基础上补充实际实现位置注释，并明确未实现部分作为未来设计意图。

### §4.1 System Context Registry 部分实现（R87, R88）

- **R87.** `[部分实现]` 上游 R43 "新注册 Context Source 在下一个 Safe Provider-Turn Boundary 发出 baseline 渲染一次" 在 CodePilot TS 中由 `packages/core/src/context/service.ts` 的 `ContextService.refreshSystemContext()` 显式触发；缺少自动 Safe Provider-Turn Boundary 检测机制。**未实现部分**（未来设计意图）：自动 Safe Provider-Turn Boundary 检测；当前需要外部显式调用 `refreshSystemContext()`，无法在 Provider 调用前一刻自动纳入新源。
- **R88.** `[部分实现]` 上游 R45 的 `SystemContext.make(...)` 类型隐藏（hide value type）在 CodePilot TS 中通过 `packages/core/src/context/types.ts` 的 `SystemContextProvider<T>` 泛型实现，但未做完全类型擦除——调用方仍能感知具体类型参数。**未实现部分**（未来设计意图）：完全类型擦除的 `make(...)` 装配接口；当前泛型参数 `T` 在调用方可见，与上游"隐藏值类型以使不同类型源统一组合"语义存在偏差。

### §4.2 Context Epoch 部分实现（R96）

- **R96.** `[部分实现]` CodePilot TS 通过 `packages/core/src/context/compress-llm.ts` 的 `CompressLLM.compress()` 触发压缩，压缩完成后应启动新 Context Epoch（上游 R42 / R68）；当前实现未显式管理 Epoch 标识。**未实现部分**（未来设计意图）：显式 `ContextEpochId` 标识与基线不可变性约束；当前压缩仅触发 System Context 重新渲染，未维护 Epoch 边界与基线版本。

### §4.3 Provider Turn 部分实现（R109）

- **R109.** `[部分实现]` CodePilot TS 通过 `packages/core/src/agent/loop.ts` 的 `AgentLoopService.run()` 实现 Provider Turn 概念；每个 `run()` 调用对应一次或多次 Provider 请求。**未实现部分**（未来设计意图）：Provider Turn 与 Session Drain 的显式分离；当前 `run()` 同时承担 Turn 执行与 Drain 协调两重职责，未区分单次 Turn 边界与 Drain 区间。AgentLoop 循环逻辑已拆分至 `loop-runner.ts` / `pipeline.ts` / `recovery.ts` 等文件，但 Turn/Drain 概念分离尚未落地。

### §4.4 Session Drain 部分实现（R122）

- **R122.** `[部分实现]` CodePilot TS 通过 `packages/core/src/agent/loop.ts` 的 AgentLoop 主循环近似实现 Session Drain 概念；当前无独立 Session Drain 标识。**未实现部分**（未来设计意图）：独立 Session Drain 标识与进程局部协调语义；当前 AgentLoop 串行处理输入，无队列、无 steering prompt、无配额重置语义（详见已删除的 R124/R125/R127 对应的上游 R37/R38 设计意图）。

### §4.5 Managed Tool Output File 部分实现（R157）

- **R157.** `[部分实现]` 上游 R15 "Model Tool Output 有界投影" 在 CodePilot TS 中通过 `packages/core/src/context/strategies.ts` 的 `isToolOutput()` 工具函数部分覆盖；仅检测，无投影机制。**未实现部分**（未来设计意图）：完整的 Model Tool Output 投影机制与 Managed Tool Output File 临时文件保留（详见已删除的 R156/R160 对应的上游 R16 设计意图）；当前超大工具输出直接截断，无文件旁路保留。

## §5 上游概念在 CodePilot TS 的落地状态摘要

> 7 核心概念在 CodePilot TS 的当前落地状态汇总。完整状态以 docs/CURRENT-STATE.md 为准。

| 概念 | 上游定义规则 | 关键关系规则 | CodePilot TS 落地状态 | 实现位置（已验证） |
|------|------------|------------|---------------------|------------------|
| System Context | R1 | R25, R27, R44, R45 | 完整落地 | `packages/core/src/context/types.ts` / `service.ts` / `providers/impl/` |
| Context Source | R3 | R27, R28, R43-R45, R50 | 完整落地（6 个内置 provider） | `packages/core/src/context/providers/impl/{diff,file,git,web,directory,search}.ts` |
| Context Epoch | R6 | R42, R53, R65-R69 | 部分落地（仅压缩触发，无 Epoch 标识） | `packages/core/src/context/compress-llm.ts` |
| Provider Turn | R13 | R40, R58, R62 | 部分落地（与 Drain 耦合） | `packages/core/src/agent/loop.ts` + 拆分文件 |
| Session Drain | R14 | R37-R39, R61 | 部分落地（近似为 AgentLoop 主循环） | `packages/core/src/agent/loop.ts` + `loop-runner.ts` |
| Mid-Conversation System Message | R5 | R28-R34, R42, R62, R63 | 未落地 | — |
| Prompt Promotion | R12 | R36-R38 | 未落地（无 inbox 概念） | — |
| Managed Tool Output File | R16 | R118, R160, R162 | 未落地（仅 `isToolOutput()` 检测） | `packages/core/src/context/strategies.ts`（仅检测） |
| Baseline System Context | R7 | R40, R65-R68 | 未落地（无持久化基线） | — |
| Context Snapshot | R8 | R30, R31, R40 | 未落地 | — |
| Admitted Prompt | R11 | R35, R36 | 未落地 | — |
| Unavailable Context | R9 | R49, R50 | 未落地 | — |
| Safe Provider-Turn Boundary | R10 | R33, R34, R43, R61 | 未落地（无自动 boundary 检测） | — |
| Model Tool Output | R15 | R117, R158-R161 | 部分落地（截断 + `ToolOutput.summary`） | `packages/tool/src/executor.ts` |
| Model Request Options | R17 | R71, R72 | 已落地（类型化） | `packages/core/src/provider/types.ts` |
| Generation Controls | R18 | R72 | 已落地（与 Model Request Options 分区） | `packages/core/src/provider/types.ts` |
| Native Continuation Metadata | R19 | R70 | 未落地（全部按普通 assistant 文本） | — |
| PTY Environment | R20 | R73 | CodePilot TS 暂未涉及 | — |
| OpenCode Client | R21 | R74, R75 | CodePilot TS 暂未涉及 | — |
| SDK Contract IR | R22 | R80 | CodePilot TS 暂未涉及 | — |
| Embedded OpenCode | R23 | R74, R76, R77 | CodePilot TS 暂未涉及 | — |
| Page | R24 | — | CodePilot TS 暂未涉及 | — |

### §5.1 未落地概念的未来设计意图概要

- **Mid-Conversation System Message**（R5, R28-R34, R62, R63）：System Context 变更应产生独立持久化消息，含新有效状态。当前 `refreshSystemContext()` 仅刷新整个上下文，不生成增量消息。未来需引入 Context Snapshot 比对机制与 Mid-Conversation System Message 持久化路径。
- **Prompt Promotion / Admitted Prompt**（R11, R12, R35-R38）：用户输入应通过 inbox 暂存与原子提升进入 Session History。当前用户输入直接进入 AgentLoop，无 pending 队列、无 steering prompt、无配额重置语义。未来需引入 `session_input` 表或 `is_admitted` 字段与 FIFO 提升路径。
- **Managed Tool Output File**（R16, R118, R160, R162）：超大工具输出应通过临时文件保留并向模型发出可见引用。当前超大输出直接截断，无文件旁路。未来需引入共享 tool-output 目录与内容脱敏校验入口（现有 `packages/security/src/secret.ts` 仅覆盖 API Key，未覆盖工具输出文件内容）。
- **Context Epoch / Baseline System Context / Context Snapshot**（R6, R7, R8, R40, R42, R53, R65-R69）：应显式建模 Epoch 标识、持久化基线与 Snapshot 比对。当前压缩仅触发重新渲染，无 Epoch 边界、无跨进程重启逐字复用、无 provider-cache 前缀持久化。未来需引入 `ContextEpochId` 与基线持久化路径（建议新增 `packages/core/src/agent/context-epoch.ts` 已存在但需扩展为完整 Epoch 管理）。
- **Session Drain**（R14, R37-R39, R61）：应将 Drain 作为进程局部协调概念与 Provider Turn 分离。当前 AgentLoop 同时承担两职责。未来需引入独立 Drain 标识与崩溃恢复推导路径。
- **Safe Provider-Turn Boundary 自动检测**（R10, R33, R34, R43, R61）：应在 Provider 调用前一刻自动纳入上下文变更。当前需显式调用 `refreshSystemContext()`。未来需引入 boundary 钩子机制。
- **Native Continuation Metadata**（R19, R70）：应在精确匹配原 Provider/模型时保留 reasoning signature 等不透明元数据。当前全部降级为普通 assistant 文本。
- **Unavailable Context**（R9, R49, R50）：应支持 stale-while-revalidate 语义。当前 loader 失败直接返回默认值，无 stale 状态保留。

---

## 附录 A：规则与上游对齐矩阵（改造后）

| 章节 | 原规则范围 | 改造后保留规则数 | 来源 | CodePilot TS 状态 |
|------|---------|---------------|------|------------------|
| §2 Language（未来设计） | R1-R24 | 24 | OpenCode 上游 CONTEXT.md（术语定义原文） | 概念基础，部分已落地（详见 §5） |
| §3 Relationships（未来设计） | R25-R80 | 56 | OpenCode 上游 CONTEXT.md（关系陈述原文） | 目标不变量，部分已落地（详见 §5） |
| §1.1 System Context Registry（已实现约束） | R81-R95 | 9 | CodePilot TS 本地化 | 3 已实现 + 6 约束（删除 4 未实现，移出 2 部分至 §4.1） |
| §1.2 Context Epoch（已实现约束） | R96-R108 | 5 | CodePilot TS 本地化 | 5 约束（删除 7 未实现，移出 1 部分至 §4.2） |
| §1.3 Provider Turn（已实现约束） | R109-R121 | 10 | CodePilot TS 本地化 | 10 约束（删除 2 未实现，移出 1 部分至 §4.3） |
| §1.4 Session Drain（已实现约束） | R122-R133 | 7 | CodePilot TS 本地化 | 7 约束（删除 4 未实现，移出 1 部分至 §4.4） |
| §1.5 Mid-Conversation System Message（已实现约束） | R134-R144 | 5 | CodePilot TS 本地化 | 5 约束（删除 6 未实现） |
| §1.6 Prompt Promotion（已实现约束） | R145-R155 | 6 | CodePilot TS 本地化 | 6 约束（删除 5 未实现） |
| §1.7 Managed Tool Output File（已实现约束） | R156-R166 | 8 | CodePilot TS 本地化 | 8 约束（删除 2 未实现，移出 1 部分至 §4.5） |
| §1.8 Effect-TS 范式（已实现约束） | R167-R176 | 10 | CodePilot TS 本地化 | 10 约束 |
| §1.9 SQLite 持久化（已实现约束） | R177-R184 | 8 | CodePilot TS 本地化 | 2 已实现 + 6 约束 |
| §1.10 安全与权限（已实现约束） | R185-R191 | 7 | CodePilot TS 本地化 | 7 约束 |
| §1.11 AgentLoop 集成（已实现约束） | R192-R196 | 5 | CodePilot TS 本地化 | 2 已实现 + 3 约束 |
| §1.12 测试与验证（已实现约束） | R197-R200 | 4 | CodePilot TS 本地化 | 4 约束 |
| **合计** | **R1-R200** | **170** | — | **24+56 上游 + 7 已实现 + 6 部分 + 78 约束 + 30 已删除** |

## 附录 B：术语交叉引用

| 术语 | 定义规则 | 关键关系规则 | CodePilot TS 实现规则 | 落地状态 |
|------|---------|------------|---------------------|---------|
| System Context | R1 | R25, R27, R44, R45 | R81-R83, R84-R86, R92-R93, R95 | 完整 |
| Session History | R2 | R26, R35, R36 | R147-R148, R152-R155 | 部分（无 inbox） |
| Context Source | R3 | R27, R28, R43-R45, R50 | R81-R83, R84-R86, R92-R93, R95 | 完整 |
| System Context Registry | R4 | R27, R56 | R81-R83, R95 | 完整 |
| Mid-Conversation System Message | R5 | R28-R34, R42, R62, R63 | R138-R140, R143-R144 | 未落地（仅约束） |
| Context Epoch | R6 | R42, R53, R65-R69 | R96（§4.2）, R100-R101, R104-R105, R108 | 部分 |
| Baseline System Context | R7 | R40, R65-R68 | （未落地，详见 §5） | 未落地 |
| Context Snapshot | R8 | R30, R31, R40 | （未落地，详见 §5） | 未落地 |
| Unavailable Context | R9 | R49, R50 | （未落地，详见 §5） | 未落地 |
| Safe Provider-Turn Boundary | R10 | R33, R34, R43, R61 | R87（§4.1） | 部分 |
| Admitted Prompt | R11 | R35, R36 | R147-R148, R152-R155 | 未落地（仅约束） |
| Prompt Promotion | R12 | R36-R38 | R147-R148, R152-R155 | 未落地（仅约束） |
| Provider Turn | R13 | R40, R58, R62 | R109（§4.3）, R110-R113, R115-R117, R119-R121 | 部分 |
| Session Drain | R14 | R37-R39, R61 | R122（§4.4）, R123, R126, R128, R130-R133 | 部分 |
| Model Tool Output | R15 | R117, R158-R161 | R117, R158-R159, R161-R163 | 部分 |
| Managed Tool Output File | R16 | R118, R160, R162 | R157（§4.5）, R158-R159, R161-R166 | 未落地（仅约束） |
| Model Request Options | R17 | R71, R72 | R111 | 已落地 |
| Generation Controls | R18 | R72 | R111 | 已落地 |
| Native Continuation Metadata | R19 | R70 | R113 | 未落地 |
| PTY Environment | R20 | R73 | — | CodePilot TS 暂未涉及 |
| OpenCode Client | R21 | R74, R75 | — | CodePilot TS 暂未涉及 |
| SDK Contract IR | R22 | R80 | — | CodePilot TS 暂未涉及 |
| Embedded OpenCode | R23 | R74, R76, R77 | — | CodePilot TS 暂未涉及 |
| Page | R24 | — | — | CodePilot TS 暂未涉及 |

## 附录 C：变更维护约定

1. **修改触发**: 任何对 `packages/core/src/session/store.ts` / `packages/core/src/agent/loop.ts` / `packages/core/src/agent/loop-runner.ts` / `packages/core/src/agent/event-bus.ts` / `packages/core/src/context/` / `packages/db/src/schema.ts` 中 Session V2 相关代码的修改，必须同步复核本文档对应规则。
2. **状态更新**: 每条规则的 `[已实现]` / `[部分实现]` / `[约束]` 标签必须随实现进度更新；不允许标签与代码事实脱节。已删除的 `[未实现]` 规则若后续被实现，应作为新规则追加到对应小节末尾并明确标注实现位置。
3. **新增规则**: 新增规则追加到对应 §1（已实现约束）或 §4（部分实现）小节末尾，不破坏 R1-R200 编号连续性；如需扩展超过 200 条，应新增 §6 章节并重新编号（R201-RN）。
4. **上游同步**: OpenCode 上游 CONTEXT.md 更新时，§2 / §3 必须同步；§1 各小节的"对齐上游 R{N}"引用必须保持有效。
5. **审计追溯**: 本文档每次修改必须在 git commit message 中引用 audit-v2 #29 / DP-09 / ARCH-004 之一，确保审计链可追溯。
6. **路径维护**: 所有文件路径引用必须经过 Glob 验证实际存在；路径失真时立即修正。已知"待确认实际位置"的引用（R165 / R181 / R182 / R183 / R191）应在对应功能实现后补全实际路径。
