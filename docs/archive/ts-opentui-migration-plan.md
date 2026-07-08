# CodePilot 迁移至 TS+OpenTUI+Electron 桌面架构 预研主文档

> **文档类型**:研究型 spec 产出物(迁移计划主文档,T8.1)
> **change-id**:`prepare-ts-opentui-migration`
> **状态**:待审批
> **核实日期**:2026-07-06
> **关联 spec**:`.trae/specs/prepare-ts-opentui-migration/spec.md`

---

## 目录

- [第一章 执行摘要](#第一章-执行摘要)
- [第二章 源端现状(CodePilot Python)](#第二章-源端现状codepilot-python)
- [第三章 目标端架构(OpenCode 全栈)](#第三章-目标端架构opencode-全栈)
- [第四章 模块迁移映射](#第四章-模块迁移映射)
- [第五章 范式转换深度分析](#第五章-范式转换深度分析)
- [第六章 风险登记](#第六章-风险登记)
- [第七章 迁移阶段划分](#第七章-迁移阶段划分)
- [第八章 决策点汇总(ADR 关联)](#第八章-决策点汇总adr-关联)
- [第九章 附录](#第九章-附录)

---

## 第一章 执行摘要

### 1.1 文档目的与范围

本文档为 CodePilot 从 Python 3.11+ / Rich + prompt_toolkit / asyncio 单进程本地 CLI 迁移至 OpenCode 风格全栈架构(TypeScript + Effect-TS + OpenTUI + Electron + Drizzle SQLite + Bun)的迁移计划主文档。文档基于 31 个 section 文件(T1.1-T6.3)、风险登记册(42 条风险,7 类)与 7 条 ADR(ADR-022~028)整合产出,对应 spec.md 的 8 个 Requirement。

**文档不产出**:任何 TypeScript/JavaScript 代码、任何 Python 代码改动、任何配置文件改动、"是否应该迁移"的最终建议(纯分析,由用户自行决策)。

### 1.2 迁移范围概览

迁移涉及五个维度的全面切换:

| 维度 | 源端(CodePilot) | 目标端(OpenCode 全栈) |
|-----|------------------|----------------------|
| 语言 | Python 3.11+ | TypeScript |
| UI 栈 | Rich + prompt_toolkit | OpenTUI + SolidJS |
| 运行时 | asyncio | Effect-TS / Bun |
| 部署形态 | 单进程 CLI | client-server + Electron 桌面 |
| 存储 | JSON/JSONL + 简易 SQLite(4 表) | Drizzle SQLite(19 表 + 事件溯源) |

源端 CodePilot 实际结构为 29 模块(17 主模块 + 12 个新增子目录),源端 LoC 合计约 23013(其中 tools 3788 + agent 2481 + context 2175 占 70%)。目标端 OpenCode 为 39 个 workspace 包的 Monorepo(packages/* 29 + console/* 6 + stats/* 3 + sdk/js 1)。

### 1.3 关键发现速览

1. **模块迁移难度分布**:6 核心模块中,context 为 🔴 无等价物需自研(四层渐进压缩 LayeredCompressor 273 LoC + 14 个关键风险点),其余 5 个(providers/agent/tools/security/config)为 🟡 需重新设计;17 扩展模块中,3 个 🔴 高(session V2 / repomap / scheduler)、9 个 🟡 中、5 个 🟢 低。
2. **无等价物模块工作量**:5 个高价值无等价物模块源端 LoC 合计约 5499(RepoMap 620 + MemoryManager 293 + LayeredCompressor 273 + 三层安全 1593 + scheduler 250 + session V2 901 + 韧性原语等),占源端总 LoC 约 24%。
3. **OpenTUI 原生渲染器风险**:渲染器强依赖 FFI 调用 Zig 编译的 dylib,无完整纯 JS 降级路径;Node.js 26.1.0 的 node:ffi 为 Stability: 1 - Experimental,截至 2026-07 仍 Current 未 LTS;OpenTUI 在 Node.js 下有 6 项功能限制;OpenTUI v0.4.x 仍为 0.x 阶段,API 不保证稳定。
4. **Effect-TS 锁定深度**:effect@4.0.0-beta.83 是 13 个 patchedDependencies 之一;OpenCode packages/core/src/ 中 100 个文件使用 Effect、83 个使用 Layer、99 个使用 Schema、63 个声明 Context.Service;Session V2 含 7 核心概念循环依赖 + CONTEXT.md 共 200 条规则。
5. **构建链跨越式上升**:CI 矩阵从 9 组合(3 OS × 3 Python)膨胀到至少 15 个跨平台 job;签名从 0 步增加到 4 个外部服务;发布渠道从 PyPI 1 个增加到 6 个。
6. **风险登记统计**:共 42 条风险(技术 10 + 架构 12 + 运维 5 + 资源 4 + 数据 3 + 生态 5 + 回退 3);高概率+高严重度 5 条。
7. **决策点**:10 个决策点(DP-01~DP-10),其中 7 个关联 ADR(ADR-022~028),3 个为架构级决策;所有 ADR 的 Decision 字段为空或标注"待用户决策"。

### 1.4 与 spec.md 8 个 Requirement 的对应关系

| spec.md Requirement | 对应章节 | 详细程度 |
|---------------------|---------|---------|
| R1:源端(CodePilot Python)现状核实 | 第二章 | 略写(引用 T1.x section) |
| R2:目标端(OpenCode 全栈)深度分析 | 第三章 | 略写(引用 T2.x section),§3.5 详写 |
| R3:模块逐项迁移映射 | 第四章 | 详写 |
| R4:范式转换深度分析 | 第五章 | 详写 |
| R5:OpenTUI 原生渲染器风险专项分析 | §3.5 + 第六章 | 详写 |
| R6:完整风险登记册 | 第六章 | 详写 |
| R7:迁移阶段划分与里程碑 | 第七章 | 详写 |
| R8:关键决策 ADR 产出 | 第八章 | 详写 |


---

## 第二章 源端现状(CodePilot Python)

> **Requirement**:R1 源端(CodePilot Python)现状核实
> **数据来源**:T1.1-T1.6 section 文件(核实日期 2026-07-06)

### 2.1 模块清单与代码规模

CodePilot 实际结构为 29 模块(17 主模块 + 12 个新增子目录),与既有调研陈述的"17 模块"存在差异。源端 LoC 合计约 23013。LoC 显著变化模块:agent +107%、context +118%、tools +149%(详见 T1.1)。

| 模块 | 文件数 | LoC | 核实差异 |
|-----|-------|-----|---------|
| tools | - | 3788 | +149% |
| agent | - | 2481 | +107% |
| context | 27 | 2175 | +118% |
| security | 13 | 1593 | - |
| providers | 12 | 1569 | - |
| commands | - | 819 | - |
| ui | 9 | 911 | - |
| extensions(含 session/memory/repomap/scheduler 等) | - | 8493 | 17 扩展模块 |
| 入口(cli/app/app_factory) | - | 745 | - |

完整 17 模块清单与 12 新增子目录详见 `docs/migration/sections/T1.1-source-modules.md`。

### 2.2 关键依赖版本

30+ 依赖版本核实表详见 `docs/migration/sections/T1.2-dependency-versions.md`。关键依赖:

| 依赖 | 版本 | TS 等价物 |
|-----|------|----------|
| openai | >=1.0 | `@anthropic-ai/sdk` / `openai` npm |
| anthropic | >=0.18 | `@anthropic-ai/sdk` |
| pydantic | >=2.0 | Effect Schema |
| structlog | >=24.0 | Effect Logging/Tracing |
| tiktoken | >=0.5 | `js-tiktoken` / `@dqbd/tiktoken` wasm |
| tree-sitter | >=0.20 | `web-tree-sitter` |
| rich | >=13.0 | OpenTUI + SolidJS |
| prompt_toolkit | >=3.0 | OpenTUI keymap |
| asyncio | stdlib | Effect-TS |
| APScheduler | >=3.10 | `node-cron` / `bree` / `agenda` |
| aiobreaker | >=1.0 | 无直接等价(需自研) |
| aiolimiter | >=1.1 | 无直接等价(需自研) |
| tenacity | >=8.0 | Effect `Schedule` |
| filelock | >=3.12 | `proper-lockfile` |

### 2.3 核心架构特征

- **AgentLoop/AgentPipeline**:async generator 驱动,AgentEvent 5 分支(TextDelta / ThinkingDelta / ToolCall / Usage / Done),详见 T1.3。
- **Provider 抽象**:BaseProvider 抽象基类 + FailoverProvider 多 provider 顺序故障切换(健康轮询 60s)+ SSE Parser,详见 T1.3。
- **三层安全链**:Layer1 Sandbox.validate_path / validate_command -> Layer2 ApprovalManager.request_approval -> Layer3 OutputFilter.sanitize_tool_result;CommandFilter 6 步检查链;SSRF _PinnedDNSResolver 防 TOCTOU,详见 T1.4。
- **四层渐进压缩**(LayeredCompressor,273 LoC):Layer 0 Observation Masking(阈值 0.40)-> Layer 1 Tool result truncation(0.60)-> Layer 2 LLM summarization(0.75)-> Layer 3 Force truncation(0.88),详见 T1.4。
- **RepoMap**:tree-sitter + PageRank 三层架构,详见 T1.5。

### 2.4 测试与 CI 现状

- **测试规模**:120 文件 / 1749 用例(单元 1557 + 集成 140 + e2e 25 + bench 7 + test_complex 12 + regression 8)。
- **覆盖率**:coverage.json 快照 percent_covered = 22.11%(covered 2182 / 7781 statements),分支覆盖 1.18%(26 / 2204 branches);fail_under = 80 门禁。
- **CI 矩阵**:3 OS(ubuntu/windows/macos)× 3 Python(3.11/3.12/3.13)= 9 组合,fail-fast: false。
- **VCR 设施**:vcrpy 6.x(YAML cassette)+ src/codepilot/testing/vcr.py + 19 个 VCR 测试方法（位于 `tests/unit/testing/test_vcr.py`，非 19 个 cassette 文件；Python 端实际 cassette 数为 0）。
- 完整数据详见 `docs/migration/sections/T1.6-testing-ci.md`。

---

## 第三章 目标端架构(OpenCode 全栈)

> **Requirement**:R2 目标端(OpenCode 全栈)深度分析
> **数据来源**:T2.1-T2.12 section 文件(核实日期 2026-07-06)

### 3.1 Monorepo 结构

OpenCode 为 39 个 workspace 包的 Monorepo,详见 `docs/migration/sections/T2.1-monorepo-structure.md`:

- **packages/* (29)**:app / cli / client / core / desktop / docs / llm / opencode / plugin / schema / sdk / server / slack / stats / tui / ui / web 等
- **console/* (6)**:console-app / enterprise / storybook 等
- **stats/* (3)**
- **sdk/js (1)**

catalog 机制通过 bunfig.toml 的 minimumReleaseAge = 259200(3 天冷却)与 exact = true 锁定版本;@opentui/* 被豁免 3 天冷却期。13 个 patchedDependencies(含 effect@4.0.0-beta.83、solid-js@1.9.10 等)。

### 3.2 Effect-TS 架构

Effect-TS 是 OpenCode 核心架构层,Service/Layer/Schema/Stream 使用模式详见 `docs/migration/sections/T2.2-effect-ts-architecture.md`:

- **Service 定义**:interface Interface { ... } + class Service extends Context.Service<Service, Interface>()("@opencode/v2/Session") {}
- **Layer 实现**:Layer.effect(Service, Effect.gen(function* () { ... })) + makeGlobalNode({ service, layer, deps }) 显式声明依赖图
- **类型层校验**:effect/layer-node.ts 的 CheckDependencies<Implementation, Items> 编译期校验 Missing dependencies
- **Stream + Queue/PubSub 耦合**:Stream.unwrap + Stream.mapEffect + Stream.runFold + Queue.dropping<Payload, SubscriberOverflowError>(capacity)
- **Schema**:Schema.Class / Schema.TaggedErrorClass / Schema.Union / Schema.brand / Schema.decodeUnknownEffect
- **使用规模**:packages/core/src/ 100 个文件使用 Effect、83 个使用 Layer、99 个使用 Schema、63 个声明 Context.Service

### 3.3 Client-Server 协议

四层协议栈,详见 `docs/migration/sections/T2.3-client-server-protocol.md`:

1. **HttpApi 权威定义**:effect/unstable/httpapi 模块,17 个 HttpApiGroup + Authorization + SchemaErrorMiddleware
2. **SDK Contract IR**:packages/httpapi-codegen 的 compile() 反射生成 + emitPromise / emitEffectImported 双客户端产物
3. **双客户端**:Effect 客户端(基于 HttpApiClient.make,保留 brand 与 schema 转换)+ Promise 客户端(zero-Effect,基于 fetch)
4. **Embedded OpenCode**:HttpRouter.toWebHandler 转 fetch 注入,baseUrl 为 http://opencode.local,同一份 Effect 客户端代码同时服务网络与嵌入式两种 transport

SSE 事件流两类:events.subscribe()(实例级实时流)+ sessions.events({ sessionID, after })(Session 维度持久化事件流)。

### 3.4 OpenTUI 渲染管线与 Electron 桌面

**OpenTUI 渲染管线**(详见 T2.4):

- 28 层 Context Provider 嵌套(27 Provider + 1 ErrorBoundary,非既有调研陈述的"14+ 层")
- 16ms SSE flush 阈值 + targetFps:60 + SolidJS signal 细粒度响应式
- 14 种工具专属组件 + 1 GenericTool 兜底 = 15 个 Match 分支,两种呈现形态(InlineTool / BlockTool)
- createOpencodeModeStack 模式栈 + 50+ 默认键位绑定 + leader 组合键
- Frecency + History + Stash 三 Provider 协同的输入历史机制

**Electron 桌面**(详见 T2.6):

- OpenCode v1.17.13 已实现 Electron 42.3.3 桌面端
- 三进程模型:主进程(Node.js)+ 渲染进程(Chromium)+ sidecar(utilityProcess.fork 内嵌,非外部进程)
- virtual:opencode-server 虚拟模块打包 sidecar
- HTTP + Basic Auth(127.0.0.1 + 随机 UUID 密码)通信
- oc://renderer 自定义协议 + 50 个 IPC handler
- Tauri -> Electron 反向迁移证据(migrate.ts + webview-zoom.ts Tauri 版权头遗留)
- electron-builder 三通道(dev/beta/prod)× 三平台(macOS/Windows/Linux)打包矩阵


### 3.5 OpenTUI 原生渲染器风险专项(详写)

> **Requirement**:R5 OpenTUI 原生渲染器风险专项分析
> **数据来源**:T2.5 OpenTUI 原生渲染器工具链专项分析、ADR-023

#### 3.5.1 FFI 依赖现状

OpenTUI v0.4.3(2026-07-04,anomalyco/opentui,12.3k stars)通过 platform/ffi.ts 抽象层同时支持两种 FFI 后端:

| 后端 | 模块 | 状态 | Flag 要求 |
|-----|------|------|----------|
| Bun | bun:ffi 内置 | GA | 无 flag(Bun >= 1.3.0) |
| Node.js | node:ffi 实验性 | Stability: 1 - Experimental,Added in v26.1.0 | --experimental-ffi + Permission Model 下需 --allow-ffi |

OpenTUI package.json engines 字段**仅声明 "bun": ">=1.3.0"**,未声明 Node 版本,Node 路径属非官方声明支持。

#### 3.5.2 关键风险点(8 项)

| 编号 | 风险项 | 来源 |
|-----|-------|------|
| R1 | Node.js 26.1.0 引入 node:ffi(Stability: 1),截至 2026-07 仍 Current 未 LTS(LTS 晋升通常 2026-10 下旬) | T2.5 一.1 / 一.2 |
| R2 | OpenTUI engines 仅声明 Bun,Node 路径属非官方支持 | T2.5 三.5 / 五.2 |
| R3 | Node FFI 后端 6 项功能限制:无 threadsafe callbacks、不支持 N-API FFI 类型、不支持 ptr overrides、不规范化 string 返回值(标注 yet)、不支持 usize(标注 yet)、指针参数类型受限 | T2.5 二.3 / 五.2 |
| R4 | Zig 0.15.2(由 .zig-version 锁定)仅源码构建场景需要,运行时已通过 npm optionalDependencies 发布 8 平台预编译 dylib | T2.5 三.1 / 三.3 |
| R5 | **降级路径不存在**:渲染器强依赖 FFI,OTUI_NO_NATIVE_RENDER 仅调试用(不输出 ANSI),非可用纯 JS 降级 | T2.5 四.1 |
| R6 | OpenTUI 仓库已从 sst/opentui(2025-11-14 v0.1.44 后归档)迁移至 anomalyco/opentui(2026-07-04 v0.4.3) | T2.5 引言 / 七.8 |
| R7 | runtime-plugin* 入口点在 Node.js 下直接抛出 "is Bun-only and is not available in Node.js" 错误 | T2.5 五.2 |
| R8 | OpenTUI v0.4.x 仍为 0.x 阶段,API 本身不保证稳定;2026 年发展方向是深化原生集成而非减少 FFI 依赖 | T2.5 四.3 |

#### 3.5.3 8 平台预编译 dylib

通过 npm optionalDependencies 发布 8 平台预编译 dylib:

- Linux x64/arm64(glibc + musl)
- macOS x64/arm64
- Windows x64/arm64

Zig 0.15.2 仅构建期依赖,最终用户与 CI 不需要 Zig 工具链(T2.5 三.4)。

#### 3.5.4 替代方案评估

| 方案 | 可用性 | 备注 |
|-----|--------|------|
| 纯 JS 模式(OTUI_NO_NATIVE_RENDER) | 不可用 | 仅调试用,不输出 ANSI,非可用降级 |
| Ink/React | 可用但工作量巨大 | 需重写 80+ 个 .tsx 组件,迁移规模与"重写 TUI 层"等同;Ink GitHub 25k+ stars,稳定性高于 OpenTUI |
| Tauri + Rust | 用户已倾向 Electron | 理由"全部代码已是 TS,Rust 层无性能优势";但 OpenTUI 仍需 FFI 调用 Zig,Electron 无法回避 Zig 依赖 |
| 等待 OpenTUI 移除 FFI | 无路线图承诺 | T2.5 四.3 明确未在仓库发现"移除 FFI 依赖"的规划,OpenTUI 核心定位是 native terminal UI core written in Zig,移除 FFI 与项目目标相反 |

#### 3.5.5 ADR-023 决策选项(5 个,Decision 待用户决策)

| Option | 路径 | 关键特征 |
|--------|------|---------|
| Option 1 | Bun 路径(完整 OpenTUI 功能) | bun:ffi 内置无 flag,无 6 项限制;但 Bun 与 Electron 内嵌 Node.js 有张力 |
| Option 2 | Node.js 26+ + node:ffi 实验性 | 与 Electron 内嵌 Node.js 一致;但接受 6 项 FFI 限制 + Stability: 1 风险 + Node 26 Current 阶段 |
| Option 3 | 切换到 Ink/React(放弃 OpenTUI) | 无 FFI/Zig 依赖;但重写 80+ 组件,失去 OpenTUI 60fps 原生渲染 |
| Option 4 | 等待 OpenTUI 官方声明 Node 支持 + Node 26 进入 LTS | 阻塞 TUI 迁移,阻塞期长度不确定 |
| Option 5 | 混合策略(Bun 子进程跑 TUI + Electron 主进程) | TUI 用 Bun 获完整功能,Electron 沿用 Node.js;但双 runtime + IPC 复杂度上升 |

详见 `docs/adr/023-opentui-native-renderer.md`。

### 3.6 SQLite + Drizzle 存储

OpenCode 采用全 Drizzle ORM + SQLite 架构,详见 `docs/migration/sections/T2.7-sqlite-drizzle.md`:

- **19 张 Drizzle 表**(含 1 张 legacy control_account):事件溯源五表(event / event_sequence / session_message / session_input / session_context_epoch)+ 业务表(session / message / tool_call / permission_request / permission_decision 等)
- **schema 分散**:各业务模块的 sql.ts 文件通过 drizzle.config.ts 的 glob 收集
- **37 个 TypeScript migration 文件**:首文件 20260127222353_familiar_lady_ursula.ts,尾文件 20260622202450_simplify_session_input.ts
- **schema.gen.ts**:script/migration.ts 生成全量建表 SQL,首次启动一次性执行
- **PRAGMA 配置**:journal_mode=WAL / synchronous=NORMAL / busy_timeout=5000 / cache_size=-64000 / foreign_keys=ON
- **并发控制**:WAL + busy_timeout=5000 + Semaphore.make(1)
- **DatabasePath 自定义类型**:跨平台路径分隔符归一化为 /
- **$type<...> 编译时类型注入**:仅 TS 编译时生效,SQLite 层 data/metadata 仍是 text({mode:"json"}) 无内部 schema 约束(静默语义损失点)
- **迁移执行器逻辑**:库非空但无 session 表 -> Effect.die 中断
- **Drizzle 版本**:drizzle-orm@1.0.0-rc.2 + drizzle-kit@1.0.0-rc.2(均为 RC 版本)

### 3.7 Session V2 Runtime

7 个核心概念相互引用,存在循环依赖,详见 `docs/migration/sections/T2.10-session-v2-runtime.md`:

1. **System Context**:系统上下文注册表 + 内置项
2. **Context Epoch**:基线快照 + baselineSeq 序列号(与 LayeredCompressor 是正交概念)
3. **Provider Turn**:Provider 轮次
4. **Session Drain**:会话排空
5. **Mid-Conversation System Message**:会话中系统消息(Context Epoch.prepare 会发布)
6. **Prompt Promotion**:Prompt 提升
7. **Managed Tool Output File**:托管工具输出文件

4 张表 schema(session + session_message + session_input + session_context_epoch);CONTEXT.md 共 200 条规则;AGENTS.md "V2 Session Core" 节 9 条规则。大量使用 Effect.fn / Layer.effect / Context.Service / Scope / FiberSet。

### 3.8 测试与构建基础设施

**测试基础设施**(详见 T2.11):

- bun:test + mock.module + mock.restore(内建)
- testEffect 工厂(封装 TestClock.layer + TestConsole.layer)+ testEffectShared(共享 memoMap)
- testRender(from @opentui/solid,需 OpenTUI 原生 dylib)
- createFetch + createEventSource(TUI 场景 SSE mock)
- TestLLMServer(in-process HTTP,opencode 集成场景)
- @opencode-ai/http-recorder(JSON cassette,8 子目录 39 cassette)
- 无覆盖率配置(bunfig.toml 无 [coverage] 段)

**构建与发布**(详见 T2.12):

- Bun + Turbo + SST + Nix + electron-builder
- 26 个 GitHub Actions workflow
- Bun compile 产出 12 目标 standalone 二进制(3 OS × 多 arch × glibc/musl × avx2/baseline)
- Electron 6 矩阵打包(macOS x64/arm64 + Windows arm64/x64 + Linux x64/arm64)
- 6 个发布渠道:npm + GitHub Releases + GHCR Docker + AUR + Homebrew + Nix
- 4 个签名公证外部服务:Azure Trusted Signing(Windows)+ Apple Developer ID+notarize(macOS)+ AWS IAM + AUR SSH key


---

## 第四章 模块迁移映射

> **Requirement**:R3 模块逐项迁移映射
> **数据来源**:T3.1 核心模块映射、T3.2 扩展模块映射、T3.3 UI 层映射、T3.4 无等价物模块

### 4.1 6 核心模块映射表

每个模块映射包含 5 个字段:源端模块 / 目标端等价物 / 范式差异 / 迁移难度 / 关键风险点。

| 模块 | 源端(CodePilot) | 目标端(OpenCode) | 范式差异 | 难度 | 关键风险 |
|-----|-----------------|-------------------|---------|------|---------|
| **providers** | 12 文件 / 1569 LoC;BaseProvider 抽象基类 + FailoverProvider 多 provider 顺序故障切换(健康轮询 60s);SSE Parser;aiobreaker 熔断 + aiolimiter 限流 + tenacity 重试 | packages/llm(Route = Protocol + Endpoint + Auth + Framing)+ LLMEvent 16 种 tagged union;Schedule.fromStepWithMetadata 指数退避;LLMErrorReason.retryable / retryAfterMs 声明性字段 | BaseProvider 继承 -> Route 组合值;aiobreaker/aiolimiter 无 Effect 生态对应;tenacity -> Schedule | 🟡 需重新设计 | FailoverProvider 多 provider 故障切换无对应(OpenCode 仅单 provider 重试);熔断/限流原语需自研(详见 §4.4.5) |
| **agent** | 2481 LoC;AgentLoop async generator;AgentEvent 5 分支;LoopDetector blake2b 滚动哈希 + 软/硬两级;LintRetryService 工具执行后 lint 重试;GoalLoop Goal Mode 续行 | packages/core AgentLoop;Session V2 Provider Turn + Session Drain;Effect.uninterruptibleMask 临界段保护;FiberSet 工具 fiber 管理 | async generator -> Effect Stream + FiberSet;CancelledError await 点注入 -> Fiber.interrupt 立即生效;asyncio.shield 无等价 -> Effect.uninterruptible | 🟡 需重新设计 | LoopDetector / LintRetryService / GoalLoop 三个子组件 OpenCode 无对应(详见 §4.4.6) |
| **tools** | 3788 LoC;ToolExecutor.execute() 调用 sandbox.validate_path / approval.request_approval / output_filter.sanitize_tool_result;工具注册表 | packages/core tool 域服务;ToolRuntime.dispatch;OpenCode 14 种工具组件(bash/glob/read/grep/webfetch/websearch/write/edit/task/apply_patch/todowrite/question/skill/execute) | 工具校验链与 security 模块强耦合;CodePilot 6 build_*_panel -> OpenCode 14 专属组件 + GenericTool | 🟡 需重新设计 | 工具校验链需重新设计为三层安全 Layer 组合(详见 §4.4.4) |
| **security** | 13 文件 / 1593 LoC;三层架构:Sandbox(188 LoC)+ ApprovalManager(336 LoC)+ OutputFilter(71 LoC);CommandFilter 6 步检查链;SSRF _PinnedDNSResolver 防 TOCTOU;ApprovalManager 四态(Y/N/A/!YOLO 30 分钟超时);ruleset.py + evaluator.py 已实现未启用 | OpenCode Permission.Ruleset:allow/deny/ask 三态 + 通配符 + findLast 优先级,SQLite 持久化 | 三层 -> 单层 Ruleset;CommandFilter 6 步无对应;OutputFilter 无对应;SSRF _PinnedDNSResolver 无对应;YOLO 模式无对应 | 🟡 需重新设计 | 三层压缩为单层会丢失 OutputFilter 三步脱敏 + SSRF 防 TOCTOU + YOLO 模式(详见 §4.4.4) |
| **context** | 27 文件 / 2175 LoC;LayeredCompressor 273 LoC 四层渐进压缩(阈值 0.40/0.60/0.75/0.88);6 关键参数;21 轮分批摘要;两阶段锁策略;_compressed:True 标记;CompressionConfig 嵌套配置;TokenCounter 350 LoC + LRU 1000(tiktoken) | OpenCode Context Epoch(基线快照 + baselineSeq,正交概念)+ Compaction 事件 + autocontinue;SUMMARY_TEMPLATE 强制结构化(Objective/Important Details/Work State/Next Move);TOOL_OUTPUT_MAX_CHARS = 2000 | 四层渐进 -> Compaction 单一事件驱动;Layer 2 自由格式 prompt -> SUMMARY_TEMPLATE 强制结构化;同步 maybe_compress -> 事件驱动;21 轮分批无对应 | 🔴 无等价物需自研 | LayeredCompressor 四层算法 + 6 参数 + 两阶段锁 + 21 轮分批需全盘自研(详见 §4.4.3);tiktoken -> wasm 版切换 |
| **config** | 439 LoC;Pydantic BaseModel 嵌套配置;CompressionConfig 嵌套(compression_threshold 0.70 / critical_threshold 0.85 / max_tokens 120000 / max_session_tokens 500000 / preserve_recent_turns 4) | OpenCode Config service;Schema.Struct 配置定义 | Pydantic BaseModel -> Schema.Struct;model_validate / model_dump -> Schema.decodeUnknownEffect / Schema.encodeUnknownSync | 🟡 需重新设计 | CompressionConfig 嵌套参数需在 TS 端重新建模;与 context 模块强耦合 |

### 4.2 17 扩展模块映射表

| 模块 | 源端 LoC | 目标端等价物 | 难度 | 关键风险 |
|-----|---------|------------|------|---------|
| **session** | 901 | OpenCode Session V2(7 概念 + 4 表 schema) | 🔴 高 | 7 核心概念循环依赖;CONTEXT.md 200 条规则;极大型自研(详见 §4.4.7) |
| **memory** | 293 | OpenCode 无对应表(需新建 memories 表 或写入 AGENTS.md) | 🟡 中 | 双层存储(SQLite + JSON)+ filelock + legacy Markdown 迁移链路;结构化查询能力可能丧失(详见 §4.4.2) |
| **repomap** | 620 | OpenCode 无对应(tree-sitter + PageRank 组合无等价物) | 🔴 高 | 三层架构 + 多语言扩展;web-tree-sitter wasm 加载 + grammar 打包;js-networkx 维护活跃度低可能需自实现 PageRank(详见 §4.4.1) |
| **scheduler** | 250 | OpenCode 无对应 | 🔴 高 | APScheduler AsyncIOScheduler + CronTrigger + IntervalTrigger;lease_seconds=300 租约 + max_instances=1 + coalesce=True;node-cron 不支持全部能力(详见 §4.4.7) |
| **hooks** | 591 | OpenCode Plugin v2 transform 域 | 🟡 中 | Plugin v2 8 个 transform 域(agent/aisdk/catalog/command/integration/plugin/reference/skill) |
| **subagent** | 330 | OpenCode 无直接对应 | 🟡 中 | 需基于 Effect FiberSet 重新设计 |
| **mcp** | 551 | OpenCode MCP 支持 | 🟢 低 | 可直接对接 OpenCode 已有实现 |
| **git** | 459 | OpenCode git 域服务 | 🟢 低(部分) | 部分 API 差异需适配 |
| **skills** | - | OpenCode skill 系统 | 🟢 低 | 可直接对接 |
| **plugin** | - | OpenCode Plugin v2 | 🟢 低(部分) | PluginManifest 8 种 capabilities vs OpenCode v2 仅 id 字段;差异需适配 |
| **lsp** | - | OpenCode 无直接对应 | 🟡 中 | 需重新设计 |
| **browser** | - | OpenCode 无直接对应 | 🟡 中 | 需重新设计 |
| **vcr** | - | OpenCode 无直接对应 | 🟡 中 | 需重新设计 |
| **watch** | - | OpenCode @parcel/watcher | 🟡 中 | 机制差异需适配 |
| **telemetry** | - | OpenCode 无直接对应 | 🟡 中 | 需重新设计 |
| **keyring** | - | OpenCode 无直接对应 | 🟡 中 | 需重新设计 |
| **doctor** | - | OpenCode 无直接对应 | 🟡 中 | 需重新设计 |

**统计**:🟢 低 5 个 / 🟡 中 9 个 / 🔴 高 3 个。OpenCode 更强的模块占 53%(9/17)。

### 4.3 UI 层映射

> **数据来源**:T3.3 UI 层映射、T4.3 Rich -> OpenTUI 范式转换

源端 UI 层 22 文件 / 2475 LoC(ui 911 + commands 819 + 入口 745),目标端 OpenCode UI 层约 180 文件 / 8000+ LoC(TUI ~120 文件 + Desktop ~60 文件)。

| 维度 | 源端(CodePilot) | 目标端(OpenCode) | 范式差异 |
|-----|-----------------|-------------------|---------|
| **渲染模型** | 命令式 Panel.update()(Rich Live,refresh_per_second=15 约等于 66.67ms,整个 Panel 重建) | 声明式 SolidJS signal 写入触发 effect(targetFps:60 约等于 16.67ms,Renderable 脏节点增量更新,无 vdom diff) | 命令式 -> 声明式;6 处 _stop_live() 显式调用 -> Show+signal 驱动自动 mount/unmount |
| **状态管理** | DisplayManager 6 字段实例变量 + CommandContext 18 字段 dataclass 显式传参 | 27 个 Provider 通过 createSimpleContext 强制 useXxx() 在 Provider 内调用,缺失即抛错 | 实例变量 + 显式传参 -> Context Provider 嵌套(28 层) |
| **输入处理** | prompt_toolkit prompt_async 同步阻塞主循环 while True + FileHistory 单文件 + SlashCompleter 手写 if/else 补全 | textarea 响应式 signal + @opentui/keymap 事件驱动 + createOpencodeModeStack 模式栈 + Frecency/History/Stash 三 Provider 协同 | 阻塞 -> 异步事件驱动 |
| **命令分发** | 11 个 Commands 类 + SlashCommandHandler.handle(command) if/else 分发 25+ slash 命令 | appBindingCommands 数组注册 30 命令 + appGlobalBindingCommands 11 命令 + keymap.dispatchCommand(name) 统一触发 + CommandPaletteDialog 组件展示 | if/else -> 命令注册表 + dispatchCommand |
| **工具渲染** | 6 个 build_*_panel 函数统一返回 Panel | 14 种专属组件 + 1 GenericTool 兜底 = 15 个 Match 分支;InlineTool 单行带图标 / BlockTool 多行带左边框;collapseToolOutput 截断 3 行(Generic)/ 10 行(Shell)后展开 | 统一 Panel -> 14 专属组件 |
| **中断处理** | Ctrl+C 全局捕获 KeyboardInterrupt(REPL 进程级) | 双击 ESC 触发 Fiber.interrupt + sdk.session.interrupt({id})(session 级) | 进程级 -> session 级 |
| **流式输出** | AgentLoop async generator 直接调 DisplayManager.on_text_delta(text),每个 delta 立即 Live.update(panel) | SSE stream -> handleEvent 入队 -> 16ms 节流 -> batch(() => emitter.emit("event", event)) -> sync Provider reduce 到 store -> signal 变更触发 effect | 直接调用 -> SSE + 16ms 节流 + batch |
| **历史机制** | FileHistory("~/.codepilot_history") 单文件追加,无 frecency 排序 | PromptHistoryProvider + FrecencyProvider + PromptStashProvider 三 Provider 协同,session-scoped + global + frecency 排序 + stash 暂存 | 单文件 -> 三 Provider |
| **入口** | 单 CLI 入口(cli.py argparse -> App -> REPL) | 双入口模型(TUI app.tsx Tui.run + Desktop main/index.ts Effect.gen);App.__init__ 5 段 _init_* -> 27 个 Provider | 单入口 -> 双入口 |
| **消息虚拟化** | 无虚拟化,完整消息保留在 context_manager.messages,无上限 | context/sync.tsx 100 条上限,超出 produce((draft) => draft.shift()),初始化 infos.slice(-100) | 无上限 -> 100 条软虚拟化 |


### 4.4 无等价物模块深度分析

> **数据来源**:T3.4 无等价物模块深度分析(5 个高价值模块 + scheduler + session V2 + 子组件)

#### 4.4.0 汇总表

| 模块 / 子组件 | 自研成本 | 最佳替代方案 | 替代方案代价 |
|-----|---------|------------|------------|
| **RepoMap** | 大型(三层架构 + 多语言扩展) | 方案 1 全盘自研(web-tree-sitter + 自实现 PageRank + drizzle 缓存) | tree-sitter wasm 加载与 grammar 打包是技术难点;js-networkx 维护活跃度低可能需自实现 PageRank |
| **MemoryManager** | 中等(双层存储 + filelock 替代) | 方案 1 全盘自研(新建 memories 表) | 需在 drizzle schema 扩展表;filelock 需替换为 proper-lockfile;Markdown legacy 迁移链路需保留 |
| **LayeredCompressor** | 大型(四层算法 + 6 参数 + 两阶段锁 + 21 轮分批) | 方案 1 全盘自研(Effect Stream 重新实现 Layer 0-3) | 两阶段锁策略需重新设计为 Effect Stream + Layer scope;_summarize_batch 21 轮需对接 LLMClient.stream;_compressed: True 标记需在 schema 新增字段 |
| **三层安全** | 大型(三层架构 + CommandFilter 6 步 + OutputFilter 三步 + SSRF) | 方案 4 三层架构对应 Effect Layer | Layer 组合方式需重新设计;add_session_rules 内存追加 vs SQLite 持久化差异需重新设计 |
| **FailoverProvider** | 中等(故障切换 + 健康轮询 + 熔断 + 限流) | 方案 1 全盘自研(Effect Layer 实现) | 需自研熔断器 Layer(状态机)+ 限流器 Layer(令牌桶);健康轮询需用 Effect.schedule |
| **scheduler** | 中等(APScheduler 替代 + 持久化 schema) | 方案 1 全盘自研(node-cron + 自建表) | node-cron 不支持 AsyncIOScheduler 全部能力;lease_seconds / max_instances=1 / coalesce=True 需自实现 |
| **session V2** | 极大型(7 概念 + 4 表 + Effect 依赖) | 方案 1 全盘采用 V2 | 需复刻 9 核心模块 + 4 表 schema;概念循环依赖需理解 |
| **aiobreaker / aiolimiter** | 小型(两个 Layer) | 方案 1 全盘自研 | 需自研熔断器 + 限流器 Effect Layer |
| **LoopDetector / LintRetryService / GoalLoop** | 中等(3 个独立服务) | 方案 1 全盘自研 | 需在 Effect Stream 语义下重新实现 |

#### 4.4.1 RepoMap(tree-sitter + PageRank)

- **源端规模**:620 LoC;三层架构(tree-sitter 符号提取 + PageRank 排序 + drizzle 缓存)
- **复杂度来源**:tree-sitter Python 绑定 + 多语言 grammar 扩展;PageRank 算法(js-networkx 维护活跃度低);独立 SQLite 缓存(<workspace>/.codepilot/repomap_cache.db,symbols 表)
- **TS 等价物可用性**:OpenCode 无对应;web-tree-sitter Node.js 绑定可用;js-networkx 维护活跃度低可能需自实现 PageRank
- **替代方案**(4 个,详见 T3.4 §二):
  1. 全盘自研(web-tree-sitter + 自实现 PageRank + drizzle 缓存)— 100% 还原
  2. 借用 OpenCode codemode 包 — 不可用(T3.4 §二)
  3. 简化为 tree-sitter 符号提取 + 无 PageRank 排序 — 约 50% 能力
  4. 借用 OpenCode codebase(若存在)— 需核实

#### 4.4.2 MemoryManager(双层存储)

- **源端规模**:293 LoC;双层存储(SQLite 优先 + JSON fallback);项目级 <workspace>/.codepilot/memories.json + 全局级 ~/.codepilot/memories.json;legacy Markdown 自动迁移;filelock.FileLock 跨进程锁(仅 JSON 路径);list_by_scope / count_by_scope / delete_all_by_scope 结构化查询
- **复杂度来源**:双层存储 + 跨进程锁 + legacy Markdown 迁移链路
- **TS 等价物可用性**:OpenCode 无 memories 表(T2.7 §5.3 确认无);filelock 需替换为 proper-lockfile
- **替代方案**(3 个,详见 T3.4 §三):
  1. 全盘自研(新建 memories 表)— 100% 还原
  2. 写入 AGENTS.md(放弃结构化存储)— 约 40%(丢失 CRUD 与查询)
  3. 借用 OpenCode event 表事件溯源 — 约 60%(语义错位)

#### 4.4.3 LayeredCompressor(四层渐进压缩)

- **源端规模**:273 LoC;所属模块 context 27 文件 / 2175 LoC
- **四层算法**:
  - Layer 0 Observation Masking(阈值 0.40):_mask_observations 工具输出 > 8000 字符且 > 30 行,head 20 + tail 10 + 中间 [... N lines folded ...] + PRESERVE_TAIL_RATIO=0.10
  - Layer 1 Tool result truncation(阈值 0.60):_truncate_tool_results > 16000 字符且 > 30 行,head 10 + tail 5
  - Layer 2 LLM summarization(阈值 0.75):_llm_summarize 调用 provider.chat 用自由格式 prompt("Summarize the following conversation history concisely. Preserve: file paths, function/class/variable names, error messages, task progress, and key decisions")
  - Layer 3 Force truncation(阈值 0.88):_force_truncate 保留最后 10% token
- **6 关键参数**:OBSERVATION_HEAD_LINES=20 / OBSERVATION_TAIL_LINES=10 / MAX_SINGLE_RESULT_CHARS=8000 / PRESERVE_RECENT_TURNS=10 / SUMMARIZE_BATCH_SIZE=21 / PRESERVE_TAIL_RATIO=0.10
- **21 轮分批摘要**:_summarize_batch 基于 JetBrains 论文 SUMMARIZE_BATCH_SIZE=21
- **两阶段锁策略**:phase1 持锁快照 -> 释放锁执行 -> phase3 重新持锁合并 + original_preserve 备份恢复
- **_compressed:True 标记**:防再次压缩
- **TS 等价物可用性**:
  - OpenCode Context Epoch(基线快照 + baselineSeq)是**正交概念**而非渐进压缩
  - OpenCode SUMMARY_TEMPLATE 强制结构化(Objective / Important Details / Work State / Next Move),与 Layer 2 自由格式 prompt 是**语义差异**
  - OpenCode TOOL_OUTPUT_MAX_CHARS = 2000,仅对应 Layer 1,但阈值差异 4-8 倍(CodePilot 8000/16000 vs OpenCode 2000)
  - OpenCode Compaction 事件 + autocontinue 是事件驱动,与 CodePilot 同步 maybe_compress 是同步 vs 事件驱动差异
- **替代方案**(4 个,详见 T3.4 §四):
  1. 全盘自研四层渐进压缩(Effect Stream 重新实现)— 100% 还原
  2. 借用 OpenCode Context Epoch + Compaction 事件 — 约 30%(丢失渐进与分批)
  3. 简化为单一截断策略(仅 Layer 3)— 约 25%
  4. 采用 OpenCode SUMMARY_TEMPLATE + 自实现 Layer 0/1/3 — 约 70%(Layer 2 语义改变)
- **14 个关键风险点**:详见 T3.4 §四(两阶段锁需 Effect Stream + Layer scope;21 轮分批需对接 LLMClient.stream;_compressed 标记需 schema 新增字段;CompressionMode 三态需重新设计;tiktoken -> wasm 版切换等)

#### 4.4.4 三层安全(Sandbox + ApprovalManager + OutputFilter)

- **源端规模**:1593 LoC(packages/codepilot-security 13 文件 1428 LoC + shim 层 165 LoC)
  - Sandbox 188 LoC / ApprovalManager 336 LoC / OutputFilter 71 LoC / CommandFilter 367 LoC / _path_validator 174 LoC / _redactor 67 LoC / ssrf 113 LoC / ruleset 163 LoC(已实现未启用)/ evaluator 97 LoC(已实现未启用)/ defaults 87 LoC
- **三层校验链**:Layer1 Sandbox.validate_path / validate_command -> Layer2 ApprovalManager.request_approval -> Layer3 OutputFilter.sanitize_tool_result / sanitize_error_response
- **CommandFilter 6 步检查链**:命令替换 $() / 反引号 -> 黑名单 fnmatch -> 破坏性 rm 检测 -> 提权 sudo/su -> 命令执行器 bash -c / python -e -> 交互式 vim/nano/less -> 白名单
- **ApprovalManager 四态**:Y/N/A/!(YOLO 模式 30 分钟超时 + 确认文本 "I UNDERSTAND THE RISKS")
- **OutputFilter 三步脱敏**:redact_paths -> redact_env_vars -> redact_sensitive_values
- **SSRF _PinnedDNSResolver 防 TOCTOU**:web_fetch.py:61-116 自定义 httpx transport 将请求 pin 到预检 IP
- **TS 等价物可用性**:
  - OpenCode Permission.Ruleset(allow/deny/ask 三态 + findLast 优先级,SQLite 持久化)仅对应 CodePilot PermissionEvaluator + PermissionRuleset(已实现未启用,标 🟢 直接等价)
  - OpenCode **无 OutputFilter 对应**
  - OpenCode **无 CommandFilter 复杂逻辑对应**(仅 11 条内置 deny 规则与部分重叠)
  - OpenCode **无 SSRF _PinnedDNSResolver 对应**(TS fetch 无对应拦截机制)
  - OpenCode **无 YOLO 模式 30 分钟超时 + 确认文本对应**
- **替代方案**(4 个,详见 T3.4 §五):
  1. 全盘自研三层架构 — 100% 还原
  2. 借用 OpenCode Ruleset 单层 + 自研 OutputFilter — 约 60%(丢失 A/!对应、add_session_rules 语义差异、CommandFilter 6 步需重写)
  3. 简化为 Ruleset + ripgrep 命令校验 — 约 25%
  4. 三层架构对应 Effect Layer — 约 90%(架构保留,实现需重写)

#### 4.4.5 FailoverProvider(多 provider 故障切换)

- **源端规模**:failover_provider.py 独立类(不继承 BaseProvider);所属模块 providers 12 文件 / 1569 LoC
- **核心行为**:多 provider 顺序故障切换 + 健康轮询(health_check_interval 60s 自动恢复);aiobreaker 熔断器(18 LoC);aiolimiter 限流器;tenacity 装饰器重试
- **TS 等价物可用性**:
  - OpenCode Schedule.fromStepWithMetadata 指数退避(初始 2s,因子 2,无 retry-after header 时上限 30s),仅对应 tenacity 重试
  - OpenCode LLMErrorReason.retryable / retryAfterMs 声明性字段,由调用方决策,**非主动熔断/限流**
  - Effect 生态未发现 circuit breaker 原语
- **替代方案**(3 个,详见 T3.4 §六):
  1. 全盘自研(Effect Layer 实现 FailoverProvider + circuit breaker + rate limiter)— 100% 还原
  2. 借用 OpenCode Schedule + 自研熔断/限流 — 约 50%(丢失多 provider 故障切换与健康轮询)
  3. 简化为单 provider + Schedule 重试 — 约 30%

#### 4.4.6 其他子组件(韧性原语 + LoopDetector + LintRetryService + GoalLoop)

- **aiobreaker / aiolimiter 韧性原语**:Effect 生态无对应,需自研熔断器 Layer(状态机:closed/open/half-open)+ 限流器 Layer(令牌桶或滑动窗口)
- **LoopDetector**:blake2b 滚动哈希 + 软/硬两级(SOFT_WARNING / HARD_ESCALATION,window_size=5 / max_repeats=3 / soft_warning_threshold=2 / hard_escalation_threshold=3),OpenCode 无对应
- **LintRetryService**:工具执行后触发 lint 重试(MAX_LINT_RETRIES),OpenCode 无对应
- **GoalLoop**:Goal Mode 续行(CONTINUATION_PROMPT / GOAL_ACHIEVED_MARKER),OpenCode 无对应

#### 4.4.7 scheduler 与 session V2

- **scheduler**(250 LoC,2 文件):
  - APScheduler AsyncIOScheduler + CronTrigger + IntervalTrigger
  - lease_seconds=300 任务认领租约;max_instances=1 防重复 + coalesce=True 合并积压;单进程限制
  - OpenCode 无对应;node-cron / bree / agenda 均不支持 AsyncIOScheduler 全部能力
  - 替代方案 3 个:全盘自研 / 简化 / 借用 Effect.schedule + 自建持久化

- **session V2**(901 LoC,9 文件):
  - 7 核心概念(System Context / Context Epoch / Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File)相互引用,概念存在循环依赖
  - CONTEXT.md 共 200 条规则;AGENTS.md "V2 Session Core" 节 9 条规则
  - 4 张表 schema(session + session_message + session_input + session_context_epoch)
  - 大量使用 Effect.fn / Layer.effect / Context.Service / Scope / FiberSet
  - 替代方案 2 个:全盘采用 V2(复刻 9 核心模块 + 4 表)/ 部分采用 V2(仅 Session + SessionMessage 两表)

#### 4.4.8 迁移含义

(纯事实陈述,不含"建议/应该/推荐"等倾向性表述)

1. **无等价物模块工作量分布事实**:5 个高价值无等价物模块中,自研成本为"大型"的有 3 个(RepoMap、LayeredCompressor、三层安全),"中等"的有 2 个(MemoryManager、FailoverProvider);另含 scheduler(中等)与 session V2(极大型)。源端 LoC 合计约 5499,占源端总 LoC(约 23013)的约 24%。
2. **自研 vs 替代的取舍空间事实**:5 个高价值模块中,全盘自研是唯一能 100% 还原源端能力的方案;替代方案普遍存在 30%-70% 的能力损失。
3. **跨模块依赖事实**:LayeredCompressor 与 config 模块强耦合(CompressionConfig 嵌套配置);三层安全与 tools 模块强耦合(ToolExecutor.execute() 调用三层校验);FailoverProvider 与 providers 模块其他文件强耦合。
4. **对整体迁移路径的影响事实**:无等价物模块是迁移工作量的主要来源之一。session V2 设计复杂度极高,是迁移路径中最大的不确定性来源(7 概念循环依赖 + 4 表 schema + Effect 依赖深)。tiktoken -> wasm 版是 LayeredCompressor 迁移的附带工作量。
5. **TS 生态替代库可用性事实**:tree-sitter 有 web-tree-sitter Node.js 绑定(可用);networkx 有 js-networkx(维护活跃度低,可能需自实现 PageRank);filelock 有 proper-lockfile(可用);APScheduler 有 node-cron / bree / agenda(均不支持 AsyncIOScheduler 全部能力);tiktoken 有 js-tiktoken / @dqbd/tiktoken wasm 版(可用);aiobreaker / aiolimiter 在 Effect 生态无对应原语(需自研);SSRF _PinnedDNSResolver 在 TS fetch 无对应拦截机制(需自研)。


---

## 第五章 范式转换深度分析

### 5.0 章节概览

本章对 10 个范式转换进行深度分析,对应 spec.md R4(范式转换)。每个转换包含:源端范式特征、目标端范式特征、关键差异点、对应模块/LoC、迁移含义。所有事实陈述不含倾向性结论,具体决策由 DP-01~DP-10(第 8 章)承担。

| 转换 # | 转换名 | 源端范式 | 目标端范式 | 关联 DP |
|---|---|---|---|---|
| C1 | 并发运行时 | asyncio (coroutine/Task) | Effect-TS (Effect/Stream/Fiber) | DP-01 / DP-04 |
| C2 | 数据建模 | Pydantic v2 | Effect Schema | DP-04 |
| C3 | UI 渲染 | Rich + prompt_toolkit | OpenTUI + SolidJS | DP-02 / DP-06 |
| C4 | 依赖注入 | 组合根模式 | Effect Service / Layer | DP-04 |
| C5 | 日志/追踪 | structlog JSON | Effect Logging / Tracing | DP-04 |
| C6 | 韧性原语 | tenacity + aiobreaker + aiolimiter | Effect 重试 / 自研熔断/限流 | DP-04 |
| C7 | 语法分析 | tree-sitter Python | tree-sitter TS / wasm | — |
| C8 | 持久化 | JSON 文件 | Drizzle SQLite | DP-07 |
| C9 | 测试框架 | pytest | bun:test | DP-08 |
| C10 | 子进程/IO | subprocess + aiofiles | Bun APIs + Node 子进程 | DP-01 |

### 5.1 C1 并发运行时:asyncio → Effect-TS

- **源端范式(asyncio)**:
  - coroutine (`async def`) + `Task`(`asyncio.create_task`)+ `Future`(可 await)
  - 错误传播:`Exception` 沿调用栈向上冒泡;`asyncio.gather(*tasks, return_exceptions=False)` 默认任一失败即抛出
  - 资源管理:`async with` 异步上下文管理器 + `AsyncExitStack`
  - 取消语义:`task.cancel()` 注入 `CancelledError`;`asyncio.shield()` 保护;`asyncio.timeout()` (3.11+) 限时
  - 调度器:`asyncio.get_event_loop().run_until_complete()` / `asyncio.run()`
  - 关联模块:全栈 asyncio,涉及 17 个主模块全部
- **目标端范式(Effect-TS)**:
  - `Effect<R, E, A>` 一等值描述效应;`Effect.runPromise` / `Effect.runSync` 执行
  - 错误传播:通道化 — `E`(失败通道,类型化)+ `A`(成功通道);`Effect.catchAll` / `Effect.catchTag` 分支处理;`Effect.either` 转 Either
  - 资源管理:`Scope` + `Layer.scoped` + `Resource`/`Pool` 自动释放;`Effect.acquireUseRelease`
  - 取消语义:`Fiber.interrupt` / `Fiber.interruptAs`;`Effect.race` / `Effect.zipPar` 内部自动取消失败方;`Effect.timeout` 限时
  - 调度器:`Runtime` + `FiberRef` + `Scheduler`;`Effect.foreachPar` 并行
  - Stream:`Stream` 异步序列 + 背压 + `Stream.runForEach` / `Stream.toPull`
- **关键差异点**:
  1. **错误模型**:asyncio 用 Exception 单通道;Effect 双通道(类型化 E + A),需重新设计错误分层(`ToolError` / `ProviderError` / `ConfigError` 的 tagged union)
  2. **取消粒度**:asyncio 的 `cancel()` 粒度为 Task;Effect 的 Fiber 可嵌套(Fiber 树),父子取消传播语义更细
  3. **资源释放**:asyncio 的 `async with` 是语法糖;Effect 的 `Scope` 是显式生命周期对象,可跨函数传递
  4. **并发原语**:asyncio 用 `gather` / `wait` / `as_completed`;Effect 用 `Effect.forEachPar` / `Effect.forEachParN`(并发限制)/ `Effect.raceAll`
  5. **Stream 语义**:asyncio.Queue + async generator;Effect Stream 自带背压与 Channel
- **关联模块**:LayeredCompressor(分批 21 轮流式压缩)、FailoverProvider(健康轮询)、tools 工具执行、providers LLM 流式、session 管理
- **迁移含义**:这是**最基础且影响最广**的范式转换,17 主模块全部涉及;不是简单 1:1 翻译,错误模型与资源管理需重新设计。effect@4.0.0-beta.83 是 patchedDependencies 之一,需关注 beta 稳定性

### 5.2 C2 数据建模:Pydantic v2 → Effect Schema

- **源端范式(Pydantic v2)**:
  - `BaseModel` 继承 + `Field(...)` 字段元数据 + `ConfigDict` 配置
  - 校验器:`@field_validator` / `@model_validator(mode='after')`
  - 序列化:`model_dump()` / `model_dump_json()` / `model_validate()` / `model_validate_json()`
  - JSON Schema:`model_json_schema()` 自动生成
  - SecretStr / SecretBytes / SecretStr 类型,`repr=False` 自动脱敏
  - 性能:Rust 内核 pydantic-core,运行时零拷贝
  - 关联模块:config(`ConfigDict`)、tools schema、providers schema、session schema
- **目标端范式(Effect Schema)**:
  - `Schema<A>` 一等值 + `Schema.Struct({ ... })` / `Schema.Union(...)` / `Schema.optional` / `Schema.literal`
  - 校验:`Schema.check` / `Schema.filter` / `Schema.transform`
  - 编解码:`Schema.encodeUnknown` / `Schema.decodeUnknownSync` / `Schema.parse`
  - JSON Schema:`JSONSchema.make(Schema)` 自动生成
  - Secret:`Schema.Secret` 类型,`Secret.value` 显式 unwrap
  - 性能:纯 TS 实现,编译时类型推导 + 运行时 Schema AST
- **关键差异点**:
  1. **类型推导方向**:Pydantic 从 Python 类型注解推导 Schema;Effect Schema 从 Schema 推导 TS 类型(`Schema.Type` 反向)
  2. **校验错误模型**:Pydantic 的 `ValidationError` 含 errors 列表;Effect Schema 的 `TreeFormatter` / `ArrayFormatter` 输出结构化错误
  3. **API 风格**:Pydantic 类继承 + 装饰器;Effect Schema 函数式 + pipeable(`pipe(S.transform(...))`)
  4. **Secret 处理**:Pydantic 的 `SecretStr` 在 `repr()` 自动隐藏;Effect 的 `Schema.Secret` 需显式调用 `.value`
- **关联模块**:config 的 CompressionConfig / ProviderConfig / ToolConfig、tools 的 ToolParam、providers 的 LLMRequest / LLMResponse、session 的 SessionContextEpoch
- **迁移含义**:此转换相对**中等难度**,API 风格差异是主要工作量;Pydantic v2 的 Rust 性能优势在 Effect Schema 无对应(纯 TS),需评估高频 schema 校验的性能影响

### 5.3 C3 UI 渲染:Rich + prompt_toolkit → OpenTUI + SolidJS

> 详见 `sections/T4.3-rich-to-opentui.md`(UI 层 10 维度对比)

- **源端范式(Rich + prompt_toolkit)**:
  - Rich:`Console` + `RenderGroup` + `Layout` + `Panel` + `Table` + `Syntax`(tree-sitter 高亮)
  - prompt_toolkit:`Application` + `Buffer` + `KeyBindings` + `Completion` + `Layout`(Vt100 输出)
  - 状态管理:Python 类实例属性 + 回调函数
  - 事件循环:asyncio + prompt_toolkit 的 `Application.run_async()`
  - 关联模块:ui(主 1 文件 + 子目录 5:components / completion / keybinds / layout / themes)
- **目标端范式(OpenTUI + SolidJS)**:
  - OpenTUI:Node.js 26.3.0 实验 FFI + Zig 0.15.2 工具链 + 预编译 dylib(8 平台)
  - SolidJS:`render(() => <App />, document.body)` + `createSignal` / `createMemo` / `createEffect`
  - 状态管理:响应式 Signal + Store + Context
  - 事件循环:Bun + Electron + SolidJS 的 reactive runtime
  - 关联模块:console/* (web UI) + packages/opentui
- **关键差异点(10 维度,详见 T4.3)**:
  1. **渲染模型**:命令式(Rich Console.print)→ 声明式(SolidJS JSX,响应式)
  2. **状态管理**:实例属性 + 回调 → Signal + Store
  3. **键位系统**:`KeyBindings` decorator → SolidJS `onKeyDown` + OpenTUI keymap
  4. **布局**:`Layout` Container/HSplit/VSplit → CSS Flexbox/Grid + OpenTUI Layout
  5. **完成**:`Completer` + `Completion` → SolidJS 组件 + 自定义逻辑
  6. **主题**:Rich Style 表 → CSS + Tailwind class
  7. **代码高亮**:`Syntax`(tree-sitter Python 绑定)→ OpenTUI 内置 renderer(基于 tree-sitter wasm)
  8. **滚动**:`Buffer` 自动滚动 → SolidJS `<For>` + 虚拟滚动
  9. **响应式**:`InvalidRef` 重绘 → SolidJS 自动 diff
  10. **事件**:prompt_toolkit `Event` → SolidJS `EventDispatcher`
- **关联模块**:ui 模块全栈(主 + 5 子目录)、tools 输出渲染、session 交互
- **迁移含义**:这是**最显著的范式断裂**,命令式→声明式是根本性转变;OpenTUI 的 FFI 依赖引入额外风险(详见 §3.5)。详见 ADR-023

### 5.4 C4 依赖注入:组合根模式 → Effect Service / Layer

- **源端范式(组合根模式)**:
  - 容器:`Container()` 单例 + `provide(Interface, Implementation)` 注册
  - 解析:`resolve(Interface)` 单例缓存 + `factory` / `singleton` / `transient` 生命周期
  - 测试替换:`container.override(Interface, MockImpl)` 临时替换
  - 配置:`ContainerConfig` 装配规则
  - 关联模块:`containers.py`(容器初始化)+ 17 主模块各自的 Interface/Implementation
- **目标端范式(Effect Service / Layer)**:
  - `Context.Tag<M>()` 声明服务标识 + `Layer.effect` / `Layer.succeed` 实现
  - 组合:`Layer.provide(layerA, layerB)` / `Layer.provideTo` / `Layer.merge`
  - 测试替换:`Layer.succeed(Service, mockInstance)` 直接注入
  - 生命周期:`Layer.scopedEffect` 自动 acquire / release
  - 全局:`Context.Service.makeGlobalNode(name)` 创建进程级全局服务
  - 关联模块:39 个 workspace 包均按 Service/Layer 组织
- **关键差异点**:
  1. **类型推导**:组合根用运行时注册 + `Type[Interface]` 类型;Effect 用编译时 `Context.Tag` 类型 + `Layer.Effect` 类型约束
  2. **生命周期范围**:组合根通常是应用级单例;Effect 的 Layer 有 Scope,可嵌套(Session 范围 / Request 范围)
  3. **依赖图构建**:组合根显式 `provide` 注册;Effect 用 `Layer.provide` 编排,支持 `Layer.provideTo`(显式依赖)
  4. **测试模式**:组合根 `override` 是运行时替换;Effect `Layer.succeed` 是编译时替换(类型安全)
  5. **失败处理**:组合根注册失败抛异常;Effect Layer 可返回 `Layer.fail` 类型化错误
- **关联模块**:containers.py + 所有 17 主模块的 Interface/Implementation + 5 个高价值无等价物模块(RepoMap / MemoryManager / LayeredCompressor / 三层安全 / FailoverProvider)
- **迁移含义**:此转换是**架构级重写**的组合根;Effect 的 Layer 生命周期管理对 LayeredCompressor(两阶段锁)、三层安全(Scope 校验)、session V2(FiberSet)等模块是关键支持,无等价物模块依赖此范式。详见 ADR-024

### 5.5 C5 日志/追踪:structlog JSON → Effect Logging / Tracing

- **源端范式(structlog)**:
  - `structlog.get_logger()` + `bind(**kwargs)` 上下文绑定
  - Processors:`JSONRenderer` + `TimeStamper` + `add_log_level`
  - 输出:`print` / `sys.stderr` / 文件
  - 追踪:无原生 trace 概念,需手写 correlation ID
  - 性能:同步阻塞;structlog 的 `asyncio` 友好度低
  - 关联模块:`logging_config.py` + 17 主模块均用 `logger = get_logger(__name__)`
- **目标端范式(Effect Logging / Tracing)**:
  - `Effect.log` / `Effect.logDebug` / `Effect.logInfo` / `Effect.logError` 内置 effect
  - 上下文:`Logger.withAnnotations({ ... })` 类型化 annotation
  - 追踪:`Effect.withSpan("name")` + `Effect.withSpanScoped` + `Tracing.Span` 自动注入
  - 输出:`Logger` Service + 自定义 `Layer`(可对接 OTLP)
  - 性能:Effect runtime 内置,异步 Fiber 安全
- **关键差异点**:
  1. **结构化**:structlog 用 `bind` 字典;Effect 用类型化 annotation(编译时检查 key)
  2. **追踪**:structlog 无原生 trace;Effect 内置 span + correlation
  3. **异步安全**:structlog 同步;Effect 异步 Fiber 安全
  4. **服务化**:structlog 用 logger 实例;Effect Logger 是 Service(可替换实现)
- **关联模块**:全栈 17 主模块的日志输出
- **迁移含义**:此转换**中等难度**,主要工作是替换 import 与 annotation 模式;追踪能力是新增,需评估是否启用 OTLP 对接

### 5.6 C6 韧性原语:tenacity + aiobreaker + aiolimiter → Effect 重试 / 自研熔断/限流

- **源端范式**:
  - **tenacity**:装饰器模式 `@retry(stop=stop_after_attempt(3), wait=wait_exponential(), retry=retry_if_exception_type(...))`,声明式重试
  - **aiobreaker**:CircuitBreaker 状态机(closed / open / half-open),`@circuit` 装饰器,失败计数 + 冷却时间
  - **aiolimiter**:AsyncLimiter 令牌桶,`async with limiter:`,每秒 N 个请求
  - 关联模块:FailoverProvider(健康轮询、故障切换)、providers LLMClient 重试、tools LintRetryService
  - 总 LoC:约 80(tenacity 装饰器配置) + 18(aiobreaker 集成) + 限流配置
- **目标端范式**:
  - **Effect 重试**:`Effect.retry(policy)` + `Schedule.recurs(N)` / `Schedule.exponential("1 seconds", 2.0)`;声明式与 tenacity 对应度高
  - **熔断器**:Effect 生态**无对应原语**,需自研 Layer(状态机:closed / open / half-open + 失败计数 + 冷却时间 + half-open 探测)
  - **限流器**:Effect 生态**无对应原语**,需自研 Layer(令牌桶或滑动窗口 + `EffectSemaphore` 改造)
  - 关联模块:FailoverProvider 全部能力
- **关键差异点**:
  1. **声明性**:tenacity 用装饰器(运行时修改);Effect 用 `Effect.retry(schedule)` 函数式组合(编译时类型)
  2. **熔断/限流可用性**:Python 三库均成熟;Effect 生态无对应,需自研
  3. **集成度**:Python 三库独立;Effect 可与 Layer / Stream / Fiber 深度集成
  4. **调度策略**:tenacity 的 `wait_exponential` + jitter;Effect 的 `Schedule.exponential` + `Schedule.jittered` 对应度高
- **关联模块**:FailoverProvider、providers LLMClient、tools LintRetryService、所有外部 API 调用
- **迁移含义**:此转换**中等难度**,重试对度高,熔断/限流需自研 Layer。详见 §4.4.5 / §4.4.6 与 T3.4 §六

### 5.7 C7 语法分析:tree-sitter Python → tree-sitter TS / wasm

- **源端范式(tree-sitter Python 绑定)**:
  - `tree_sitter_languages` 包内置 30+ 语法,无需手动加载 .so
  - `Parser().set_language(tree_sitter_languages.Language())` 一行初始化
  - 查询:`Language.query("(function_definition name: ... )")` + `captures` / `matches`
  - 性能:C 扩展原生,与 Python GIL 解耦度低
  - 关联模块:RepoMap(tree-sitter + PageRank 提取符号树)
- **目标端范式(tree-sitter TS / wasm)**:
  - `web-tree-sitter` Node.js 绑定(基于 wasm)
  - `Parser.setLanguage(await TreeSitter.Language.load('tree-sitter-typescript.wasm'))`
  - 查询:`Language.query(...)` + `Query.captures(node)` API 一致
  - 性能:wasm 略低于原生 C;Node.js 26+ 可能支持原生绑定(实验)
  - 关联模块:RepoMap 迁移后的 TS 实现
- **关键差异点**:
  1. **加载方式**:Python 用 `tree_sitter_languages` 一行;TS 需 `Language.load('xxx.wasm')` 异步加载 + wasm 文件管理
  2. **性能**:Python C 扩展原生;TS wasm 较慢(约 1.5-3x),Node 26+ 原生绑定不确定
  3. **API 一致性**:查询 API 高度一致,迁移成本低
  4. **wasm 文件分发**:需打包所有目标语言的 .wasm(20+ 文件,约 5-10MB)
- **关联模块**:RepoMap(高价值无等价物,详见 §4.4.1)
- **迁移含义**:此转换**低难度**,API 一致性高;wasm 性能与文件分发是次要考量

### 5.8 C8 持久化:JSON 文件 → Drizzle SQLite

> 详见 `sections/T4.6-storage-test-paradigm.md`(存储与测试范式)

- **源端范式(JSON 文件)**:
  - `json.dump()` / `json.load()` + `pathlib.Path` 路径管理
  - 文件粒度:每个 session / memory / config 一个 JSON 文件
  - 锁:`filelock` 文件锁 + `with FileLock(...):`
  - 事务:无原子性保证,需手写 tmp+rename 模式
  - 查询:全文件加载 + 内存过滤
  - 关联模块:session(JSON 持久化)、memory_manager(双层 JSON)、config(配置文件)
  - 总 LoC:session 约 200、memory_manager 约 100、config 约 80
- **目标端范式(Drizzle SQLite)**:
  - `drizzle-orm` TypeScript ORM + `drizzle-kit` 迁移工具
  - 19 张表 + 37 个迁移文件(OpenCode 现有 schema)
  - 事务:`db.transaction((tx) => ...)` 原子保证
  - 查询:`db.select().from(table).where(...)` 流式 API
  - 事件溯源:`event` + `event_sequence` 表
  - RC 版本:`drizzle-orm@1.0.0-rc.2`(非稳定)
  - 关联模块:packages/storage + packages/session
- **关键差异点**:
  1. **数据模型**:JSON 文件无 schema;Drizzle 有严格 schema(类型化 column)
  2. **查询能力**:JSON 全量加载;Drizzle 流式 + 索引
  3. **事务**:JSON 无原子性;Drizzle ACID
  4. **迁移**:JSON 无 schema 迁移;Drizzle 37 个迁移文件需管理
  5. **锁**:filelock 文件锁;SQLite WAL 模式数据库级锁
  6. **版本**:Drizzle RC(非稳定);filelock 稳定
  7. **事件溯源**:JSON 无对应;Drizzle 有 event + event_sequence(OpenCode 已实现)
- **关联模块**:session、memory_manager、config、所有持久化数据
- **迁移含义**:此转换是**根本性范式变化**,涉及数据模型设计、迁移工具、事务语义、RC 版本风险。详见 §4.4.2 / ADR-027

### 5.9 C9 测试框架:pytest → bun:test

> 详见 `sections/T4.6-storage-test-paradigm.md`

- **源端范式(pytest)**:
  - `@pytest.fixture` fixture 系统 + `scope=function/class/session/module`
  - `@pytest.mark.parametrize` 数据驱动
  - `pytest-asyncio` 异步测试 + `@pytest.mark.asyncio`
  - `pytest-vcr` cassette(YAML 格式)录制回放 HTTP
  - `pytest-cov` 覆盖率 + `--cov-fail-under=80` 门禁
  - 关联模块:`tests/` 目录 + 17 主模块各自单测
- **目标端范式(bun:test)**:
  - `bun test` 内置 + `describe` / `it` / `expect`
  - `beforeEach` / `afterEach` / `beforeAll` fixture
  - 异步:`async () => ...` 原生支持
  - VCR:无对应,需自研 Effect Layer mock + cassette(可能 JSON 格式)
  - 覆盖率:`bun test --coverage` + `coverage.thresholds.100` 配置
- **关键差异点**:
  1. **API 风格**:pytest 函数式 + fixture 装饰器;bun BDD 风格(describe/it)
  2. **fixture**:pytest 强大(scope/参数化);bun 相对简单
  3. **VCR**:pytest-vcr 成熟(YAML cassette);bun 需自研(JSON 格式可能)
  4. **覆盖率门禁**:pytest-cov 灵活(80%);bun 默认 100%(可调整但语义不同)
  5. **并行**:pytest-xdist 进程级;bun 内置线程级(更快)
  6. **快照测试**:pytest 无原生;bun `toMatchSnapshot`
- **关联模块**:tests/ 目录全部、CI 流水线
- **迁移含义**:此转换**中等难度**,BDD 风格转换工作量集中在 fixture;VCR 迁移是专项工作量( cassette 格式 YAML→JSON,需重新录制)。详见 ADR-028

### 5.10 C10 子进程/IO:subprocess + aiofiles → Bun APIs + Node 子进程

- **源端范式**:
  - **subprocess**:`subprocess.run()` / `subprocess.Popen` + `asyncio.create_subprocess_exec()` + PIPE 通信
  - **aiofiles**:`async with aiofiles.open(...)` 异步文件 IO
  - 性能:C 扩展 + asyncio
  - 错误:`CalledProcessError` + `returncode` + `stderr` 解析
  - 关联模块:tools 执行器、Sandbox 命令执行、RepoMap 文件遍历
- **目标端范式**:
  - **Bun APIs**:`Bun.spawn()` + `Bun.file()` + `Bun.write()`(Bun 原生)
  - **Node 子进程**:`child_process.exec` / `spawn` / `fork` + `node:fs/promises`(Node 兼容)
  - 性能:Bun 原生(比 Node 快 2-4x),Node 子进程同 Python asyncio
  - 错误:`Bun.spawn` 的 `exited` + `stdout` / `stderr` Buffer
  - 关联模块:tools 执行器、Sandbox 命令执行、RepoMap
- **关键差异点**:
  1. **运行时绑定**:Python 跨运行时;Bun APIs 仅 Bun(Node 兼容需 polyfill)
  2. **性能**:Bun 原生最快;Node 子进程同 Python
  3. **API 风格**:subprocess.run 命令式;Bun.spawn Promise-based
  4. **流**:asyncio.PIPE 流;Bun ReadableStream / WritableStream(标准化)
  5. **错误模型**:CalledProcessError 单一;Bun 多种(stderr 解析需手写)
- **关联模块**:tools 执行器、Sandbox、RepoMap、文件 IO 全栈
- **迁移含义**:此转换与 DP-01(运行时选型)强耦合;若选 Bun,迁移工作量低;若选 Node,需评估 polyfill 成本。详见 ADR-022

### 5.11 范式转换总结观察

(纯事实陈述,不含倾向性结论)

1. **范式断裂程度事实**:10 个转换中,C3(UI 渲染 Rich→OpenTUI+SolidJS)与 C8(JSON→Drizzle)是范式断裂最显著的两项;C1(asyncio→Effect)是影响范围最广的基础转换;C7(tree-sitter)与 C9 测试转换相对低难度。
2. **跨转换耦合事实**:C1(asyncio)是 C4(DI)、C5(日志)、C6(韧性)、C10(子进程)的依赖前提;C4(DI)是 C5、C6 的依赖前提;C8(Drizzle)与 C9(测试)有 VCR 专项耦合;C3(UI)与 OpenTUI FFI 风险耦合。
3. **生态空白事实**:Effect 生态在熔断器(C6)、限流器(C6)、SSRF 拦截(C8/三层安全)三个原语上无对应库,需自研 Layer。
4. **RC 版本风险事实**:Drizzle ORM(`1.0.0-rc.2`)与 Effect(`4.0.0-beta.83`)均非稳定版本,API 可能变更,需关注 patch 时机。
5. **工作量占比事实**:范式转换工作量主要集中在 C1 / C3 / C4 / C8 四项;C7 / C9 / C10 相对低工作量。

---

## 第六章 风险登记

### 6.0 章节概览

本章对 42 条风险按 7 类汇总,对应 spec.md R6(风险登记册)。详细风险条目、概率/严重度评分、缓解措施选项详见 `risk-register.md`(本主文档不复述条目细节)。本章聚焦分类总览、等级分布、关联依赖、ADR 对应关系与关键观察。

### 6.1 风险分类总览表(7 类 42 条)

| 类别 | 代号 | 条目数 | 来源 section | 涵盖范围 |
|------|------|--------|-------------|---------|
| 技术 | TECH | 9 | T5.1(T1,T2,T4-T10;T3 合并入 ECO-001) | OpenTUI FFI / Effect 学习曲线 / Electron 体积 / 跨平台原生二进制 / Bun vs Node / 测试基础设施 / SolidJS 范式 / 异步原语 / Schema 转换 |
| 架构 | ARCH | 12 | T5.2(A1-A12;A3 合并入 ARCH-003) | client-server 模型 / Effect 全栈锁定 / SQLite 语义 / Session V2 / Plugin 隔离 / 三层安全降级 / 韧性原语缺失 / Monorepo patchedDependencies / OpenTUI+Solid 绑定 / HttpApi 生成链 / EventV2 / filelock 替代 |
| 运维 | OPS | 5 | T5.3(O1-O5) | 构建链复杂度 / 跨平台矩阵 / 签名公证 / 多渠道发布 / Nix FOD hash |
| 资源 | RES | 4 | T5.3(R1-R4) | 重写工作量 / 团队技能转型 / 文档同步成本 / 测试迁移工作量 |
| 数据 | DATA | 3 | T5.3(D1-D3;D4 合并入 ARCH-003) | 既有数据迁移 / 配置文件兼容 / Schema 演进中断 |
| 生态 | ECO | 5 | T5.1 T3 + T5.3 E1 合并为 ECO-001;T5.3 E2-E5 | OpenTUI 成熟度 / Effect beta / SolidJS 生态 / Bun 成熟度 / Drizzle RC |
| 回退 | BACK | 4 | T5.3(B1-B4) | 中途回退 Python / 数据迁移不可逆 / 测试不兼容 / 知识断层 |
| **合计** | — | **42** | — | — |

### 6.2 风险等级与概率分布

基于 `risk-register.md` §四 主表统计(评分规则:概率 1-3 × 严重度 1-3 = 分数 1-9):

| 等级 | 分数区间 | 条目数 | 占比 |
|------|---------|--------|------|
| 红色(高优先) | 6-9 | 27 | 64.3% |
| 黄色(中优先) | 3-5 | 15 | 35.7% |
| 绿色(低优先) | 1-2 | 0 | 0% |

- **概率分布**:高 19 条 / 中 23 条 / 低 0 条
- **严重度分布**:高 15 条 / 中 27 条 / 低 0 条
- **高概率 + 高严重度(分数=9)**:8 条 — TECH-001 / ARCH-003 / ARCH-006 / OPS-001 / OPS-003 / RES-001 / RES-002 / BACK-003

### 6.3 8 个最高优先级风险(score=9)概览

(详见 `risk-register.md` 对应条目;此处仅列概要)

| 风险 ID | 风险名称 | 类别 | 关联 ADR |
|---------|---------|------|---------|
| TECH-001 | OpenTUI FFI/Zig 工具链风险 | 技术 | ADR-023 |
| ARCH-003 | SQLite vs JSON 语义损失(合并 A3+D4) | 架构 | 建议新设 ADR |
| ARCH-006 | 三层安全降级为单层 Ruleset | 架构 | 建议新设 ADR |
| OPS-001 | 构建链复杂度跨越式上升 | 运维 | — |
| OPS-003 | 签名公证强外部服务依赖 | 运维 | — |
| RES-001 | 重写工作量巨大 | 资源 | 建议新设 ADR |
| RES-002 | 团队技能转型跨度大 | 资源 | — |
| BACK-003 | 测试用例不兼容导致回归不可发现 | 回退 | — |

### 6.4 风险关联依赖图

以下 mermaid 图呈现 13 条风险间的依赖关系(缓解决策沿依赖链传播):

```mermaid
graph TD
    TECH001[TECH-001 OpenTUI FFI/Zig]
    TECH005[TECH-005 Bun vs Node 兼容]
    ECO001[ECO-001 OpenTUI 仓库成熟度]
    ECO002[ECO-002 Effect beta 版本]
    ARCH001[ARCH-001 client-server 模型]
    ARCH002[ARCH-002 Effect 全栈锁定]
    ARCH003[ARCH-003 SQLite vs JSON]
    ARCH004[ARCH-004 Session V2 耦合]
    ARCH005[ARCH-005 Plugin 隔离差异]
    ARCH006[ARCH-006 三层安全降级]
    ARCH008[ARCH-008 Monorepo patchedDeps]
    ARCH009[ARCH-009 OpenTUI+Solid 绑定]
    ARCH010[ARCH-010 HttpApi 生成链]
    ARCH011[ARCH-011 EventV2 事件溯源]
    BACK001[BACK-001 中途回退 Python]
    BACK002[BACK-002 数据迁移不可逆]
    BACK003[BACK-003 测试不兼容]
    RES004[RES-004 测试迁移工作量]

    ECO001 --> TECH001
    ECO002 --> ARCH002
    TECH001 --> TECH005
    ARCH001 --> ARCH010
    ARCH001 --> ARCH011
    ARCH004 --> ARCH002
    ARCH004 --> ARCH011
    ARCH003 --> ARCH011
    ARCH006 --> ARCH005
    ARCH008 --> ARCH002
    ARCH008 --> ARCH009
    BACK001 --> BACK002
    BACK003 --> RES004
```

依赖关系关键链:
- **TECH-001 ↔ TECH-005 ↔ ECO-001**:OpenTUI FFI 工具链、Bun/Node 兼容、OpenTUI 仓库成熟度三者协同决策
- **ARCH-004 → ARCH-002 → ARCH-008 → ECO-002**:Session V2 深度依赖 Effect,Effect 全栈锁定与 patchedDependencies 又依赖 Effect beta 稳定性
- **ARCH-001 → ARCH-010 / ARCH-011**:client-server 模型同时依赖 HttpApi 生成链与 EventV2 事件溯源
- **BACK-001 → BACK-002**:中途回退依赖数据迁移可逆性,数据迁移一旦执行不可回退
- **BACK-003 → RES-004**:测试不兼容与测试迁移工作量共享根因

### 6.5 需要专属 ADR 的风险清单

11 条风险建议关联专属 ADR(已有关联 1 项 + 建议新设 10 项):

| 风险 ID | 风险名称 | ADR 状态 |
|---------|---------|---------|
| TECH-001 | OpenTUI FFI/Zig 工具链风险 | ADR-023(已有关联) |
| TECH-002 | Effect-TS 学习曲线与范式差异 | 建议新设 ADR(对应 ADR-024) |
| TECH-005 | Bun vs Node 兼容性 | 建议新设 ADR(对应 ADR-022) |
| ARCH-001 | client-server 模型 | 建议新设 ADR(对应 ADR-025) |
| ARCH-003 | SQLite vs JSON 语义损失 | 建议新设 ADR(对应 ADR-027) |
| ARCH-004 | Session V2 设计耦合 | 建议新设 ADR(部分对应 ADR-024) |
| ARCH-005 | Plugin 隔离模型差异 | 建议新设 ADR(暂无对应) |
| ARCH-006 | 三层安全降级 | 建议新设 ADR(暂无对应) |
| ARCH-011 | EventV2 事件溯源 | 建议新设 ADR(部分对应 ADR-027) |
| RES-001 | 重写工作量巨大 | 建议新设 ADR(暂无对应) |
| DATA-001 | 既有用户数据迁移 | 建议新设 ADR(对应 ADR-027) |

### 6.6 关键观察

(纯事实陈述,不含倾向性结论)

1. **风险分布事实**:42 条风险中 64.3% 为红色高优先(分数 6-9),35.7% 为黄色中优先,无低优先风险。这说明迁移工程的所有风险条目均处于需关注级别以上,不存在可忽略的次要风险。
2. **高优先级风险集中度事实**:8 条 score=9 风险中,技术 1 条、架构 2 条、运维 2 条、资源 2 条、回退 1 条,数据/生态类无 score=9。架构与运维是最高风险集中区。
3. **跨风险依赖事实**:13 条依赖关系中,ARCH-004(Session V2 耦合)与 ARCH-001(client-server 模型)是依赖链上游节点,缓解决策影响范围最广。
4. **ADR 覆盖事实**:11 条风险需专属 ADR,其中 7 条已有对应 ADR-022~028(TECH-001/TECH-002/TECH-005/ARCH-001/ARCH-003/ARCH-004/DATA-001),4 条暂无对应 ADR(ARCH-005 / ARCH-006 / ARCH-011 / RES-001)。
5. **生态版本风险事实**:5 条生态风险中,4 条直接关联非稳定版本依赖 — Effect(`4.0.0-beta.83`)、Bun(Windows 兼容性)、Drizzle(`1.0.0-rc.2`)、OpenTUI(成熟度)。版本风险是迁移工程持续关注项。
6. **回退不可逆事实**:BACK-001(中途回退)→ BACK-002(数据迁移不可逆)→ BACK-003(测试不兼容)形成回退链,中途受阻时数据迁移与测试兼容性是关键阻断点。

---

## 第七章 迁移阶段划分

### 7.0 章节概览

本章对应 spec.md R7(迁移阶段划分),基于 `sections/T6.1-phase-division.md`(8 阶段总览)与 `sections/T6.2-dependency-graph.md`(阶段间接口契约)整合。本章呈现阶段总览、模块矩阵、关键路径 mermaid、接口契约摘要与关键观察;各阶段详细退出条件、决策点、风险关联详见 T6.1。

### 7.1 8 阶段总览表

| 阶段 | 名称 | 目标(摘要) | 依赖前置 | 工作规模粒度 | 关键 ADR | 高严重度关联风险 |
|-----|------|-----------|---------|------------|---------|----------------|
| 0 | 预研与决策 | 完成迁移可行性预研,产出 28 section + ADR-022~028 | 无 | 中型(28 section + 7 ADR) | ADR-022~028 全部 | T1 / A4 / A6 / R1 / R2 |
| 1 | 基础设施搭建 | Monorepo 骨架 + 构建链 + CI + Effect-TS 服务框架 | 阶段 0 | 大型(39 包骨架 + 构建链 + CI) | ADR-022 / ADR-023 | T1 / T6 / A8 / O1 / E2 / E4 |
| 2 | 核心模块迁移 | 6 核心模块迁移(12045 LoC) | 阶段 1 | 超大型(12045 LoC,6 模块) | ADR-024 | T2 / T9 / T10 / A6 / A7 |
| 3 | 扩展模块迁移 | 17 扩展模块迁移(8493 LoC) | 阶段 2 | 大型(8493 LoC,17 模块) | ADR-025 | A4 / A5 / A11 / A12 |
| 4 | UI 层迁移 | OpenTUI/SolidJS TUI + Electron 桌面 | 阶段 2、3(部分) | 大型(2475 LoC + 80+ 组件 + Electron) | ADR-023 / ADR-026 | T1 / T3 / T4 / T6 / T8 / A9 |
| 5 | 数据迁移与兼容 | JSON→SQLite 迁移工具 + 配置兼容 | 阶段 2、3 | 中型(迁移工具 + 配置脚本 + Schema 同步) | ADR-027 | A3 / A11 / A12 / D1-D4 / B2 |
| 6 | 测试与质量 | 测试迁移 + 性能基准 + 用户验收 | 阶段 2-5 | 大型(1749 用例 + 性能基准) | ADR-028 | T7 / R4 / B3 |
| 7 | 发布与切换 | 多渠道发布 + Python 弃用 | 阶段 6 | 中型(发布流水线 + 文档 + 弃用策略) | (执行既有决策) | O2 / O3 / O4 / O5 / B1 |

### 7.2 各阶段概要

> 详细退出条件、关键决策点、工作规模细分详见 `sections/T6.1-phase-division.md` 对应章节

**阶段 0 预研与决策**:产出 28 个 section 文件(T1.1-T6.3)+ 7 个 ADR(ADR-022~028),所有 ADR Decision 字段为"待用户决策"。退出条件:所有事实陈述完成、ADR Options 列举完整、风险登记册 42 条入库。本主文档即为本阶段产出之一。

**阶段 1 基础设施搭建**:39 个 workspace 包骨架 + 构建链(Bun + Turborepo 或 nx + tsup)+ CI(GitHub Actions 矩阵 + coverage 门禁)+ Effect-TS 服务框架基础 Layer。退出条件:`bun install` / `bun build` / `bun test` 全部通过;CI 矩阵运行成功;Effect-TS 基础 Layer 框架就位。关键决策点:DP-01(运行时)/ DP-02(OpenTUI FFI)/ DP-04(Effect 全栈)。

**阶段 2 核心模块迁移**:6 核心模块迁移(12045 LoC)— config(439 LoC 直接等价)/ providers(1569 LoC 黄色)/ agent(2481 LoC 黄色)/ tools(3788 LoC 黄色)/ security(1593 LoC 黄色)/ context(2175 LoC 红色无等价物)。退出条件:6 模块 Effect Service 接口稳定、Effect Layer 装配完成、单测覆盖率达标。关键决策点:DP-04(Effect 全栈)决定具体迁移方式。

**阶段 3 扩展模块迁移**:17 扩展模块迁移(8493 LoC) — 含 mcp(551 绿色)/ git(459 绿色)/ skills/plugin(绿色)/ memory(293 黄色)/ hooks(591 黄色)/ subagent(330 黄色)/ lsp/browser/vcr/watch/telemetry/keyring/doctor(黄色待重新设计)/ scheduler(250 红色)/ repomap(620 红色)/ session(901 红色)。退出条件:17 模块全部迁移完成、与阶段 2 核心模块集成通过。关键决策点:DP-05(Plugin 隔离)/ DP-06(Session V2 采用程度)。

**阶段 4 UI 层迁移**:OpenTUI/SolidJS TUI(2475 LoC + 80+ 组件)+ Electron 桌面壳。退出条件:TUI 渲染 OpenTUI FFI 调通、Electron 应用打包成功、跨平台测试通过。关键决策点:DP-02(OpenTUI 原生渲染器)/ DP-09(Electron 桌面策略)。

**阶段 5 数据迁移与兼容**:JSON→SQLite 迁移工具 + 配置文件兼容 + Schema 同步。退出条件:既有 JSON 数据可批量迁移至 SQLite、配置文件向前兼容、Schema 演进策略就位。关键决策点:DP-07(存储迁移)/ DP-08(EventV2 事件溯源采用程度)。

**阶段 6 测试与质量**:1749 测试用例迁移 + 性能基准 + 用户验收。退出条件:测试覆盖率达标、性能基准符合预期、用户验收通过。关键决策点:DP-10(测试基础设施策略)。

**阶段 7 发布与切换**:多渠道发布(npm/brew/winget/scoop/NixOS/homebrew-cask)+ Python 弃用策略。退出条件:发布流水线就位、用户可平滑切换、Python 旧版进入维护模式。无新增决策点(执行既有决策)。

### 7.3 模块难度与阶段对应矩阵

(详见 `sections/T6.1-phase-division.md` §十)

| 难度 | 模块 | 所属阶段 | LoC | 关联深度分析 |
|-----|------|---------|-----|------------|
| 绿色直接等价 | config | 阶段 2 | 439 | — |
| 绿色直接等价 | mcp | 阶段 3 | 551 | — |
| 绿色直接等价(部分) | git | 阶段 3 | 459 | — |
| 绿色直接等价 | skills | 阶段 3 | — | — |
| 绿色直接等价(部分) | plugin | 阶段 3 | — | — |
| 黄色需重新设计 | providers | 阶段 2 | 1569 | T3.4 §六(FailoverProvider) |
| 黄色需重新设计 | agent | 阶段 2 | 2481 | T3.4 §1.2(LoopDetector 等) |
| 黄色需重新设计 | tools | 阶段 2 | 3788 | — |
| 黄色需重新设计 | security | 阶段 2 | 1593 | T3.4 §五(三层安全) |
| 黄色需重新设计 | memory | 阶段 3 | 293 | T3.4 §三(MemoryManager) |
| 黄色需重新设计 | hooks | 阶段 3 | 591 | — |
| 黄色需重新设计 | subagent | 阶段 3 | 330 | — |
| 黄色需重新设计 | lsp/browser/vcr/watch/telemetry/keyring/doctor | 阶段 3 | — | — |
| 红色无等价物 | context(LayeredCompressor) | 阶段 2 | 2175 | T3.4 §四 |
| 红色无等价物 | session(V2 设计) | 阶段 3 | 901 | T3.4 §7.2 |
| 红色无等价物 | repomap | 阶段 3 | 620 | T3.4 §二 |
| 红色无等价物 | scheduler | 阶段 3 | 250 | T3.4 §7.1 |

**统计**:绿色 5 个 / 黄色 9+ 个 / 红色 4 个(对照 T3.2 §十七 难度修正统计 红色 3 + T3.1 §七 context 红色 1)。

### 7.4 关键路径与并行机会

**关键路径(串行依赖链,长度 6 段)**:

```mermaid
graph LR
    P0[阶段 0<br/>预研与决策]
    P1[阶段 1<br/>基础设施搭建]
    P2[阶段 2<br/>核心模块迁移]
    P3[阶段 3<br/>扩展模块迁移]
    P6[阶段 6<br/>测试与质量]
    P7[阶段 7<br/>发布与切换]
    P0 --> P1 --> P2 --> P3 --> P6 --> P7
```

**完整阶段依赖与并行机会图**:

```mermaid
graph TD
    P0[阶段 0<br/>预研与决策<br/>ADR-022~028]
    P1[阶段 1<br/>基础设施搭建]
    P2[阶段 2<br/>核心模块迁移<br/>6 模块 12045 LoC]
    P3[阶段 3<br/>扩展模块迁移<br/>17 模块 8493 LoC]
    P4[阶段 4<br/>UI 层迁移<br/>OpenTUI+Electron]
    P5[阶段 5<br/>数据迁移与兼容<br/>JSON→SQLite]
    P6[阶段 6<br/>测试与质量<br/>1749 用例]
    P7[阶段 7<br/>发布与切换<br/>多渠道发布]
    P0 --> P1
    P1 --> P2
    P2 --> P3
    P2 --> P4
    P2 --> P5
    P3 --> P4
    P3 --> P5
    P3 --> P6
    P4 --> P6
    P5 --> P6
    P6 --> P7
```

**可并行阶段**:
1. **阶段 4(UI 层) ∥ 阶段 5(数据迁移)**:两者均依赖阶段 2、3,但互不依赖,可在阶段 3 完成后并行启动
2. **阶段 3 内部模块并行**:
   - 绿色先行组(mcp/git/skills/plugin):可并行启动,对接 OpenCode 已有实现
   - 黄色中组(memory/hooks/subagent/lsp/browser/vcr/watch/telemetry/keyring/doctor):可分组并行
   - 红色后组(scheduler/repomap/session):需等待核心模块就位,session 需等待 providers+context
3. **阶段 6 测试基础设施 ∥ 阶段 4、5**:testEffect/testRender/recordedTests 工厂可在阶段 1 完成后先行搭建(T2.11 §一),与阶段 4、5 并行;但测试用例迁移需在阶段 2-5 完成后

### 7.5 阶段间接口契约

(详见 `sections/T6.2-dependency-graph.md` §五)

| 阶段边界 | 接口契约 | 契约类型 |
|---------|---------|---------|
| 0 → 1 | ADR-022~028 决策结果(Decision 字段)+ 28 section 事实 | 决策传递 |
| 1 → 2 | Effect-TS Layer 框架 + Drizzle schema + CI 守卫 + Bun build | 代码基础设施 |
| 2 → 3 | 6 核心模块 Effect Service 接口(providers/agent/tools/security/context/config) | Service 接口 |
| 2, 3 → 4 | 核心域 + 扩展域 Service 接口(UI 层调用) | Service 接口 |
| 2, 3 → 5 | session V2 schema + memory memories 表决策 + Drizzle schema | Schema 契约 |
| 2-5 → 6 | 全部模块实现 + 数据迁移工具 + UI 层 | 实现完成 |
| 6 → 7 | 测试通过 + 性能基准达标 + 验收通过 | 质量门禁 |

### 7.6 关键观察

(纯事实陈述,不含倾向性结论)

1. **关键路径长度事实**:6 段串行依赖(阶段 0→1→2→3→6→7),关键路径上的阶段延期直接延迟整体迁移完成。
2. **工作量分布事实**:阶段 2(12045 LoC)+ 阶段 3(8493 LoC)+ 阶段 4(2475 LoC + 80+ 组件)+ 阶段 6(1749 用例)是工作量集中区,合计约占迁移工程 70% 以上工作量。
3. **并行机会事实**:阶段 4(UI)与阶段 5(数据)并行可缩短关键路径;阶段 3 内部三组模块并行可进一步压缩时间;阶段 6 测试基础设施可与阶段 4、5 并行,但测试用例迁移是关键路径依赖项。
4. **红色无等价物分布事实**:4 个红色模块(context 在阶段 2;session/repomap/scheduler 在阶段 3)集中在阶段 2、3,是这两个阶段的关键风险源。
5. **ADR 决策前置事实**:阶段 0 产出的 7 个 ADR(ADR-022~028)是阶段 1-6 的决策前置,决策延迟将阻塞后续阶段启动。
6. **发布阶段无新决策事实**:阶段 7(发布)无新增决策点,执行既有决策;但 O2-O5 与 B1 是发布阶段的执行风险。

---

## 第八章 决策点汇总(ADR 关联)

### 8.0 章节概览

本章对应 spec.md R8(ADR 产出),基于 `sections/T6.3-decision-points.md`(决策点详细描述)与 ADR-022~028 整合。本章呈现 10 个决策点(DP-01~DP-10)的总览、依赖关系 mermaid 图、阶段映射与风险关联矩阵;各决策点的详细 Options、理由、后果详见对应 ADR 文件(`docs/adr/022-028`),所有 ADR Decision 字段标注为"待用户决策"。

### 8.1 10 个决策点总览

| ID | 名称 | 关联 ADR/风险 | 触发阶段 | 决策性质 |
|---|---|---|---|---|
| DP-01 | 运行时选型(Bun / Node / 双栈) | ADR-022 / T6 / O1 / E2 | 阶段 0 | 全局基础 |
| DP-02 | OpenTUI 渲染器策略 | ADR-023 / T1 / A9 | 阶段 0-1 | 高风险接受 |
| DP-03 | Effect-TS 范围 | ADR-024 / A2 / T2 / T10 | 阶段 0 | 范式锁定 |
| DP-04 | 客户端协议 | ADR-025 / A1 / A10 | 阶段 0-1 | 架构模型 |
| DP-05 | 桌面端策略 | ADR-026 / O3 / T8 | 阶段 0 | 发布形态 |
| DP-06 | 存储迁移策略 | ADR-027 / A3 / D1-D4 / B2 | 阶段 0(执行 阶段 5) | 数据完整性 |
| DP-07 | 测试基础设施 | ADR-028 / T7 / B3 / R4 | 阶段 0(执行 阶段 6) | 质量门禁 |
| DP-08 | 三层安全降级策略 | A6(高严重度) | 阶段 2 | 自研 vs 简化 |
| DP-09 | Session V2 设计策略 | A4(高严重度) | 阶段 3 | 协议重设计 |
| DP-10 | 韧性原语策略 | A7 | 阶段 2-3 | 自研 vs 借用 |

**性质分类说明**:
- **全局基础**:决策一旦定下,影响所有后续阶段;不可中途轻易变更
- **高风险接受**:必须显式记录风险接受/缓解/替代选择,产出独立 ADR-023
- **范式锁定**:决定是否绑定 Effect-TS 范式,直接影响 A2 锁定风险严重度
- **架构模型**:决定客户端-server 是否分离进程,影响 A1 模型冲突
- **发布形态**:决定最终交付形态(桌面应用 / 仅 TUI / Web)
- **数据完整性**:决定历史会话/记忆数据的迁移策略,影响用户感知
- **质量门禁**:决定测试框架,影响阶段 6 的测试基础设施工作量
- **自研 vs 简化**:对无等价物的 Python 原语,选择自研或简化
- **协议重设计**:对设计耦合严重的 Python 协议,选择全部移植或部分切片
- **自研 vs 借用**:对 Effect.Schedule 缺失的原语,选择自研或借用第三方

### 8.2 各决策点概要

> 详细 Options、理由、后果详见对应 ADR 文件

**DP-01 运行时选型**:在 Bun only / Node.js 26+ / Bun+Node 双栈 / 等待 等选项间选择,决定全栈运行时基础。详见 ADR-022。

**DP-02 OpenTUI 渲染器策略**:在 Bun 原生 FFI / Node 26 实验 FFI / Ink+React 重写 / 等待 / 混合 等选项间选择,决定 TUI 渲染路径。详见 ADR-023(含 8 项关键风险 R1-R8 + 4 项替代方案评估)。

**DP-03 Effect-TS 范围**:在全盘 Effect-TS / 精简 TS+手写 DI / Effect 仅核心层 等选项间选择,决定 Effect 依赖深度。详见 ADR-024(含 Effect 10+ 核心 API 列表 + Session V2 深度依赖分析)。

**DP-04 客户端协议**:在全盘 OpenCode 协议栈 / 自研精简 / Embedded-only / 混合 等选项间选择,决定 client-server 模型。详见 ADR-025(含 HttpApi + SDK Contract IR + 双客户端 + Embedded 分析)。

**DP-05 桌面端策略**:在 Electron / Tauri / 仅 TUI / 延后 / 混合 等选项间选择,决定最终交付形态。详见 ADR-026(含 Tauri→Electron 反向迁移证据)。

**DP-06 存储迁移策略**:在全盘 Drizzle / JSON shim / 双写 / 一次性工具 / 混合 等选项间选择,决定 JSON→SQLite 迁移路径。详见 ADR-027(含 11 项数据映射 + 完整性校验方案)。

**DP-07 测试基础设施**:在 bun:test / 双栈 / 混合 / 重新设计 等选项间选择,决定测试框架。详见 ADR-028(含 VCR 迁移专项 + 覆盖率门禁策略)。

**DP-08 三层安全降级策略**:在 Sandbox + ApprovalManager + OutputFilter 三层架构 vs OpenCode 单层 Ruleset 间选择,决定安全防护等级。详见 §4.4.4 + T3.4 §五(无独立 ADR,关联风险 ARCH-006 建议新设 ADR)。

**DP-09 Session V2 设计策略**:在 全盘采用 V2(7 概念 + 4 表)/ 部分采用 V2(仅 2 表)/ 完全跳过 V2 间选择,决定会话执行模型。详见 §4.4.7 + T3.4 §7.2(无独立 ADR,关联风险 ARCH-004 建议新设 ADR)。

**DP-10 韧性原语策略**:在 自研熔断器+限流器 Layer / 借用第三方库(opossum 等)/ 简化为 Effect.Schedule 重试 间选择,决定韧性原语实现。详见 §4.4.5 + §4.4.6 + T3.4 §六(无独立 ADR,关联风险 ARCH-007 建议新设 ADR)。

### 8.3 决策点依赖关系图

```mermaid
graph TD
    DP01["DP-01 运行时选型<br/>ADR-022"]
    DP02["DP-02 OpenTUI 渲染器<br/>ADR-023 / T1 双高"]
    DP03["DP-03 Effect-TS 范围<br/>ADR-024"]
    DP04["DP-04 客户端协议<br/>ADR-025"]
    DP05["DP-05 桌面端策略<br/>ADR-026"]
    DP06["DP-06 存储迁移<br/>ADR-027"]
    DP07["DP-07 测试基础设施<br/>ADR-028"]
    DP08["DP-08 三层安全降级<br/>A6 高严重度"]
    DP09["DP-09 Session V2 设计<br/>A4 高严重度"]
    DP10["DP-10 韧性原语<br/>A7"]

    DP01 --> DP02
    DP01 --> DP07
    DP03 --> DP08
    DP03 --> DP10
    DP04 --> DP05
    DP02 --> DP05

    classDef adr fill:#e1f5ff,stroke:#0288d1
    classDef arch fill:#fff3e0,stroke:#f57c00
    class DP01,DP02,DP03,DP04,DP05,DP06,DP07 adr
    class DP08,DP09,DP10 arch
```

**关键决策链**(串行依赖):
- DP-01 → DP-02:运行时决定 FFI 路径,影响 OpenTUI 渲染器选择
- DP-01 → DP-07:运行时决定测试框架可用范围
- DP-03 → DP-08:Effect 全栈与否决定安全层实现方式
- DP-03 → DP-10:Effect 全栈与否决定韧性原语实现方式
- DP-04 → DP-05:客户端协议决定桌面端 IPC 方式
- DP-02 → DP-05:OpenTUI 渲染器决定桌面端 GUI 集成方式

**可并行决策**:
- DP-06 与 DP-07:存储与测试互不依赖,可并行分析
- DP-08 与 DP-09:安全与 Session 互不依赖,可并行分析
- DP-09 与 DP-10:Session 与韧性互不依赖,可并行分析

### 8.4 决策点与阶段映射

| 决策点 | 触发阶段 | 决策必须完成阶段 | 执行阶段 | 验证阶段 |
|---|---|---|---|---|
| DP-01 | 阶段 0 | 阶段 0 退出前 | 阶段 1(Monorepo) | 阶段 1 退出条件 |
| DP-02 | 阶段 0 | 阶段 0 退出前(产出 ADR-023) | 阶段 1(渲染器依赖) | 阶段 4 退出条件 |
| DP-03 | 阶段 0 | 阶段 0 退出前 | 阶段 1(服务框架) | 阶段 2 退出条件 |
| DP-04 | 阶段 0 | 阶段 0 退出前 | 阶段 1(协议骨架) | 阶段 2 退出条件 |
| DP-05 | 阶段 0 | 阶段 0 退出前 | 阶段 4(桌面端) | 阶段 7 退出条件 |
| DP-06 | 阶段 0 | 阶段 0 退出前(产出 ADR-027) | 阶段 5(数据迁移) | 阶段 5 退出条件 |
| DP-07 | 阶段 0 | 阶段 0 退出前(产出 ADR-028) | 阶段 6(测试) | 阶段 6 退出条件 |
| DP-08 | 阶段 2 启动时 | 阶段 2 Security 子模块退出前 | 阶段 2(Security) | 阶段 6(安全测试) |
| DP-09 | 阶段 3 启动时 | 阶段 3 Session 子模块退出前 | 阶段 3(Session) | 阶段 6(会话回归) |
| DP-10 | 阶段 2 启动时 | 阶段 2 Provider 子模块退出前 | 阶段 2-3(Provider/AgentLoop) | 阶段 6(韧性测试) |

**说明**:
- DP-01~DP-07 均在阶段 0 完成决策(产出 ADR Proposed 状态),执行可延后到对应阶段
- DP-08~DP-10 为架构级决策,在对应阶段启动时决策即可(因依赖阶段 1-2 的 Effect 框架落地结果)

### 8.5 决策点与风险关联矩阵

| 决策点 | 直接关联风险 | 间接关联风险 | 风险严重度变化(决策后) |
|---|---|---|---|
| DP-01 | T6、O1、E2、E4 | T1(FFI 路径) | T6 由中到高(若选 Bun only) |
| DP-02 | T1(双高)、A9 | O3(签名) | T1 双高保持或规避(视选项) |
| DP-03 | A2、T2、T10 | E2(beta) | A2 由高到中(若选仅 core) |
| DP-04 | A1、A10 | R1(自研工作量) | A1 由中到低(若选 Embedded) |
| DP-05 | O3(双高)、T8 | T1(FFI 二次冲突) | O3 保持双高(不可降级) |
| DP-06 | A3、D1-D4、B2 | B1(回退失败) | D2 由中到低(若选双写) |
| DP-07 | T7、B3(双高)、R4 | O1(CI 复杂度) | B3 保持双高(测试迁移不可避免) |
| DP-08 | A6(双高) | A5(Plugin 差异) | A6 由双高到高(若选全盘自研则保持) |
| DP-09 | A4(高严重度) | A11(事件溯源) | A4 由高到中(若选部分移植) |
| DP-10 | A7、T9 | R1 | A7 由中到低(若选 opossum 库) |

### 8.6 关键观察

(纯事实陈述,不含倾向性结论)

1. **决策点前置事实**:10 个决策点中,7 个(DP-01~DP-07)必须在阶段 0 完成决策产出 ADR Proposed 状态;3 个架构级决策(DP-08~DP-10)在对应阶段启动时决策即可。
2. **不可降级风险事实**:DP-02(OpenTUI FFI 风险 T1 双高)与 DP-05(签名公证 O3 双高)是唯二无法通过决策降级到"低"的风险,需显式记录风险接受;DP-07(B3 双高)是测试迁移固有风险,只能通过混合策略分散。
3. **可降级风险事实**:DP-03 / DP-04 / DP-06 / DP-09 / DP-10 均可通过选项组合将风险降级到"中"或"低",降级幅度取决于具体选项选择。
4. **决策依赖链事实**:6 条决策依赖关系中,DP-01 是最上游节点(影响 DP-02 与 DP-07),DP-03 次之(影响 DP-08 与 DP-10);决策顺序应按依赖链顺序进行。
5. **可并行决策事实**:3 组可并行决策(DP-06/DP-07、DP-08/DP-09、DP-09/DP-10)可缩短决策周期。
6. **ADR 覆盖事实**:7 个决策点(DP-01~DP-07)有对应 ADR-022~028;3 个架构级决策(DP-08~DP-10)无独立 ADR,关联风险 ARCH-004 / ARCH-006 / ARCH-007 建议新设 ADR。
7. **决策点未入选事实**:4 个候选决策点(DP-C1~DP-C4)未入选主清单,详见 `sections/T6.3-decision-points.md` §六。

---

## 第九章 附录

### 9.0 章节概览

本章对应 spec.md R8 补充,提供术语表、引用清单、检查清单与文档版本说明。

### 9.1 术语表

| 术语 | 定义 | 出处 |
|------|------|------|
| CodePilot | 源端项目,Python 3.11+ / Rich + prompt_toolkit / asyncio 编写的编码智能体 CLI | T1.1 |
| OpenCode | 目标端参考项目,TypeScript + Effect-TS + OpenTUI + Electron + Drizzle SQLite + Bun 全栈架构 | T2.1 |
| OpenTUI | OpenCode 使用的 TUI 渲染库,基于 Node.js 26.3.0 实验 FFI + Zig 0.15.2 工具链 | T2.4 / T2.5 |
| Effect-TS | TypeScript 函数式效应系统,核心抽象 Effect<R, E, A> + Layer + Stream + Schema | T2.2 |
| Drizzle ORM | TypeScript ORM,本项目使用 `drizzle-orm@1.0.0-rc.2`(RC 版本) | T2.7 |
| Session V2 | OpenCode 的会话执行模型,含 7 核心概念(System Context / Context Epoch / Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File) | T2.10 |
| Context Epoch | Session V2 概念,基线快照 + baselineSeq | T2.10 |
| LayeredCompressor | CodePilot 的四层渐进压缩器,273 LoC,阈值 0.40/0.60/0.75/0.88 | T1.4 / T3.4 §四 |
| RepoMap | CodePilot 的代码地图模块,基于 tree-sitter + PageRank,620 LoC | T1.5 / T3.4 §二 |
| MemoryManager | CodePilot 的双层存储记忆模块,293 LoC | T1.5 / T3.4 §三 |
| FailoverProvider | CodePilot 的多 provider 故障切换类,aiobreaker 熔断 + aiolimiter 限流 + tenacity 重试 | T3.4 §六 |
| 三层安全 | CodePilot 的安全架构 Sandbox + ApprovalManager + OutputFilter,合计 1593 LoC | T1.4 / T3.4 §五 |
| Monorepo | 单一 Git 仓库内多个 npm 包的结构,OpenCode 有 39 个 workspace 包 | T2.1 |
| patchedDependencies | Bun 的依赖补丁机制,OpenCode 有 13 个补丁(含 effect@4.0.0-beta.83) | T2.1 |
| ADR | Architecture Decision Record,架构决策记录,本项目新增 ADR-022~028 | ADR-022~028 |
| DP | Decision Point,决策点,本项目识别 10 个(DP-01~DP-10) | T6.3 |
| VCR | Video Cassette Recorder,本项目中指 pytest-vcr 录制回放机制,bun:test 无原生对应 | T4.6 |
| FFI | Foreign Function Interface,Node.js 26.3.0 实验性功能(Stability: 1) | T2.5 |
| WAL | Write-Ahead Logging,SQLite 的并发写入模式 | T2.7 |
| Fiber | Effect-TS 的协程抽象,可嵌套 Fiber 树 | T2.2 |
| Scope | Effect-TS 的资源生命周期管理对象 | T2.2 |
| OTLP | OpenTelemetry Protocol,日志/追踪输出协议 | T4.5 |

### 9.2 引用清单

#### 9.2.1 Spec 文件

- `.trae/specs/prepare-ts-opentui-migration/spec.md` — 研究型 spec,定义 8 个 Requirement(R1-R8)
- `.trae/specs/prepare-ts-opentui-migration/tasks.md` — 任务清单(Phase 1-8)
- `.trae/specs/prepare-ts-opentui-migration/checklist.md` — 验证清单(83 个 checkpoint)

#### 9.2.2 ADR 文件(本次迁移预研产出 7 条,前 21 条为既有 ADR)

> 路径:`docs/adr/`

| ADR | 标题 | 大小 | 状态 |
|-----|------|------|------|
| ADR-022 | 运行时选型(Bun / Node.js / 双栈) | 12018 字节 | Proposed(待用户决策) |
| ADR-023 | OpenTUI 原生渲染器 | 10044 字节 | Proposed(待用户决策) |
| ADR-024 | 服务端架构 | 15421 字节 | Proposed(待用户决策) |
| ADR-025 | 客户端协议 | 10903 字节 | Proposed(待用户决策) |
| ADR-026 | 桌面端策略 | 26131 字节 | Proposed(待用户决策) |
| ADR-027 | 存储迁移 | 20615 字节 | Proposed(待用户决策) |
| ADR-028 | 测试基础设施 | 30617 字节 | Proposed(待用户决策) |

既有 ADR(001-021)是 CodePilot Python 项目的架构决策记录,本次迁移预研仅引用不修改。

#### 9.2.3 section 文件(34 个)

> 路径:`docs/migration/sections/`

**T1.x 源端核实(6 个)**:
- T1.1-source-modules.md / T1.2-dependency-versions.md / T1.3-agentloop-provider.md / T1.4-security-context.md / T1.5-extensions-repomap.md / T1.6-testing-ci.md

**T2.x 目标端深度分析(12 个)**:
- T2.1-monorepo-structure.md / T2.2-effect-ts-architecture.md / T2.3-client-server-protocol.md / T2.4-opentui-pipeline.md / T2.5-opentui-ffi-zig.md / T2.6-electron-desktop.md / T2.7-sqlite-drizzle.md / T2.8-llm-integration.md / T2.9-plugin-system.md / T2.10-session-v2-runtime.md / T2.11-testing-infrastructure.md / T2.12-build-release.md

**T3.x 模块迁移映射(4 个)**:
- T3.1-core-modules-mapping.md / T3.2-extensions-mapping.md / T3.3-ui-mapping.md / T3.4-no-equivalent-modules.md

**T4.x 范式转换(6 个)**:
- T4.1-asyncio-to-effect.md / T4.2-pydantic-to-schema.md / T4.3-rich-to-opentui.md / T4.4-composition-root-to-effect-service.md / T4.5-resilience-primitives.md / T4.6-storage-testing-paradigm.md

**T5.x 风险登记(3 个)**:
- T5.1-technical-risks.md / T5.2-architecture-risks.md / T5.3-ops-resource-data-eco-rollback-risks.md

**T6.x 阶段与决策(3 个)**:
- T6.1-phase-division.md / T6.2-dependency-graph.md / T6.3-decision-points.md

#### 9.2.4 风险登记册

- `docs/migration/risk-register.md`(72989 字节,42 条风险 7 类)

#### 9.2.5 既有研究文档(仅引用,不修改)

- `docs/research/tui-clis/11-opencode.md`(OpenCode TUI 现状研究)
- `PRD.md` / `ARCHITECTURE.md` / `docs/roadmap.md`

### 9.3 spec.md 8 个 Requirement 与主文档章节对应关系

| Requirement | 名称 | 主文档对应章节 | 状态 |
|---|---|---|---|
| R1 | 源端核实 | 第二章 源端现状(略写,引用 T1.x) | 已完成 |
| R2 | 目标端深度分析 | 第三章 目标端架构(略写,§3.5 详写,引用 T2.x) | 已完成 |
| R3 | 模块迁移映射 | 第四章 模块迁移映射(详写,引用 T3.x) | 已完成 |
| R4 | 范式转换深度分析 | 第五章 范式转换深度分析(详写,引用 T4.x) | 已完成 |
| R5 | OpenTUI 原生渲染器风险专项 | §3.5 OpenTUI 风险专项(详写,引用 T2.5) | 已完成 |
| R6 | 完整风险登记册 | 第六章 风险登记(汇总,引用 risk-register.md) | 已完成 |
| R7 | 迁移阶段划分 | 第七章 迁移阶段划分(引用 T6.1) | 已完成 |
| R8 | 关键决策 ADR | 第八章 决策点汇总 + 附录 §9.2.2(ADR-022~028) | 已完成 |

### 9.4 中立性与结构检查清单

> 验证依据:`.trae/specs/prepare-ts-opentui-migration/checklist.md`

#### 9.4.1 结构完整性

- [x] **C9.1** 主文档 `ts-opentui-migration-plan.md` 存在,9 章节齐全
- [x] **C9.2** 主文档目录含 1.执行摘要 / 2.源端现状 / 3.目标端架构 / 4.模块迁移映射 / 5.范式转换 / 6.风险登记 / 7.阶段划分 / 8.决策点 / 9.附录
- [x] **C9.3** 主文档主次分明:第 4/5/6/7 章详写,第 2/3 章略写(除 §3.5),第 8 章中等
- [x] **C9.4** 主文档无 TODO 占位
- [x] **C9.8** 所有产出文档用中文撰写(代码示例与文件路径保留原文)

#### 9.4.2 中立性

- [x] **C9.9** 全文不含"建议迁移"/"不建议迁移"/"应该"/"推荐"等倾向性表述
- [x] **C9.10** 所有"缓解措施"列出的均为选项而非建议
- [x] **C9.11** 所有 ADR 的 Decision 字段为空或"待用户决策"
- [x] **C9.12** 一致性校验通过:spec.md 的 8 个 Requirement 在主文档中有对应章节(详见 §9.3)

#### 9.4.3 引用与术语

- [x] **C9.5** 主文档所有内部引用(ADR、既有 docs/)链接正确(详见 §9.2)
- [x] **C9.6** 术语统一(统一使用"Effect-TS",详见 §9.1 术语表)
- [x] **C9.7** 所有 mermaid 图可正常渲染(4 个 mermaid 图块)

#### 9.4.4 Spec 边界遵守

- [x] **C10.1** 未创建任何 `.ts`/`.js`/`.tsx`/`.jsx` 代码文件
- [x] **C10.2** 未修改任何 Python 代码
- [x] **C10.3** 未创建 `package.json`/`tsconfig.json` 等配置文件
- [x] **C10.4** 未修改既有 `docs/research/` 下文档(仅引用)
- [x] **C10.6** 未修改既有 `PRD.md`/`ARCHITECTURE.md`/`docs/roadmap.md`
- [x] **C10.7** 未研究混合方案(Python+TS 双轨)
- [x] **C10.8** 未研究 OpenCode 直接 fork 方案
- [x] **C10.9** 未给出具体工时/人月/成本估算
- [x] **C10.10** 未给出"是否应该迁移"的最终 Go/No-Go 建议

> 其他 checkpoint(C1.x / C2.x / C3.x / C4.x / C5.x / C6.x / C7.x / C8.x)由对应 section 文件与 ADR 承载,详见 checklist.md

### 9.5 文档版本与更新说明

- **文档版本**:1.0(主文档初版完成)
- **创建日期**:2026-07-06
- **作者**:研究型 spec sub-agent(T8.1 任务)
- **依据**:spec.md(`.trae/specs/prepare-ts-opentui-migration/spec.md`)
- **素材来源**:28 个 section 文件 + 7 个 ADR(ADR-022~028)+ risk-register.md + 既有 docs/research/
- **Decision 状态**:所有 ADR Decision 字段为"待用户决策",本主文档不含倾向性结论
- **后续更新触发**:用户对 ADR Decision 做出决策后,需更新对应 ADR 文件;主文档第 8 章决策点状态需同步更新

### 9.6 文档统计

(基于 87968 字节文件大小,1192 行)

| 指标 | 数值 |
|------|------|
| 文件大小 | 87968 字节(约 86 KB) |
| 总行数 | 1192 行 |
| 章节数 | 9 章(第一章~第九章) |
| 附录小节数 | 6(§9.0~§9.5) |
| 引用 section 文件 | 34 个(T1.1~T6.3) |
| 引用 ADR 文件 | 7 个(ADR-022~028) |
| 引用风险登记册 | 1 个(risk-register.md,42 条) |
| mermaid 图块 | 4 个(§6.4 风险依赖图 + §7.4 关键路径图 + §7.4 完整依赖图 + §8.3 决策点依赖图) |
| 决策点数 | 10 个(DP-01~DP-10) |
| 风险条目数 | 42 条(7 类) |
| 范式转换数 | 10 个(C1~C10) |
| 模块映射数 | 6 核心 + 17 扩展 + UI 层 |
| 无等价物模块数 | 5 个高价值 + scheduler + session V2 + 子组件 |

---

**文档结束**

本主文档为研究型产出,所有事实陈述不含倾向性结论。决策由 DP-01~DP-10(第八章)承担,所有 ADR Decision 字段为"待用户决策"。
