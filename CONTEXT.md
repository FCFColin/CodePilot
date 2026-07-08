# CodePilot Session V2 Runtime — CONTEXT.md

> **文档定位**: CodePilot TS 实现的 Session V2 运行时规则集，对齐 OpenCode 上游 `CONTEXT.md` 规范并补充本地化实施约束。
> **规则总数**: 200 条（R1-R200）
> - §1 Language — 术语定义（R1-R24，对齐 OpenCode 上游）
> - §2 Relationships — 关系规则（R25-R80，对齐 OpenCode 上游）
> - §3 CodePilot TS Implementation — 本地化实施规则（R81-R200，CodePilot TS 实际状态）
> **上游来源**: `https://github.com/sst/opencode/blob/dev/CONTEXT.md`
> **审计关联**: audit-v2 #29（P1）/ risk-register ARCH-004 / DP-09 Session V2 设计落地
> **创建任务**: T10.2（resolve-audit-v2-findings Phase 10）
> **维护约定**: 修改 `packages/core/src/agent/` 或 `packages/core/src/context/` 任意 V2 概念实现时，必须同步复核本文档相关规则。
> **本地化状态摘要**: 7 核心概念落地 1 完整（SystemContext）+ 1 部分（Context Epoch）+ 5 缺失（Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File），详见 §3 各小节"当前状态"声明。

---

## §1 Language — 术语定义（R1-R24）

> 本节为 OpenCode 上游 CONTEXT.md 的术语定义原文，作为 CodePilot TS 实现的概念基础。每条规则定义一个核心术语并标注应避免的歧义别名。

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

---

## §2 Relationships — 关系规则（R25-R80）

> 本节为 OpenCode 上游 CONTEXT.md 的关系陈述原文，描述各术语之间的不变约束。CodePilot TS 实现应将这些作为目标不变量；当前未实现的部分在 §3 中明确标注。

- **R25.** 一个 **System Context** 是由零个或多个 **Context Sources** 装配的不透明载体。
- **R26.** **Session History** 包含投影后的对话消息与已纳入的 **Mid-Conversation System Messages**；活动 **Baseline System Context** 仍作为独立的 Provider 请求状态存在。
- **R27.** **System Context Registry** 使用稳定 key 的作用域贡献者装配当前 **System Context**；贡献者移除会在下一个 **Safe Provider-Turn Boundary** 自然移除其来源。
- **R28.** 一个变更的 **Context Source** 可以产生一条 **Mid-Conversation System Message**，含其新有效状态。
- **R29.** 一条 **Mid-Conversation System Message** 持久化发送给模型的精确组合渲染文本。
- **R30.** 当前 **Context Snapshot** 与对应的持久化 **Mid-Conversation System Message** 原子推进。
- **R31.** 一个 **Context Snapshot** 为每个稳定的 **Context Source** key 存储一个 codec 编码的 JSON 值，对于可移除的动态源，还存储一份预渲染的 removal 消息。
- **R32.** 在一个 safe boundary 处纳入的多个 **Context Sources** 变更合并为一条 **Mid-Conversation System Message**。
- **R33.** 上下文变更在 **Safe Provider-Turn Boundary** 处被惰性采样与纳入，绝不异步推送至源变更时。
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

---

## §3 CodePilot TS Implementation — 本地化实施规则（R81-R200）

> 本节为 CodePilot TS 实现的本地化规则，反映 `d:\Project\编码智能体CLI` 仓库当前实际状态。每条规则标注"当前状态"：`[已实现]` / `[部分实现]` / `[未实现]` / `[约束]`。
> **实现位置**: `packages/core/src/agent/session.ts`、`packages/core/src/agent/loop.ts`、`packages/core/src/context/`、`packages/core/src/db/schema.ts`、`packages/core/src/agent/event-bus.ts`。
> **审计基线**: audit-v2-evidence.md §K.2（2026-07-07）记录的 7 概念落地状态。

### §3.1 System Context Registry 实现（R81-R95）

- **R81.** `[已实现]` CodePilot TS 通过 `packages/core/src/context/types.ts:102` 的 `SystemContextProvider` 接口实现 OpenCode 上游 **Context Source** 概念；每个 provider 暴露 `key`、`load()`、`render()` 三个核心字段。
- **R82.** `[已实现]` `packages/core/src/context/service.ts:80-88` 的 `ContextService` 暴露 `refreshSystemContext()` 与 `registerProvider()` / `unregisterProvider()` 三个方法，对应上游 `SystemContext.combine` + `SystemContext Registry` 装配能力。
- **R83.** `[已实现]` CodePilot TS 当前已注册的 ContextProvider 实现：`packages/core/src/context/providers/impl/{diff,file,git,web}.ts` 4 个内置实现（对应 Python 端 4 个 ContextProvider）。
- **R84.** `[约束]` ContextProvider 的 `key` 必须全项目唯一；重复 key 注册时 `registerProvider()` 抛出 `ContextError`（与上游 R44 一致）。
- **R85.** `[约束]` ContextProvider 的 `load()` 必须是 `Effect.Effect<T, never, never>`（never 错误通道），与上游"不可失败加载器"约束对齐；I/O 失败由 provider 内部 `Effect.catchAll` 转为默认值。
- **R86.** `[约束]` ContextProvider 的 `render()` 必须是纯函数（无副作用、无 I/O、无随机源），仅依赖 `load()` 返回的值生成模型可见文本。
- **R87.** `[部分实现]` 上游 R43 "新注册 Context Source 在下一个 Safe Provider-Turn Boundary 发出 baseline 渲染一次" 在 CodePilot TS 中由 `refreshSystemContext()` 显式触发；缺少自动 Safe Provider-Turn Boundary 检测机制。
- **R88.** `[部分实现]` 上游 R45 的 `SystemContext.make(...)` 类型隐藏（hide value type）在 CodePilot TS 中通过 `SystemContextProvider<T>` 泛型实现，但未做完全类型擦除——调用方仍能感知具体类型参数。
- **R89.** `[未实现]` 上游 R46 `SystemContext.initialize(...)` 显式构造 Baseline System Context 与 Context Snapshot 的能力在 CodePilot TS 中未暴露为独立 API；初始化逻辑内嵌于首次 `ContextService.refreshSystemContext()` 调用。
- **R90.** `[未实现]` 上游 R47 `SystemContext.reconcile(...)` 返回 `unchanged | updated | replacement ready | replacement blocked` 四态的能力在 CodePilot TS 中未实现；当前 `refreshSystemContext()` 仅做"全部刷新"语义。
- **R91.** `[未实现]` 上游 R48 `SystemContext.replace(...)` 在压缩完成后重新生成基线的能力在 CodePilot TS 中未独立暴露；压缩由 `packages/core/src/context/compress-llm.ts` 的 `CompressLLM` Service 承担，但不显式重建 Baseline。
- **R92.** `[约束]` ContextProvider 注册顺序决定渲染顺序（与上游 R44 `SystemContext.combine` 保留调用者顺序一致）；CodePilot TS 不做并发评估，按注册顺序串行渲染。
- **R93.** `[约束]` ContextProvider 渲染结果必须为 `string`（模型可见文本）；不支持二进制、表格等结构化输出（与上游 R45 "纯渲染器生成模型可见文本"一致）。
- **R94.** `[未实现]` 上游 R51 "嵌套项目指令发现" 在 CodePilot TS 中未实现；当前仅支持单层 `AGENTS.md` / `CONTEXT.md` 加载。
- **R95.** `[约束]` 任何新增 ContextProvider 必须在 `packages/core/src/context/providers/impl/index.ts` 中注册导出，并通过 `packages/core/src/context/layer.ts` 的 `ContextLive` 装配进 Effect Layer；禁止绕过注册表直接调用 provider。

### §3.2 Context Epoch 生命周期（R96-R108）

- **R96.** `[部分实现]` CodePilot TS 通过 `packages/core/src/context/compress-llm.ts` 的 `CompressLLM.compress()` 触发压缩，压缩完成后应启动新 Context Epoch（上游 R42 / R68）；当前实现未显式管理 Epoch 标识。
- **R97.** `[未实现]` 上游 R65 "Context Epoch 以不可变 Baseline System Context 开始" 在 CodePilot TS 中未显式建模；缺少 `ContextEpochId` 标识与基线不可变性约束。
- **R98.** `[未实现]` 上游 R66 "Baseline System Context 持久化存储，跨进程重启逐字复用" 在 CodePilot TS 中未实现；当前 System Context 每次进程启动重新渲染。
- **R99.** `[未实现]` 上游 R67 "Baseline System Context 持久化保留 provider-cache 前缀的精确拼接文本" 在 CodePilot TS 中未实现；缺少 cache 前缀持久化。
- **R100.** `[约束]` 压缩完成时，CodePilot TS 必须清除当前 Context Epoch 并在下次 Provider 调用前重新渲染完整 System Context（对齐上游 R68）；当前由 `LayeredCompressor` 间接实现（压缩后 SystemContext 自动重新拼接）。
- **R101.** `[约束]` 模型/Provider 切换不重置当前 Context Epoch（对齐上游 R69）；CodePilot TS 通过 `packages/core/src/provider/service.ts` 的 `switchProvider()` 实现，不动 System Context。
- **R102.** `[未实现]` 上游 R53 "移动 Session 清除活动 Context Epoch" 在 CodePilot TS 中未实现；Session 移动概念未落地。
- **R103.** `[未实现]` 上游 R52 "Location 作用域服务在目标 Location 重新解析有效上下文" 在 CodePilot TS 中未实现。
- **R104.** `[约束]` Context Epoch 切换必须发生在 **Safe Provider-Turn Boundary**（上游 R10），即 Provider 调用前一刻；不允许在 Provider 调用过程中切换 Epoch。
- **R105.** `[约束]` Context Epoch 切换是原子的：要么完全切换到新基线，要么保留旧基线；不存在"半切换"中间状态。
- **R106.** `[未实现]` 上游 R40 "首次 Provider 轮次渲染最新完整 Baseline System Context 并初始化 Context Snapshot，不发出冗余 Mid-Conversation System Message" 在 CodePilot TS 中未实现；缺少首次轮次特殊路径。
- **R107.** `[未实现]` 上游 R41 "初始 System Context 准备先于首次持久化输入提升，因此不可用基线让输入保持 pending 且可重试" 在 CodePilot TS 中未实现；当前首次输入直接进入 AgentLoop，无 pending 队列。
- **R108.** `[约束]` Context Epoch 不变性约束的违反应作为 `ContextError` 抛出，由 `Effect.catchAll` 转为日志与降级，不中断主流程。

### §3.3 Provider Turn 执行（R109-R121）

- **R109.** `[部分实现]` CodePilot TS 通过 `packages/core/src/agent/loop.ts:313` 的 `AgentLoopService.run()` 实现 Provider Turn 概念；每个 `run()` 调用对应一次或多次 Provider 请求。
- **R110.** `[约束]` Provider Turn 在开始时采样所选 agent 与模型（对齐上游 R58）；变更在该 Turn 之后生效，不重启当前 Turn。
- **R111.** `[约束]` Provider Turn 的请求体由 `Model Request Options`（Provider 语义）+ `Generation Controls`（采样参数）+ 兼容性 wire 字段三部分组成（对齐上游 R71/R72）；CodePilot TS 通过 `packages/core/src/provider/types.ts` 类型化。
- **R112.** `[约束]` Provider Turn 失败时，已纳入的 **Mid-Conversation System Message** 保持持久化并在重试时按原样重放（对齐上游 R62）。
- **R113.** `[约束]` Native Continuation Metadata（如 reasoning signature）仅在精确匹配原 Provider/模型时投影（对齐上游 R70）；CodePilot TS 当前未实现该机制，全部按普通 assistant 文本处理。
- **R114.** `[未实现]` 上游 R34 "在 Safe Provider-Turn Boundary 处，新提升的用户输入或已结算的工具结果先于任何合并的 Mid-Conversation System Message" 在 CodePilot TS 中未严格排序；当前按 AgentLoop 内部固定顺序处理。
- **R115.** `[约束]` Provider Turn 的响应通过 `Stream.Stream<AgentEvent>` 流式返回（见 `packages/core/src/agent/loop.ts:313`）；不允许缓冲完整响应再返回。
- **R116.** `[约束]` Provider Turn 期间抛出的错误必须由 `Effect.catchAllCause` 结构化降级（见 T3.2 修复：5 处 P1 + 1 处 T3.3 全部改为 `Effect.logError`）；禁止 `catchAllCause(() => Effect.void)` 静默吞噬。
- **R117.** `[约束]` Provider Turn 的工具调用结果通过 `Model Tool Output`（上游 R15）有界投影回模型；CodePilot TS 通过 `packages/core/src/tool/executor.ts` 的 `ToolExecutorService.execute()` 强制大小上限。
- **R118.** `[未实现]` 上游 R16 "Managed Tool Output File 临时文件保留过大输出" 在 CodePilot TS 中未实现；当前超大工具输出直接截断。
- **R119.** `[约束]` Provider Turn 的本地工具授权与 pending 权限请求保留发起调用的 Provider Turn 的有效 agent（对齐上游 R60）；后续 agent 切换不改变该调用的策略。
- **R120.** `[约束]` Provider Turn 不在 Epoch 切换中重启；上游 R58 "在该 boundary 之后纳入的变更应用于下一个 Provider Turn" 在 CodePilot TS 中通过 `Effect.fork` 隔离实现。
- **R121.** `[约束]` Provider Turn 的请求与响应必须经过 `packages/core/src/security/` 安全检查（SSRF / 路径遍历 / 命令注入）；禁止绕过安全层直接调用 Provider。

### §3.4 Session Drain 协调（R122-R133）

- **R122.** `[部分实现]` CodePilot TS 通过 `packages/core/src/agent/loop.ts` 的 AgentLoop 主循环近似实现 Session Drain 概念；当前无独立 Session Drain 标识。
- **R123.** `[约束]` Session Drain 是进程局部协调，无持久化身份（对齐上游 R39）；崩溃恢复必须从 prompts、投影 history、provider 尝试与工具状态推导。
- **R124.** `[未实现]` 上游 R38 "队列 prompt 在当前 Session Drain 仍需要续行时不提升；Session 否则空闲时 runner 提升一条队列 prompt" 在 CodePilot TS 中未实现；当前 AgentLoop 串行处理输入，无队列。
- **R125.** `[未实现]` 上游 R37 "Steering prompts 在下一个 Safe Provider-Turn Boundary 提升时，当前 Session Drain 仍需要续行" 在 CodePilot TS 中未实现；缺少 steering 概念。
- **R126.** `[约束]` Session Drain 内的 Provider Turn 数量受 `agent.info.steps` 配额约束（对齐上游 R37 末段"任何新提升输入重置 provider-turn 配额"）；CodePilot TS 通过 `maxIterations` 与 `maxSessionTokens` 双重限制实现。
- **R127.** `[未实现]` 上游 R37 "在同一 boundary 提升的多条 prompt 只重置配额一次" 在 CodePilot TS 中未实现；当前无多 prompt 同 boundary 提升路径。
- **R128.** `[约束]` Session Drain 不向空闲 Session 推送上下文变更（对齐上游 R61）；上下文变更在下一个自然调度的 Safe Provider-Turn Boundary 惰性加载。
- **R129.** `[未实现]` 上游 R39 "持久化恢复不发明外层执行身份" 在 CodePilot TS 中未严格验证；当前崩溃恢复路径未实现。
- **R130.** `[约束]` Session Drain 内的 AgentEvent 通过 `packages/core/src/agent/event-bus.ts` 的 `AgentEventBus` 发布（T3.3 引入）；使用 `Queue.dropping` 背压策略，容量默认 256。
- **R131.** `[约束]` Session Drain 的取消信号通过 `Stream.takeUntilEffect` 优雅关闭事件流（T3.3 引入）；谓词在元素处理前求值（inclusive 语义）。
- **R132.** `[约束]` Session Drain 内的 `sessionStore.append` 失败由 `Effect.catchAllCause` + `Effect.logError` 结构化降级（T3.2 修复），不中断主流程。
- **R133.** `[约束]` Session Drain 结束时必须 emit `turn_end` 事件（见 `packages/core/src/agent/loop.ts` 测试覆盖）；任何中途异常都不应阻止 `turn_end` 发出。

### §3.5 Mid-Conversation System Message 持久化（R134-R144）

- **R134.** `[未实现]` 上游 R29 "Mid-Conversation System Message 持久化发送给模型的精确组合渲染文本" 在 CodePilot TS 中未实现；当前 System Context 变更不产生独立消息。
- **R135.** `[未实现]` 上游 R30 "当前 Context Snapshot 与对应的持久化 Mid-Conversation System Message 原子推进" 在 CodePilot TS 中未实现。
- **R136.** `[未实现]` 上游 R32 "在一个 safe boundary 处纳入的多个 Context Sources 变更合并为一条 Mid-Conversation System Message" 在 CodePilot TS 中未实现。
- **R137.** `[未实现]` 上游 R33 "上下文变更在 Safe Provider-Turn Boundary 处惰性采样与纳入，绝不异步推送" 在 CodePilot TS 中未实现；当前由 `refreshSystemContext()` 显式触发。
- **R138.** `[约束]` 一旦实现，Mid-Conversation System Message 必须作为持久化 Session-message 历史存储（对齐上游 R63），通过 `packages/core/src/db/schema.ts` 的 `sessionMessage` 表持久化。
- **R139.** `[约束]` Mid-Conversation System Message 在面向用户的常规 transcript 表面应被隐藏（对齐上游 R63 末段）；CodePilot TS 通过 `packages/core/src/session/manager.ts` 的 `sanitizeArguments()` 脱敏机制部分覆盖。
- **R140.** `[约束]` 已纳入的 Mid-Conversation System Message 即使下一次 Provider 尝试失败也保持持久化，并在重试时按原样重放（对齐上游 R62）。
- **R141.** `[未实现]` 上游 R28 "变更的 Context Source 可以产生一条 Mid-Conversation System Message 含其新有效状态" 在 CodePilot TS 中未实现。
- **R142.** `[未实现]` 上游 R31 "Context Snapshot 为每个稳定 Context Source key 存储一个 codec 编码的 JSON 值，对于可移除的动态源还存储预渲染 removal 消息" 在 CodePilot TS 中未实现。
- **R143.** `[约束]` Mid-Conversation System Message 的 `_tag` 必须为 `system`（与 `packages/core/src/db/schema.ts` 的 `sessionMessage.role` 字段一致），便于 transcript 过滤。
- **R144.** `[约束]` Mid-Conversation System Message 的实现必须复用 `packages/core/src/agent/session.ts` 的 `SessionStore.append()` 持久化路径，禁止旁路写入。

### §3.6 Prompt Promotion 顺序（R145-R155）

- **R145.** `[未实现]` 上游 R12 "Prompt Promotion 原子消费 pending inbox 条目并追加其 user 消息到 Session History" 在 CodePilot TS 中未实现；当前用户输入直接进入 AgentLoop，无 inbox。
- **R146.** `[未实现]` 上游 R11 "Admitted Prompt 是可重放的 pending 输入，而非已模型可见的 Session History" 在 CodePilot TS 中未实现。
- **R147.** `[约束]` 一旦实现，Prompt Promotion 必须原子（对齐上游 R36）；要么完全消费 inbox 条目并追加 user 消息，要么完全不动。
- **R148.** `[约束]` Prompt Promotion 必须在 Safe Provider-Turn Boundary 处发生（对齐上游 R10 / R33）。
- **R149.** `[未实现]` 上游 R37 "Steering prompts 在下一个 Safe Provider-Turn Boundary 提升时，当前 Session Drain 仍需要续行；任何新提升的用户输入重置所选 agent 的 provider-turn 配额" 在 CodePilot TS 中未实现。
- **R150.** `[未实现]` 上游 R37 末段 "在同一 boundary 提升的多条 prompt 只重置配额一次" 在 CodePilot TS 中未实现。
- **R151.** `[未实现]` 上游 R38 "队列 prompt 在当前 Session Drain 仍需要续行时不提升" 在 CodePilot TS 中未实现。
- **R152.** `[约束]` Prompt Promotion 的顺序必须按 inbox 入队顺序（FIFO），与上游 R44 `SystemContext.combine` 保留调用者顺序的语义一致。
- **R153.** `[约束]` Prompt Promotion 必须通过 `packages/core/src/agent/session.ts` 的 `SessionStore.append()` 持久化；未持久化的 promotion 视为未发生。
- **R154.** `[约束]` Prompt Promotion 失败时（如 `sessionStore.append` 抛错）必须由 `Effect.catchAllCause` + `Effect.logError` 降级（T3.2 修复 loop.ts:441 用户输入落库失败路径），不中断 AgentLoop。
- **R155.** `[约束]` 一旦实现，Admitted Prompt 必须有独立的 schema 字段（建议在 `session_message` 表新增 `is_admitted` 列或在 `session_input` 表存储 pending 状态）；不允许复用普通 user 消息字段混淆语义。

### §3.7 Managed Tool Output File 投影（R156-R166）

- **R156.** `[未实现]` 上游 R16 "Managed Tool Output File 临时文件保留过大输出" 在 CodePilot TS 中未实现；当前超大工具输出直接截断。
- **R157.** `[部分实现]` 上游 R15 "Model Tool Output 有界投影" 在 CodePilot TS 中通过 `packages/core/src/context/strategies.ts:45,459` 的 `isToolOutput()` 工具函数部分覆盖；仅检测，无投影机制。
- **R158.** `[约束]` Tool Registry 强制最终大小上限（对齐上游 R15）；CodePilot TS 通过 `packages/core/src/tool/executor.ts` 的 `ToolExecutorService.execute()` 在结果序列化阶段强制截断。
- **R159.** `[约束]` 工具可以语义性地塑造其输出投影（对齐上游 R15）；CodePilot TS 通过 `ToolOutput` 类型允许工具自定义 `summary` 字段。
- **R160.** `[未实现]` Managed Tool Output File 必须存储在 OpenCode 共享 tool-output 目录（对齐上游 R16）；CodePilot TS 当前无该目录约定。
- **R161.** `[约束]` Model Tool Output 必须可重放给模型（对齐上游 R15）；CodePilot TS 通过 `packages/core/src/db/schema.ts` 的 `sessionMessage` 表 `content` 字段 JSON 持久化。
- **R162.** `[约束]` Managed Tool Output File 的生命周期与所属 Session 绑定；Session 删除时必须级联清理（与 `packages/core/src/db/schema.ts` 外键约束一致）。
- **R163.** `[约束]` Model Tool Output 的截断阈值由 `ToolRegistry` 配置（建议默认 32KB 文本 / 1MB 二进制）；不允许工具自行决定截断点。
- **R164.** `[约束]` Managed Tool Output File 的引用必须通过模型可见文本（如 `See /tmp/tool-output/xxx.txt for full output`）告知模型；不允许透明引用。
- **R165.** `[约束]` Managed Tool Output File 必须有内容校验（防止敏感信息泄露）；写入前调用 `packages/core/src/security/redact.ts` 的 `redactSensitiveValues()`。
- **R166.** `[约束]` Managed Tool Output File 的清理时机：Session 归档 / 进程退出 / 配置的 TTL 过期三选一；当前 CodePilot TS 未实现，建议采用 Session 归档时清理（与 `packages/core/src/session/manager.ts` 的归档逻辑对齐）。

### §3.8 Effect-TS 范式约束（R167-R176）

- **R167.** `[约束]` 所有 Session V2 Service 必须使用 `Context.Tag("X")<Service, Interface>()` 模式声明（对齐 OpenCode 上游 Effect 范式）；CodePilot TS 通过 `packages/core/src/agent/session.ts:99` 的 `SessionStore` Service 实现示范。
- **R168.** `[约束]` 所有 Session V2 Live 实现必须通过 `Layer.effect` / `Layer.scoped` 装配；禁止使用 `Layer.succeed` 装配有副作用的 Service（T3.5 §87 logger-layer 修复范式）。
- **R169.** `[约束]` 所有 Session V2 错误必须使用 `Schema.TaggedError<Self>()("Tag", { ... })` 声明（T3.4 统一范式）；禁止 `Data.TaggedError` 或 `class extends Error`（Bun 1.3.14 兼容性）。
- **R170.** `[约束]` 所有 Session V2 Service 的依赖必须通过 `Layer.mergeAll` 装配（T3.5 / T4.1 范式）；禁止 `Layer.provide` 消费依赖（会破坏 Service 在环境中的可见性）。
- **R171.** `[约束]` 所有 Session V2 长生命周期资源（Queue / Stream / Fiber）必须通过 `Effect.scoped` + `Effect.addFinalizer` 管理（T3.3 `AgentEventBusLive` 范式）。
- **R172.** `[约束]` 所有 Session V2 异步协调必须通过 `Queue.dropping`（背压丢弃，不阻塞生产者）+ `Stream.takeUntilEffect`（优雅关闭）实现（T3.3 范式）。
- **R173.** `[约束]` 所有 Session V2 错误吞噬必须使用 `Effect.catchAllCause((cause) => Effect.logError(msg, cause))` 结构化降级（T3.2 修复范式）；禁止 `catchAllCause(() => Effect.void)`。
- **R174.** `[约束]` 所有 Session V2 Service 测试必须通过 `TestLive` Layer 提供 in-memory 实现（`packages/core/src/agent/session.ts` 的 `SessionStoreTestLive` 范式）；禁止测试中直接 mock Service 方法。
- **R175.** `[约束]` 所有 Session V2 Context.Tag 标识符必须全项目唯一（T3.1 修复 `SkillService` 重复 Tag 范式）；新增 Tag 前 Grep 验证唯一性。
- **R176.** `[约束]` 所有 Session V2 Effect API 调用必须显式声明错误通道类型（`Effect.Effect<Success, Error, Requirements>`）；禁止使用 `any` 或 `unknown` 错误通道。

### §3.9 SQLite 持久化（Drizzle ORM）（R177-R184）

- **R177.** `[已实现]` Session V2 持久化通过 `packages/core/src/agent/session.ts:157` 的 `SessionStoreLive` 实现 Drizzle SQLite 真实写入（T1.D.4 修复 P1-D04/K05）；不再使用 in-memory 占位。
- **R178.** `[已实现]` `SessionStoreInterface` 含 7 方法：`append` / `list` / `get` / `update` / `delete` / `archive` / `restore`（audit-v2 §K.2 已确认全实现）。
- **R179.** `[约束]` Session V2 持久化使用 `packages/core/src/db/schema.ts` 的 `session` + `sessionMessage` 两张表（对齐 ADR-027 §1 #1 修正声明）；禁止使用 `session_input` 或 `session_context_epoch` 表（CodePilot 实际 schema 无此二表，详见 T1.5 ADR 修正）。
- **R180.** `[约束]` Session V2 写入必须通过 Drizzle ORM `db.insert(schema.table).values(row).run()`（T1.1 实现范式）；禁止裸 SQL 字符串拼接。
- **R181.** `[约束]` Session V2 数据完整性校验通过 `packages/core/src/migration/tool.ts:1199-1368` 的 `verifySessionMessageIntegrity()` 3 维校验（字段非空率 + 顺序完整性 + 时间戳单调性，T1.4 实现）；Session V2 写入测试必须验证此 3 维。
- **R182.** `[约束]` Session V2 路径字段校验通过 `packages/core/src/migration/tool.ts` 的 `verifyPathBackslashResidue()` 扫描反斜杠残留（T1.7 实现）；CodePilot 路径必须使用 POSIX 风格。
- **R183.** `[约束]` Session V2 数据迁移通过 `packages/core/src/migration/tool.ts` 的 `migrateSessionTable()` 从 telemetry 反查回填 tokenUsage 5 字段（T1.7 #47 修复）；禁止全硬编码 0。
- **R184.** `[约束]` Session V2 测试 Layer `SessionStoreTestLive` 必须保留 in-memory 实现（`packages/core/src/agent/session.ts` 已实现）；测试中禁止依赖真实 SQLite 文件。

### §3.10 安全与权限（R185-R191）

- **R185.** `[约束]` Session V2 涉及的 Provider API Key 必须通过 `packages/core/src/config/schema.ts` 的 `SecretBranded` brand 包装（T2.5 #66 实现）；禁止使用裸 string。
- **R186.** `[约束]` Provider API Key 的运行时保护通过 `SafeSecret` 类的 `toString()` / `toJSON()` / `inspect()` 三拦截返回 `[REDACTED]`（T2.3 实现）；禁止明文泄露。
- **R187.** `[约束]` Session V2 涉及的 HTTP 出站请求必须通过 `packages/core/src/security/ssrf.ts` 的 `validateUrlAgainstSsrf()` + `resolveAndPin()` 两步校验（T2.1 实现）；禁止绕过 SSRF 校验直接 fetch。
- **R188.** `[约束]` Session V2 工具调用的本地授权与 pending 权限请求保留发起调用的 Provider Turn 的有效 agent（对齐上游 R60）；后续 agent 切换不改变该调用的策略。
- **R189.** `[约束]` Session V2 涉及的敏感字段（api_key / password / token）必须通过 `packages/core/src/session/manager.ts:77` 的 `sanitizeArguments()` 脱敏（T8.4 #79 修复）；禁止日志输出明文。
- **R190.** `[约束]` Session V2 涉及的命令行执行必须通过 `packages/core/src/security/ruleset.ts` + `evaluator.ts` + `filter.ts` 三层安全检查；禁止绕过安全层直接 spawn。
- **R191.** `[约束]` Session V2 的路径遍历防护通过 `packages/core/src/security/paths.ts` 实现；任何用户提供的路径必须经过 `resolveWorkspacePath()` 解析（T8.4 #79 实现）。

### §3.11 AgentLoop 集成（R192-R196）

- **R192.** `[已实现]` AgentLoop 通过 `packages/core/src/agent/loop.ts:469` 的 `yield* SessionStore` 注入 SessionStore 依赖；AgentLoop 不直接持有 store 实例。
- **R193.** `[已实现]` AgentLoop 通过 `packages/core/src/agent/loop.ts` 的 `Context.getOption(AgentEventBus)` + `Stream.tap` 发布事件（T3.3 实现）；AgentEventBus 缺失时向后兼容。
- **R194.** `[约束]` AgentLoop 的 `run()` 签名必须为 `Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore | AgentEventBus>`（见 `packages/core/src/agent/loop.ts:313`）；错误通道为 `never`（错误以 defect 形式抛出，由 catchAllCause 降级）。
- **R195.** `[约束]` AgentLoop 的 5 处 `sessionStore.append` 失败路径（loop.ts:181/208/253/367/441）+ 1 处 `AgentEventBus.publish` 失败路径（loop.ts:514）必须由 `Effect.catchAllCause` + `Effect.logError` 结构化降级（T3.2 修复）；Grep `catchAllCause\(.*Effect\.void` 必须无匹配。
- **R196.** `[约束]` AgentLoop 的工具调用结果落库 seq 必须使用 messages 数组下标（T1.6 #32 修复）；`tool_call.messageId` 必须关联到正确 `session_message`，禁止使用硬编码下标。

### §3.12 测试与验证（R197-R200）

- **R197.** `[约束]` Session V2 测试必须覆盖 7 核心概念：SystemContext（已覆盖）/ Context Epoch（部分覆盖）/ Provider Turn（已覆盖）/ Session Drain（部分覆盖）/ Mid-Conversation System Message（未覆盖）/ Prompt Promotion（未覆盖）/ Managed Tool Output File（未覆盖）；新增概念实现时必须同步新增测试。
- **R198.** `[约束]` Session V2 测试必须使用 `TestLive` Layer（in-memory）+ 真实 Layer（Drizzle SQLite）双路径验证；禁止仅用 in-memory 测试覆盖持久化逻辑。
- **R199.** `[约束]` Session V2 集成测试必须通过 `packages/core/src/testing/recorded-tests.ts` 的 VCR strict 模式（T8.3 #57 实现）回放真实 Provider 响应；禁止 mock Provider 行为。
- **R200.** `[约束]` Session V2 性能基准必须通过 `packages/core/src/benchmarks/startup.bench.ts` 的"AgentLayer 热启动装配"用例（T8.1 #38 实现）验证 Layer 装配开销 ≤ 100ms；任何 Session V2 Layer 改动后必须运行该基准。

---

## 附录 A：规则与上游对齐矩阵

| 章节 | 规则范围 | 来源 | CodePilot TS 状态 |
|------|---------|------|------------------|
| §1 Language | R1-R24 | OpenCode 上游 CONTEXT.md（术语定义原文） | 概念基础，对齐 |
| §2 Relationships | R25-R80 | OpenCode 上游 CONTEXT.md（关系陈述原文） | 目标不变量 |
| §3.1 System Context Registry | R81-R95 | CodePilot TS 本地化 | 4 已实现 + 5 部分/未实现 + 6 约束 |
| §3.2 Context Epoch | R96-R108 | CodePilot TS 本地化 | 1 部分 + 7 未实现 + 5 约束 |
| §3.3 Provider Turn | R109-R121 | CodePilot TS 本地化 | 1 部分 + 2 未实现 + 9 约束 |
| §3.4 Session Drain | R122-R133 | CodePilot TS 本地化 | 1 部分 + 4 未实现 + 8 约束 |
| §3.5 Mid-Conversation System Message | R134-R144 | CodePilot TS 本地化 | 8 未实现 + 5 约束 |
| §3.6 Prompt Promotion | R145-R155 | CodePilot TS 本地化 | 7 未实现 + 6 约束 |
| §3.7 Managed Tool Output File | R156-R166 | CodePilot TS 本地化 | 1 部分 + 2 未实现 + 9 约束 |
| §3.8 Effect-TS 范式 | R167-R176 | CodePilot TS 本地化 | 10 约束 |
| §3.9 SQLite 持久化 | R177-R184 | CodePilot TS 本地化 | 2 已实现 + 6 约束 |
| §3.10 安全与权限 | R185-R191 | CodePilot TS 本地化 | 7 约束 |
| §3.11 AgentLoop 集成 | R192-R196 | CodePilot TS 本地化 | 2 已实现 + 3 约束 |
| §3.12 测试与验证 | R197-R200 | CodePilot TS 本地化 | 4 约束 |
| **合计** | **R1-R200** | — | **200 条规则** |

## 附录 B：术语交叉引用

| 术语 | 定义规则 | 关键关系规则 | CodePilot TS 实现规则 |
|------|---------|------------|---------------------|
| System Context | R1 | R25, R27, R44, R45 | R81-R95 |
| Session History | R2 | R26, R35, R36 | R145-R155 |
| Context Source | R3 | R27, R28, R43-R45, R50 | R81-R95 |
| System Context Registry | R4 | R27, R56 | R81-R95 |
| Mid-Conversation System Message | R5 | R28-R34, R42, R62, R63 | R134-R144 |
| Context Epoch | R6 | R42, R53, R65-R69 | R96-R108 |
| Baseline System Context | R7 | R40, R65-R68 | R96-R108 |
| Context Snapshot | R8 | R30, R31, R40 | R96-R108 |
| Unavailable Context | R9 | R49, R50 | R96-R108 |
| Safe Provider-Turn Boundary | R10 | R33, R34, R43, R61 | R109-R121 |
| Admitted Prompt | R11 | R35, R36 | R145-R155 |
| Prompt Promotion | R12 | R36-R38 | R145-R155 |
| Provider Turn | R13 | R40, R58, R62 | R109-R121 |
| Session Drain | R14 | R37-R39, R61 | R122-R133 |
| Model Tool Output | R15 | R117, R158-R161 | R156-R166 |
| Managed Tool Output File | R16 | R118, R160, R162 | R156-R166 |
| Model Request Options | R17 | R71, R72 | R109-R121 |
| Generation Controls | R18 | R72 | R109-R121 |
| Native Continuation Metadata | R19 | R70 | R109-R121 |
| PTY Environment | R20 | R73 | （CodePilot TS 暂未涉及） |
| OpenCode Client | R21 | R74, R75 | （CodePilot TS 暂未涉及） |
| SDK Contract IR | R22 | R80 | （CodePilot TS 暂未涉及） |
| Embedded OpenCode | R23 | R74, R76, R77 | （CodePilot TS 暂未涉及） |
| Page | R24 | — | （CodePilot TS 暂未涉及） |

---

## 附录 C：变更维护约定

1. **修改触发**: 任何对 `packages/core/src/agent/session.ts` / `packages/core/src/agent/loop.ts` / `packages/core/src/agent/event-bus.ts` / `packages/core/src/context/` / `packages/core/src/db/schema.ts` 中 Session V2 相关代码的修改，必须同步复核本文档对应规则。
2. **状态更新**: 每条规则的 `[已实现]` / `[部分实现]` / `[未实现]` / `[约束]` 标签必须随实现进度更新；不允许标签与代码事实脱节。
3. **新增规则**: 新增规则追加到对应 §3 小节末尾，不破坏 R1-R200 编号连续性；如需扩展超过 200 条，应新增 §4 章节并重新编号（R201-RN）。
4. **上游同步**: OpenCode 上游 CONTEXT.md 更新时，§1 / §2 必须同步；§3 各小节的"对齐上游 R{N}"引用必须保持有效。
5. **审计追溯**: 本文档每次修改必须在 git commit message 中引用 audit-v2 #29 / DP-09 / ARCH-004 之一，确保审计链可追溯。
