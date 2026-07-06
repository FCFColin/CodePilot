# 执行 TS+OpenTUI+Electron 桌面架构迁移 Spec

> **change-id**: `execute-ts-opentui-migration`
> **类型**: 执行型 spec(产出代码、配置与文档)
> **状态**: 待审批
> **依赖**: `prepare-ts-opentui-migration`(预研 spec,已 Finished)

---

## Why

预研 spec(`prepare-ts-opentui-migration`)已完成,产出迁移计划主文档 `docs/migration/ts-opentui-migration-plan.md`(97KB / 1370 行 / 9 章节)、7 条 ADR(ADR-022~028,均 Status=Proposed)、42 条风险登记册、31 个 section 分析文件。预研阶段(阶段 0)的事实陈述与选项分析已就绪。

用户已批准迁移计划并明确以下决策(2026-07-06 AskUserQuestion 回复):
- spec 覆盖范围:全迁移(阶段 0-7)
- ADR 决策方式:spec 审批时一并决策 7 条 ADR + 3 个架构级决策点
- 工作目录:当前目录原地重构为 monorepo
- Python 代码处理:逐步替换(每迁移一个模块即删除对应 Python 文件)

本 spec 进入实施阶段:在用户审批 spec 时对 7 条 ADR 做出决策,然后按阶段 1-7 顺序执行迁移。用户接受 BACK-001 回退风险(逐步替换意味着中途受阻无法回退到 Python 版本)。

---

## What Changes

### 整体变更

1. 原地重构为 monorepo:在根目录建立 Bun workspace monorepo(根 package.json + packages/*),参考 OpenCode 39 包结构
2. Python 代码迁移:src/codepilot/ 逐步移至 legacy/python/,按模块迁移进度逐步删除
3. OpenCode 仓库复用:opencode-temp/repo/ 作为参考源,优先复用其已实现的包
4. ADR 状态更新:7 条 ADR 在用户审批 spec 时决策,Decision 字段填充,Status: Proposed → Accepted
5. 3 个架构级决策点:DP-08/DP-09/DP-10 在对应阶段启动时决策
6. 执行日志:新增 docs/migration/execution-log/ 目录

### 阶段交付物

| 阶段 | 交付物 | 验证标准 |
|-----|-------|---------|
| 0 | 7 条 ADR Accepted + 执行日志目录 | 所有 ADR Decision 字段非空 |
| 1 | Monorepo 骨架 + 构建链 + CI + Effect 框架 + Drizzle schema + OpenTUI 工具链 | bun install/build/test 全通过 |
| 2 | 6 核心模块 TS 实现 | Effect Service 接口稳定 + 单测覆盖率达标 |
| 3 | 17 扩展模块 TS 实现 | 全部模块迁移完成 + 与核心集成通过 |
| 4 | OpenTUI/SolidJS TUI + Electron 桌面 | TUI 渲染 + Electron 打包 + 跨平台测试 |
| 5 | JSON→SQLite 迁移工具 + 配置兼容 | 既有数据可迁移 + 配置向前兼容 |
| 6 | 测试迁移 + 性能基准 + 用户验收 | 测试覆盖率达标 + 性能符合预期 |
| 7 | 多渠道发布 + Python 弃用 | 发布流水线就位 + 用户可平滑切换 |

---

## Impact

- Affected specs: prepare-ts-opentui-migration(预研,作为输入不修改)
- Affected code: src/codepilot/(逐步移至 legacy/python/ 并按模块删除)、新增 packages/*、根目录新增 package.json/bunfig.toml/turbo.json/tsconfig.json
- Affected docs: docs/adr/022-028.md(Status: Proposed → Accepted)、docs/migration/execution-log/(新增)
- Affected resources: 需安装 Bun ≥ 1.2、Zig 0.15.2、Node.js 26+(若 ADR-022 选 Node)、Electron 42+、Drizzle Kit、Turbo
- 风险接受: BACK-001 回退能力丧失、T1 FFI/Zig 双高(若 ADR-023 选 FFI)、A2 Effect 锁定(若 ADR-024 选全盘)、O3 签名公证双高(若 ADR-026 选 Electron)、B3 测试迁移双高

---

## ADDED Requirements

### Requirement: R0 — ADR 决策与阶段 0 收尾

用户 SHALL 在 spec 审批阶段对 7 条 ADR 做出决策,决策结果写入 ADR 的 Decision 字段,Status: Proposed → Accepted。

#### 7 条 ADR 决策清单

**ADR-022 运行时选型**(详见 docs/adr/022-runtime-selection.md,4 Options)
- Option 1: 仅 Bun(OpenCode 默认,FFI 不可用)
- Option 2: 仅 Node.js 26+(FFI 可用,Bun 优势丧失)
- Option 3: Bun+Node 双栈(Bun 主进程 + Node FFI 子进程)
- Option 4: 等待 Bun 支持 FFI(延迟迁移)

**ADR-023 OpenTUI 原生渲染器**(详见 docs/adr/023-opentui-native-renderer.md,5 Options)
- Option 1: 接受 FFI+Zig(Node 26+ node:ffi,需 Zig 工具链)
- Option 2: 降级纯 JS(性能损失)
- Option 3: 切换 Ink/React(失去 OpenTUI 优势)
- Option 4: 等待 OpenTUI 官方声明(延迟)
- Option 5: 混合策略(FFI 可用时启用,否则降级)

**ADR-024 服务端架构**(详见 docs/adr/024-server-architecture.md,3 Options)
- Option 1: 全盘 Effect-TS(OpenCode 风格,学习曲线高)
- Option 2: 精简 TS+手写 DI(降低 Effect 依赖)
- Option 3: Effect-TS 仅核心层(Provider/Session,其他用精简 TS)

**ADR-025 客户端协议**(详见 docs/adr/025-client-protocol.md,4 Options)
- Option 1: 全盘采用 OpenCode 协议(HttpApi + SDK Contract IR + Embedded)
- Option 2: 自研精简协议(REST + JSON)
- Option 3: Embedded-only(无网络层,单进程)
- Option 4: 混合(Embedded 优先,Networked 可选)

**ADR-026 桌面端策略**(详见 docs/adr/026-desktop-strategy.md,5 Options)
- Option 1: 全盘采用 OpenCode 桌面端(Electron 42+)
- Option 2: Tauri 桌面端(Rust 后端,与 TS 栈冲突)
- Option 3: 仅 TUI(无桌面)
- Option 4: 延后桌面端(阶段 4 后再决策)
- Option 5: 混合策略(WebView + 进程外 TUI)

**ADR-027 存储迁移**(详见 docs/adr/027-storage-migration.md,5 Options)
- Option 1: 全盘 Drizzle SQLite(OpenCode 19 表)
- Option 2: 保留 JSON 兼容层(shim)
- Option 3: 双写过渡(JSON+SQLite 并行)
- Option 4: 一次性迁移工具(离线转换)
- Option 5: 混合(分模块迁移)

**ADR-028 测试基础设施**(详见 docs/adr/028-testing-infrastructure.md,4 Options)
- Option 1: 全盘 bun:test(OpenCode 风格)
- Option 2: 保留 pytest + TS 兼容(双栈)
- Option 3: 混合(bun:test 主 + 关键 Python 测试保留)
- Option 4: 重新设计(vitest/jest)

#### Scenario: ADR 决策完成
- WHEN 用户审批 spec 并对 7 条 ADR 做出选择
- THEN 7 条 ADR 文件的 Decision 字段填充用户选择
- AND 7 条 ADR 的 Status 字段更新为 Accepted
- AND 执行日志 docs/migration/execution-log/phase-0-adr-decisions.md 记录决策结果

---

### Requirement: R1 — 阶段 1 基础设施搭建

系统 SHALL 建立 monorepo 骨架、构建链、CI 矩阵、Effect-TS 服务框架、Drizzle schema 骨架、OpenTUI 工具链验证。

#### R1.1 Monorepo 骨架
- 在根目录建立 package.json(Bun workspace)
- 创建 packages/ 目录,包含至少 13 个核心包:core/opencode/cli/client/server/schema/sdk/llm/plugin/tui/ui/desktop(若选 Electron)/web(可选)
- 创建 bunfig.toml、turbo.json、tsconfig.json、tsconfig.base.json
- 创建 .github/workflows/ci.yml(CI 矩阵:Linux/macOS/Windows × Bun 版本)

#### R1.2 构建链
- 配置 Bun build(standalone compile 模式)
- 配置 Turbo 任务编排(build/test/lint/dev)
- 配置 tsup(库打包)
- 验证:bun install 成功、bun build 通过、bun test 运行

#### R1.3 Effect-TS 服务框架
- 安装 effect@4.0.0-beta.83(或最新稳定版)
- 创建基础 Layer 框架(packages/core/src/layers/)
- 创建 Service 装配骨架(参考 OpenCode packages/core/src/)
- 验证:Effect Layer 组合通过、Effect.runPromise 可执行

#### R1.4 Drizzle Schema 骨架
- 安装 drizzle-orm@1.0.0-rc.2、drizzle-kit
- 创建 packages/core/src/db/sql.ts(Drizzle schema 入口)
- 创建 drizzle.config.ts(配置文件)
- 参考 OpenCode 19 表结构,创建骨架 schema
- 验证:drizzle-kit generate 生成迁移文件、drizzle-kit push 可执行

#### R1.5 OpenTUI 工具链验证
- 安装 @opentui/core@0.3.4、@opentui/solid(若可用)
- 若 ADR-023 选 FFI 路径:验证 Node.js 26+ node:ffi 可用、Zig 0.15.2 工具链安装
- 若 ADR-023 选纯 JS:验证降级模式渲染
- 验证:OpenTUI 渲染器可启动、测试 Renderable 可输出

#### R1.6 Python 代码迁移至 legacy/
- 创建 legacy/python/ 目录
- 将 src/codepilot/ 整体复制至 legacy/python/codepilot/(保留作为参考)
- 不删除 src/codepilot/(在阶段 2-3 按模块逐步删除)
- 更新 .gitignore 排除 legacy/python/ 的构建产物

#### Scenario: 阶段 1 退出条件
- WHEN 阶段 1 全部任务完成
- THEN bun install/build/test 全部通过
- AND CI 矩阵在 3 平台运行成功
- AND Effect-TS 基础 Layer 框架就位
- AND Drizzle schema 骨架可生成迁移
- AND OpenTUI 工具链验证通过(FFI 或纯 JS 路径)
- AND legacy/python/ 目录存在且 Python 代码完整

---

### Requirement: R2 — 阶段 2 核心模块迁移(6 模块)

系统 SHALL 迁移 6 个核心模块(共 12045 LoC):config / providers / agent / tools / security / context。

#### R2.1 config 模块迁移(🟢 439 LoC,直接等价)
- 源:src/codepilot/config/  目标:packages/core/src/config/
- 范式转换:Pydantic BaseSettings → Effect Schema + Config.Service
- 关键:环境变量加载、配置文件读取、SecretStr → Schema.brand
- 删除:src/codepilot/config/(迁移完成后)

#### R2.2 providers 模块迁移(🟡 1569 LoC,需重新设计)
- 源:src/codepilot/providers/  目标:packages/llm/src/ + packages/core/src/provider/
- 范式转换:BaseProvider + asyncio → Effect LLM 抽象 + Stream
- 关键:FailoverProvider(无等价物,需自研)、SSE 解析、12 Provider 适配
- DP-10 决策点:韧性原语(tenacity/aiobreaker/aiolimiter → Effect Schedule/自研熔断)
- 删除:src/codepilot/providers/(迁移完成后)

#### R2.3 agent 模块迁移(🟡 2481 LoC,需重新设计)
- 源:src/codepilot/agent/  目标:packages/core/src/agent/
- 范式转换:AgentLoop + AgentPipeline → Effect Stream + Session V2
- 关键:双循环并存(技术债)、loop.py 引用未导入符号(需修复)
- 删除:src/codepilot/agent/(迁移完成后)

#### R2.4 tools 模块迁移(🟡 3788 LoC,需重新设计)
- 源:src/codepilot/tools/  目标:packages/core/src/tool/
- 范式转换:Tool ABC → Effect Tool Service
- 关键:工具注册、权限校验、参数校验
- 删除:src/codepilot/tools/(迁移完成后)

#### R2.5 security 模块迁移(🟡 1593 LoC,含 DP-08 决策)
- 源:src/codepilot/security/  目标:packages/core/src/security/
- 范式转换:三层安全(Sandbox + ApprovalManager + OutputFilter)→ Effect Security Layer
- DP-08 决策点(阶段 2 Security 启动时决策):
  - Option 1: 全盘自研三层安全(保持 CodePilot 安全等级)
  - Option 2: 降级为 OpenCode 单层 Ruleset(简化但降低安全)
  - Option 3: 混合(核心三层 + OpenCode Ruleset 兼容)
- 关键:CommandFilter、ApprovalManager(Y/N/A/! 四态 + YOLO)、OutputFilter、SSRF _PinnedDNSResolver
- 删除:src/codepilot/security/(迁移完成后)

#### R2.6 context 模块迁移(🔴 2175 LoC,无等价物需自研)
- 源:src/codepilot/context/  目标:packages/core/src/context/
- 范式转换:LayeredCompressor(四层渐进)→ Effect Context Service + 自研压缩
- 关键风险:LayeredCompressor 是 🔴 无等价物,需自研
  - 四层压缩阈值:40% / 60% / 75% / 88%
  - critical_threshold 时 preserve_recent_turns 减半
- 删除:src/codepilot/context/(迁移完成后)

#### Scenario: 阶段 2 退出条件
- WHEN 6 核心模块全部迁移完成
- THEN 6 模块的 Effect Service 接口稳定
- AND Effect Layer 装配完成(packages/core/src/layers/)
- AND 单测覆盖率达标(≥ 阶段 1 设定的门禁值)
- AND DP-08(三层安全)/ DP-10(韧性原语)决策完成
- AND 对应的 Python 模块已删除
- AND 执行日志 docs/migration/execution-log/phase-2-core-modules.md 记录迁移详情

---

### Requirement: R3 — 阶段 3 扩展模块迁移(17 模块)

系统 SHALL 迁移 17 个扩展模块(共 8493 LoC),按难度分三组并行推进。

#### R3.1 绿色先行组(🟢 直接等价,可并行)
| 模块 | LoC | 目标 | 关键 |
|-----|-----|------|------|
| mcp | 551 | packages/core/src/mcp/ | MCP 协议适配 |
| git | 459 | packages/core/src/git/ | subprocess → Bun 子进程 |
| skills | — | packages/core/src/skill/ | Skill 定义 |
| plugin | — | packages/plugin/ | Plugin Host(transform API) |

#### R3.2 黄色中组(🟡 需重新设计,分组并行)
| 模块 | LoC | 目标 | 关键 |
|-----|-----|------|------|
| memory | 293 | packages/core/src/memory/ | 双层 SQLite+JSON → 单层 SQLite |
| hooks | 591 | packages/core/src/hook/ | 14 种事件 |
| subagent | 330 | packages/core/src/subagent/ | 子智能体 |
| lsp | — | packages/core/src/lsp/ | LSP 集成 |
| browser | — | packages/core/src/browser/ | 浏览器工具 |
| vcr/watch/telemetry/keyring/doctor | — | 对应包 | 辅助模块 |

#### R3.3 红色后组(🔴 无等价物,需自研,串行)
| 模块 | LoC | 目标 | 关键 |
|-----|-----|------|------|
| repomap | 620 | packages/core/src/repomap/ | tree-sitter + networkx PageRank(需自研 TS 版) |
| session | 901 | packages/core/src/session/ | DP-09 决策点:Session V2 设计策略 |
| scheduler | 250 | packages/core/src/scheduler/ | 任务调度(无等价物) |

**DP-09 决策点**(阶段 3 Session 启动时决策):
- Option 1: 全盘采用 Session V2(7 概念 + 4 表)
- Option 2: 部分采用 V2(仅 2 表)
- Option 3: 完全跳过 V2(自研简化版)

#### Scenario: 阶段 3 退出条件
- WHEN 17 扩展模块全部迁移完成
- THEN 17 模块与阶段 2 核心模块集成通过
- AND DP-09(Session V2)决策完成
- AND 对应的 Python 模块已删除
- AND 执行日志 docs/migration/execution-log/phase-3-extensions.md 记录迁移详情

---

### Requirement: R4 — 阶段 4 UI 层迁移

系统 SHALL 迁移 UI 层(OpenTUI/SolidJS TUI + Electron 桌面,若 ADR-026 选 Electron)。

#### R4.1 OpenTUI/SolidJS TUI
- 源:src/codepilot/ui/、commands/、app.py、_repl.py、cli.py(共 2475 LoC + 80+ 组件)
- 目标:packages/tui/src/
- 范式转换:Rich Live(命令式)→ OpenTUI renderer(声明式 JSX)、prompt_toolkit → OpenTUI textarea
- 关键:28 层 Provider 嵌套、SSE 16ms flush、工具分流(14+1)
- 节流周期差:Rich 15fps(66.67ms)→ OpenTUI 60fps(16.67ms)

#### R4.2 Electron 桌面(若 ADR-026 选 Electron)
- 目标:packages/desktop/
- 参考 OpenCode @opencode-ai/desktop v1.17.13 + Electron 42.3.3
- sidecar 集成:utilityProcess.fork 内嵌
- 通信:HTTP + Basic Auth(127.0.0.1 + 随机 UUID)
- 自定义协议:oc://renderer
- 打包:virtual:opencode-server vite 虚拟模块

#### R4.3 命令分发系统
- 源:src/codepilot/commands/  目标:packages/core/src/command/ + packages/tui/src/commands/
- 范式转换:if/else 分发 → dispatchCommand + CommandPaletteDialog

#### R4.4 键位映射
- 源:CodePilot 键位配置  目标:OpenTUI 键位系统
- 关键:键位冲突检测、用户自定义

#### Scenario: 阶段 4 退出条件
- WHEN UI 层全部迁移完成
- THEN TUI 渲染 OpenTUI FFI 调通(若 ADR-023 选 FFI)
- AND Electron 应用打包成功(若 ADR-026 选 Electron)
- AND 跨平台测试通过(Linux/macOS/Windows)
- AND 命令分发系统迁移完成
- AND 键位映射迁移完成
- AND 执行日志 docs/migration/execution-log/phase-4-ui.md 记录迁移详情

---

### Requirement: R5 — 阶段 5 数据迁移与兼容

系统 SHALL 实现 JSON→SQLite 数据迁移工具、配置文件兼容、Schema 同步。

#### R5.1 JSON→SQLite 迁移工具
- 实现 packages/core/src/db/migrate-from-python.ts
- 11 项数据映射(详见 ADR-027):
  - sessions(JSONL)→ session + session_message + session_input
  - memories(SQLite+JSON)→ memory
  - audit_logs(JSONL)→ event + event_sequence
  - MemoryManager JSON → memory
  - AuditLogger JSONL → event
  - RepoMap 缓存(重建)
  - 会话 JSONL(视情况)
- 数据完整性校验:行数对账、字段非空率、顺序完整性、时间戳单调性、路径归一化

#### R5.2 配置文件兼容
- CodePilot ~/.codepilot/ → OpenCode ~/.opencode/
- 配置文件格式转换(Python TOML/JSON → TS JSON)
- 路径归一化(Windows \ → /)

#### R5.3 Schema 同步
- Drizzle schema 与 OpenCode 19 表对齐
- 迁移文件管理(参考 OpenCode 37 个 TypeScript 迁移)
- 首次启动 schema.gen.ts 一次性建表

#### Scenario: 阶段 5 退出条件
- WHEN 数据迁移工具完成
- THEN 既有 JSON 数据可批量迁移至 SQLite
- AND 配置文件向前兼容
- AND Schema 演进策略就位
- AND 执行日志 docs/migration/execution-log/phase-5-data.md 记录迁移详情

---

### Requirement: R6 — 阶段 6 测试与质量

系统 SHALL 完成测试迁移(1749 用例)、性能基准、用户验收。

#### R6.1 测试基础设施(若 ADR-028 选 bun:test)
- 安装 bun:test
- 创建 testRender(OpenTUI 渲染测试)
- 创建 Mock 设施:
  - TUI:createFetch / createEventSource
  - LLM:Effect HttpClient Layer + TestLLMServer
  - MCP:mock.module
  - 时间:setSystemTime + Effect TestClock.layer
- VCR 对应物:@opencode-ai/http-recorder(JSON 格式)

#### R6.2 pytest 用例迁移
- 1749 用例迁移至 bun:test
- 89% 单元测试优先迁移
- 11% 集成测试需适配新架构
- VCR cassette 迁移:YAML → JSON(若需)

#### R6.3 性能基准
- 创建 perf/ 目录
- 基准:启动时间、LLM 流式首 token、TUI 渲染帧率、内存占用
- 与 Python 版本对比(参考 legacy/python/)

#### R6.4 用户验收
- 端到端测试场景
- 用户文档验证
- 已知问题清单

#### Scenario: 阶段 6 退出条件
- WHEN 测试与质量全部完成
- THEN 测试覆盖率达标(≥ fail_under 设定值)
- AND 性能基准符合预期
- AND 用户验收通过
- AND 执行日志 docs/migration/execution-log/phase-6-testing.md 记录迁移详情

---

### Requirement: R7 — 阶段 7 发布与切换

系统 SHALL 完成多渠道发布、文档同步、Python 版本弃用策略。

#### R7.1 打包
- Bun compile(standalone 二进制,12 个目标平台)
- Electron 打包(若 ADR-026 选 Electron)
- 跨平台签名(macOS notarization、Windows code signing、Linux 无)

#### R7.2 分发渠道
- npm(@opencode-ai/* 包)
- GitHub Releases
- GHCR Docker
- AUR(Arch Linux)
- Homebrew(macOS/Linux)
- Nix(NixOS,FOD)

#### R7.3 文档同步
- 更新 README.md
- 更新 docs/(迁移至新架构文档)
- 创建迁移指南(给既有 Python 用户)

#### R7.4 Python 版本弃用策略
- legacy/python/ 进入维护模式(仅修复严重 bug)
- 发布 EOL 时间表
- 提供迁移工具(阶段 5 产出)

#### Scenario: 阶段 7 退出条件
- WHEN 发布与切换全部完成
- THEN 发布流水线就位
- AND 用户可平滑切换至 TS 版本
- AND Python 旧版进入维护模式
- AND 执行日志 docs/migration/execution-log/phase-7-release.md 记录发布详情

---

### Requirement: R8 — 3 个架构级决策点

3 个架构级决策点(DP-08/DP-09/DP-10)SHALL 在对应阶段启动时决策。

#### DP-08 三层安全降级策略(阶段 2 Security 启动时)
- Option 1: 全盘自研三层安全(Sandbox + ApprovalManager + OutputFilter)
- Option 2: 降级为 OpenCode 单层 Ruleset
- Option 3: 混合(核心三层 + OpenCode Ruleset 兼容)
- 关联风险:ARCH-006(双高)

#### DP-09 Session V2 设计策略(阶段 3 Session 启动时)
- Option 1: 全盘采用 V2(7 概念 + 4 表)
- Option 2: 部分采用 V2(仅 2 表)
- Option 3: 完全跳过 V2(自研简化版)
- 关联风险:ARCH-004(高严重度)

#### DP-10 韧性原语策略(阶段 2 Provider 启动时)
- Option 1: 自研熔断器+限流器 Layer
- Option 2: 借用第三方库(opossum 等)
- Option 3: 简化为 Effect.Schedule 重试
- 关联风险:ARCH-007

#### Scenario: 架构级决策完成
- WHEN 每个决策点在对应阶段启动时决策
- THEN 决策结果记录在执行日志
- AND 若选择自研,创建对应 ADR(ADR-029/030/031)
- AND 若选择借用/简化,更新对应模块设计

---

## Out of Scope(明确不做)

1. 修改预研 spec:不修改 prepare-ts-opentui-migration 的任何产出
2. 修改迁移计划主文档:不修改 docs/migration/ts-opentui-migration-plan.md(除非发现事实错误)
3. 修改既有 docs/research/:不修改既有调研文档
4. 修改 opencode-temp/repo/:OpenCode 仓库为只读参考
5. 修改 PRD/ARCHITECTURE:不更新既有需求文档
6. 给出 Go/No-Go 建议:用户已决策"开始执行"
7. 工时估算:不给出具体人月/工时估算
8. 混合方案:不研究 Python+TS 双轨长期共存

---

## 关键约束

1. 严格阶段顺序:阶段 0→1→2→3→(4∥5)→6→7,不可跳阶段
2. 原地重构:在 d:\Project\编码智能体CLI\ 根目录建立 monorepo
3. Python 逐步替换:每迁移一个模块即删除对应 Python 文件(接受 BACK-001 回退风险)
4. ADR 决策前置:7 条 ADR 必须在阶段 1 启动前完成决策
5. 复用 OpenCode:优先复用 opencode-temp/repo/ 已有实现
6. 主 agent 整合:每个阶段退出条件需主 agent 验证
7. 执行日志:每个阶段产出执行日志至 docs/migration/execution-log/
8. 中文产出:所有执行日志用中文(代码与文件路径保留原文)
9. sub-agent 并行:阶段内无依赖任务应并行执行(用户允许超出 5 个 sub-agent 限制)
10. spec 长度:用户允许超出常规 spec 长度限制

---

## 风险接受声明

用户通过 AskUserQuestion 决策已显式接受以下风险:

1. BACK-001 回退能力丧失:逐步替换意味着中途受阻无法回退到 Python 版本
2. T1 FFI/Zig 双高风险(若 ADR-023 选 FFI):Node.js 26 实验性 FFI + Zig 工具链
3. A2 Effect-TS 全栈锁定风险(若 ADR-024 选全盘):范式锁定
4. O3 签名公证双高风险(若 ADR-026 选 Electron):跨平台签名
5. B3 测试迁移双高风险:1749 用例迁移固有风险

---

## 参考

- [迁移计划主文档](file:///d:/Project/编码智能体CLI/docs/migration/ts-opentui-migration-plan.md)
- [风险登记册](file:///d:/Project/编码智能体CLI/docs/migration/risk-register.md)
- [预研 spec](file:///d:/Project/编码智能体CLI/.trae/specs/prepare-ts-opentui-migration/spec.md)
- [PRD.md](file:///d:/Project/编码智能体CLI/PRD.md)
- [ARCHITECTURE.md](file:///d:/Project/编码智能体CLI/ARCHITECTURE.md)
- [docs/roadmap.md](file:///d:/Project/编码智能体CLI/docs/roadmap.md)
- [OpenCode 源码](file:///d:/Project/编码智能体CLI/opencode-temp/repo/)
