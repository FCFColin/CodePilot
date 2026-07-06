# ADR-024: 服务端架构选型(Effect-TS 全栈 vs 精简 TS)

> **Status**: Accepted
> **Date**: 2026-07-06

## Context

### 1. 现状

CodePilot 当前服务端为 Python 3.11+ / asyncio 单进程架构,组合根模式集中位于 `src/codepilot/app.py` 的 `App.__init__`(352 LoC)与 `app_factory.py`(264 LoC),合计约 616 LoC。初始化分 5 阶段显式组装:`_init_provider` / `_init_security` / `_init_context` / `_init_persistence` / `_init_agent`,通过 `CommandContext` 数据类聚合 17 个依赖传给 `SlashCommandHandler`,`AgentLoop.__init__` 接收 14 个构造参数。依赖图隐式,跨阶段依赖靠赋值顺序保证,缺失依赖运行时才报错(已记录缺陷:`loop.py:113` 引用未导入的 `ModeConfig`,因 `from __future__ import annotations` 类型注解不报错,运行时触发 `NameError`)。

### 2. 目标

迁移到 TypeScript 服务端,候选架构:
- 全盘 Effect-TS(与 OpenCode 一致)
- 精简 TS + 手写 DI(避免 Effect 学习曲线)
- Effect-TS 仅核心层(UI/外围用纯 TS)

### 3. Effect-TS 学习曲线分析

依据 T2.2 第 6.1 节、T4.1 第三节、T4.4 第三节:

**概念数量**:Effect-TS 引入 10+ 核心 API——`Effect.gen` / `Effect.fn` / `Layer.effect` / `Context.Service` / `Stream` / `Schema` / `PubSub` / `Queue` / `Effect.addFinalizer` / `KeyedMutex` / `Deferred` / `Fiber` / `Ref` / `Semaphore` / `Scope` / `Schedule` / `FiberSet` / `Effect.uninterruptibleMask`。

**与 Python 差异**:
- 显式错误通道:`Effect<A, E, R>` 在类型参数中声明成功值 A、失败类型集合 E、所需依赖 R(如 `Effect.Effect<Info, NotFoundError, Database.Service | EventV2.Service>`);Python 异常隐式传播,签名不暴露错误类型。
- Generator 函数(`function*()`)与 `yield*` 替代 `await`,在 Effect runtime 内同步风格编写异步代码;Effect 是描述计算的值,需 `Effect.runPromise` / `Effect.runFork` 执行,非 coroutine,直接调用不产生副作用。
- `Schema.TaggedErrorClass` 替代 Python `class XxxError(Exception)`,错误自带 `_tag` 判别字段,通过 `Effect.catchTag("XxxError", ...)` 按标签分支,编译期保证分支完整性。
- 取消语义:Effect `Fiber.interrupt` 立即生效,fiber 在最近求值点中断;Python `CancelledError` 在 await 点注入。`Effect.uninterruptible` / `uninterruptibleMask` 标记不可中断段,提供恢复点 `restore`,无 asyncio.shield 等价。
- 依赖显式:Python `contextvars` 隐式跨 await 传播;Effect `R` 参数显式声明依赖,缺失依赖编译期报 `Missing dependencies`。

**文档完善度**:effect.website 官方文档较为完善,API 参考覆盖核心模块;中文资料较少,社区主要使用英文沟通。

**生态**:Effect-TS 不被广泛采用,社区相对小众;OpenCode 是其主要全栈实践案例之一,`packages/core/src/` 中 100 个文件使用 Effect、83 个使用 Layer、99 个使用 Schema、63 个声明 `Context.Service`(T2.2 第 1.2 节)。

### 4. OpenCode 全栈 Effect-TS 用法

依据 T2.2 第一节、第二节、第四节,T2.10 第二节:

**核心包结构**:
- `packages/core/src/`:27 个子目录、56 个根级 .ts 文件,涵盖 session / provider / config / event / git / database / tool / permission / project / pty 等域服务。
- `packages/server/src/`:28 个 .ts 文件、187 处 import,handlers/ 按域切分 17 个子域。
- `packages/llm/src/`:LLM 抽象层,Route/Transport/Stream。
- `packages/schema/src/`:32 个根级 schema 文件,跨包共享。

**Service/Layer 模式**(`packages/core/src/session.ts:113-182`):
- Service 定义:`interface Interface { ... }` + `class Service extends Context.Service<Service, Interface>()("@opencode/v2/Session") {}`,标识符字符串唯一标识。
- Layer 实现:`Layer.effect(Service, Effect.gen(function* () { ... }))` 单一构造模式,内部 `yield* XxxService.Service` 拉取依赖,`Effect.fn("name")(function* (...) {...})` 命名 generator 提供 tracing 与堆栈标签。
- 节点声明:每个 Service 文件末尾 `export const node = makeGlobalNode({ service, layer: layer.pipe(Layer.orDie), deps: [...] })`,显式声明依赖图。
- 类型层校验:`effect/layer-node.ts` 的 `CheckDependencies<Implementation, Items>` 在编译期校验 `Missing dependencies`,缺失依赖触发编译错误。

**Stream + Queue/PubSub 耦合**(T2.2 第四节):
- LLM 流式输出:`Stream.unwrap(Effect.gen(...))` + `Stream.mapEffect(decodeEvent)` + `Stream.takeUntil(terminal)` + `Stream.runFold`。
- SSE 解码:`Stream.pipeThroughChannel(Sse.decode())` + `Stream.catchTag("Retry", ...)`。
- 事件总线:`Queue.dropping<Payload, SubscriberOverflowError>(capacity)` + `Stream.fromQueue(queue)` + `Effect.addFinalizer` 绑定清理。

**Schema 使用**(T2.2 第三节):
- `Schema.Class<Name>("Identifier")({...})` 同时生成运行时解码器与类型。
- `Schema.TaggedErrorClass` 定义 typed errors,自带 `_tag` 判别字段。
- `Schema.Union` 实现判别联合;`Schema.brand("X")` 创建 nominal 类型。
- `Schema.decodeUnknownEffect` / `Schema.encodeUnknownSync` 替代 Pydantic `model_validate` / `model_dump`。

**V2 Session 设计深度依赖 Effect**(T2.10):
- 7 个核心概念(System Context / Context Epoch / Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File)相互引用,存在循环(Context Epoch 的 `prepare` 发布 Mid-Conversation System Message)。
- 关键代码大量使用 `Effect.fn` / `Effect.fnUntraced` / `Layer.effect` / `Context.Service` / `Scope` / `FiberSet`。
- `SessionRunCoordinator` 序列化每个 Session ID 的执行;`SessionRunner.run` 外层 while 循环驱动 drain;`runTurnAttempt` 内 `Effect.uninterruptibleMask` 保护临界段,`FiberSet.run` 派生工具 fiber,`Effect.raceFirst(FiberSet.join, FiberSet.awaitEmpty)` 等待集合。
- T2.10 第六节明确:"V2 大量使用 Effect.fn / Effect.fnUntraced / Layer.effect / Context.Service / Scope / FiberSet;迁移到 TS 时若不采用 Effect,需自行实现等价的 service locator + 资源生命周期 + fiber 取消语义,或退化为 Promise + 简单 mutex。"

### 5. 不用 Effect 的代价

依据 T2.2 第五节、T2.10 第五节、T4.4 第四节:

**失去 OpenCode 代码直接复用机会**:OpenCode `packages/core` 全栈基于 Effect Service/Layer 范式,83 个文件使用 Layer、100 个文件使用 Effect、63 个文件使用 `Context.Service`(T2.2 第 1.2 节)。若不采用 Effect,Session Service / Provider Service / EventV2 / Database / Git 等核心服务均需重新设计,无法移植 `Layer.effect` + `makeGlobalNode` + `deps` 声明式依赖图模式。

**需自研基础设施**:
- 服务组合:`App.__init__` 5 阶段显式组装 → 需自研等价的 Service Locator 或保留组合根模式,失去 `deps` 数组编译期校验。
- 错误处理:`try/except CodePilotError` → 需在 TS 中自研 typed error 判别机制,失去 `Effect.catchTag` 编译期分支完整性保证;错误类型不在签名中显式声明。
- 资源管理:`try/finally` + `App.close()` 显式释放 → 需自研 Scope 语义,失去 `Effect.addFinalizer` 在 Layer 释放时自动反向调用 finalizer 的保证;异常路径若未捕获则资源泄漏。
- 异步原语:`asyncio.gather` / `asyncio.wait_for` / `AsyncLimiter` → 需用 `Promise.all` / `AbortController` / 自研令牌桶;失去 `Fiber.interrupt` 立即生效、`Effect.uninterruptibleMask` 恢复点 `restore`、`FiberSet` 集合管理、`Effect.forEach` 的 `concurrency` 选项。
- Stream 背压:Python async generator 天然拉取式背压 → TS 侧需用 ReadableStream / AsyncIterator 自行实现,或引入第三方库;失去 `Queue.bounded` / `dropping` / `sliding` 容量策略。

**Session V2 需重新实现**:T2.10 第五节列出全盘采用需复刻的 9 个核心模块(`system-context/{index,registry,builtins}`、`session/{context-epoch,input,history,run-coordinator,execution/local,runner/llm}`、`tool-output-store`)与 `SessionContextEpochTable` + `SessionInputTable` schema。若不用 Effect,`SessionRunCoordinator` 的 wake coalescing、`SessionRunner` 的 `FiberSet` 工具 fiber 管理、`runTurnAttempt` 的 `Effect.uninterruptibleMask` 临界段保护均需在 Promise + mutex 基础上重新设计。

**与 OpenCode 主仓库分离**:OpenCode 主仓库持续演进基于 Effect 的 V2 设计,不采用 Effect 意味着 CodePilot 与 OpenCode 的代码路径长期分叉,无法跟随上游改进。

## Options

### Option 1: 全盘 Effect-TS(与 OpenCode 一致)

服务端、共享代码全部使用 Effect-TS,UI 层(TUI/Electron)可保留纯 TS 渲染逻辑但与服务端的交互通过 Effect Runtime 桥接。

**优势**:
- 与 OpenCode 主仓库范式一致,可直接复用 `packages/core` 的 Service/Layer/Schema/Stream 代码。
- 显式错误通道 `Effect<A, E, R>` 让错误类型编译期可见,`Effect.catchTag` 按标签分支保证完整性。
- 编译期依赖检查:`layer-node.ts` 的 `CheckDependencies` 在类型层校验 `Missing dependencies`,缺失依赖编译报错。
- Effect 生态内置 Stream / Schedule / Semaphore / KeyedMutex / FiberSet / PubSub / Queue,无需自研并发原语。
- Session V2 设计可直接采用:`SessionRunCoordinator` / `SessionRunner` / `runTurnAttempt` / `Effect.uninterruptibleMask` / `FiberSet.run` 等模式已验证。
- 资源生命周期由 `Scope` + `Effect.addFinalizer` 自动管理,Layer 释放时反向调用 finalizer。

**劣势**:
- 学习曲线高:10+ 核心概念(Effect.gen / Layer.effect / Context.Service / Stream / Schema / Fiber / Deferred / KeyedMutex / Semaphore / Scope / Schedule),generator + `yield*` 风格与 async/await 心智模型差异大。
- Effect 社区小众,中文资料少,团队需培训。
- 全栈锁定:UI 层若也采用 Effect 会增加渲染层复杂度;若 UI 层用纯 TS 则需维护 Effect ↔ 非 Effect 桥接边界。
- V2 概念相互引用(System Context / Context Epoch / Provider Turn / Session Drain 等 7 个核心概念存在循环依赖),单一概念无法独立理解;CONTEXT.md 共 200 条规则,AGENTS.md "V2 Session Core" 节 9 条规则需配合阅读(T2.10 第二节、第五节)。

### Option 2: 精简 TS + 手写 DI

服务端用纯 TS + 类似 CodePilot 的组合根模式,依赖通过构造函数注入,异步用 async/await + Promise。

**优势**:
- 学习曲线低:团队熟悉 async/await + class + interface 范式,无新概念引入。
- 不依赖 Effect 生态,无第三方库锁定风险。
- 与 OpenCode 主仓库分离,自主可控,演进路径独立。

**劣势**:
- 无法直接复用 OpenCode 代码:`packages/core` 的 83 个 Layer 文件、100 个 Effect 文件、99 个 Schema 文件均需重新设计为 class + interface 模式。
- 需自研服务组合:`App.__init__` 5 阶段模式迁移到 TS,失去 `deps` 数组编译期校验,缺失依赖运行时才报错(等价 Python 侧 `loop.py:113` 缺陷)。
- 需自研错误处理:`try/catch` + 自定义 Error 类,失去 `Effect.catchTag` 编译期分支完整性保证;错误类型不在签名中显式声明。
- 需自研资源管理:`try/finally` + 显式 `close()`,异常路径若未捕获则资源泄漏;失去 `Effect.addFinalizer` 自动反向调用保证。
- 需自研异步原语:`Promise.all` 替代 `Effect.forEach`(无 `concurrency` 选项)、`AbortController` 替代 `Fiber.interrupt`(只能在 await 点响应,非立即生效)、自研令牌桶替代 `AsyncLimiter` / `Schedule.rateLimit`。
- 需自研 Stream 背压:Python async generator 天然拉取式,TS 侧 ReadableStream / AsyncIterator 需手动实现背压策略。
- Session V2 需重新实现:`SessionRunCoordinator` wake coalescing、`SessionRunner` FiberSet 管理、`runTurnAttempt` 不可中断段保护均需在 Promise + mutex 基础上重新设计。
- 与 OpenCode 主仓库长期分叉,无法跟随上游 V2 改进。

### Option 1: 全盘 Effect-TS(与 OpenCode 一致)

全盘采用 Effect-TS,与 OpenCode 上游架构完全一致。所有模块(Provider/Session/Tool/Config/Security/Context/Agent 等)均使用 Effect Layer/Stream/Schedule/Schema。接受 A2(Effect 锁定)风险,换取与 OpenCode 生态完全互通、可复用上游全部实现的优势。DP-09/DP-10 采用 OpenCode 原版技术路线;DP-08 保持 CodePilot 三层安全(Sandbox+ApprovalManager+OutputFilter),不采用 OpenCode 单层 Ruleset。

## References

- T2.2 Effect-TS 架构与服务组合分析(`docs/migration/sections/T2.2-effect-ts-architecture.md`)
- T2.10 Session V2 Runtime 分析(`docs/migration/sections/T2.10-session-v2-runtime.md`)
- T4.1 asyncio → Effect-TS 转换分析(`docs/migration/sections/T4.1-asyncio-to-effect.md`)
- T4.4 组合根 → Effect Service/Layer 转换分析(`docs/migration/sections/T4.4-composition-root-to-effect-service.md`)
- ADR-021 TUI 演进方向(`docs/adr/021-tui-evolution.md`)
- [Effect-TS 官方文档](https://effect.website)
