# Tasks — 迁移至 TS+OpenTUI+Electron 桌面架构预研

> 本 spec 为研究型,所有任务产出 markdown 文档而非代码。
> 任务顺序按依赖关系组织,Phase 间存在显式依赖,Phase 内任务可并行。
> 每个 Task 标注 `[D]` 表示可委派给 sub-agent,`[M]` 表示必须主 agent 整合。

---

## Phase 1: 源端(CodePilot Python)现状核实 [D]

> **目标**: 以既有 [00-baseline-codepilot.md](file:///d:/Project/编码智能体CLI/docs/research/coding-agents-core/00-baseline-codepilot.md) 为起点,重新核实 17 个模块的实际状态。
> **依赖**: 无
> **可并行**: Phase 1 内所有任务可并行执行

- [x] **T1.1** 模块清单与代码量核实
  - 读取 `src/codepilot/` 全部子目录,统计每个模块的文件数与代码行数
  - 与 `00-baseline-codepilot.md` 中的模块清单比对,标注新增/删除/重命名的模块
  - **Deliverable**: 迁移计划文档"源端现状核实表"前半部分(模块名 | 文件数 | LoC | 既有调研陈述 | 实际核实 | 差异)
  - **Verify**: 表格覆盖全部 17 个模块,差异列不为空

- [x] **T1.2** 关键依赖版本核实
  - 读取 `pyproject.toml` 与 `packages/*/pyproject.toml`
  - 核实 openai/anthropic/pydantic/structlog/tiktoken/tree-sitter/networkx/httpx/markdownify/mcp 等依赖的实际版本
  - 与既有调研陈述比对
  - **Deliverable**: 迁移计划文档"源端依赖版本核实表"
  - **Verify**: 表格覆盖至少 15 个核心依赖

- [x] **T1.3** AgentLoop 与 Provider 接口核实
  - 读取 `src/codepilot/agent/loop.py`、`agent/pipeline.py`、`providers/base.py`、`providers/_impl/anthropic.py`、`providers/_impl/_sse_parser.py`
  - 核实 AgentEvent 类型、chat() 签名、流式处理、tool_call 处理逻辑
  - 标注与既有调研陈述的差异(尤其 FailoverProvider、Pipeline、agents_loader 等较新模块)
  - **Deliverable**: 迁移计划文档"AgentLoop/Provider 接口核实"小节
  - **Verify**: 包含实际接口签名引用与差异说明

- [x] **T1.4** 安全层与上下文压缩实际实现核实
  - 读取 `src/codepilot/security/`(sandbox/command_filter/approval/ssrf/paths)、`context/`(compressor/layered_compressor/manager)
  - 核实安全校验链顺序、四层压缩策略的实际阈值与实现
  - 标注与既有调研陈述的差异
  - **Deliverable**: 迁移计划文档"安全与压缩实现核实"小节
  - **Verify**: 包含校验链流程图与压缩阈值表

- [x] **T1.5** RepoMap 与扩展模块核实
  - 读取 `src/codepilot/repomap/`、`memory/`、`session/`、`git/`、`hooks/`、`mcp/`、`subagent/`、`skills/`、`plugin/`、`scheduler/`、`browser/`、`lsp/`、`telemetry/`、`testing/`
  - 核实每个扩展模块的实现状态(完整/部分/占位)
  - 重点关注 RepoMap 的 tree-sitter + networkx PageRank 实现细节
  - **Deliverable**: 迁移计划文档"扩展模块核实"小节
  - **Verify**: 每个 extension 模块有实现状态标注

- [x] **T1.6** 测试与 CI 现状核实
  - 读取 `tests/`、`.github/workflows/ci.yml`、`.github/workflows/release.yml`、`Makefile`、`coverage.json`、`test_complex/`
  - 统计测试文件数、测试用例数、覆盖率
  - 核实 CI 矩阵(平台/Python 版本)
  - **Deliverable**: 迁移计划文档"测试与 CI 现状"小节
  - **Verify**: 包含测试统计表与 CI 矩阵描述

---

## Phase 2: 目标端(OpenCode 全栈)深度分析 [D]

> **目标**: 深度分析 OpenCode 全栈架构,填补既有调研空白(Electron/FFI/Effect-TS 全栈)。
> **依赖**: 无(可与 Phase 1 并行)
> **可并行**: Phase 2 内所有任务可并行执行
> **参考源**: `opencode-temp/repo/` 为本地完整 OpenCode 源码

- [x] **T2.1** Monorepo 结构与包依赖分析
  - 读取 `opencode-temp/repo/package.json`、`turbo.json`、`packages/*/package.json`
  - 产出包依赖关系图(packages 之间的 runtime/dev 依赖)
  - 标注每个包的职责(从 README/AGENTS.md 提取)
  - **Deliverable**: 迁移计划文档"OpenCode Monorepo 结构"小节
  - **Verify**: 包含包依赖关系图与每个包的职责说明

- [x] **T2.2** Effect-TS 架构与服务组合分析
  - 读取 `packages/core/src/`、`packages/server/src/`、`packages/opencode/src/`(若存在)
  - 分析 Effect Service、Layer、Schema、Stream 的使用模式
  - 分析依赖注入方式(对比 CodePilot 的组合根)
  - 参考 `CONTEXT.md` 中 V2 Session Core 的设计规则
  - **Deliverable**: 迁移计划文档"Effect-TS 架构"小节
  - **Verify**: 包含 Service/Layer 使用示例与组合根对比

- [x] **T2.3** Client-Server 协议与 SDK 设计分析
  - 读取 `packages/schema/`、`packages/protocol/`(若独立)、`packages/server/src/api.ts`、`packages/client/`、`packages/sdk/`
  - 分析 HttpApi 定义、SDK Contract IR、Effect vs Promise 客户端、Embedded OpenCode 模式
  - 参考 `CONTEXT.md` 中 "Client contract architecture" 与 `AGENTS.md` 中依赖方向规则
  - **Deliverable**: 迁移计划文档"Client-Server 协议"小节
  - **Verify**: 包含协议分层图与 Embedded vs Networked 对比

- [x] **T2.4** OpenTUI 渲染管线分析(复用+核实)
  - 复用 [docs/research/tui-clis/11-opencode.md](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) 维度 1-12
  - 核实 `packages/tui/package.json` 中 `@opentui/*` 版本是否变化
  - 核实 `packages/tui/src/app.tsx` 入口与 Provider 嵌套是否变化
  - **Deliverable**: 迁移计划文档"OpenTUI 渲染管线"小节(引用既有调研 + 差异核实)
  - **Verify**: 标注与既有调研的差异(若有)

- [x] **T2.5** OpenTUI 原生渲染器工具链专项(关键风险) [M]
  - 调研 Node.js 26.3.0 实验性 FFI 的当前状态(2026-07): 发布版本、稳定性、API 文档
  - 调研 OpenTUI 对 FFI 的具体依赖(哪些 Renderable 需要 native?是否可选?)
  - 调研 Zig 工具链要求: 版本、安装方式、构建产物(预编译 vs 源码)
  - 调研跨平台支持(Linux/macOS/Windows)与 CI 影响
  - 调研降级方案(纯 JS 模式是否可用、性能损失)
  - 调研 OpenTUI 路线图(是否计划移除 FFI 依赖)
  - **Deliverable**: 迁移计划文档"OpenTUI 原生渲染器风险专项"章节 + ADR-023 草稿
  - **Verify**: 章节包含 FFI/Zig/降级/路线图 4 个子节;ADR-023 Options 至少 3 个

- [x] **T2.6** Electron 桌面集成分析
  - 读取 `packages/desktop/`(README + AGENTS.md)
  - 调研 OpenCode 桌面端现状(是否已实现?计划中?)
  - 分析 Electron 与 server 的通信方式(IPC?HTTP?)
  - 对比 Tauri(用户已倾向 Electron,但需核实理由是否成立)
  - **Deliverable**: 迁移计划文档"Electron 桌面集成"小节
  - **Verify**: 包含 OpenCode 桌面端现状 + Electron vs Tauri 对比表

- [x] **T2.7** SQLite + Drizzle 存储分析
  - 读取 `packages/core/src/`(查找 drizzle schema)、`packages/server/src/`
  - 分析表结构(sessions/messages/tools/projects 等)
  - 分析迁移机制(drizzle-kit)
  - 对比 CodePilot 的 JSON/JSONL 存储(语义差异、查询能力、事务)
  - **Deliverable**: 迁移计划文档"SQLite+Drizzle 存储"小节
  - **Verify**: 包含表结构概要与 JSON→SQLite 迁移影响分析

- [x] **T2.8** LLM 集成与 Provider 抽象分析
  - 读取 `packages/llm/src/`、`packages/schema/src/llm.ts`
  - 分析 OpenCode 的 LLM 抽象(llm.stream、Provider 适配)
  - 对比 CodePilot 的 BaseProvider + AgentEvent
  - 参考 `CONTEXT.md` 中 "Model Request Options" / "Generation Controls" / "Native Continuation Metadata"
  - **Deliverable**: 迁移计划文档"LLM 集成"小节
  - **Verify**: 包含 Provider 抽象对比表

- [x] **T2.9** Plugin 系统分析
  - 读取 `packages/plugin/src/`、`packages/core/src/skill.ts`(若存在)
  - 分析 Plugin Host、transform API、运行时隔离
  - 对比 CodePilot 的 `plugin/` 占位实现
  - **Deliverable**: 迁移计划文档"Plugin 系统"小节
  - **Verify**: 包含 Plugin Host 架构图

- [x] **T2.10** Session V2 Runtime 分析
  - 精读 `opencode-temp/repo/CONTEXT.md`(已读取,需深度分析)
  - 分析 System Context / Context Epoch / Provider Turn / Session Drain 概念
  - 对比 CodePilot 的 SessionManager + ContextManager
  - 评估 V2 设计对迁移的影响(是否需要全盘采用?)
  - **Deliverable**: 迁移计划文档"Session V2 Runtime"小节
  - **Verify**: 包含 V2 概念图与 CodePilot 现状对比

- [x] **T2.11** 测试基础设施分析
  - 读取 `packages/tui/test/`、`packages/*/test/`、`perf/`
  - 分析 bun:test 用法、testRender、mock 策略(createFetch/createEventSource)
  - 对比 CodePilot 的 pytest + VCR
  - **Deliverable**: 迁移计划文档"测试基础设施"小节
  - **Verify**: 包含测试框架对比表

- [x] **T2.12** 构建与发布流程分析
  - 读取 `turbo.json`、`sst.config.ts`、`nix/opencode.nix`、`script/publish.ts`、`script/release`、`.github/workflows/`
  - 分析 Bun+Turbo+SST+Nix 构建链
  - 分析跨平台二进制发布(签名、公证、安装脚本)
  - 对比 CodePilot 的 pip/Makefile/CI
  - **Deliverable**: 迁移计划文档"构建与发布"小节
  - **Verify**: 包含构建链流程图与发布流程对比

---

## Phase 3: 模块逐项迁移映射 [D]

> **目标**: 产出 17 个模块的逐项迁移映射表
> **依赖**: Phase 1 + Phase 2 完成
> **可并行**: T3.1/T3.2/T3.3 可并行,T3.4 需在前三者完成后

- [x] **T3.1** 核心模块迁移映射
  - 模块: providers/、agent/、tools/、security/、context/、config/
  - 每个模块产出映射条目(源端 | 目标端 | 范式差异 | 难度 | 风险)
  - **Deliverable**: 迁移计划文档"核心模块迁移映射表"
  - **Verify**: 覆盖 6 个核心模块,每模块 5 个字段完整

- [x] **T3.2** 扩展模块迁移映射
  - 模块: session/、memory/、repomap/、git/、hooks/、mcp/、subagent/、skills/、plugin/、scheduler/、browser/、lsp/、telemetry/、testing/、cost/、db/、audit/
  - 每个模块产出映射条目
  - **Deliverable**: 迁移计划文档"扩展模块迁移映射表"
  - **Verify**: 覆盖全部 17 个扩展模块

- [x] **T3.3** UI 层迁移映射
  - 模块: ui/、commands/、app.py、_repl.py、cli.py
  - 映射到 OpenTUI/SolidJS 的组件结构
  - 标注 Rich Live → OpenTUI renderer、prompt_toolkit → OpenTUI textarea 的对应关系
  - **Deliverable**: 迁移计划文档"UI 层迁移映射表"
  - **Verify**: 包含 Rich/prompt_toolkit → OpenTUI/SolidJS 的元素对照表

- [x] **T3.4** 无等价物模块标注 [M]
  - 综合 T3.1-T3.3,标注迁移难度为 🔴 的模块
  - 重点关注: RepoMap(tree-sitter+PageRank)、MemoryManager(双层+SQLite+filelock)、LayeredCompressor(四层渐进)、三层安全、FailoverProvider
  - 对每个无等价物模块,分析自研成本与替代方案
  - **Deliverable**: 迁移计划文档"无等价物模块分析"小节
  - **Verify**: 至少标注 3 个无等价物模块,每个含自研成本与替代方案分析

---

## Phase 4: 范式转换深度分析 [D]

> **目标**: 深度分析 10 个范式转换的技术含义
> **依赖**: Phase 1 + Phase 2 完成
> **可并行**: 所有任务可并行

- [x] **T4.1** asyncio → Effect-TS 转换分析
  - 协程/Task、Stream(对比 asyncio.Queue/AsyncIterator)、错误传播(try/except vs Effect.fail)、资源管理、取消语义
  - 代码片段对比(Python 示例 vs TS 示例)
  - **Deliverable**: 迁移计划文档"asyncio→Effect-TS"小节
  - **Verify**: 包含概念对照表 + 代码片段对比 + 陷阱说明

- [x] **T4.2** Pydantic v2 → Effect Schema 转换分析
  - 模型定义、运行时校验、JSON Schema 生成、SecretStr、嵌套模型、自定义校验器
  - 代码片段对比
  - **Deliverable**: 迁移计划文档"Pydantic→Schema"小节
  - **Verify**: 包含 BaseModel→Schema.Struct 对照表

- [x] **T4.3** Rich+prompt_toolkit → OpenTUI+SolidJS 转换分析
  - 渲染模型(命令式 Panel.update→声明式 JSX)、状态管理(无→细粒度响应式)、键位映射、布局、流式输出
  - 代码片段对比(Python Rich Panel vs TSX Component)
  - **Deliverable**: 迁移计划文档"Rich→OpenTUI"小节
  - **Verify**: 包含渲染模型对比图

- [x] **T4.4** 组合根 → Effect Service/Layer 转换分析
  - 依赖注入方式(App.__init__ 显式组装→Effect Service 提供)、测试替换(MagicMock→Layer 替换)、生命周期
  - 代码片段对比
  - **Deliverable**: 迁移计划文档"组合根→Effect Service"小节
  - **Verify**: 包含 DI 方式对比表

- [x] **T4.5** 韧性原语转换分析
  - tenacity→Effect 重试、aiobreaker→Effect 熔断、aiolimiter→Effect 限流
  - 代码片段对比
  - **Deliverable**: 迁移计划文档"韧性原语转换"小节
  - **Verify**: 包含三组原语对照

- [x] **T4.6** 存储与测试范式转换分析
  - JSON/JSONL→Drizzle SQLite、structlog→Effect Logging/Tracing、pytest→bun:test、VCR 迁移
  - 代码片段对比
  - **Deliverable**: 迁移计划文档"存储与测试范式转换"小节
  - **Verify**: 包含数据模型映射表 + 测试框架对比表

---

## Phase 5: 风险评估 [D]

> **目标**: 产出完整风险登记册
> **依赖**: Phase 1-4 完成(风险识别需基于前述分析)
> **可并行**: T5.1-T5.3 可并行,T5.4 需在前三者完成后

- [x] **T5.1** 技术风险识别
  - 类别: FFI/Zig 工具链、Effect-TS 学习曲线、OpenTUI 成熟度、Electron 体积、跨平台兼容、Bun vs Node 兼容性
  - **Deliverable**: 迁移计划文档"技术风险"小节
  - **Verify**: 至少 6 个技术风险条目,每条含 5 字段(描述/影响/概率/严重度/缓解选项)

- [x] **T5.2** 架构风险识别
  - 类别: client-server 与单进程原则冲突、Effect-TS 全栈锁定、SQLite vs JSON 语义损失、OpenCode V2 设计耦合、Plugin 隔离模型差异
  - **Deliverable**: 迁移计划文档"架构风险"小节
  - **Verify**: 至少 5 个架构风险条目

- [x] **T5.3** 运维/资源/数据/生态/回退风险识别
  - 运维: 构建链复杂度、发布流程、CI 矩阵、签名公证
  - 资源: 重写工作量、团队技能转型、文档同步成本
  - 数据: 既有用户会话/记忆迁移、配置文件兼容
  - 生态: OpenTUI/Effect-TS/SolidJS 社区活跃度
  - 回退: 中途受阻能否回退到 Python 版本
  - **Deliverable**: 迁移计划文档"运维/资源/数据/生态/回退风险"小节
  - **Verify**: 每类至少 3 个风险条目

- [x] **T5.4** 风险登记册整合 [M]
  - 整合 T5.1-T5.3,统一格式
  - 按严重度×概率排序
  - 标注需要专属 ADR 的风险(如 FFI/Zig → ADR-023)
  - **Deliverable**: 迁移计划文档附录"风险登记册"或独立文档 `docs/migration/risk-register.md`
  - **Verify**: 登记册按统一格式,排序合理,ADR 关联正确

---

## Phase 6: 迁移阶段划分与里程碑 [D]

> **目标**: 产出阶段 0-7 的划分方案
> **依赖**: Phase 1-5 完成
> **可并行**: T6.1/T6.2 部分并行,T6.3 依赖前两者

- [x] **T6.1** 阶段划分方案
  - 阶段 0: 预研与决策(本 spec)
  - 阶段 1: 基础设施搭建(Monorepo 骨架、构建链、CI、Effect-TS 服务框架)
  - 阶段 2: 核心模块迁移(Provider/AgentLoop/Tools/Security/Context)
  - 阶段 3: 扩展模块迁移(Session/Memory/RepoMap/Git/Hooks/MCP)
  - 阶段 4: UI 层迁移(OpenTUI TUI + Electron 桌面)
  - 阶段 5: 数据迁移与兼容(JSON→SQLite、会话迁移工具)
  - 阶段 6: 测试与质量(测试迁移、性能基准、用户验收)
  - 阶段 7: 发布与切换(打包、分发、文档、Python 弃用策略)
  - 每阶段包含: 目标、依赖前置、退出条件、决策点、工作规模粒度
  - **Deliverable**: 迁移计划文档"迁移阶段划分"小节
  - **Verify**: 覆盖阶段 0-7,每阶段 5 字段完整

- [x] **T6.2** 阶段依赖关系图
  - 产出阶段间的依赖关系图(mermaid)
  - 标注可并行的阶段与串行依赖
  - 标注关键路径
  - **Deliverable**: 迁移计划文档"阶段依赖关系图"小节
  - **Verify**: 包含 mermaid 图与关键路径标注

- [x] **T6.3** 决策点与触发条件
  - 列出迁移过程中需要用户决策的关键点(非 Go/No-Go,而是各阶段退出条件)
  - 每个决策点标注: 触发条件、可选选项、影响范围
  - **Deliverable**: 迁移计划文档"决策点与触发条件"小节
  - **Verify**: 至少 8 个决策点,每个含 3 字段

---

## Phase 7: 关键决策 ADR 撰写 [D]

> **目标**: 产出 ADR-022 至 ADR-028(至少 7 条)
> **依赖**: Phase 2 + Phase 5 完成(ADR 需基于技术与风险分析)
> **可并行**: 所有 ADR 可并行撰写
> **格式**: 遵循 [docs/adr/](file:///d:/Project/编码智能体CLI/docs/adr/) 既有格式
> **重要**: Decision 字段留空或标注"待用户决策",本 spec 不给建议

- [x] **T7.1** ADR-022 运行时选型(Bun vs Node.js vs 双栈)
  - Context: OpenCode 使用 Bun,但 FFI 依赖 Node.js 26.3.0
  - Options: 仅 Bun / 仅 Node.js / Bun+Node 双栈 / 等待 Bun 支持 FFI
  - **Deliverable**: `docs/adr/022-runtime-selection.md`
  - **Verify**: Options 至少 3 个,Decision 留空

- [x] **T7.2** ADR-023 OpenTUI 原生渲染器依赖策略
  - Context: T2.5 专项分析结果
  - Options: 接受 FFI+Zig / 降级纯 JS / 切换 Ink / 等待 OpenTUI 移除 FFI
  - **Deliverable**: `docs/adr/023-opentui-native-renderer.md`
  - **Verify**: Options 至少 3 个,引用 T2.5 分析

- [x] **T7.3** ADR-024 服务端架构选型(Effect-TS 全栈 vs 精简 TS)
  - Context: OpenCode 全栈使用 Effect-TS,学习曲线高
  - Options: 全盘 Effect-TS / 精简 TS+手写 DI / Effect-TS 仅核心层
  - **Deliverable**: `docs/adr/024-server-architecture.md`
  - **Verify**: Options 至少 2 个,含学习曲线分析

- [x] **T7.4** ADR-025 客户端协议选型
  - Context: OpenCode HttpApi+SDK+Embedded 模式
  - Options: 全盘采用 OpenCode 协议 / 自研精简协议 / Embedded-only
  - **Deliverable**: `docs/adr/025-client-protocol.md`
  - **Verify**: Options 至少 2 个

- [x] **T7.5** ADR-026 桌面端策略
  - Context: 用户倾向 Electron,但需核实
  - Options: Electron / Tauri / 仅 TUI(无桌面) / 延后桌面
  - **Deliverable**: `docs/adr/026-desktop-strategy.md`
  - **Verify**: Options 至少 3 个,含 Electron vs Tauri 对比

- [x] **T7.6** ADR-027 存储迁移策略
  - Context: CodePilot JSON/JSONL → OpenCode Drizzle SQLite
  - Options: 全盘 Drizzle / 保留 JSON 兼容层 / 双写过渡 / 数据迁移工具
  - **Deliverable**: `docs/adr/027-storage-migration.md`
  - **Verify**: Options 至少 2 个,含数据迁移路径分析

- [x] **T7.7** ADR-028 测试基础设施迁移
  - Context: pytest+VCR → bun:test+VCR
  - Options: 全盘 bun:test / 保留 pytest+ts 兼容 / 混合策略
  - **Deliverable**: `docs/adr/028-testing-infrastructure.md`
  - **Verify**: Options 至少 2 个,含测试覆盖迁移分析

---

## Phase 8: 最终交付物整合 [M]

> **目标**: 整合所有研究产出为完整迁移计划文档
> **依赖**: Phase 1-7 全部完成
> **可并行**: 不可并行,必须主 agent 整合

- [x] **T8.1** 迁移计划主文档整合
  - 整合 Phase 1-6 的所有产出为 `docs/migration/ts-opentui-migration-plan.md`
  - 目录: 1.执行摘要 2.源端现状 3.目标端架构 4.模块迁移映射 5.范式转换 6.风险登记 7.阶段划分 8.决策点 9.附录
  - 确保主次分明(模块映射/范式/风险为详,源端/目标端现状为略)
  - **Deliverable**: `docs/migration/ts-opentui-migration-plan.md`
  - **Verify**: 文档结构完整,引用的 ADR 编号正确,无 TODO 占位

- [x] **T8.2** 附录与交叉引用检查
  - 检查所有内部引用(spec.md、tasks.md、checklist.md、ADR、既有 docs/)的链接正确性
  - 检查术语一致性(如 "Effect-TS" vs "EffectTS")
  - 检查图表(mermaid)渲染
  - **Deliverable**: 主文档的修订
  - **Verify**: 无失效链接,术语统一

- [x] **T8.3** 最终一致性校验
  - 核对 spec.md 中的 8 个 Requirement 是否全部在主文档中有对应章节
  - 核对 tasks.md 中所有任务的 Deliverable 是否已产出
  - 核对 checklist.md 中所有 checkpoint 是否可验证
  - **Deliverable**: 一致性校验报告(可合并入主文档或独立)
  - **Verify**: 一致性校验通过,无遗漏

---

## Task Dependencies

```
Phase 1 (源端核实) ──┐
                     ├──> Phase 3 (模块映射) ──┐
Phase 2 (目标端分析) ─┘                         ├──> Phase 5 (风险) ──> Phase 6 (阶段划分) ──┐
                     └──> Phase 4 (范式转换) ──┘                                          ├──> Phase 8 (整合)
Phase 5 + Phase 2 ──> Phase 7 (ADR) ────────────────────────────────────────────────────┘
```

- **Phase 1 & Phase 2 可并行**(无相互依赖)
- **Phase 3 & Phase 4 依赖 Phase 1+2**(映射与转换需基于两端事实)
- **Phase 5 依赖 Phase 1-4**(风险识别需基于前述分析)
- **Phase 6 依赖 Phase 1-5**(阶段划分需基于风险)
- **Phase 7 依赖 Phase 2+5**(ADR 需基于技术与风险分析)
- **Phase 8 依赖 Phase 1-7**(整合所有产出)

---

## 并行执行建议

考虑到 spec 模式要求"无依赖任务应并行处理",建议:

1. **第一波并行**: Phase 1 全部 + Phase 2 全部(12+6=18 个 sub-agent)
2. **第二波并行**: Phase 3 全部 + Phase 4 全部(4+6=10 个 sub-agent)
3. **第三波并行**: Phase 5 全部 + Phase 7 全部(4+7=11 个 sub-agent,Phase 7 可基于 Phase 2 已完成部分提前启动)
4. **第四波**: Phase 6(3 个 sub-agent)
5. **第五波**: Phase 8(主 agent 整合,不可委派)

实际执行时受 sub-agent 并发上限约束,可按波次分批调度。
