# 迁移至 TS+OpenTUI+Electron 桌面架构预研 Spec

> **change-id**: `prepare-ts-opentui-migration`
> **类型**: 研究型 spec(不产出代码,产出迁移计划文档与 ADR)
> **状态**: 待审批

---

## Why

CodePilot 当前是 Python 3.11+ / Rich + prompt_toolkit / asyncio 单进程本地 CLI 编码智能体(详见 [PRD.md](file:///d:/Project/编码智能体CLI/PRD.md) 与 [ARCHITECTURE.md](file:///d:/Project/编码智能体CLI/ARCHITECTURE.md))。用户决定将其迁移至 OpenCode 风格的全栈架构:

```
[OpenTUI Terminal] ──┐
                     ├── [TypeScript Agent Server] ←→ [LLM APIs]
[Electron Desktop] ──┘         │
                          [SQLite DB]
```

迁移涉及语言(Python→TS)、UI 栈(Rich/prompt_toolkit→OpenTUI/SolidJS)、运行时(asyncio→Effect-TS/Bun)、部署形态(单进程 CLI→client-server + 桌面)、存储(JSON/JSONL→Drizzle SQLite)的全面切换,且 OpenTUI 原生渲染器存在已知的硬性约束(Node.js 26.3.0 实验性 FFI + Zig 工具链)。迁移难度极高,必须先进行专业、深入、全面的研究才能启动实施。

**本 spec 的目的**: 通过系统性研究产出一份完整的迁移计划文档与一组关键决策 ADR,使后续迁移实施有据可依。**本 spec 不产出任何迁移代码,也不给出"是否应该迁移"的最终建议**——仅呈现事实、对比、风险与路径供决策。

### 与既有调研的关系

- 已有 [docs/research/coding-agents-core/](file:///d:/Project/编码智能体CLI/docs/research/coding-agents-core/)(2026-07-05,非 TUI 30 维度对比)与 [docs/research/tui-clis/11-opencode.md](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md)(OpenCode TUI 12 维度调研)作为起点。
- **重要警告**: 自上次调研后 CodePilot 项目已发生多次改动,既有调研的事实陈述必须重新核实,不可尽信。
- 本 spec 复用既有事实但按"迁移视角"重新组织(模块迁移映射表而非能力对比表),并填补既有调研未覆盖的关键空白(Electron 桌面、OpenTUI 原生渲染器工具链、Effect-TS 服务组合、Client-Server 协议、迁移路径与风险)。

### 事实订正

用户表述为"Python+Textual+Rich",但实际项目栈为"Python + Rich + prompt_toolkit"(详见 [ADR-008](file:///d:/Project/编码智能体CLI/docs/adr/008-rich-prompt-toolkit.md),显式选择 Rich+prompt_toolkit 而非 Textual)。本 spec 以实际栈为准,该差异对迁移研究无实质影响(均为 Python TUI 栈整体迁移到 TS+OpenTUI)。

---

## What Changes

本 spec 不修改任何代码。**研究产出物**为以下文档(全部为 markdown):

1. **迁移计划主文档** `docs/migration/ts-opentui-migration-plan.md`
   - 源端(CodePilot)现状核实
   - 目标端(OpenCode 全栈)深度分析
   - 17 个模块的逐项迁移映射表
   - 范式转换分析(asyncio→Effect-TS、Pydantic→Schema、Rich→OpenTUI/SolidJS 等)
   - 工具链与构建系统分析(Bun/Node、Zig、FFI、Electron 打包)
   - 风险登记册
   - 迁移阶段划分与里程碑
   - 决策点与触发条件(非 Go/No-Go 建议,而是各阶段需要满足的条件)

2. **关键决策 ADR** `docs/adr/` 下新增若干条
   - ADR-022: 运行时选型(Bun vs Node.js vs 双栈)
   - ADR-023: OpenTUI 原生渲染器依赖策略(FFI+Zig 的风险接受/缓解/替代)
   - ADR-024: 服务端架构选型(Effect-TS 全栈 vs 精简 TS)
   - ADR-025: 客户端协议选型(HttpApi+SDK vs 自研协议)
   - ADR-026: 桌面端策略(Electron vs Tauri vs 仅 TUI)
   - ADR-027: 存储迁移(JSON→Drizzle SQLite 的数据迁移策略)
   - ADR-028: 测试基础设施迁移(pytest→bun:test, VCR 迁移)
   - (其他经研究后识别的决策点)

3. **附录文档**(按需)
   - 模块迁移映射详表
   - 依赖与构建链清单
   - 风险登记册(独立归档)

**本 spec 不产出**:
- 任何 TypeScript/JavaScript 代码
- 任何 Python 代码改动
- 任何配置文件改动(package.json、tsconfig 等)
- 任何"是否应该迁移"的最终建议(纯分析,由用户自行决策)

---

## Impact

- **Affected specs**: 本 spec 与既有 [docs/roadmap.md](file:///d:/Project/编码智能体CLI/docs/roadmap.md) 中"只做本地 CLI"原则存在张力(client-server 模型与单进程约束冲突),研究需明确指出此冲突并分析影响。
- **Affected code**: 本 spec 不改代码,但研究覆盖整个 `src/codepilot/` 目录(17 个模块)与 OpenCode 全栈(`opencode-temp/repo/packages/*`)。
- **Affected docs**: 新增 `docs/migration/` 目录与 `docs/adr/02x-*.md` 文件;既有 `docs/research/` 不修改但被引用。
- **Affected resources**: 研究过程中可能需要本地启动 OpenCode 仓库(`opencode-temp/repo/`)进行实证测试,但不修改该仓库。

---

## ADDED Requirements

### Requirement: 源端(CodePilot Python)现状核实

研究 SHALL 以既有 [docs/architecture.md](file:///d:/Project/编码智能体CLI/docs/architecture.md) 与 [docs/research/coding-agents-core/00-baseline-codepilot.md](file:///d:/Project/编码智能体CLI/docs/research/coding-agents-core/00-baseline-codepilot.md) 为起点,但 MUST 重新核实以下事实(因项目已变化):

- 17 个模块的当前文件清单与代码行数(核实 `src/codepilot/` 实际结构)
- 关键依赖的实际版本(`pyproject.toml` 中的 openai/anthropic/pydantic/structlog/tiktoken/tree-sitter 等)
- AgentLoop 与 Provider 的实际接口签名(核实 `agent/loop.py`、`providers/base.py`)
- 安全层的实际校验链(核实 `security/` 下 sandbox/command_filter/approval/ssrf)
- 上下文压缩的实际策略与阈值(核实 `context/compressor.py`、`layered_compressor.py`)
- RepoMap 的 tree-sitter 用法(核实 `repomap/`)
- 测试覆盖与 CI 现状(核实 `tests/` 与 `.github/workflows/`)

#### Scenario: 源端事实核实
- **WHEN** 研究者读取 `src/codepilot/` 与 `pyproject.toml`
- **THEN** 与既有 `00-baseline-codepilot.md` 比对,标注每处差异
- **AND** 在迁移计划文档中产出"源端现状核实表"(模块名 | 文件数 | LoC | 既有调研陈述 | 实际核实 | 差异说明)

### Requirement: 目标端(OpenCode 全栈)深度分析

研究 SHALL 深度分析 OpenCode 的完整架构,覆盖以下维度(部分维度已在 [docs/research/tui-clis/11-opencode.md](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) 与 [docs/research/coding-agents-core/11-opencode.md](file:///d:/Project/编码智能体CLI/docs/research/coding-agents-core/11-opencode.md) 调研,但 MUST 重新核实并填补空白):

1. **Monorepo 结构**: `packages/{app,cli,client,core,desktop,docs,llm,opencode,plugin,schema,sdk,server,slack,stats,tui,ui,web}` 的职责与依赖关系
2. **Effect-TS 架构**: 服务组合、Layer、Schema、Stream、生命周期管理
3. **Client-Server 协议**: HttpApi、Protocol、SDK Contract IR、Embedded OpenCode、SSE 事件流
4. **OpenTUI 渲染管线**: @opentui/core、@opentui/solid、SolidJS 集成、targetFps、增量重绘
5. **OpenTUI 原生渲染器工具链(关键风险)**: Node.js 26.3.0 实验性 FFI、Zig 工具链依赖、构建步骤、跨平台兼容性、降级方案
6. **Electron 桌面集成**: `packages/desktop/` 现状、与 server 的通信、打包发布流程
7. **SQLite + Drizzle 存储**: 表结构、迁移机制、与 CodePilot JSON 存储的语义差异
8. **LLM 集成**: `packages/llm`、`packages/schema`、AI SDK 适配、Provider 抽象
9. **Plugin 系统**: Plugin Host、transform API、运行时隔离
10. **Session V2 Runtime**: Context Epoch、System Context、Provider Turn、Session Drain(详见 [CONTEXT.md](file:///d:/Project/编码智能体CLI/opencode-temp/repo/CONTEXT.md))
11. **测试基础设施**: bun:test、testRender、VCR、mock 策略
12. **构建与发布**: Bun、turbo、sst、Nix、GitHub Actions、跨平台二进制

#### Scenario: 目标端维度覆盖
- **WHEN** 研究者完成 OpenCode 全栈分析
- **THEN** 迁移计划文档中产出"目标端架构分析"章节,覆盖上述 12 个维度
- **AND** 每个维度包含: 关键文件路径引用、设计要点、对 CodePilot 的迁移含义

### Requirement: 模块逐项迁移映射

研究 SHALL 产出 CodePilot 17 个模块到 OpenCode/TS 等价物的逐项映射表。每个模块的映射 MUST 包含:

- **源端模块**: 模块名、文件清单、核心类/接口、外部依赖
- **目标端等价物**: OpenCode 包/模块名、文件清单、核心类型、TS 依赖
- **范式差异**: Python 概念→TS 概念的映射(如 Pydantic BaseModel→Schema.Struct、asyncio.Queue→Stream、Protocol→Service)
- **迁移难度评估**: 🟢 直接等价 / 🟡 需重新设计 / 🔴 无等价物需自研
- **关键风险点**: 该模块迁移的特殊风险

#### Scenario: 模块映射完整性
- **WHEN** 研究者完成 17 个模块的映射
- **THEN** 迁移计划文档中产出"模块迁移映射表",覆盖全部 17 个模块
- **AND** 每个模块的映射条目包含上述 5 个字段
- **AND** 标注无等价物的模块(如 RepoMap 的 tree-sitter+PageRank 组合)

### Requirement: 范式转换深度分析

研究 SHALL 深度分析以下范式转换的技术含义:

1. **asyncio → Effect-TS**: 协程/Task、Stream、错误传播、资源管理、取消语义
2. **Pydantic v2 → Effect Schema**: 模型定义、运行时校验、JSON Schema 生成、SecretStr
3. **Rich + prompt_toolkit → OpenTUI + SolidJS**: 渲染模型(命令式 Panel→声明式 JSX)、状态管理(无→细粒度响应式)、键位映射、布局
4. **组合根模式 → Effect Service/Layer**: 依赖注入方式、测试替换、生命周期
5. **structlog JSON → Effect 的日志/Tracing**: 结构化日志、contextvars→Fiber 上下文
6. **tenacity + aiobreaker + aiolimiter → Effect 重试/熔断/限流**: 韧性原语映射
7. **tree-sitter Python → tree-sitter TS/wasm**: RepoMap 的语言绑定迁移
8. **JSON 文件 → Drizzle SQLite**: 数据模型、查询能力、事务、迁移
9. **pytest → bun:test**: 测试组织、fixture、mock 策略、覆盖率
10. **subprocess + aiofiles → Bun APIs + Node 子进程**: 文件/进程操作

#### Scenario: 范式转换覆盖
- **WHEN** 研究者完成范式转换分析
- **THEN** 迁移计划文档中产出"范式转换分析"章节,覆盖上述 10 个转换
- **AND** 每个转换包含: 概念对照表、代码片段对比(Python 示例 vs TS 示例)、潜在陷阱

### Requirement: OpenTUI 原生渲染器风险专项分析

研究 SHALL 对用户特别标注的风险进行专项深度分析:

1. **Node.js 26.3.0 实验性 FFI 依赖**:
   - OpenTUI 哪些功能依赖 FFI(渲染器?输入?TUI?)
   - Node.js 26.3.0 的发布状态与稳定性(截至 2026-07)
   - 实验性 FFI 的具体含义(可用性、性能、API 稳定性)
   - 不启用 FFI 时的降级行为(是否能用 JS 实现的渲染器)
   - 跨平台支持(Linux/macOS/Windows)

2. **Zig 工具链依赖**:
   - OpenTUI 哪些包需要 Zig 构建
   - Zig 版本要求与安装方式
   - 构建产物(预编译二进制?源码编译?)
   - 对 CI/CD 与发布流程的影响
   - 对最终用户安装的影响(是否需要用户安装 Zig)

3. **替代方案评估**:
   - 是否可用纯 JS 的 OpenTUI(降级模式)
   - 是否可切换到 Ink/React(失去 OpenTUI 优势)
   - 是否可等待 OpenTUI 移除 FFI 依赖(路线图调研)
   - Tauri + Rust 后端的对比(用户已表示 TS 全栈无 Rust 性能优势,但需核实)

#### Scenario: 风险专项完整性
- **WHEN** 研究者完成 OpenTUI 风险专项
- **THEN** 迁移计划文档中产出"OpenTUI 原生渲染器风险专项"章节
- **AND** 产出独立 ADR(ADR-023)记录该风险的接受/缓解/替代决策选项
- **AND** 决策选项不含最终建议(纯分析)

### Requirement: 完整风险登记册

研究 SHALL 产出完整的风险登记册,覆盖以下类别:

- **技术风险**: FFI/Zig 工具链、Effect-TS 学习曲线、OpenTUI 成熟度、Electron 体积、跨平台兼容
- **架构风险**: client-server 模型与既有"单进程本地 CLI"原则的冲突、Effect-TS 全栈锁定、SQLite vs JSON 的语义损失
- **运维风险**: 构建链复杂度(Bun+Zig+Node+Electron)、发布流程、CI 矩阵、签名公证
- **资源风险**: 重写工作量、团队技能转型、文档同步成本
- **数据风险**: 既有用户会话/记忆的迁移路径、配置文件兼容性
- **生态风险**: OpenTUI/Effect-TS/SolidJS 的社区活跃度与长期维护
- **回退风险**: 一旦迁移中途受阻,是否能回退到 Python 版本

每个风险条目包含: 风险描述、影响范围、发生概率(高/中/低)、影响严重度(高/中/低)、缓解措施选项(非建议)、检测信号。

#### Scenario: 风险登记册完整性
- **WHEN** 研究者完成风险识别
- **THEN** 迁移计划文档附录或独立文档中产出"风险登记册"
- **AND** 覆盖上述 7 个类别,每类至少 3 个具体风险条目

### Requirement: 迁移阶段划分与里程碑

研究 SHALL 产出迁移的阶段划分方案(非实施,仅规划),包含:

- **阶段 0: 预研与决策**(本 spec 即属此阶段)
- **阶段 1: 基础设施搭建**: Monorepo 骨架、构建链、CI、Effect-TS 服务框架
- **阶段 2: 核心模块迁移**: Provider、AgentLoop、Tools、Security、Context
- **阶段 3: 扩展模块迁移**: Session、Memory、RepoMap、Git、Hooks、MCP
- **阶段 4: UI 层迁移**: OpenTUI/SolidJS TUI、Electron 桌面
- **阶段 5: 数据迁移与兼容**: JSON→SQLite、会话迁移工具
- **阶段 6: 测试与质量**: 测试迁移、性能基准、用户验收
- **阶段 7: 发布与切换**: 打包、分发、文档、Python 版本的弃用策略

每个阶段包含: 目标、依赖前置阶段、可验证的退出条件、关键决策点、预估工作规模(粒度而非工时)。

#### Scenario: 阶段划分完整性
- **WHEN** 研究者完成阶段划分
- **THEN** 迁移计划文档中产出"迁移阶段划分"章节
- **AND** 覆盖阶段 0-7,每阶段包含上述 5 个字段
- **AND** 标注阶段间的依赖关系图

### Requirement: 关键决策 ADR 产出

研究 SHALL 产出至少 7 条 ADR(ADR-022 至 ADR-028),每条 ADR MUST 遵循既有 [docs/adr/](file:///d:/Project/编码智能体CLI/docs/adr/) 格式,包含:

- **Status**: Proposed(本 spec 产出的 ADR 均为 Proposed 状态,不进入 Accepted)
- **Context**: 决策背景与约束
- **Options**: 至少 2 个候选方案,含优劣势分析
- **Consequences**: 各选项的后果(短期/长期)
- **Decision**: **留空或标注"待用户决策"**(本 spec 不给出建议)

#### Scenario: ADR 完整性
- **WHEN** 研究者完成 ADR 撰写
- **THEN** `docs/adr/` 下存在 ADR-022 至 ADR-028(至少 7 条)
- **AND** 每条 ADR 的 Decision 字段为空或标注"待用户决策"
- **AND** 每条 ADR 的 Options 字段包含至少 2 个候选方案的优劣势分析

---

## Out of Scope(明确不做)

本 spec 明确排除以下内容:

1. **任何代码迁移实施**: 不写 TS/JS 代码、不修改 Python 代码、不创建新模块
2. **Go/No-Go 决策建议**: 不给出"是否应该迁移"的最终建议,纯分析
3. **混合方案研究**: 不研究 Python+TS 双轨或 Python 核心+TS 壳的混合方案(用户已确认仅全量迁移路径)
4. **OpenCode 直接 fork 方案**: 不研究 fork OpenCode 改造的路径(用户已确认)
5. **工时与成本估算**: 不给出具体人月/工时/成本估算(用户偏好"避免时间估算")
6. **既有调研文档的修改**: 不修改 `docs/research/` 下既有文档,仅在迁移计划中引用并标注差异
7. **OpenCode 仓库的修改**: `opencode-temp/repo/` 为只读参考,不修改
8. **PRD/ARCHITECTURE 的更新**: 不更新既有需求文档(那是后续 spec 的工作)

---

## 关键约束

1. **复用但核实**: 既有 [docs/research/coding-agents-core/](file:///d:/Project/编码智能体CLI/docs/research/coding-agents-core/) 与 [docs/research/tui-clis/11-opencode.md](file:///d:/Project/编码智能体CLI/docs/research/tui-clis/11-opencode.md) 作为起点,但所有事实必须重新核实(项目已变化)。
2. **OpenCode 本地参考**: `opencode-temp/repo/` 为完整 OpenCode 源码,研究应优先基于本地源码而非仅依赖远程文档。
3. **纯分析立场**: 所有产出物保持中立分析立场,不夹带"建议迁移"或"不建议迁移"的倾向。
4. **主次分明**: 模块迁移映射、范式转换、风险登记为重点(详写);源端/目标端现状分析为次重点(引用既有文档+核实差异即可)。
5. **中文产出**: 所有文档用中文撰写(代码示例与文件路径保留原文)。
6. **不创建代码文件**: 本 spec 仅产出 `.md` 文档,不创建任何 `.ts`/`.js`/`.py` 文件。
