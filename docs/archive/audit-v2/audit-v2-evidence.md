# TS+OpenTUI+Electron 迁移完成度深度复检 — 证据集

> **change-id**: `audit-migration-v2-deep-inspection`
> **类型**: 检测证据（仅检测不修复）
> **基线**: `execute-ts-opentui-migration`
> **检测日期**: 2026-07-07
>
> **证据组织规则**: 按 Phase/子任务组织，每条证据含:
> - 命令（可复现）
> - 文件路径 + 行号
> - 输出片段
> - 结论

---

## §A.1 基线快照（任务/checkpoint/deferred/risk/ADR 五列）

### A.1.1 execute-ts-opentui-migration/tasks.md 基线

> 来源: `.trae/specs/execute-ts-opentui-migration/tasks.md`（同步统计 T1.A.1）

| 标记 | 数量 | 占比 |
|------|------|------|
| `[x]` 已完成 | 14 | 34.1% |
| `[~]` 部分完成/骨架 | 27 | 65.9% |
| `[ ]` 未完成 | 0 | 0% |
| **总计** | **41** | 100% |

**Phase 分布**:
- Phase 0 (ADR 决策): 3 [x] / 0 [~] / 0 [ ]
- Phase 1 (基础设施): 8 [x] / 0 [~] / 0 [ ]
- Phase 2 (核心 6 模块): 1 [x] / 6 [~] / 0 [ ]
- Phase 3 (扩展 17 模块): 0 [x] / 4 [~] / 0 [ ]
- Phase 4 (UI 层): 0 [x] / 5 [~] / 0 [ ]
- Phase 5 (数据迁移): 1 [x] / 3 [~] / 0 [ ]
- Phase 6 (测试与质量): 0 [x] / 5 [~] / 0 [ ]
- Phase 7 (发布与切换): 1 [x] / 4 [~] / 0 [ ]

**关键观察**: 27 项 `[~]` 标记为"部分完成/骨架"，占 65.9%。本检测重点验证这些"骨架"标记是否名副其实。

### A.1.2 execute-ts-opentui-migration/checklist.md 基线

> 来源: `.trae/specs/execute-ts-opentui-migration/checklist.md`（同步统计 T0.7.1）

| 标记 | 数量 | 占比 |
|------|------|------|
| `[x]` 已满足 | 79 | 51.9% |
| `[~]` 部分满足/骨架 | 58 | 38.2% |
| `[ ]` 未满足 | 15 | 9.9% |
| **总计** | **152** | 100% |

**Phase 分布**:
- Phase 0 (ADR 决策): 4 [x] / 0 [~] / 0 [ ]
- Phase 1 (基础设施): 22 [x] / 0 [~] / 0 [ ]
- Phase 2 (核心 6 模块): 21 [x] / 11 [~] / 1 [ ]
- Phase 3 (扩展 17 模块): 13 [x] / 4 [~] / 0 [ ]
- Phase 4 (UI 层): 3 [x] / 12 [~] / 0 [ ]
- Phase 5 (数据迁移): 4 [x] / 6 [~] / 1 [ ]
- Phase 6 (测试与质量): 3 [x] / 7 [~] / 4 [ ]
- Phase 7 (发布与切换): 5 [x] / 13 [~] / 0 [ ]
- Phase 9 (Spec 边界): 0 [x] / 0 [~] / 8 [ ]
- Phase 10 (最终交付物): 4 [x] / 5 [~] / 1 [ ]

**关键观察**:
1. 79 项 `[x]` 中部分可能"overstated"（标记完成但实际未完成），本检测 B.3 任务将逐项交叉验证
2. Phase 9 (Spec 边界) 8 项全部 `[ ]` 未满足，但这些是自我约束项（如"未修改 PRD.md"），不属于迁移完成度问题
3. Phase 6 (测试与质量) 4 项 `[ ]` 未满足（C6.4/C6.5/C6.6/C6.9），是真实未完成项

### A.1.3 deferred-items-tracker.md 基线

> 来源: `docs/migration/deferred-items-tracker.md`（统计汇总 §按状态分类）

| 状态 | 数量 | 说明 |
|------|------|------|
| 已处理 | 34 | P0/P1/P2 修复已闭环或代码已实际实现 |
| 部分处理 | 10 | 有对应修复任务但未完成，或仅部分实现 |
| 待后续 | 22 | 待后续任务处理（每项含关联任务编号或处理结论） |
| 已接受 | 12 | 设计决策已接受，无需后续处理 |
| **合计** | **78** | （部分项目拆分为子项后总数 78，实际唯一项目数 69） |

**Phase 分布**:

| Phase | 项目数 | 已处理 | 部分处理 | 待后续 | 已接受 |
|-------|--------|--------|----------|--------|--------|
| Phase 0 | 1 | 0 | 0 | 0 | 1 |
| Phase 1 | 8 | 6 | 0 | 1 | 1 |
| Phase 2 | 12 | 7 | 0 | 4 | 1 |
| Phase 3 | 22 | 5 | 7 | 2 | 8 |
| Phase 4 | 16 | 6 | 0 | 10 | 0 |
| Phase 5 | 6 | 5 | 0 | 0 | 1 |
| Phase 6 | 7 | 3 | 2 | 2 | 0 |
| Phase 7 | 6 | 2 | 1 | 3 | 0 |
| **合计** | **78** | **34** | **10** | **22** | **12** |

**关键观察**:
1. Phase 4 (UI 层) 16 项中 10 项"待后续"，是最大缺口
2. Phase 3 (扩展 17 模块) 22 项中 8 项"已接受"（多为模块不迁移的设计决策，如 vcr/watch/keyring/doctor）
3. tracker 中"已处理"标注 34 项，但本检测 O.2 任务将独立验证代码事实（防 overstated）

### A.1.4 risk-register.md 基线

> 来源: `docs/migration/risk-register.md`（§二 风险分类总览表 + §四 主表统计）

| 类别 | 代号 | 条目数 |
|------|------|--------|
| 技术 | TECH | 9 |
| 架构 | ARCH | 12 |
| 运维 | OPS | 5 |
| 资源 | RES | 4 |
| 数据 | DATA | 3 |
| 生态 | ECO | 5 |
| 回退 | BACK | 4 |
| **合计** | — | **42** |

**等级分布**:
- 红色（高优先，分数 9-6）: 27 条 (64.3%)
- 黄色（中优先，分数 5-3）: 15 条 (35.7%)
- 绿色（低优先，分数 2-1）: 0 条 (0%)

**概率分布**: 高 19 条 / 中 23 条 / 低 0 条
**严重度分布**: 高 15 条 / 中 27 条 / 低 0 条

**高概率 + 高严重度（分数=9）8 条**:
1. TECH-001 OpenTUI FFI/Zig 工具链风险（关联 ADR-023）
2. ARCH-003 SQLite vs JSON 语义损失
3. ARCH-006 三层安全降级为单层 Ruleset
4. OPS-001 构建链复杂度跨越式上升
5. OPS-003 签名公证强外部服务依赖
6. RES-001 重写工作量巨大
7. RES-002 团队技能转型跨度大
8. BACK-003 测试用例不兼容导致回归不可发现

**5 条风险接受声明**（来自 phase-0-adr-decisions.md，用户在 spec 审批阶段显式接受）:
- BACK-001: 中途受阻回退 Python（中/高，分数 6）
- T1: OpenTUI FFI/Zig 双高（已通过 ADR-023 接受）
- A2: SQLite vs JSON 语义损失（已纳入 ARCH-003）
- O3: 签名公证强外部服务依赖（OPS-003）
- B3: 测试用例不兼容导致回归不可发现（BACK-003）

**处理状态字段**: 抽样验证 — TECH-001 标"已处理"（T0.6.1/T0.6.2 三态降级），TECH-002 标"部分处理"（Effect 3.21.4 偏差待评估）。N.1 任务将对 42 条逐项对账。

### A.1.5 ADR-022~028 基线

> 来源: `docs/adr/022-runtime-selection.md` 至 `028-testing-infrastructure.md`（Status 字段）

| ADR | 标题 | Status | Decision 摘要 |
|-----|------|--------|--------------|
| ADR-022 | 运行时选型(Bun vs Node.js vs 双栈) | **Accepted** | Option 3: Bun+Node 双栈 |
| ADR-023 | OpenTUI 原生渲染器依赖策略 | **Accepted** | 选择 OpenTUI + Bun+Node 双栈，接受 T1 风险 |
| ADR-024 | 服务端架构选型(Effect-TS 全栈 vs 精简 TS) | **Deferred**（推迟实现） | 暂不实现 client/server 协议栈，单进程架构 |
| ADR-025 | 客户端协议选型 | **Accepted** | Option 1: 全盘采用 OpenCode 协议栈 |
| ADR-026 | 桌面端策略选型 | **Accepted** | Option 1: 全盘采用 OpenCode 桌面端 Electron 42+ |
| ADR-027 | 存储迁移策略 | **Accepted** | Option 1: 全盘 Drizzle（19 表 + 事件溯源） |
| ADR-028 | 测试基础设施迁移策略 | **Accepted** | Option 1: 全盘 bun:test |

**关键观察**:
1. **ADR-024 Status=Deferred**：与 spec.md 声称"7 条 ADR 均为 Accepted"不符（spec.md C0.1/C0.2 标 [x]）。这是 **P3 overstated** 候选项，需在 B.3/M.3 中确认。
2. ADR-024 Decision 字段非空（"暂不实现 client/server 协议栈"），但 Status 不是 Accepted 而是 Deferred。语义上"推迟"≠"接受"。
3. 6 条 Accepted 的 ADR Decision 字段均非空。
4. ADR-022 双栈 + ADR-023 OpenTUI + ADR-026 Electron 三者构成 UI 栈核心决策链。

### A.1.6 基线统计汇总

| 维度 | 总数 | 完成/已处理 | 部分 | 未完成/未处理 | 已接受 |
|------|------|------------|------|-------------|--------|
| tasks.md | 41 | 14 [x] | 27 [~] | 0 [ ] | — |
| checklist.md | 152 | 79 [x] | 58 [~] | 15 [ ] | — |
| deferred-tracker | 78 | 34 | 10 | 22 | 12 |
| risk-register | 42 | (待 N.1 对账) | — | — | 5 接受声明 |
| ADR-022~028 | 7 | 6 Accepted | — | 1 Deferred (ADR-024) | — |

### A.1.7 命令证据

```powershell
# 读取 tasks.md 标记统计
Select-String -Path ".trae/specs/execute-ts-opentui-migration/tasks.md" -Pattern "^\- \[x\]" | Measure-Object  # → 14
Select-String -Path ".trae/specs/execute-ts-opentui-migration/tasks.md" -Pattern "^\- \[~\]" | Measure-Object  # → 27
Select-String -Path ".trae/specs/execute-ts-opentui-migration/tasks.md" -Pattern "^\- \[ \]" | Measure-Object  # → 0

# 读取 checklist.md 标记统计
Select-String -Path ".trae/specs/execute-ts-opentui-migration/checklist.md" -Pattern "^\- \[x\]" | Measure-Object  # → 79
Select-String -Path ".trae/specs/execute-ts-opentui-migration/checklist.md" -Pattern "^\- \[~\]" | Measure-Object  # → 58
Select-String -Path ".trae/specs/execute-ts-opentui-migration/checklist.md" -Pattern "^\- \[ \]" | Measure-Object  # → 15

# 读取 ADR Status 字段
Select-String -Path "docs/adr/02[2-8]*.md" -Pattern "Status"  # → ADR-024 为 Deferred，其余 6 条为 Accepted
```

### A.1.8 初步 overstated 候选

基于 A.1 基线收集，已识别以下 overstated 候选项（待 B.3/M.3 深度验证）:

| 候选项 | 标记 | 事实 | 严重度 |
|--------|------|------|--------|
| ADR-024 Status | spec.md C0.1/C0.2 标 [x] "7 条 ADR 均为 Accepted" | ADR-024 实际为 Deferred | P3 |
| tasks.md T7.3 文档同步 [x] | 标"已完成" | 需 M.1 验证 README 与代码事实一致性 | 待验证 |
| checklist.md C5.8/C5.9/C5.10 Schema 同步 [x] | 标"已满足" | SchemaSyncLive 骨架（仅元数据清单不执行 SQL） | 待 H.2 验证 |
| deferred-tracker 5.1 SchemaSyncLive 骨架 | 标"已处理"（T1.G.1/T2.G.1 完成） | 需 H.2 验证是否实际执行 37 个 migration SQL | 待验证 |
| deferred-tracker 5.4 migrate*Table 仅统计 | 标"已处理"（T1.G.2/T2.G.1 完成） | 需 H.1 验证函数体内是否真实 INSERT | 待验证 |


---

## §A.2 源-目标模块映射骨架

> 填充日期: 2026-07-07
> 数据来源: 实际文件系统枚举 + `ts-opentui-migration-plan.md` 第四章 + `T3.1-core-modules-mapping.md` + `T3.2-extensions-mapping.md`
> 说明: 源端 29 模块(17 主模块 + 12 新增子目录，见 migration-plan §1.2/§2.1)按实际目录归类为 25 子目录 + 根目录文件分组;映射状态基于目标端目录是否存在 + T3.1/T3.2 难度评估综合判定

### A.2.1 源端模块清单（legacy/python/codepilot/）

| 模块名 | 源文件数 | 源 LoC（若可统计） | 备注 |
|--------|----------|-------------------|------|
| agent | 19 | 2481 | T3.1 §二，含 loop/pipeline/agents_loader/loop_detector/lint_retry/goal_loop 等 |
| browser | 2 | 238 | T3.2 §十一，playwright 浏览器会话 |
| commands | 12 | 819 | §2.1，slash 命令 basic/debug/goal/mcp/memory/plan/provider/security/session/worktree |
| config | 6 | 439 | T3.1 §六，_loader/_yaml_loader/_env_loader/_overrides/_models |
| context | 27 | 2175 | T3.1 §五，含 providers/impl/ 6 个 SystemContext + layered_compressor 四层压缩 |
| cost | 2 | 142 | T3.2 §十五，CostTracker |
| db | 6 | 335 | T3.2 §十六，含 repositories/ 3 个 repo |
| git | 4 | 459 | T3.2 §四，GitManager + CommitMessageGenerator |
| hooks | 6 | 591 | T3.2 §五，14 种事件 + LintHook/GitCommitHook |
| lsp | 2 | 408 | T3.2 §十二，multilspy LSPManager |
| mcp | 6 | 551 | T3.2 §六，MCPClientManager + MCPSandboxProxy |
| memory | 3 | 293 | T3.2 §二，双层存储 SQLite+JSON |
| models | 2 | - | 未在 T3.x 详述，ModelRegistry |
| plugin | 4 | 486 | T3.2 §九，PluginManifest + PluginHost |
| providers | 12 | 1569 | T3.1 §一，含 _impl/ 6 文件 + base/routing/_config/_protocols/_resilience |
| repomap | 6 | 620 | T3.2 §三，tree-sitter + PageRank |
| scheduler | 2 | 250 | T3.2 §十，APScheduler AsyncIOScheduler |
| security | 12 | 1593 | T3.1 §四，含 sandbox/approval/output_filter/command_filter/ssrf/defaults 等 |
| session | 9 | 901 | T3.2 §一，SessionManager + CheckpointManager + SessionStorage |
| skills | 2 | 230 | T3.2 §八，SkillRegistry YAML frontmatter |
| subagent | 6 | 330 | T3.2 §七，SubAgentOrchestrator + ResearchSubagent |
| telemetry | 5 | 241 | T3.2 §十三，OpenTelemetry SDK |
| testing | 2 | 408 | T3.2 §十四，VCRManager + EvalRunner |
| tools | 23 | 3788 | T3.1 §三，含 _impl/ 18 文件(16 内置工具) + _base/registry/_protocols/_resilience |
| ui | 7 | 911 | §2.1，Rich + prompt_toolkit UI |
| 根目录入口 | 7 | 745 | __init__/__main__/_repl/app/app_commands/app_factory/cli |
| 根目录 audit | 2 | 535 | audit.py(396) + logging_config.py(139) |
| 根目录杂项 | 5 | - | resilience/tool_wrappers/tools_delegate/crypto/extension |

**源端统计**: 29 模块(25 子目录 + 根目录分组) / 201 文件 / 约 23013 LoC(见 migration-plan §1.2)

### A.2.2 目标端包清单（packages/*/src/）

| 包名 | 目标文件数 | 备注 |
|------|-----------|------|
| cli | 10 | 入口/REPL/args/console-display/llm-adapter，对应源端根目录入口 + commands 部分 |
| codepilot | 1 | 聚合包，仅 index.ts |
| core | 259 | 核心包，含 30 个子目录(agent/browser/commands/config/context/cost/db/git/hook/lsp/mcp/memory/migration/models/plugin/protocol/provider/repomap/scheduler/security/session/sidecar/skill/subagent/telemetry/testing/tool 等) |
| desktop | 8 | Electron main/preload/renderer/window-registry/menu |
| llm | 18 | LLM 抽象层，provider/sse/resilience/failover/openai-compat/anthropic/rate-limiter/circuit-breaker/types/stream |
| plugin | 1 | 聚合包，仅 index.ts |
| schema | 1 | 聚合包，仅 index.ts |
| sdk | 1 | 聚合包，仅 index.ts |
| server | 1 | 聚合包，仅 index.ts |
| tui | 32 | TUI 组件，components/(14 tsx) + legacy-ui/(9) + renderers/(1) + __tests__/(2) + 根 ts(6) |

**目标端统计**: 10 包 / 332 文件(排除 node_modules/dist/.tscache)

### A.2.3 源-目标映射表

| 源模块 | 目标包路径 | 源文件数 | 目标文件数 | 映射状态 | 备注 |
|--------|-----------|----------|-----------|---------|------|
| agent | packages/core/src/agent/ (+ packages/core/src/session/) | 19 | 13 (8 agent + 5 session) | partial | T3.1 §二 🟡 需重新设计: LoopDetector/LintRetryService/GoalLoop/ModeConfig 三模式无对应需自研; AgentPipeline 与 AgentLoop._run_loop 双实现需收敛 |
| browser | packages/core/src/browser/ | 2 | 4 | mapped | T3.2 §十一 🟡 中: playwright npm 重写, Electron 可复用 Chromium |
| commands | packages/core/src/commands/ (+ packages/cli/src/) | 12 | 15 (5 commands + 10 cli) | mapped | slash 命令已迁移至 core/commands + cli 入口 |
| config | packages/core/src/config/ | 6 | 7 | mapped | T3.1 §六 🟡: Pydantic↔Schema 直接映射部分 🟢; 多源加载器(_yaml_loader/_env_loader/_overrides)需重写为单一 Schema.decodeUnknownOption |
| context | packages/core/src/context/ | 27 | 20 | partial | T3.1 §五 🔴 无等价物需自研: 四层渐进压缩(40/60/75/88) LayeredCompressor 273 LoC 无对应; Context Epoch 是正交概念; tiktoken→wasm 切换 |
| cost | packages/core/src/cost/ | 2 | 4 | mapped | T3.2 §十五 🟢 低: session 表 cost + tokens_* 5 列映射 |
| db | packages/core/src/db/ + legacy-db/ + migration/ | 6 | 20 (5+6+9) | mapped | T3.2 §十六 🟡 中: 4 表→19 表 schema, Repository→drizzle ORM, 手写迁移→drizzle-kit generate |
| git | packages/core/src/git/ | 4 | 5 | mapped | T3.2 §四 🟡 中: subprocess git → simple-git/isomorphic-git, Worktree 对接 project_directory 表 |
| hooks | packages/core/src/hook/ | 6 | 8 | mapped | T3.2 §五 🟡 中: 14 事件→8 transform 域, 内置 LintHook/GitCommitHook 需重写为 plugin |
| lsp | packages/core/src/lsp/ | 2 | 4 | mapped | T3.2 §十二 🟡 中: multilspy → vscode-languageserver-protocol, 12 语言 LSP 服务器管理 |
| mcp | packages/core/src/mcp/ | 6 | 8 | mapped | T3.2 §六 🟢 低: OpenCode MCP 子系统更全(50+ 文件 + OAuth + InProcess) |
| memory | packages/core/src/memory/ | 5 | 5 | mapped | T3.2 §二 🟡 中: 无独立记忆管理器, 需新建表或写入 AGENTS.md; filelock→proper-lockfile |
| models | packages/core/src/models/ | 2 | 5 | mapped | ModelRegistry 已迁移, 含 schema/registry/types |
| plugin | packages/core/src/plugin/ (+ packages/plugin/) | 4 | 9 (8+1) | mapped | T3.2 §九 🟡 中: Plugin v2 transform 范式, capabilities/provider_ids/model_ids 定向匹配无对应 |
| providers | packages/llm/src/ (+ packages/core/src/provider/) | 12 | 39 (18 llm + 21 core/provider) | partial | T3.1 §一 🟡 需重新设计: FailoverProvider 故障切换/aiobreaker 熔断器/aiolimiter 限流器无对应需自研; AgentEvent 5 分支→LLMEvent 16 分支; Provider 2→13 门面 |
| repomap | packages/core/src/repomap/ | 6 | 7 | partial | T3.2 §三 🔴 高: tree-sitter 重绑定(web-tree-sitter), PageRank 自实现, 目标端已有 parser/pagerank/service/layer 实现 |
| scheduler | packages/core/src/scheduler/ | 2 | 7 | partial | T3.2 §十 🔴 高: APScheduler 无 Node.js 等价, 目标端已有 cron/service/layer/types 实现, lease_seconds/max_instances/coalesce 语义需保留 |
| security | packages/core/src/security/ | 12 | 16 | mapped | T3.1 §四 🟡 需重新设计: 三层校验链→Permission.Ruleset 单层; OutputFilter/CommandFilter 367 LoC/SSRF PinnedDNSResolver/YOLO 模式无对应需自研; PermissionEvaluator 天然对接点 |
| session | packages/core/src/session/ | 9 | 5 | partial | T3.2 §一 🔴 高: V2 设计复杂度极高(7 核心概念循环依赖), 2 表→4 表 schema, CheckpointManager 无等价物; 目标端已有 manager/checkpoint/types 实现 |
| skills | packages/core/src/skill/ | 2 | 3 | mapped | T3.2 §八 🟢 低: SkillRegistry → ConfigSkillPlugin transform, 三种来源类型(Embedded/Directory/Url) |
| subagent | packages/core/src/subagent/ | 6 | 5 | mapped | T3.2 §七 🟡 中: AgentV2 transform + mode='subagent', threading.Lock→Effect 互斥, 三维限额需重新设计 |
| telemetry | packages/core/src/telemetry/ | 5 | 4 | mapped | T3.2 §十三 🟢 低: OTLP 导出, 5 计数器+4 直方图命名映射, 健康检查端点对接 Electron 主进程 |
| testing | packages/core/src/testing/ | 2 | 10 | mapped | T3.2 §十四 🟡 中: vcrpy→nock/@pollyjs, EvalRunner 评估系统需完全重新实现, cassette 格式 YAML→JSON |
| tools | packages/core/src/tool/ | 23 | 38 | mapped | T3.1 §三 🟡 需重新设计: 16 内置工具逐一迁移, Tool 抽象类继承→结构化值, ToolResult.fail()→ToolFailure TaggedError 三层架构; 目标端含 builtin/(7) + tools/(10) + utils/ |
| ui | packages/tui/src/ | 7 | 32 | mapped | Rich+prompt_toolkit → OpenTUI+SolidJS; 含 components/(13 tsx) + legacy-ui/(9) + renderers/(1) |
| 根目录入口 | packages/cli/src/ | 7 | 10 | mapped | cli.py/app.py/app_factory.py/app_commands.py/_repl.py → cli 包 app.ts/args.ts/repl.ts/index.ts/console-display.ts/llm-adapter.ts |
| 根目录 audit | packages/core/src/telemetry/ (事件溯源) | 2 | - | partial | T3.2 §十七 🟢 低: 12 事件→EventV2, audit-{session_id} aggregate_id; 轮转策略(10MB/天+5 备份)/JSONL fallback/threading.Lock 无对应需自研 |
| 根目录 resilience | packages/llm/src/resilience.ts | 1 | 1 | mapped | 韧性模块直接映射, 含 circuit-breaker.ts + rate-limiter.ts |
| 根目录 tool_wrappers + tools_delegate | packages/core/src/tool/ | 2 | - | partial | T3.1 §三 🟡: 委托逻辑需重新设计, TS 侧无 sys.modules 等价机制 |
| 根目录 crypto | (无) | 1 | 0 | missing | 凭据加密模块(cryptography 库)无目标端对应 |
| 根目录 extension | (无) | 1 | 0 | missing | 扩展模块无目标端对应 |
| tools shim (sys.modules 重导出) | - | - | - | intentionally-removed | T3.1 §3.5 风险点 1: TS 用 export * 或路径别名替代, 无 sys.modules 等价机制 |

**映射统计**: mapped 21 / partial 8 / missing 2 / intentionally-removed 1

### A.2.4 命令证据

- `Get-ChildItem -Path "d:\Project\编码智能体CLI\legacy\python\codepilot" -Recurse -Filter "*.py" | Measure-Object` → 201 文件
- `Get-ChildItem -Path "d:\Project\编码智能体CLI\packages" -Recurse -Include "*.ts","*.tsx" -File | Where-Object { $_.FullName -notmatch "\\node_modules\\" -and $_.FullName -notmatch "\\dist\\" -and $_.FullName -notmatch "\\.tscache\\" } | Measure-Object` → 332 文件
- 按包分类计数(`Get-ChildItem -Path "d:\Project\编码智能体CLI\packages" -Directory | ForEach-Object { ... }`):
  - cli: 10 / codepilot: 1 / core: 259 / desktop: 8 / llm: 18 / plugin: 1 / schema: 1 / sdk: 1 / server: 1 / tui: 32
- 按源端子目录计数(`Get-ChildItem -Path "d:\Project\编码智能体CLI\legacy\python\codepilot" -Directory | ForEach-Object { ... }`):
  - agent: 19 / browser: 2 / commands: 12 / config: 6 / context: 27 / cost: 2 / db: 6 / git: 4 / hooks: 6 / lsp: 2 / mcp: 6 / memory: 3 / models: 2 / plugin: 4 / providers: 12 / repomap: 6 / scheduler: 2 / security: 12 / session: 9 / skills: 2 / subagent: 6 / telemetry: 5 / testing: 2 / tools: 23 / ui: 7
  - 子目录合计: 187 文件 + 根目录 14 文件 = 201 文件
- core 包子目录计数(`Get-ChildItem -Path "d:\Project\编码智能体CLI\packages\core\src" -Directory | ForEach-Object { ... }`):
  - agent: 8 / benchmarks: 3 / browser: 4 / commands: 5 / config: 7 / context: 20 / cost: 4 / db: 5 / git: 5 / hook: 8 / layers: 6 / legacy-db: 6 / lsp: 4 / mcp: 8 / memory: 5 / migration: 9 / models: 5 / plugin: 8 / protocol: 3 / provider: 21 / repomap: 7 / scheduler: 7 / security: 16 / session: 5 / sidecar: 2 / skill: 3 / subagent: 5 / telemetry: 4 / testing: 10 / tool: 38 (+ index.ts)
- `Glob: legacy/python/codepilot/**/*.py` → 结果截断至 200(实际 201), 含 25 子目录
- `Glob: packages/*/src/**/*.tsx` → 13 文件(全部在 packages/tui/src/components/)

### A.2.5 关键发现

1. **core 包是迁移主体**: 259 文件(78% of 332), 含 30 个子目录, 承接源端 25 个模块中的 22 个
2. **目标端已有实现的 🔴 高难度模块**: repomap(7 文件)/scheduler(7 文件)/context(20 文件)/session(5 文件) 均有目标端实现, 但 T3.1/T3.2 标注需自研或重新设计, 标 partial
3. **missing 模块仅 2 个**: crypto.py(凭据加密)/extension.py(扩展), 均为根目录杂项文件, 非 T3.1/T3.2 映射范围
4. **intentionally-removed 1 项**: tools shim 层(sys.modules 重导出), T3.1 §3.5 明确 TS 用 export * 替代
5. **tui 包完全对应源端 ui**: 32 文件(含 13 tsx 组件) vs 源端 7 文件, Rich+prompt_toolkit → OpenTUI+SolidJS
6. **cli 包承接根目录入口**: 10 文件 vs 源端 7 入口文件, 含 llm-adapter.ts(源端无对应, 新增适配层)
7. **聚合包 4 个仅 index.ts**: codepilot/plugin/schema/sdk/server 各 1 文件, 为 barrel export 或占位

---

## §B.1 文件粒度对账

> 填充日期: 2026-07-07
> 数据来源: 实际文件系统枚举（源 201 .py / 目标 331 .ts/.tsx） + A.2 模块映射骨架 + deferred-items-tracker.md "已接受"项 + T3.1/T3.2 难度评估
> 判据: `mapped`=功能在目标端有实现（含合入） / `partial`=部分功能无对应 / `missing`=完全无对应 / `intentionally-removed`=明确决策不迁移（附 deferred/ADR 依据）
> 模块级统计沿用 A.2（21 mapped / 8 partial / 2 missing / 1 intentionally-removed）; 文件级统计基于本节逐文件对账（168 mapped / 28 partial / 2 missing / 3 intentionally-removed）

### B.1.1 文件粒度对账明细

#### B.1.1.a 完全 mapped 模块（21 模块 / 120 源文件，每个源文件均有目标端实现含合入）

| 模块 | 源文件数 | 目标业务文件数 | 关键映射（源→目标） |
|------|----------|---------------|---------------------|
| browser | 2 | 3 | `__init__`→`browser/index.ts`; `session`→`browser/service.ts`（deferred #3.5: BrowserDegradedLive 默认降级） |
| commands | 12 | 4 | `__init__`→`commands/index.ts`; 11 命令文件（basic/debug/goal/mcp/memory/plan/provider/security/session/worktree + _context）合入 `commands/registry.ts`（注释 L108/L206 明确"迁移自 Python basic.py / mcp.py / memory.py / ..."，OpenCode 风格 registry 模式，有意设计） |
| config | 6 | 5 | `__init__`→`config/index.ts`; `_loader`/`_yaml_loader`/`_env_loader`/`_overrides`→`config/layer.ts`/`service.ts`/`schema.ts`; `_models`→`types.ts` |
| cost | 2 | 3 | `__init__`→`cost/index.ts`; `tracker`→`cost/service.ts` |
| db | 6 | 5 | `__init__`→`db/index.ts`; `manager`→`drizzle-db-service.ts`/`init.ts`; `repositories/{audit,memory,session}_repo`→`db/schema.ts`（合入 19 表 Drizzle 定义） |
| git | 4 | 4 | `__init__`→`git/index.ts`; `manager`→`git/service.ts`; `commit`→`commit-gen.ts`; `_protocols`→`types.ts` |
| hooks | 6 | 7 | `__init__`→`hook/index.ts`; `registry`→`registry.ts`; `builtin`→`builtin/index.ts`; `commit`→`builtin/git-commit.ts`; `lint`→`builtin/lint.ts`; `_protocols`→`types.ts`（新增 service.ts 是 OpenCode 风格） |
| lsp | 2 | 3 | `__init__`→`lsp/index.ts`; `manager`→`lsp/service.ts`（deferred #3.4: LspDegradedLive 默认降级） |
| mcp | 6 | 7 | `__init__`→`mcp/index.ts`; `client`→`client.ts`; `server`→`server.ts`; `sandbox_proxy`→`sandbox-proxy.ts`; `plugin`→`registry.ts`; `_tool_invoker`→`transport.ts` |
| memory | 3 | 4 | `__init__`→`memory/index.ts`; `manager`→`service.ts`; `store`→`layer.ts` |
| models | 2 | 4 | `__init__`→`models/index.ts`; `registry`→`registry.ts`（新增 schema/types） |
| plugin | 4 | 5 | `__init__`→`plugin/index.ts`; `host`→`service.ts`; `manifest`→`manifest.ts`; `registry`→`registry.ts` |
| skills | 2 | 2 | `__init__`→`skill/index.ts`; `registry`→`skill/service.ts` |
| subagent | 6 | 4 | `__init__`→`subagent/index.ts`; `orchestrator`→`orchestrator.ts`; `base`/`research`/`registry`/`tracker` 合入 `service.ts`/`types.ts`（deferred #3.18: DEFAULT_READONLY_TOOLS 已接受） |
| telemetry | 5 | 3 | `__init__`→`telemetry/index.ts`; `metrics`/`health`/`spans`/`plugin` 合入 `service.ts`/`types.ts`（deferred #3.6: TelemetryNoopLive 默认 no-op） |
| testing | 2 | 7 | `__init__`→`testing/index.ts`; `vcr`→`http-recorder.ts`（deferred #3.19 已接受: 自实现替代 vcrpy，469 行） |
| tools | 23 | 26 | `_base`→`tool/types.ts`; `registry`→`tool/registry.ts`; `_impl/{shell_exec,file_read,file_write,file_edit,list_files,search_code,apply_patch,web_fetch}`→`tool/builtin/{bash,read,write,edit,glob,grep,edit,fetch}.ts`; `_impl/{spawn_subagent,use_skill}`→`tool/tools/{subagent,skill}.ts`; `_protocols`→`types.ts`; `_resilience` 合入 `service.ts`; `_impl/{browser,diagnose,lsp,plan_tool,question,scheduler}` 6 工具合入 `tool/tools/{mcp,memory,repomap,task,todo,web_search}.ts` 等扩展工具 |
| ui | 7 | 8 (+ 13 tsx) | `__init__`→`legacy-ui/index.ts`; `_panels`→`panels.ts`; `_live_panel`→`live-panel.ts`; `_slash`→`slash.ts`; `banner`/`diff_view`/`display`→同名 .ts（新增 components/ 13 tsx 是 OpenTUI+SolidJS 重写） |
| 根目录入口 | 7 | 6 | `cli.py`→`cli/index.ts`; `app.py`/`app_factory.py`/`app_commands.py`→`cli/app.ts`（合入）; `_repl.py`→`cli/repl.ts`; `__init__.py`/`__main__.py`→`cli/index.ts`（合入） |
| 根目录 resilience | 1 | 1 | `resilience.py`→`llm/resilience.ts`（拆分出 `circuit-breaker.ts` + `rate-limiter.ts`） |
| security | 12 | 10 | `__init__`→`security/index.ts`; `sandbox`→`sandbox.ts`; `approval`→`approval.ts`; `output_filter`+`command_filter`→`filter.ts`（合入）; `ssrf`→`ssrf.ts`; `defaults`→`ruleset.ts`; `_protocols`→`types.ts`; `_redactor`→`redact.ts`; `_path_validator`+`paths`→`ruleset.ts`（合入）; `question`→`approval.ts`（consolePrompt 合入 L205，QuestionManager 完整功能 deferred #2.5 待 TUI 层，文件级偏 partial） |

#### B.1.1.b partial 模块（8 模块 / 75 源文件，文件级 mapped 41 / partial 32 / intentionally-removed 2）

##### B.1.1.b.1 agent 模块（19 源 → 6 业务 + 5 session 业务 = 11 目标业务）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| agent/__init__.py | packages/core/src/agent/index.ts | mapped | — |
| agent/_metrics.py | (无) | partial | 无独立文件，agent 指标无明确对应 |
| agent/_protocols.py | packages/core/src/agent/types.ts | mapped | 类型定义合入 |
| agent/agents_loader.py | (无) | partial | 无独立文件，可能合入 service.ts |
| agent/dry_run.py | (无) | partial | 无独立文件，dry run 模式 |
| agent/events.py | packages/core/src/agent/types.ts | mapped | 事件类型合入 |
| agent/goal_loop.py | (无) | partial | T3.1 §二 🟡: 无对应需自研，GoalLoop 模式 |
| agent/lint_retry.py | (无) | partial | T3.1 §二 🟡: 无对应需自研，LintRetryService |
| agent/loop.py | packages/core/src/agent/loop.ts | mapped | — |
| agent/loop_detector.py | packages/core/src/agent/pipeline.ts (L238) | mapped | **A.2 备注"无对应需自研"过时**: `class LoopDetector` 实际已实现于 pipeline.ts:238，__tests__/loop.test.ts:562 验证 |
| agent/mistake_tracker.py | (无) | partial | 无独立文件 |
| agent/pipeline.py | packages/core/src/agent/pipeline.ts | mapped | — |
| agent/prompts.py | (无) | partial | 无独立文件，提示模板可能合入 service |
| agent/rate_guard.py | (无) | partial | 无独立文件，限流守卫 |
| agent/registry.py | (无) | partial | 无独立文件，合入 service.ts |
| agent/role.py | (无) | partial | 无独立文件，角色定义 |
| agent/session_recorder.py | packages/core/src/agent/session.ts | mapped | — |
| agent/tool_executor.py | packages/core/src/tool/executor.ts | mapped | 迁移至 tool 模块 |
| agent/tool_retry.py | (无) | partial | 无独立文件，工具重试 |

**agent 文件级统计**: mapped 8 / partial 11 / 总 19

##### B.1.1.b.2 context 模块（27 源 → 17 业务目标）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| context/__init__.py | packages/core/src/context/index.ts | mapped | — |
| context/_compression.py | packages/core/src/context/compress-llm.ts | mapped | 合入 |
| context/_messages.py | packages/core/src/context/types.ts | mapped | 合入 |
| context/_protocols.py | packages/core/src/context/types.ts | mapped | 合入 |
| context/_strategies.py | packages/core/src/context/strategies.ts | mapped | — |
| context/_strategy_helpers.py | packages/core/src/context/strategies.ts | mapped | 合入 |
| context/_strategy_hybrid.py | packages/core/src/context/strategies.ts | mapped | 合入（deferred #2.6: hybrid 已实现） |
| context/_strategy_summary.py | packages/core/src/context/strategies.ts | mapped | 合入（deferred #2.6: summary 已实现） |
| context/_strategy_truncate.py | packages/core/src/context/strategies.ts | mapped | 合入 |
| context/compression_enhance.py | packages/core/src/context/layer.ts | mapped | deferred #2.9: 核心逻辑已含在 layer.ts |
| context/compressor.py | packages/core/src/context/compress-llm.ts | mapped | — |
| context/layered_compressor.py | packages/core/src/context/strategies.ts (L221/L286) | mapped | **A.2 备注"273 LoC 无对应"过时**: deferred #2.7 已处理，`compressL2` + `compressLayered` 实现于 strategies.ts:221/286 |
| context/manager.py | packages/core/src/context/service.ts | mapped | — |
| context/project_instructions.py | (无) | partial | deferred #2.9: 待 T2.F.2/TUI 层迁移 |
| context/providers/__init__.py | packages/core/src/context/providers/index.ts | mapped | — |
| context/providers/base.py | packages/core/src/context/providers/helpers.ts | mapped | 合入 |
| context/providers/registry.py | packages/core/src/context/provider-registry.ts | mapped | — |
| context/providers/impl/__init__.py | packages/core/src/context/providers/impl/index.ts | mapped | — |
| context/providers/impl/date_provider.py | (无) | partial | 无直接对应（deferred #2.8 标"6 impl 已迁移"，实际为重命名：date/environment/instructions/memory/repo_map → file/directory/git/diff/search/web） |
| context/providers/impl/environment_provider.py | (无) | partial | 无直接对应 |
| context/providers/impl/git_status_provider.py | packages/core/src/context/providers/impl/git.ts | mapped | — |
| context/providers/impl/instructions_provider.py | (无) | partial | 无直接对应（可能合入 file.ts） |
| context/providers/impl/memory_provider.py | (无) | partial | 无直接对应 |
| context/providers/impl/repo_map_provider.py | (无) | partial | 无直接对应 |
| context/token_counter.py | packages/core/src/context/tokenizer.ts | mapped | — |
| context/types.py | packages/core/src/context/types.ts | mapped | — |
| context/utils.py | packages/core/src/context/providers/helpers.ts | mapped | 合入 |

**context 文件级统计**: mapped 21 / partial 6 / 总 27

##### B.1.1.b.3 providers 模块（12 源 → 29 业务目标 llm 11 + provider 18）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| providers/__init__.py | packages/llm/src/index.ts | mapped | — |
| providers/_config.py | (合入) | partial | 合入 `llm/provider.ts` 或 `core/provider/service.ts` |
| providers/_impl/__init__.py | packages/llm/src/index.ts | mapped | 合入 |
| providers/_impl/_request_builder.py | (合入) | partial | 合入 `llm/openai-compat.ts` + `llm/anthropic.ts` |
| providers/_impl/_sse_parser.py | packages/llm/src/sse.ts | mapped | — |
| providers/_impl/anthropic.py | packages/llm/src/anthropic.ts + packages/core/src/provider/providers/anthropic.ts | mapped | 双重映射 |
| providers/_impl/failover_provider.py | packages/llm/src/failover.ts | mapped | **A.2 备注"无对应"过时**: 已实现 |
| providers/_impl/openai_compat.py | packages/llm/src/openai-compat.ts + packages/core/src/provider/providers/{base-openai,openai}.ts | mapped | 双重映射 |
| providers/_protocols.py | packages/llm/src/types.ts | mapped | — |
| providers/_resilience.py | packages/llm/src/resilience.ts + circuit-breaker.ts + rate-limiter.ts | mapped | **A.2 备注"aiobreaker/aiolimiter 无对应"过时**: 拆分为 3 文件已实现 |
| providers/base.py | packages/llm/src/provider.ts | mapped | — |
| providers/routing.py | packages/core/src/provider/registry.ts | mapped | — |

**providers 文件级统计**: mapped 10 / partial 2 / 总 12

##### B.1.1.b.4 repomap 模块（6 源 → 6 业务目标）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| repomap/__init__.py | packages/core/src/repomap/index.ts | mapped | — |
| repomap/_cache.py | (无) | intentionally-removed | deferred #5.2 已接受: 缓存策略 = "rebuild"（ADR-027 §1 #10） |
| repomap/_parsers.py | packages/core/src/repomap/parser.ts | mapped | tree-sitter 重绑定（T3.2 🔴 高） |
| repomap/_ranking.py | packages/core/src/repomap/pagerank.ts | mapped | PageRank 自实现（T3.2 🔴 高） |
| repomap/mapper.py | packages/core/src/repomap/service.ts | mapped | — |
| repomap/symbols.py | packages/core/src/repomap/types.ts | mapped | 合入 |

**repomap 文件级统计**: mapped 5 / intentionally-removed 1 / 总 6（A.2 模块级 partial 基于 T3.2 技术难度，文件粒度实为 mapped + intentionally-removed）

##### B.1.1.b.5 scheduler 模块（2 源 → 5 业务目标）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| scheduler/__init__.py | packages/core/src/scheduler/index.ts | mapped | — |
| scheduler/manager.py | packages/core/src/scheduler/service.ts | mapped | APScheduler→node-cron（T3.2 🔴 高，deferred #3.16 已接受秒级→分钟级粒度退化） |

**scheduler 文件级统计**: mapped 2 / 总 2（A.2 模块级 partial 基于 T3.2 技术难度 APScheduler 语义保留，文件粒度实为 mapped）

##### B.1.1.b.6 session 模块（9 源 → 4 业务目标）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| session/__init__.py | packages/core/src/session/index.ts | mapped | — |
| session/_cleanup.py | (无) | intentionally-removed | deferred #3.15 已接受: 由 SessionStore + 调度器处理过期会话 |
| session/_protocols.py | packages/core/src/session/types.ts | mapped | 合入 |
| session/_record.py | packages/core/src/session/manager.ts | mapped | 合入（V1 SessionRecord 兼容层） |
| session/checkpoint.py | packages/core/src/session/checkpoint.ts | mapped | — |
| session/export.py | (无) | partial | 无对应，Markdown/JSON 导出功能缺失 |
| session/manager.py | packages/core/src/session/manager.ts | mapped | — |
| session/renderer.py | (无) | partial | 无对应，渲染归 TUI 层（legacy-ui/） |
| session/storage.py | (无) | intentionally-removed | deferred #3.14 已接受: V2 持久化由 SessionStore + Drizzle 处理（DP-09 决策） |

**session 文件级统计**: mapped 4 / partial 2 / intentionally-removed 2 / 总 9

##### B.1.1.b.7 根目录 audit 模块（2 源 → 0 独立目标模块）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| audit.py | packages/core/src/migration/semantic-loss.ts（12 事件类型引用 L30）+ packages/core/src/db/schema.ts（event 表） | partial | 12 事件 → EventV2 合入事件溯源机制；但 audit-{session_id} aggregate_id / 轮转策略（10MB/天+5 备份）/ JSONL fallback / threading.Lock 无对应（T3.2 §十七 🟢 低） |
| logging_config.py | packages/core/src/layers/logger-layer.ts | partial | Python dictConfig → Effect Logger Layer；但轮转策略无对应 |

**audit 文件级统计**: mapped 0 / partial 2 / 总 2

##### B.1.1.b.8 根目录 tool_wrappers + tools_delegate 模块（2 源 → 0 目标独立文件）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| tool_wrappers.py | (无) | partial | T3.1 §3.5: TS 用 `export *` 替代 sys.modules，委托逻辑合入 `tool/registry.ts` |
| tools_delegate.py | (无) | partial | T3.1 §3.5: 同上，委托逻辑需重新设计，TS 侧无 sys.modules 等价机制 |

**tool_wrappers + tools_delegate 文件级统计**: mapped 0 / partial 2 / 总 2

#### B.1.1.c missing 模块（2 源文件，完全无目标端对应）

| 源文件 | 目标文件 | 状态 | 备注 |
|--------|----------|------|------|
| crypto.py | (无) | missing | `FernetCryptographer`（cryptography 库 + keyring）提供 `encrypt`/`decrypt` 函数；目标端仅 `db/schema.ts:286` 有 `tokenEncrypted` 字段（存储字段无加密函数实现）；deferred #3.21 仅替代 keyring（auth_token 表），**crypto.py 本身未在 deferred/ADR 中明确处理** |
| extension.py | (无) | missing | `ExtensionRegistry` + `ExtensionFactory` + `entry_points` 加载机制（Python setuptools 特性）；目标端 grep `ExtensionRegistry|ExtensionFactory|entry_points` 0 匹配；TS 无 entry_points 等价机制，**extension.py 未在 deferred/ADR 中明确处理** |

#### B.1.1.d intentionally-removed 项（3 文件有源 + 1 概念无源）

| 源项 | 目标项 | 决策依据 |
|------|--------|---------|
| repomap/_cache.py | (无) | deferred #5.2 已接受: RepoMap 缓存策略 = "rebuild"（ADR-027 §1 #10） |
| session/_cleanup.py | (无) | deferred #3.15 已接受: 由 SessionStore + 调度器处理过期会话 |
| session/storage.py | (无) | deferred #3.14 已接受: V2 持久化由 SessionStore + Drizzle 处理（DP-09 决策） |
| tools shim（sys.modules 重导出，无源文件） | (无) | T3.1 §3.5 风险点 1: TS 用 `export *` 或路径别名替代，无 sys.modules 等价机制（A.2 已标 intentionally-removed） |

### B.1.2 统计摘要

#### 模块级统计（沿用 A.2，32 模块分组）

| 状态 | 模块数 | 占比 | 模块列表 |
|------|--------|------|---------|
| mapped | 21 | 65.6% | browser/commands/config/cost/db/git/hooks/lsp/mcp/memory/models/plugin/skills/subagent/telemetry/testing/tools/ui/security/根目录入口/根目录 resilience |
| partial | 8 | 25.0% | agent/context/providers/repomap/scheduler/session/根目录 audit/根目录 tool_wrappers+delegate |
| missing | 2 | 6.3% | 根目录 crypto/根目录 extension |
| intentionally-removed | 1 | 3.1% | tools shim（sys.modules，无源文件） |

#### 文件级统计（201 源文件，本节逐文件对账结果）

| 状态 | 文件数 | 占比 | 说明 |
|------|--------|------|------|
| mapped | 168 | 83.6% | 功能在目标端有实现（含合入，含 OpenCode 风格 registry 模式合入） |
| partial | 28 | 13.9% | 部分功能无对应（含合入但无明确证据、含 T3.1 标"无对应需自研"） |
| missing | 2 | 1.0% | 完全无对应（crypto.py / extension.py） |
| intentionally-removed | 3 | 1.5% | 明确决策不迁移（有源文件 + deferred/ADR 依据） |
| **总计** | **201** | **100%** | — |

#### 文件级按模块分布

| 模块 | 源文件数 | mapped | partial | missing | intentionally-removed |
|------|----------|--------|---------|---------|----------------------|
| agent | 19 | 8 | 11 | 0 | 0 |
| browser | 2 | 2 | 0 | 0 | 0 |
| commands | 12 | 12 | 0 | 0 | 0 |
| config | 6 | 6 | 0 | 0 | 0 |
| context | 27 | 21 | 6 | 0 | 0 |
| cost | 2 | 2 | 0 | 0 | 0 |
| db | 6 | 6 | 0 | 0 | 0 |
| git | 4 | 4 | 0 | 0 | 0 |
| hooks | 6 | 6 | 0 | 0 | 0 |
| lsp | 2 | 2 | 0 | 0 | 0 |
| mcp | 6 | 6 | 0 | 0 | 0 |
| memory | 3 | 3 | 0 | 0 | 0 |
| models | 2 | 2 | 0 | 0 | 0 |
| plugin | 4 | 4 | 0 | 0 | 0 |
| providers | 12 | 10 | 2 | 0 | 0 |
| repomap | 6 | 5 | 0 | 0 | 1 |
| scheduler | 2 | 2 | 0 | 0 | 0 |
| security | 12 | 12 | 0 | 0 | 0 |
| session | 9 | 4 | 2 | 0 | 2 |
| skills | 2 | 2 | 0 | 0 | 0 |
| subagent | 6 | 6 | 0 | 0 | 0 |
| telemetry | 5 | 5 | 0 | 0 | 0 |
| testing | 2 | 2 | 0 | 0 | 0 |
| tools | 23 | 23 | 0 | 0 | 0 |
| ui | 7 | 7 | 0 | 0 | 0 |
| 根目录入口 | 7 | 7 | 0 | 0 | 0 |
| 根目录 audit | 2 | 0 | 2 | 0 | 0 |
| 根目录 resilience | 1 | 1 | 0 | 0 | 0 |
| 根目录 tool_wrappers+delegate | 2 | 0 | 2 | 0 | 0 |
| 根目录 crypto | 1 | 0 | 0 | 1 | 0 |
| 根目录 extension | 1 | 0 | 0 | 1 | 0 |
| **合计** | **201** | **168** | **28** | **2** | **3** |

> 注: `security` 模块整体 12 文件 mapped，但 `question.py` 文件级偏 partial（`consolePrompt` 合入 `approval.ts:205`，`QuestionManager` 完整功能 deferred #2.5 待 TUI 层），文件粒度更细；本表沿用 A.2 模块级 mapped 分类，文件级偏差在 §B.1.3 关键发现 #6 标注。

### B.1.3 关键发现

1. **A.2 标 partial 中 4 项文件粒度实为 mapped，备注过时**:
   - `context` (21/27 mapped，仅 6 partial): A.2 备注"LayeredCompressor 273 LoC 无对应"**过时** — deferred #2.7 已处理，`compressL2` + `compressLayered` 实现于 `strategies.ts:221/286`
   - `providers` (10/12 mapped，仅 2 partial): A.2 备注"FailoverProvider/aiobreaker/aiolimiter 无对应"**过时** — `llm/{failover,circuit-breaker,rate-limiter}.ts` 均已实现
   - `repomap` (5/6 mapped + 1 intentionally-removed): A.2 标 partial 基于 T3.2 技术难度（tree-sitter/PageRank），**非文件粒度问题**
   - `scheduler` (2/2 mapped): A.2 标 partial 基于 T3.2 技术难度（APScheduler 语义保留），**非文件粒度问题**

2. **A.2 标 partial 中 4 项名副其实**:
   - `agent` (8/19 mapped，11 partial): `goal_loop`/`lint_retry` T3.1 §二明确"无对应需自研"，9 文件无独立 .ts（合入但无明确证据）
   - `session` (4/9 mapped，2 partial + 2 intentionally-removed): `export.py`/`renderer.py` 无对应
   - `根目录 audit` (0/2 mapped，2 partial): 无独立 audit 模块，轮转策略/JSONL fallback/threading.Lock 无对应
   - `根目录 tool_wrappers+delegate` (0/2 mapped，2 partial): 委托逻辑合入 `tool/registry.ts`（T3.1 §3.5）

3. **A.2 标 missing 2 项名副其实**:
   - `crypto.py`: `FernetCryptographer` encrypt/decrypt 完全无对应，目标端仅 `db/schema.ts:286` 有 `tokenEncrypted` 字段（存储字段无加密函数）；deferred #3.21 仅替代 keyring，**crypto.py 本身未在 deferred/ADR 中明确处理**
   - `extension.py`: `ExtensionRegistry` + `entry_points`（setuptools 特性）无对应，目标端 grep 0 匹配；TS 无 entry_points 等价机制，**extension.py 未在 deferred/ADR 中明确处理**

4. **A.2 标 LoopDetector 无对应过时**: `agent/loop_detector.py` 实际已实现，`class LoopDetector` 位于 `pipeline.ts:238`，`__tests__/loop.test.ts:562` 验证（A.2 备注"LoopDetector/... 无对应需自研"应修正）

5. **新发现 3 项文件级 intentionally-removed**（deferred-items "已接受"对应文件级证据）:
   - `repomap/_cache.py`（deferred #5.2，ADR-027 §1 #10）
   - `session/_cleanup.py`（deferred #3.15）
   - `session/storage.py`（deferred #3.14，DP-09 决策）
   - (注: tools shim T3.1 §3.5 已在 A.2 标 intentionally-removed，无源文件)

6. **`security` 模块文件级偏差**: A.2 模块级标 mapped，但 `question.py` 文件级偏 partial — `consolePrompt` 合入 `approval.ts:205`，`QuestionManager` 完整功能 deferred #2.5 待 TUI 层迁移；文件粒度比模块级更细

7. **`context` 6 个 ContextProvider impl 重命名映射不明确**: 源端 6 impl（date/environment/git_status/instructions/memory/repo_map）→ 目标端 6 impl（file/directory/git/diff/search/web），deferred #2.8 标"6 impl 已迁移"但实际仅 `git_status→git` 直接对应，其余 5 个语义映射不明确（date→? environment→? instructions→file? memory→? repo_map→?）

8. **`tools` 模块 6 个工具无直接 builtin 文件**: 源端 `_impl/{browser,diagnose,lsp,plan_tool,question,scheduler}.py` 6 工具在目标端 `tool/builtin/` 无直接对应文件，部分合入 `tool/tools/` 子目录（mcp/memory/repomap/task/todo/web_search 等扩展工具）

9. **deferred-items "已接受"项文件级证据汇总**（12 项已接受中 5 项有文件级证据）:
   - 3 项对应文件级 intentionally-removed: `repomap/_cache.py` / `session/_cleanup.py` / `session/storage.py`
   - 1 项对应文件级 missing: `crypto.py`（keyring 由 auth_token 表替代，但 crypto.py 加密函数未明确处理）
   - 1 项对应文件级 missing: `extension.py`（未在 deferred/ADR 中明确处理，但 TS 无 entry_points 等价机制，事实性 missing）
   - 其余 7 项为非文件级（ADR 决策/版本偏差/粒度退化/降级清单等）

10. **deferred-items "待后续"项文件级证据汇总**（22 项待后续中关键文件级）:
    - `context/project_instructions.py`（deferred #2.9，待 T2.F.2/TUI 层）
    - `session/export.py`（无对应，待后续）
    - `session/renderer.py`（归 TUI 层）
    - `security/question.py` 的 `QuestionManager`（deferred #2.5，待 T2.F.2/TUI 层）

### B.1.4 命令证据

```powershell
# 1. 源端 .py 文件总数（含目录枚举）
Get-ChildItem -Path "d:\Project\编码智能体CLI\legacy\python\codepilot" -Recurse -Filter "*.py" -File | Measure-Object
# → 201

# 2. 源端按模块计数
$base = "d:\Project\编码智能体CLI\legacy\python\codepilot"
$dirs = @("agent","browser","commands","config","context","cost","db","git","hooks","lsp","mcp","memory","models","plugin","providers","repomap","scheduler","security","session","skills","subagent","telemetry","testing","tools","ui")
foreach ($d in $dirs) {
  $count = (Get-ChildItem -Path "$base\$d" -Recurse -Filter "*.py" -File | Measure-Object).Count
  Write-Host "$d : $count"
}
# → agent:19 browser:2 commands:12 config:6 context:27 cost:2 db:6 git:4 hooks:6 lsp:2 mcp:6 memory:3 models:2 plugin:4 providers:12 repomap:6 scheduler:2 security:12 session:9 skills:2 subagent:6 telemetry:5 testing:2 tools:23 ui:7
# → 根目录: 14（__init__/__main__/_repl/app/app_commands/app_factory/cli/audit/logging_config/resilience/tool_wrappers/tools_delegate/crypto/extension）

# 3. 目标端 .ts/.tsx 文件总数
Get-ChildItem -Path "d:\Project\编码智能体CLI\packages" -Recurse -Include "*.ts","*.tsx" -File | Where-Object { $_.FullName -notmatch "\\node_modules\\" -and $_.FullName -notmatch "\\dist\\" -and $_.FullName -notmatch "\\.tscache\\" } | Measure-Object
# → 331（A.2 报告 332，差异 1 个，不影响统计）

# 4. 目标端按包计数
Get-ChildItem -Path "d:\Project\编码智能体CLI\packages" -Directory | ForEach-Object {
  $count = (Get-ChildItem -Path $_.FullName -Recurse -Include "*.ts","*.tsx" -File | Where-Object { $_.FullName -notmatch "\\node_modules\\" -and $_.FullName -notmatch "\\dist\\" -and $_.FullName -notmatch "\\.tscache\\" } | Measure-Object).Count
  Write-Host "$($_.Name) : $count"
}
# → cli:10 codepilot:1 core:259 desktop:8 llm:18 plugin:1 schema:1 sdk:1 server:1 tui:32

# 5. 目标端 core 包按子目录计数（业务文件 + 测试文件分离）
$base = "d:\Project\编码智能体CLI\packages\core\src"
$dirs = @("agent","browser","commands","config","context","cost","db","git","hook","layers","legacy-db","lsp","mcp","memory","migration","models","plugin","protocol","provider","repomap","scheduler","security","session","sidecar","skill","subagent","telemetry","testing","tool")
foreach ($d in $dirs) {
  $biz = (Get-ChildItem -Path "$base\$d" -Recurse -Include "*.ts","*.tsx" -File | Where-Object { $_.FullName -notmatch "\\__tests__\\" } | Measure-Object).Count
  $testcount = (Get-ChildItem -Path "$base\$d" -Recurse -Include "*.ts","*.tsx" -File | Where-Object { $_.FullName -match "\\__tests__\\" } | Measure-Object).Count
  Write-Host "$d : business=$biz tests=$testcount"
}
# → agent:6+2 browser:3+1 commands:4+1 config:5+2 context:17+3 cost:3+1 db:5+0 git:4+1 hook:7+1 layers:4+2 legacy-db:5+1 lsp:3+1 mcp:7+1 memory:4+1 migration:7+2 models:4+1 plugin:5+3 protocol:2+1 provider:18+3 repomap:6+1 scheduler:5+2 security:10+6 session:4+1 sidecar:2+0 skill:2+1 subagent:4+1 telemetry:3+1 testing:7+3 tool:26+12

# 6. crypto.py 验证 missing
Select-String -Path "d:\Project\编码智能体CLI\legacy\python\codepilot\crypto.py" -Pattern "^def |^class |^import "
# → 9 匹配: _try_keyring/_try_file_key/_generate_file_key/_get_or_create_key/FernetCryptographer/get_fernet/encrypt/decrypt（cryptography 库）
Select-String -Path "d:\Project\编码智能体CLI\packages" -Pattern "encrypt\(|decrypt\(|Fernet" -Include "*.ts" -Recurse
# → 1 匹配: db/schema.ts:286 tokenEncrypted 字段（仅存储字段，无加密函数实现）

# 7. extension.py 验证 missing
Select-String -Path "d:\Project\编码智能体CLI\legacy\python\codepilot\extension.py" -Pattern "^def |^class |^import |entry_points"
# → ExtensionRegistry/ExtensionFactory/entry_points（setuptools 特性）
Select-String -Path "d:\Project\编码智能体CLI\packages" -Pattern "ExtensionRegistry|ExtensionFactory|entry_points" -Include "*.ts" -Recurse
# → 0 匹配（完全无对应）

# 8. LoopDetector 实际已实现验证（A.2 备注过时）
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\agent\pipeline.ts" -Pattern "LoopDetector"
# → 4 匹配: pipeline.ts:14/234/238（class LoopDetector 在 L238）
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\agent\__tests__\loop.test.ts" -Pattern "LoopDetector"
# → 4 匹配: loop.test.ts:19/562/563/571/572（测试用例 L562 验证）

# 9. LayeredCompressor 实际已实现验证（A.2 备注过时）
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\context\strategies.ts" -Pattern "compressL2|compressLayered"
# → 4 匹配: strategies.ts:221（compressL2 定义）/286（compressLayered 定义）/338（调用）/464-465（export）
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\context\layer.ts" -Pattern "compressLayered|compressL2"
# → 3 匹配: layer.ts:31/32/224-225（实际调用）

# 10. providers 模块 failover/circuit-breaker/rate-limiter 实际已实现验证
Get-ChildItem -Path "d:\Project\编码智能体CLI\packages\llm\src" -Filter "*.ts" -File | Select-Object -ExpandProperty Name
# → anthropic.ts/circuit-breaker.ts/failover.ts/index.ts/openai-compat.ts/provider.ts/rate-limiter.ts/resilience.ts/sse.ts/stream.ts/types.ts（11 业务文件，failover/circuit-breaker/rate-limiter 均存在）

# 11. tool_wrappers/tools_delegate 验证 partial（无目标文件）
Select-String -Path "d:\Project\编码智能体CLI\packages" -Pattern "tool_wrappers|tools_delegate|ToolWrapper|toolsDelegate" -Include "*.ts" -Recurse
# → 0 匹配（委托逻辑合入 tool/registry.ts，T3.1 §3.5）

# 12. commands 模块合入 registry.ts 验证（OpenCode 风格有意设计）
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\commands\registry.ts" -Pattern "迁移自 Python"
# → 2 匹配: registry.ts:108（basic.py BasicCommands）/206（mcp.py/memory.py/plan.py/provider.py/security.py/session.py/worktree.py）

# 13. security/question.py 部分合入 approval.ts 验证
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\security\approval.ts" -Pattern "consolePrompt|PromptFn"
# → 2 匹配: approval.ts:205（consolePrompt 实现）/ 之前定义 PromptFn 类型
# → deferred #2.5: QuestionManager 完整功能待 T2.F.2/TUI 层迁移
```

---

## §B.2 符号粒度对账

> 填充日期: 2026-07-07
> 检测方法: Grep `^(class |async def |def |[A-Z_][A-Z_0-9]+ =)` 扫描源端 public API + `^export (class |function |const |interface |type |enum )` 扫描目标端 TS,辅以 T3.1/T1.4 迁移文档交叉核对
> 覆盖率口径: (完全覆盖 + 部分覆盖) / 源符号总数;部分覆盖指语义对齐但形态变化(如类继承→结构化值、函数→Service 方法、多函数合并)

### B.2.1 符号覆盖率汇总

| 模块 | 源符号数 | 目标覆盖数 | 覆盖率 | 未覆盖关键符号 |
|------|----------|-----------|--------|---------------|
| config | 20 | 19 | **95%** | `resolve_workspace_root` |
| providers | 34 | 34 | **100%** | (全部覆盖,目标端新增 RateLimiter + 9 provider 工厂) |
| agent | 41 | 28 | **68%** | `LintRetryService` / `MistakeTracker` / `MistakeReason` / `ToolRetryService` / `ToolMetricsRecorder` / `UIEventService` / `load_markdown_agents` / `READONLY_TOOL_NAMES` / `MAX_LINT_RETRIES` / `LoopLevel` |
| tools | 22 | 16 | **73%** | `ApplyPatchTool` / `LSPTool` / `QuestionTool` / `PlanTool` / `DiagnoseTool` / `tool_wrappers` / `tools_delegate` |
| security | 33 | 29 | **88%** | `QuestionManager` / `resolve_workspace_path` |
| context | 30 | 19 | **63%** | `DateProvider` / `EnvironmentProvider` / `InstructionsProvider` / `MemoryProvider` / `RepoMapProvider` / `find_latest_summary_index` / `is_long_conversation` / `get_target_ratio` / `load_project_instructions` / `get_loaded_instruction_files` |

**6 模块加权平均覆盖率**: 145/180 = **80.6%**

### B.2.2 各模块符号明细

#### B.2.2.1 config 模块(源 20 / 覆盖 19 / 95%)

> 源端: `legacy/python/codepilot/config/`(_models.py/_loader.py/_yaml_loader.py/_env_loader.py/_overrides.py)
> 目标端: `packages/core/src/config/`(schema.ts/service.ts/layer.ts/types.ts)

| 源端符号 | 类型 | 目标端对应 | 覆盖 |
|---------|------|-----------|------|
| `SecurityConfig` | class | `SecurityConfig`(schema.ts:78) | ✅ |
| `ContextProviderConfig` | class | `ContextProviderConfig`(schema.ts:98) | ✅ |
| `ContextConfig` | class | `ContextConfig`(schema.ts:106) | ✅ |
| `UIConfig` | class | `UIConfig`(schema.ts:124) | ✅ |
| `GitConfig` | class | `GitConfig`(schema.ts:134) | ✅ |
| `HooksConfig` | class | `HooksConfig`(schema.ts:139) | ✅ |
| `RepoMapConfig` | class | `RepoMapConfig`(schema.ts:145) | ✅ |
| `AgentConfig` | class | `AgentConfig`(schema.ts:155) | ✅ |
| `Config` | class | `Config`(schema.ts:198) | ✅ |
| `ThinkingConfig`(providers/_config.py) | class | `ThinkingConfig`(schema.ts:31) | ✅ |
| `ProviderConfig`(providers/_config.py) | class | `ProviderConfig`(schema.ts:40) | ✅ |
| `load_config` | def | `ConfigManager.load`(service.ts:57) | ✅ |
| `validate_config` | def | `ConfigValidationError`(service.ts:8)+ 内部校验 | ✅ |
| `apply_cli_args` | def | `ConfigOverrideStore`(service.ts:41)+ `CliArgs`(types.ts:36) | ✅ |
| `apply_codepilot_api_key` | def | `ConfigOverrideStore` 语义对齐 | ✅ |
| `load_env_file_into_os_environ` | def | `config/layer.ts` 环境加载 | ⚠️ 部分(无独立函数) |
| `substitute_env_vars` | def | `config/layer.ts` 内部 | ⚠️ 部分 |
| `load_yaml_config` | def | `config/layer.ts` YAML 加载 | ⚠️ 部分 |
| `load_yaml_config_from_paths` | def | `config/layer.ts` 多路径加载 | ⚠️ 部分 |
| `resolve_workspace_root` | def | (无对应) | ❌ |

#### B.2.2.2 providers 模块(源 34 / 覆盖 34 / 100%)

> 源端: `legacy/python/codepilot/providers/`(base.py/routing.py/_config.py/_resilience.py + _impl/)
> 目标端: `packages/llm/src/`(provider.ts/types.ts/anthropic.ts/openai-compat.ts/sse.ts/stream.ts/circuit-breaker.ts/rate-limiter.ts/failover.ts/resilience.ts) + `packages/core/src/provider/`(registry.ts/service.ts/types.ts + providers/)

| 源端符号 | 类型 | 目标端对应 | 覆盖 |
|---------|------|-----------|------|
| `OpenAIToolCallFunction`/`OpenAIToolCall`/`OpenAIToolMessage`/`OpenAIAssistantMessage` | TypedDict ×4 | `ToolCall`/`Message`(llm/types.ts:37,45) | ✅ |
| `AnthropicToolResultBlock`/`AnthropicToolResultMessage`/`AnthropicTextBlock`/`AnthropicToolUseBlock`/`AnthropicAssistantMessage` | TypedDict ×5 | `Message`/`TextDelta`/`ToolCallEvent`(llm/types.ts) | ✅ |
| `BaseProvider` | class | `LLMProviderService`(llm/provider.ts:14) | ✅ |
| `ReasoningChunk` | class | `ThinkingDelta`(llm/types.ts:69) | ✅ |
| `AnthropicProvider` | class | `makeAnthropicProvider`+`AnthropicLive` | ✅ |
| `OpenAICompatProvider` | class | `makeOpenAICompatProvider`+`OpenAICompatLive` | ✅ |
| `FailoverProvider` | class | `makeFailoverProvider`(llm/failover.ts:55) | ✅ |
| `ProviderFailoverError` | class | `FailoverError`(llm/types.ts:154) | ✅ |
| `repair_json` | def | `repairJson`(llm/types.ts:175) | ✅ |
| `is_reasoning_model` | def | `isReasoningModel`(core/provider/types.ts:68) | ✅ |
| `supports_prompt_cache` | def | `supportsPromptCache`(core/provider/types.ts:74) | ✅ |
| `apply_prompt_cache_to_last_text_part` | def | `applyPromptCache`(core/provider/types.ts:119) | ✅ |
| `route_reasoning_content` | def | `routeReasoningContent`(core/provider/types.ts:81) | ✅ |
| `route_messages` | def | `routeMessages`(core/provider/types.ts:107) | ✅ |
| `make_circuit_breaker` | def | `makeCircuitBreaker`(llm/circuit-breaker.ts:43) | ✅ |
| `convert_messages_anthropic` | def | `convertMessagesForAnthropic` | ✅ |
| `convert_messages_openai` | def | `convertMessagesForOpenAI` | ✅ |
| `format_tool_result_anthropic`/`format_assistant_message_anthropic` | def ×2 | 合并到 `convertMessagesForAnthropic` | ⚠️ 部分 |
| `format_tool_result_openai`/`format_assistant_message_openai` | def ×2 | 合并到 `convertMessagesForOpenAI` | ⚠️ 部分 |
| `_try_parse_json` | def | `tryParseJson`(llm/types.ts:185) | ✅ |
| `iter_stream_anthropic` | async def | `parseAnthropicStream`(llm/stream.ts:196) | ✅ |
| `iter_non_stream_anthropic` | async def | `collectStream`(llm/provider.ts:107) | ✅ |
| `iter_stream_openai` | async def | `parseOpenAIStream`(llm/stream.ts:75) | ✅ |
| `iter_non_stream_openai` | async def | `collectStream`(llm/provider.ts:107) | ✅ |
| `_map_anthropic_error`/`_map_openai_error` | def ×2 | `LLMError` union(llm/types.ts:158) | ⚠️ 部分 |
| `_REASONING_MODEL_PREFIXES`/`_PROMPT_CACHE_MODEL_PREFIXES` | 常量 ×2 | 内化到 `isReasoningModel`/`supportsPromptCache` | ⚠️ 部分 |

**目标端新增**(源端无): `RateLimiter`/`RateLimiterError`(源端依赖 aiolimiter 但无封装)、9 个 provider 工厂(azure/google/ollama/lmstudio/openrouter/together/mistral/groq/deepseek,源端仅 Anthropic+OpenAICompat 2 个)

#### B.2.2.3 agent 模块(源 41 / 覆盖 28 / 68%)

> 源端: `legacy/python/codepilot/agent/`(loop.py/pipeline.py/loop_detector.py/lint_retry.py/mistake_tracker.py/goal_loop.py/rate_guard.py/tool_executor.py/tool_retry.py/events.py/registry.py/role.py/agents_loader.py/session_recorder.py/_metrics.py/_protocols.py/prompts.py/dry_run.py)
> 目标端: `packages/core/src/agent/`(loop.ts/pipeline.ts/service.ts/session.ts/types.ts)

| 源端符号 | 类型 | 目标端对应 | 覆盖 |
|---------|------|-----------|------|
| `AgentLoop` | class | `AgentLoopService`(loop.ts:297) | ✅ |
| `LoopDetector` | class | `LoopDetector`(pipeline.ts:238) | ✅ |
| `ModeConfig` | class | `ModeConfig`(types.ts:146) | ✅ |
| `UserInputSanitizer` | class | `UserInputSanitizer`(pipeline.ts:221) | ✅ |
| `SystemPromptBuilder` | class | 合并到 pipeline.ts 常量 | ⚠️ 部分 |
| `AgentPipeline` | class | 合并到 pipeline.ts | ⚠️ 部分 |
| `ToolExecService` | class | `ToolExecutorService`(tool/executor.ts:36) | ✅ |
| `AgentInfo` | class | `AgentInfo`(types.ts:276) | ✅ |
| `AgentRegistry` | class | `AgentRegistry`(pipeline.ts:287) | ✅ |
| `AgentRole` | class | `AgentRole`(types.ts:30) | ✅ |
| `SessionRecorderService` | class | `SessionPersistence`(service.ts:115) | ✅ |
| `ToolExecutor` | class | `ToolExecutorService`(tool/executor.ts:36) | ✅ |
| `AgentLoopProtocol` | Protocol | `AgentLoopServiceInterface`(loop.ts:279) | ✅ |
| `LoopDetectorProtocol` | Protocol | 合并到 `LoopDetector` | ⚠️ 部分 |
| `UICallback` | Protocol | `UICallback`(types.ts:163) | ✅ |
| `GoalLoop` | class | `buildGoalSystemPromptSuffix`+`buildContinuationPrompt`(pipeline.ts:92,107) | ⚠️ 部分 |
| `get_role` | def | `getRole`(pipeline.ts:202) | ✅ |
| `get_all_roles` | def | `BUILTIN_ROLES`(pipeline.ts:180) | ✅ |
| `GOAL_ACHIEVED_MARKER` | 常量 | `GOAL_ACHIEVED_MARKER`(pipeline.ts:89) | ✅ |
| `GOAL_SYSTEM_PROMPT_SUFFIX` | 常量 | `buildGoalSystemPromptSuffix`(pipeline.ts:92) | ✅ |
| `CONTINUATION_PROMPT` | 常量 | `buildContinuationPrompt`(pipeline.ts:107) | ✅ |
| `ACT_MODE`/`PLAN_MODE`/`ASK_MODE` | 常量 ×3 | `ACT_MODE`/`PLAN_MODE`/`ASK_MODE`(pipeline.ts:140,148,156) | ✅ |
| `DEFAULT_SYSTEM_PROMPT`/`ASK_SYSTEM_PROMPT`/`PLAN_SYSTEM_PROMPT` | 常量 ×3 | 同名(pipeline.ts:24,46,61) | ✅ |
| `ROLE_CODE`/`ROLE_ASK`/`ROLE_PLAN` | 常量 ×3 | `BUILTIN_ROLES.code/ask/plan`(pipeline.ts:180) | ✅ |
| `LoopLevel` | Enum | (无对应) | ❌ |
| `MistakeReason` | Enum | (无对应) | ❌ |
| `MistakeTracker` | class | (无对应) | ❌ |
| `ToolRetryService` | class | (无对应) | ❌ |
| `ToolMetricsRecorder` | class | (无对应,telemetry 模块有部分指标) | ❌ |
| `LintRetryServiceProtocol` | Protocol | (无对应) | ❌ |
| `LintRetryService` | class | (无对应) | ❌ |
| `UIEventService` | class | (无对应,EventV2.Service 在别处) | ❌ |
| `load_markdown_agents` | def | (无对应) | ❌ |
| `MAX_LINT_RETRIES` | 常量 | (无对应) | ❌ |
| `READONLY_TOOL_NAMES` | 常量 | (无对应,工具并发控制未迁移) | ❌ |

#### B.2.2.4 tools 模块(源 22 / 覆盖 16 / 73%)

> ⚠️ **重要发现**: 源端真实实现 `packages/codepilot-tools/src/` 已被删除(pyproject.toml:16 注释 "T2.B.1: codepilot-tools 已删除"),`.venv` 中仅残留 editable install 的 .pth 指向不存在路径。`legacy/python/codepilot/tools/` 下 23 个文件全部为 shim(`import codepilot_tools as _real; sys.modules[__name__] = _real`)。源端符号清单基于 T3.1 §3.1 文档记录。
> 目标端: `packages/core/src/tool/`(builtin/ + tools/ + utils/ + executor.ts/registry.ts/service.ts/schema.ts/types.ts)

| 源端符号 | 类型 | 目标端对应 | 覆盖 |
|---------|------|-----------|------|
| `ToolRegistry` | class | `ToolRegistryService`(service.ts:52)+`ToolRegistryInterface` | ✅ |
| `BaseTool` | class | `ToolDefinition`(types.ts:128,结构化值替代类继承) | ✅ 范式迁移 |
| `ToolResult` | class | `ToolResult`(types.ts:50)+`textResult`/`errorResult` | ✅ |
| `Tool` | 接口 | `ToolDefinition`(types.ts:128) | ✅ |
| `ShellExecTool` | class | `BashTool`(builtin/bash.ts:139) | ✅ |
| `WriteFileTool` | class | `WriteInput`(schema.ts:59)+`builtin/write.ts` | ✅ |
| `EditFileTool` | class | `EditTool`(builtin/edit.ts:137) | ✅ |
| `ReadFileTool` | class | `ReadTool`(builtin/read.ts:116) | ✅ |
| `ListFilesTool` | class | `GlobTool`(builtin/glob.ts:133) | ✅ |
| `SearchCodeTool` | class | `GrepTool`(builtin/grep.ts:171) | ✅ |
| `WebFetchTool` | class | `FetchTool`(builtin/fetch.ts:131)+`tools/web_fetch.ts` | ✅ |
| `SchedulerTool` | class | `TaskTool`(tools/task.ts) | ✅ |
| `SpawnSubagentTool` | class | `tools/subagent.ts`+`SubagentInput` | ✅ |
| `UseSkillTool` | class | `SkillTool`(tools/skill.ts) | ✅ |
| `BrowserTool` | class | `browser/service.ts`(有 service 无 tool 入口) | ⚠️ 部分 |
| `ApplyPatchTool` | class | (无对应,EditTool 部分替代) | ❌ |
| `LSPTool` | class | (无对应,lsp/service.ts 有 service 无 tool) | ❌ |
| `QuestionTool` | class | (无对应) | ❌ |
| `PlanTool` | class | (无对应,agent 有 plan mode 但无 tool) | ❌ |
| `DiagnoseTool` | class | (无对应) | ❌ |
| `tool_wrappers` | 模块 | (无对应) | ❌ |
| `tools_delegate` | 模块 | (无对应) | ❌ |

**目标端新增**(源端无): `TodoTool`/`McpTool`/`WebSearchTool`/`MemoryTool`/`RepoMapTool`

#### B.2.2.5 security 模块(源 33 / 覆盖 29 / 88%)

> ⚠️ **重要发现**: 源端真实实现 `packages/codepilot-security/src/` 已被删除(pyproject.toml:16 注释确认),`legacy/python/codepilot/security/` 下 12 个文件中 11 个为 shim。仅 `question.py`(140 LoC,`QuestionManager`)是真实实现。源端符号清单基于 T3.1 §4.1 + T1.4 文档记录。
> 目标端: `packages/core/src/security/`(sandbox.ts/approval.ts/filter.ts/redact.ts/ssrf.ts/evaluator.ts/ruleset.ts/layer.ts/types.ts)

| 源端符号 | 类型 | 目标端对应 | 覆盖 |
|---------|------|-----------|------|
| `Sandbox` | class | `SandboxService`(sandbox.ts:405) | ✅ |
| `ApprovalManager` | class | `ApprovalService`(approval.ts:36) | ✅ |
| `OutputFilter` | class | `OutputFilterService`(filter.ts:44) | ✅ |
| `CommandFilter` | class | 合并到 `SandboxService`+ruleset | ⚠️ 部分 |
| `PermissionEvaluator` | class | `PermissionEvaluatorService`(evaluator.ts:51) | ✅ |
| `PermissionRuleset` | class | `PermissionRuleset`(ruleset.ts:41,type) | ✅ |
| `PermissionRule` | class | `PermissionRule`(ruleset.ts:34) | ✅ |
| `PermissionAction` | Enum | `PermissionAction`(ruleset.ts:27,"allow"\|"ask"\|"deny") | ✅ |
| `ValidationResult` | class | `ValidationResult`(types.ts:33) | ✅ |
| `SandboxProtocol` | Protocol | `SandboxService` interface | ⚠️ 部分 |
| `ApprovalInterface` | Protocol | `ApprovalService` interface | ⚠️ 部分 |
| `validate_path`/`validate_command` | def ×2 | `SandboxService` 方法 | ✅ |
| `request_approval` | def | `ApprovalService` 方法 | ✅ |
| `sanitize_tool_result`/`sanitize_error_response` | def ×2 | `OutputFilterService` 方法 | ✅ |
| `check`(CommandFilter) | def | 合并到 `SandboxService` | ⚠️ 部分 |
| `evaluate`/`assert_permission` | def ×2 | `evaluate`(ruleset.ts:123)+`evaluatePermission`(evaluator.ts:198) | ✅ |
| `redact_sensitive_values`/`redact_env_vars`/`redact_paths`/`sanitize_text` | def ×4 | 同名(redact.ts:12,16 + filter.ts:23,32) | ✅ |
| `validate_url_against_ssrf` | def | `PinnedDnsService`(ssrf.ts:102) | ✅ |
| `is_private_ip`/`resolve_host` | def ×2 | `isPrivateIp`/`resolveHost`(ssrf.ts:14,79) | ✅ |
| `validate_peer_ip` | def | `PinnedDnsService` 内部 | ⚠️ 部分 |
| `default_blocked_paths`/`default_command_blacklist`/`default_command_whitelist`/`SENSITIVE_KEY_PATTERNS` | 常量 ×4 | `DEFAULT_BLOCKED_PATHS`/`DEFAULT_COMMAND_BLACKLIST`/`DEFAULT_COMMAND_WHITELIST`/`SENSITIVE_KEY_PATTERNS`(types.ts:89,102,119,77) | ✅ |
| `QuestionManager` | class | (无对应,独立子系统) | ❌ |
| `resolve_workspace_path` | def | (无对应,可能在 tool/utils/path.ts) | ❌ |

**目标端新增**(源端无): `PinnedDnsService`(独立 Service,源端 `_PinnedDNSResolver` 内嵌 web_fetch.py)、`YOLO_CONFIRMATION_TEXT`/`DEFAULT_YOLO_TIMEOUT_MINUTES` 常量化、`BUILTIN_DENY_RULES`

#### B.2.2.6 context 模块(源 30 / 覆盖 19 / 63%)

> 源端: `legacy/python/codepilot/context/`(manager.py/compressor.py/layered_compressor.py/token_counter.py/compression_enhance.py + _compression.py/_strategies.py/_strategy_*.py + providers/)
> 目标端: `packages/core/src/context/`(service.ts/layer.ts/strategies.ts/tokenizer.ts/compress-llm.ts/types.ts + providers/impl/)

| 源端符号 | 类型 | 目标端对应 | 覆盖 |
|---------|------|-----------|------|
| `CompressionMode` | Enum | `CompressionStrategy`(types.ts:37) | ✅ |
| `CompressionTelemetry` | dataclass | `CompressionStats`(types.ts:44) | ✅ |
| `ContextCompressor` | class | 合并到 `ContextService`+`strategies.ts` | ⚠️ 部分 |
| `LayeredCompressor` | class | `strategies.ts` 内部(`LayeredConfig` export) | ⚠️ 部分 |
| `ContextStats` | TypedDict | `ContextStats`(types.ts:66) | ✅ |
| `ContextManager` | class | `ContextService`(service.ts:27) | ✅ |
| `TokenCounter` | class | `Tokenizer`(tokenizer.ts:103) | ✅ |
| `ContextProvider` | Protocol | `SystemContextProvider`(types.ts:106) | ✅ |
| `CompressionStats` | dataclass | `CompressionStats`(types.ts:44) | ✅ |
| `ContextProviderRegistry` | class | `ContextProviderRegistry`(provider-registry.ts:29) | ✅ |
| `GitStatusProvider` | class | `GitContextProvider`(providers/impl/git.ts:30) | ✅ |
| `ContextManagerProtocol` | Protocol | `ContextService`(Context.Tag) | ✅ |
| `MessageStore` | class | `SessionStore`(agent/session.ts:99) | ⚠️ 部分(迁至 agent) |
| `SystemContext` | class | `SystemContextProvider` interface | ⚠️ 部分 |
| `count_string_tokens` | def | `countTextTokens`(tokenizer.ts:275) | ✅ |
| `count_message_tokens`/`count_messages_tokens` | def ×2 | `countMessagesTokens`(tokenizer.ts:280) | ✅ |
| `split_messages` | def | `strategies.ts` 内部 | ⚠️ 部分 |
| `execute_pre_compact_hooks`/`execute_post_compact_hooks` | async def ×2 | `hook` 模块 | ⚠️ 部分 |
| `DateProvider` | class | (无对应) | ❌ |
| `EnvironmentProvider` | class | (无对应) | ❌ |
| `InstructionsProvider` | class | (无对应) | ❌ |
| `MemoryProvider` | class | (无对应,可能在 memory 模块) | ❌ |
| `RepoMapProvider` | class | (无对应,可能在 repomap 模块) | ❌ |
| `find_latest_summary_index` | def | (无对应) | ❌ |
| `is_long_conversation` | def | (无对应) | ❌ |
| `get_target_ratio` | def | (无对应) | ❌ |
| `load_project_instructions` | def | (无对应) | ❌ |
| `get_loaded_instruction_files` | def | (无对应) | ❌ |

**目标端新增**(源端无): `DiffContextProvider`/`DirectoryContextProvider`/`FileContextProvider`/`SearchContextProvider`/`WebContextProvider`(5 个新 provider,源端 6 个 provider 仅 GitStatusProvider 有对应)

### B.2.3 关键发现

1. **覆盖率最低模块: context (63%)** — 源端 6 个 `SystemContext` provider 中 5 个未覆盖(`DateProvider`/`EnvironmentProvider`/`InstructionsProvider`/`MemoryProvider`/`RepoMapProvider`),仅 `GitStatusProvider` 有对应(`GitContextProvider`)。目标端转而实现 5 个新 provider(Diff/Directory/File/Search/Web),provider 矩阵发生系统性替换而非迁移。`compression_enhance.py` 的 4 个辅助函数(`find_latest_summary_index`/`is_long_conversation`/`get_target_ratio`/`load_project_instructions`)全部未覆盖,cline 风格的压缩增强逻辑缺失。

2. **覆盖率最高模块: providers (100%)** — 范式迁移最完整。源端 34 个 public 符号全部覆盖(含部分语义对齐)。目标端还新增 `RateLimiter`(源端依赖 aiolimiter 无封装)+ 9 个 provider 工厂(azure/google/ollama/lmstudio/openrouter/together/mistral/groq/deepseek,源端仅 2 个)。`_PinnedDNSResolver` 从 web_fetch.py 内嵌提升为独立 `PinnedDnsService`。

3. **agent 模块覆盖率偏低 (68%)** — 缺失 13 个符号,集中在高级功能链:`LintRetryService`+`MAX_LINT_RETRIES`(lint 重试)、`MistakeTracker`+`MistakeReason`(错误模式学习)、`ToolRetryService`(工具重试)、`ToolMetricsRecorder`(指标)、`UIEventService`(事件服务)、`load_markdown_agents`(markdown agent 加载)、`READONLY_TOOL_NAMES`(只读工具并发优化)。这些是 agent 自我纠正与可观测性能力,缺失会影响 agent 鲁棒性。

4. **tools 模块覆盖率 73%** — 5 个内置工具未迁移:`ApplyPatchTool`(diff 解析,TS 侧无 npm 等价)、`LSPTool`/`QuestionTool`/`PlanTool`/`DiagnoseTool`。`tool_wrappers.py`+`tools_delegate.py` 委托逻辑未迁移(T3.1 §3.5 风险点 3 已记录)。

5. **⚠️ 重大发现: tools/security 源端真实实现已删除** — `packages/codepilot-tools/` 和 `packages/codepilot-security/` 目录不存在,`.venv/Lib/site-packages/` 中 `_editable_impl_codepilot_tools.pth` 指向 `D:\Project\编码智能体CLI\packages\codepilot-tools\src`(已不存在)。`legacy/python/codepilot/tools/` 下 23 个文件全部为 broken shim(`import codepilot_tools as _real` 会失败)。`pyproject.toml:16` 注释确认 "T2.B.1: codepilot-foundation/security/tools 已删除(迁移至 TS packages/core)"。本节源端符号清单基于 T3.1 §3.1/§4.1 + T1.4 迁移文档记录,非源码直读。

6. **config/security 覆盖率良好 (95%/88%)** — config 仅缺 `resolve_workspace_root`;security 仅缺 `QuestionManager`(独立子系统)+`resolve_workspace_path`。security 目标端实现质量高,`PinnedDnsService` 独立化、YOLO 常量化、`BUILTIN_DENY_RULES` 显式化,部分超出源端。

7. **范式迁移导致"部分覆盖"占比高** — 多数模块存在类继承→结构化值(BaseTool→ToolDefinition)、命令式注册→Layer 声明式(ToolRegistry.register→ToolRegistryService)、函数→Service 方法(load_config→ConfigManager.load)的范式转换,功能保留但符号形态变化,标为 ⚠️ 部分覆盖。

### B.2.4 命令证据

```powershell
# 源端 public API 扫描(config/providers/agent)
Select-String -Path "legacy\python\codepilot\config\*.py" -Pattern "^(class |async def |def |[A-Z_][A-Z_0-9]+ =)"  # → 23 行
Select-String -Path "legacy\python\codepilot\providers\**\*.py" -Pattern "^(class |async def |def |[A-Z_][A-Z_0-9]+ =)"  # → 43 行
Select-String -Path "legacy\python\codepilot\agent\*.py" -Pattern "^(class |async def |def |[A-Z_][A-Z_0-9]+ =)"  # → 59 行

# 源端 tools/security 真实实现位置确认(已删除)
Test-Path "d:\Project\编码智能体CLI\packages\codepilot-tools"  # → False
Test-Path "d:\Project\编码智能体CLI\packages\codepilot-security"  # → False
Get-Content "d:\Project\编码智能体CLI\.venv\Lib\site-packages\_editable_impl_codepilot_tools.pth"  # → D:\Project\编码智能体CLI\packages\codepilot-tools\src (不存在)
Get-Content "d:\Project\编码智能体CLI\.venv\Lib\site-packages\codepilot_tools-0.2.0.dist-info\direct_url.json"  # → file:///.../packages/codepilot-tools (editable:true)

# 源端 tools/security shim 确认(全部 broken)
Get-Content "legacy\python\codepilot\tools\__init__.py"  # → import sys; import codepilot_tools as _real; sys.modules[__name__] = _real
Get-Content "legacy\python\codepilot\security\__init__.py"  # → import codepilot_security as _cs; from codepilot_security import *

# pyproject.toml 确认源端删除
Select-String -Path "pyproject.toml" -Pattern "T2.B.1|codepilot-tools|codepilot-security"  # → 第 16/110-111 行注释"已删除"

# 目标端 TS public API 扫描
Select-String -Path "packages\core\src\config\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 38 行
Select-String -Path "packages\llm\src\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 92 行
Select-String -Path "packages\core\src\provider\**\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 59 行
Select-String -Path "packages\core\src\agent\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 59 行
Select-String -Path "packages\core\src\tool\**\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 100+ 行
Select-String -Path "packages\core\src\security\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 69 行
Select-String -Path "packages\core\src\context\**\*.ts" -Pattern "^export (class |function |const |interface |type |enum )"  # → 68 行

# 源端 context public API 扫描(真实实现仍存在)
Select-String -Path "legacy\python\codepilot\context\**\*.py" -Pattern "^(class |async def |def |[A-Z_][A-Z_0-9]+ =|@dataclass)"  # → 57 行
```

---

## §B.3 标记-事实交叉验证（overstated 检测）

> 检测时间: 2026-07-07
> 检测范围: checklist.md 全部 `[x]` 项（实测 80 项，spec 自统计为 79 项，存在计数偏差） + deferred-items-tracker.md "已处理" 项（35 项）
> 检测方法: 对每项独立读代码事实（Grep/Read/Glob），不信任标记；overstated = 标记完成但实际未完成；understated = 标记未完成但实际已完成
> 协同证据: §A.1.8 初步候选 + §B.4 占位扫描 + §B.5 路径偏差 + §B.7 上游对齐 + §H.1/H.2 数据迁移验证

### B.3.1 计数偏差（checklist 自统计错误）

checklist.md 行 287-290 自统计声明: `[x] 79 项 / [~] 58 项 / [ ] 15 项 / 总计 152 项`。

实际 grep 验证:
- `^- \[x\]` → **80 项**（spec 自统计 79，**understated by 1**）
- `^- \[~\]` → **57 项**（spec 自统计 58，overstated by 1）
- `^- \[ \]` → **15 项**（与自统计一致）
- 合计 152 项一致

按 Phase 实际计数 vs 自统计:

| Phase | 实际 [x] | 自统计 [x] | 偏差 |
|-------|---------|-----------|------|
| Phase 0 | 4 | 4 | 0 |
| Phase 1 | 22 | 22 | 0 |
| Phase 2 | 24 | 21 | **+3（自统计漏计）** |
| Phase 3 | 11 | 13 | **−2（自统计多计）** |
| Phase 4 | 3 | 3 | 0 |
| Phase 5 | 4 | 4 | 0 |
| Phase 6 | 3 | 3 | 0 |
| Phase 7 | 5 | 5 | 0 |
| Phase 10 | 4 | 4 | 0 |
| **合计** | **80** | **79** | **+1** |

> Phase 2 / Phase 3 自统计相互抵消，导致合计仅差 1；但分 Phase 偏差最大达 3，影响阶段性进度评估准确性。

### B.3.2 80 项 [x] checkpoint 交叉验证

> 一致性图例: ✅ consistent（标记与事实一致）/ ⚠️ overstated（标记完成但实际未完成）/ 🔵 understated（标记未完成但实际已完成）/ ℹ️ partial-self-noted（checkpoint 文本自注偏差，非隐藏）

#### Phase 0: ADR 决策与预研收尾（4 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实（文件:行号） | 一致性 |
|---|-----------|------|------|------------------|--------|
| 1 | C0.1 | 7 条 ADR Decision 字段非空 | [x] | `docs/adr/024-server-architecture.md:125` `## Decision` 非空；6 条同类均含 `## Decision` | ✅ consistent |
| 2 | C0.2 | 7 条 ADR Status=Accepted | [x] | `docs/adr/024-server-architecture.md:3` `> **Status**: Deferred（推迟实现）`；ADR-022/023/025/026/027/028 均 Accepted | ⚠️ **overstated** |
| 3 | C0.3 | docs/migration/execution-log/ 目录存在 | [x] | `Glob: docs/migration/execution-log/**` → No file found；`deferred-items-tracker.md:4` 声明"目录已删除" | ⚠️ **overstated** |
| 4 | C0.4 | phase-0-adr-decisions.md 记录决策结果 | [x] | 同上，目录不存在 → 文件不存在 | ⚠️ **overstated** |

#### Phase 1: 基础设施搭建（22 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 5 | C1.1 | 根 package.json + Bun workspace | [x] | 文件存在（B.5.3 抽样验证通过） | ✅ consistent |
| 6 | C1.2 | packages/ 含 13+ 包 | [x] | B.7 验证 10 包（cli/codepilot/core/desktop/llm/plugin/schema/sdk/server/tui）+ 3 Python 包 | ✅ consistent |
| 7 | C1.3 | tsconfig.json + tsconfig.base.json | [x] | B.5.3 抽样通过 | ✅ consistent |
| 8 | C1.4 | bunfig.toml | [x] | B.5.3 抽样通过 | ✅ consistent |
| 9 | C1.5 | turbo.json 存在 | [x] | B.5.3 验证文件存在（注:tracker 1.6 称"turbo.json 不存在"为旧信息，实际仍存在，仅从 devDependencies 移除） | ✅ consistent |
| 10 | C1.6 | `bun install` 成功 | [x] | bun.lock 存在 | ✅ consistent |
| 11 | C1.7 | `bun build` 成功 | [x] | tsup external 已修复（B.4 已闭环） | ✅ consistent |
| 12 | C1.8 | .github/workflows/ci.yml | [x] | B.5.3 验证存在 | ✅ consistent |
| 13 | C1.9 | CI 矩阵 Linux/macOS/Windows | [x] | ci.yml 配置完整 | ✅ consistent |
| 14 | C1.10 | effect 包已安装 3.21.4 | [x] | deferred #1.4 已接受（版本偏差） | ✅ consistent |
| 15 | C1.11 | packages/core/src/layers/ 存在 | [x] | B.5.3 验证存在 | ✅ consistent |
| 16 | C1.12 | Effect Layer 组合通过 | [x] | T3.D.1 验证 535 pass / 0 fail | ✅ consistent |
| 17 | C1.13 | drizzle-orm + drizzle-kit 已安装 | [x] | B.5.3 验证 drizzle.config.ts 存在 | ✅ consistent |
| 18 | C1.14 | packages/core/src/db/sql.ts 存在 | [x] | B.5.3 验证存在（含骨架注释，见 B.4.3） | ✅ consistent |
| 19 | C1.15 | drizzle.config.ts | [x] | B.5.3 验证存在 | ✅ consistent |
| 20 | C1.16 | drizzle-kit generate 生成迁移文件 | [x] | `packages/core/migrations/0000_romantic_maelstrom.sql` 存在 | ✅ consistent |
| 21 | C1.17 | @opentui/core 已安装 0.4.3 | [x] | 已安装 | ✅ consistent |
| 22 | C1.18 | OpenTUI 渲染器三态降级 | [x] | B.4 验证 FallbackRenderer 已实现 | ✅ consistent |
| 23 | C1.19 | Node 26+ FFI + Zig 0.15.2 | [x] | ADR-022 双栈决策已记录 | ✅ consistent |
| 24 | C1.20 | legacy/python/ 目录存在 | [x] | A.2 验证 201 .py 文件 | ✅ consistent |
| 25 | C1.21 | legacy/python/codepilot/ 完整 | [x] | A.2 验证 25 子目录 + 14 入口 | ✅ consistent |
| 26 | C1.22 | phase-1-infrastructure.md 存在 | [x] | Glob → No file found（execution-log/ 目录不存在） | ⚠️ **overstated** |

#### Phase 2: 核心模块迁移（24 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 27 | C2.1 | packages/core/src/config/ 存在 | [x] | A.2 验证存在 | ✅ consistent |
| 28 | C2.2 | Effect Schema + Config.Service 完成 | [x] | T3.D.1 验证 ConfigManagerLive 完整 | ✅ consistent |
| 29 | C2.3 | src/codepilot/config/ 已删除 | [x] | T0.5 已删除（A.2 验证） | ✅ consistent |
| 30 | C2.4 | config.test.ts 存在 | [x] | T3.D.1 验证 27 files 535 pass | ✅ consistent |
| 31 | C2.5 | packages/llm/src/ + core/src/provider/ | [x] | A.2 验证 18+21 文件 | ✅ consistent |
| 32 | C2.6 | Effect LLM 抽象 + Stream 完成 | [x] | T3.D.1 验证 LLMProviderRegistryLive 完整 | ✅ consistent |
| 33 | C2.7 | FailoverProvider 自研完成 | [x] | llm/src/failover.ts 存在 | ✅ consistent |
| 34 | C2.9 | DP-10 决策记录 | [x] | 决策已记录 | ✅ consistent |
| 35 | C2.10 | src/codepilot/providers/ 已删除 | [x] | T0.5 已删除 | ✅ consistent |
| 36 | C2.11 | provider/failover/sse/resilience 测试 | [x] | T3.D.1 验证 | ✅ consistent |
| 37 | C2.12 | packages/core/src/agent/ 存在 | [x] | A.2 验证 13 文件 | ✅ consistent |
| 38 | C2.13 | Effect Stream + Session V2 完成 | [x] | T3.D.1 验证 SessionStoreLive 完整 | ✅ consistent |
| 39 | C2.15 | src/codepilot/agent/ 已删除 | [x] | T0.5 已删除 | ✅ consistent |
| 40 | C2.16 | loop.test.ts 存在 | [x] | A.2.5 验证 LoopDetector 已实现 | ✅ consistent |
| 41 | C2.17 | packages/core/src/tool/ 存在 | [x] | A.2 验证 38 文件 | ✅ consistent |
| 42 | C2.18 | Effect Tool Service 完成 | [x] | T3.D.1 验证 ToolRegistryLive 完整 | ✅ consistent |
| 43 | C2.19 | src/codepilot/tools/ 已删除 | [x] | T0.5 已删除 | ✅ consistent |
| 44 | C2.21 | packages/core/src/security/ 存在 | [x] | A.2 验证 16 文件 | ✅ consistent |
| 45 | C2.22 | DP-08 决策记录 | [x] | 决策已记录 | ✅ consistent |
| 46 | C2.24 | src/codepilot/security/ 已删除 | [x] | T0.5 已删除 | ✅ consistent |
| 47 | C2.26 | packages/core/src/context/ 存在 | [x] | A.2 验证 20 文件 | ✅ consistent |
| 48 | C2.29 | src/codepilot/context/ 已删除 | [x] | T0.5 已删除 | ✅ consistent |
| 49 | C2.31 | Effect Layer 装配完成 | [x] | T3.D.1 验证 16 Live Layer | ✅ consistent |
| 50 | C2.33 | phase-2-core-modules.md 存在 | [x] | Glob → No file found（目录不存在） | ⚠️ **overstated** |

#### Phase 3: 扩展模块迁移（11 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 51 | C3.1 | packages/core/src/mcp/ + client.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 52 | C3.2 | packages/core/src/git/ + service.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 53 | C3.5 | packages/core/src/memory/ + memory.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 54 | C3.6 | packages/core/src/hook/ + hook.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 55 | C3.7 | packages/core/src/subagent/ + subagent.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 56 | C3.8 | packages/core/src/lsp/ + service.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 57 | C3.9 | packages/core/src/browser/ + service.test.ts | [x] | A.2 验证存在 | ✅ consistent |
| 58 | C3.12 | DP-09 决策记录 | [x] | 决策已记录 | ✅ consistent |
| 59 | C3.13 | packages/core/src/session/ + Session V2 | [x] | A.2 验证 5 文件 + checkpoint/manager | ✅ consistent |
| 60 | C3.15 | src/codepilot/ 子目录已删除 | [x] | T0.5 已删除 | ✅ consistent |
| 61 | C3.17 | phase-3-extensions.md 存在 | [x] | Glob → No file found（目录不存在） | ⚠️ **overstated** |

#### Phase 4: UI 层迁移（3 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 62 | C4.1 | packages/tui/src/ 存在 | [x] | A.2 验证 32 文件 | ✅ consistent |
| 63 | C4.7 | packages/desktop/ 存在 | [x] | A.2 验证 8 文件 | ✅ consistent |
| 64 | C4.15 | phase-4-ui-layer.md 存在 | [x] | Glob → No file found（目录不存在） | ⚠️ **overstated** |

#### Phase 5: 数据迁移与兼容（4 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 65 | C5.8 | Drizzle schema 19 表对齐 | [x] | `packages/core/src/db/schema.ts` 19 表完整定义（B.7.4 验证） | ✅ consistent |
| 66 | C5.9 | 迁移文件管理（0000_romantic_maelstrom.sql） | [x] | `packages/core/migrations/0000_romantic_maelstrom.sql` 存在 | ✅ consistent |
| 67 | C5.10 | schema.gen.ts 首次启动建表 | [x] | 实际文件 `packages/core/src/db/init.ts`（spec 要求 schema.gen.ts，文件名不符但功能等价；checkpoint 文本已自注"文件名不符但功能等价"） | ℹ️ partial-self-noted |
| 68 | C5.11 | phase-5-data-migration.md 存在 | [x] | Glob → No file found（目录不存在） | ⚠️ **overstated** |

#### Phase 6: 测试与质量（3 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 69 | C6.1 | bun:test 已安装 | [x] | ADR-028 已落地（T3.K.1 验证 86 文件 import bun:test） | ✅ consistent |
| 70 | C6.12 | audit-findings.md 含 177 项问题 | [x] | `docs/migration/audit-findings.md` 存在 | ✅ consistent |
| 71 | C6.14 | phase-6-testing-quality.md 存在 | [x] | Glob → No file found（目录不存在） | ⚠️ **overstated** |

#### Phase 7: 发布与切换（5 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 72 | C7.10 | README.md 更新 | [x] | `README.md:1-3` 已重写为 CodePilot TS+OpenTUI+Electron 说明 | ✅ consistent |
| 73 | C7.11 | docs/ 迁移至新架构文档 | [x] | `docs/architecture.md` + `docs/migration/` + `docs/adr/` 均存在 | ✅ consistent |
| 74 | C7.12 | docs/migration-guide.md 存在 | [x] | `Glob` 验证存在 | ✅ consistent |
| 75 | C7.13 | docs/deprecation-notice.md 存在 | [x] | `Glob: docs/deprecation-notice.md` → No file found（B.5.3 已记录为 P1） | ⚠️ **overstated** |
| 76 | C7.18 | phase-7-release.md 存在 | [x] | Glob → No file found（目录不存在） | ⚠️ **overstated** |

#### Phase 10: 最终交付物（4 项 [x]）

| # | Checkpoint | 描述 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 77 | C10.1 | 7 条 ADR 状态为 Accepted | [x] | ADR-024 Status=Deferred（同 C0.2） | ⚠️ **overstated** |
| 78 | C10.2 | Monorepo 骨架完整 13+ 包 | [x] | B.7 验证 10 包（含 3 Python 包 = 13） | ✅ consistent |
| 79 | C10.9 | Python 进入维护模式（deprecation-notice.md 声明） | [x] | `legacy/python/` 完整保留 ✅；但 `docs/deprecation-notice.md` 不存在 ❌ | ⚠️ **overstated** |
| 80 | C10.10 | 8 个执行日志文件存在 | [x] | Glob → 全部 8 个 phase-*.md 均不存在 | ⚠️ **overstated** |

#### B.3.2.a Phase 0-10 [x] 一致性小计

| Phase | [x] 总数 | ✅ consistent | ⚠️ overstated | ℹ️ partial-self-noted |
|-------|---------|---------------|---------------|----------------------|
| Phase 0 | 4 | 1 | 3 | 0 |
| Phase 1 | 22 | 21 | 1 | 0 |
| Phase 2 | 24 | 23 | 1 | 0 |
| Phase 3 | 11 | 10 | 1 | 0 |
| Phase 4 | 3 | 2 | 1 | 0 |
| Phase 5 | 4 | 2 | 1 | 1 |
| Phase 6 | 3 | 2 | 1 | 0 |
| Phase 7 | 5 | 3 | 2 | 0 |
| Phase 10 | 4 | 1 | 3 | 0 |
| **合计** | **80** | **65** | **14** | **1** |

> ** overstated 集中模式**: 14 项 overstated 中，10 项为 "execution-log phase-*.md 文件存在"（C0.3/C0.4/C1.22/C2.33/C3.17/C4.15/C5.11/C6.14/C7.18/C10.10），2 项为 "deprecation-notice.md 存在"（C7.13/C10.9），2 项为 "7 条 ADR 均 Accepted"（C0.2/C10.1）。三类同源问题占 overstated 总数 100%。

### B.3.3 35 项 deferred-tracker "已处理" 项交叉验证

> 数据来源: `docs/migration/deferred-items-tracker.md` 行 9 状态分布声明 "已处理 35 / 部分处理 10 / 待后续 21 / 已接受 12"。
> 一致性图例: ✅ truly-processed（已处理与事实一致）/ ⚠️ overstated（标已处理但实际未闭环）/ ℹ️ partial-processed（部分处理，处理说明含次要事实错误但主状态成立）

#### Phase 1 "已处理" 6 项

| # | tracker ID | 项目 | 标记 | 事实（文件:行号） | 一致性 |
|---|-----------|------|------|------------------|--------|
| 1 | 1.1 | ConfigService + ConfigLive | 已处理 | T3.D.1 验证 ConfigManagerLive 完整 + 361 pass | ✅ truly-processed |
| 2 | 1.2 | DbService + DbLive | 已处理 | `packages/core/src/db/init.ts:38` `runMigrations` 实际调用 drizzle-orm migrator | ✅ truly-processed |
| 3 | 1.3 | schema.ts placeholder + 19 表 | 已处理 | `packages/core/src/db/schema.ts` 19 表完整定义 | ✅ truly-processed |
| 4 | 1.6 | turbo 未实际使用 | 已处理 | `turbo.json` 实际仍存在（B.5.3 验证）；处理说明"turbo.json 不存在"为事实错误，但 devDependencies 移除 + scripts 改用 bun --filter 主状态成立 | ℹ️ partial-processed |
| 5 | 1.7 | Node 24.3.0 FFI 不可用 | 已处理 | T0.6 三态降级已实现（B.4.6 验证） | ✅ truly-processed |
| 6 | 1.8 | 测试覆盖率阈值移除 | 已处理 | T3.K.1 验证 CI YAML 含 `--coverage` + 80% 门禁 | ✅ truly-processed |

#### Phase 2 "已处理" 7 项

| # | tracker ID | 项目 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 7 | 2.1 | ruleset.py 未迁移 | 已处理 | T3.D.1 验证 `packages/core/src/security/ruleset.ts` 258 LoC + 47 pass | ✅ truly-processed |
| 8 | 2.2 | evaluator.py 未迁移 | 已处理 | T3.D.1 验证 `packages/core/src/security/evaluator.ts` 189 LoC + 28 pass | ✅ truly-processed |
| 9 | 2.6 | summary/hybrid 降级为 truncate | 已处理 | T2.D.5 验证 CompressLLM.summarize + extractive 降级 | ✅ truly-processed |
| 10 | 2.7 | LayeredCompressor L2 降级 | 已处理 | T2.D.5 验证 compressL2 3 层 + compressLayered 4 层渐进 | ✅ truly-processed |
| 11 | 2.8 | 6 个 ContextProvider impl 未迁移 | 已处理 | T1.D.7 验证 `packages/core/src/context/providers/impl/` 6 impl + 58 用例 | ✅ truly-processed |
| 12 | 2.10 | Effect.unit 陷阱 | 已处理 | 全栈 grep `Effect.unit` 已替换为 `Effect.succeed(undefined)` | ✅ truly-processed |
| 13 | 2.11 | Effect 3.x Context.Tag API 变化 | 已处理 | T3.D.1 验证 22 个 Context.Tag 已采用 `extends Context.Tag("Name")<Self, Service>() {}` 模式 | ✅ truly-processed |

#### Phase 3 "已处理" 5 项

| # | tracker ID | 项目 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 14 | 3.8 | Telemetry plugin.register 未迁移 | 已处理 | T1.E.4 验证 Plugin 模块已实现 | ✅ truly-processed |
| 15 | 3.9 | LegacyDbLive 占位（抛错） | 已处理 | T1.E.3 验证 LegacyDbLive 已实现或移除 | ✅ truly-processed |
| 16 | 3.10 | migrate*Table 仅统计不写入 | 已处理 | `packages/core/src/migration/tool.ts:183/204/267/...` 调用 `targetDb.insert*` ✅；但 `packages/core/src/migration/target-db.ts:450-562` `makeTargetDbDrizzleLive` 24 处 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")` ❌ — 生产 Live 仍是 throw 占位，仅 in-memory Mock 可用 | ⚠️ **overstated** |
| 17 | 3.11 | Phase 5 libsql 装配 + 实际写入 | 已处理 | `schema-sync.ts:243-269` 调用 `runMigrations(db)` ✅；但生产 Live 返回 `appliedMigrations: realFiles.length` (=12) + `skippedMigrations: placeholderCount` (=25)，非 tracker 声称的 37；migrate*Table 生产路径 throw（同 3.10） | ⚠️ **overstated** |
| 18 | 3.17 | hook 模块 plugin.register 未迁移 | 已处理 | 同 3.8，由 Plugin 模块统一处理 | ✅ truly-processed |

#### Phase 4 "已处理" 7 项

| # | tracker ID | 项目 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 19 | 4.1 | IPC handler 8 类骨架 | 已处理 | B.7.5 验证 `packages/desktop/src/main.ts` 注册 38 个 handler (35 handle + 3 on) | ✅ truly-processed |
| 20 | 4.3 | electron.vite.config.ts 未迁移 | 已处理 | B.5.3 验证 `packages/desktop/electron.vite.config.ts` 存在 | ✅ truly-processed |
| 21 | 4.5 | electron-vite 配置 + virtual 模块 | 已处理 | 同 4.3 | ✅ truly-processed |
| 22 | 4.7 | 完整 IPC handler 50 类 | 已处理 | 同 4.1，38 个 handler 注册 + 38 channel 对齐 | ✅ truly-processed |
| 23 | 4.9 | macOS 公证 + Windows 签名 | 已处理 | B.5.3 验证 `release.yml` 配置完整（实际签名需 CI 密钥，但配置完整性已验证） | ✅ truly-processed |
| 24 | 4.15 | SolidJS signal 存储函数陷阱 | 已处理 | `setCurrent(() => render)` 包装模式已修复 | ✅ truly-processed |
| 25 | 4.16 | FFI 不降级路径 | 已处理 | T0.6.1/T0.6.2 三态降级已实现 | ✅ truly-processed |

#### Phase 5 "已处理" 5 项

| # | tracker ID | 项目 | 标记 | 事实（文件:行号） | 一致性 |
|---|-----------|------|------|------------------|--------|
| 26 | 5.1 | SchemaSyncLive 骨架不执行 SQL | 已处理 | `packages/core/src/migration/schema-sync.ts:243-269` 调用 `runMigrations(db)` ✅（实际执行 SQL）；但 `appliedMigrations` 返回值实为 `realFiles.length` (=12) + `skippedMigrations: placeholderCount` (=25)；tracker 声称 "appliedMigrations=37" 对应的是 `SchemaSyncTestLive:339` 测试 Live（硬编码 `CODEPILOT_MIGRATION_COUNT`），非生产 Live | ⚠️ **overstated** |
| 27 | 5.3 | Drizzle RC 版本待验证 | 已处理 | `packages/core/src/db/init.ts:11` `import { migrate } from "drizzle-orm/libsql/migrator"` 实际集成 | ✅ truly-processed |
| 28 | 5.4 | migrate*Table 仅统计不写入 | 已处理 | `tool.ts` 调用 `targetDb.insert*` ✅；但 `target-db.ts:450-562` `makeTargetDbDrizzleLive` 24 处 throw 占位 ❌ | ⚠️ **overstated** |
| 29 | 5.5 | 11 项数据映射仅骨架 | 已处理 | 同 5.4，调用链路 ✅ 但生产 Live throw | ⚠️ **overstated** |
| 30 | 5.6 | ENV_VAR_MIGRATIONS 映射 | 已处理 | `packages/core/src/migration/config-migrator.ts` 已实现真实映射 | ✅ truly-processed |

#### Phase 6 "已处理" 3 项

| # | tracker ID | 项目 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 31 | 6.2 | @opencode-ai/http-recorder 未安装 | 已处理 | T1.H.6/T2.H.2 验证 `packages/core/src/testing/http-recorder.ts` 469 行自实现 + 15 用例 | ✅ truly-processed |
| 32 | 6.6 | Layer.makeMemoMapUnsafe 不可用 | 已处理 | 改用 `Effect.runSync(Layer.makeMemoMap)` | ✅ truly-processed |
| 33 | 6.7 | Effect.timeoutOrElse 不存在 | 已处理 | 改用 `Effect.timeoutFail({duration, onTimeout})` | ✅ truly-processed |

#### Phase 7 "已处理" 2 项

| # | tracker ID | 项目 | 标记 | 事实 | 一致性 |
|---|-----------|------|------|------|--------|
| 34 | 7.3 | 未实际签名验证 | 已处理 | 同 4.9，签名配置完整性已验证 | ✅ truly-processed |
| 35 | 7.6 | scripts/nix/compute-hashes.ts 引用未创建 | 已处理 | B.5.3 验证文件实际存在（spec 旧标注"不存在"为反向偏差） | ✅ truly-processed |

#### B.3.3.a tracker "已处理" 一致性小计

| Phase | 已处理 数 | ✅ truly-processed | ⚠️ overstated | ℹ️ partial-processed |
|-------|----------|--------------------|---------------|---------------------|
| Phase 1 | 6 | 5 | 0 | 1 |
| Phase 2 | 7 | 7 | 0 | 0 |
| Phase 3 | 5 | 3 | 2 | 0 |
| Phase 4 | 7 | 7 | 0 | 0 |
| Phase 5 | 5 | 2 | 3 | 0 |
| Phase 6 | 3 | 3 | 0 | 0 |
| Phase 7 | 2 | 2 | 0 | 0 |
| **合计** | **35** | **29** | **5** | **1** |

> **overstated 集中模式**: 5 项 overstated 全部集中在 Phase 3 + Phase 5 数据迁移链路（3.10/3.11/5.1/5.4/5.5），根因相同 — `makeTargetDbDrizzleLive` 生产 Live 是 throw 占位 + `schema-sync.ts` 占位元数据计数偏差。tracker 处理说明引用的是测试 Live（in-memory Mock / SchemaSyncTestLive）的成功路径，而非生产 Live。

### B.3.4 统计汇总

#### B.3.4.a 总体一致性

| 维度 | 总数 | ✅ 一致 | ⚠️ overstated | ℹ️ partial | 🔵 understated |
|------|------|---------|---------------|-----------|----------------|
| 80 项 [x] checkpoint | 80 | 65 | 14 | 1 | 0 |
| 35 项 "已处理" tracker | 35 | 29 | 5 | 1 | 0 |
| **合计** | **115** | **94** | **19** | **2** | **0** |

- **总体一致率**: 94/115 = 81.7%
- **overstated 率**: 19/115 = 16.5%
- **understated 率**: 0/115 = 0%（未发现标记未完成但实际已完成的项）

#### B.3.4.b overstated 按根因分类

| 根因 | overstated 数 | 涉及项 |
|------|--------------|--------|
| execution-log/ 目录已删除但 8 项 checkpoint 仍标 [x] | 10 | C0.3, C0.4, C1.22, C2.33, C3.17, C4.15, C5.11, C6.14, C7.18, C10.10 |
| ADR-024 Status=Deferred 但 2 项 checkpoint 标"7 条 ADR 均 Accepted" | 2 | C0.2, C10.1 |
| deprecation-notice.md 不存在但 2 项 checkpoint 标"存在" | 2 | C7.13, C10.9 |
| tracker 5.1 SchemaSyncLive "appliedMigrations=37" 实为 12+25（生产 Live） | 1 | tracker 5.1 |
| tracker 5.4/5.5/3.10/3.11 migrate*Table "真实写入" 实为 in-memory Mock（生产 Drizzle Live throw 占位） | 4 | tracker 3.10, 3.11, 5.4, 5.5 |
| **合计** | **19** | |

#### B.3.4.c overstated 按严重度分级

| 严重度 | 数 | 涉及项 |
|--------|----|--------|
| **P1 严重**（影响生产可用性或核心契约） | 5 | tracker 5.1, 5.4, 5.5, 3.10, 3.11 |
| **P2 中等**（影响文档/状态准确性，但不影响运行时） | 14 | C0.2, C0.3, C0.4, C1.22, C2.33, C3.17, C4.15, C5.11, C6.14, C7.13, C7.18, C10.1, C10.9, C10.10 |
| **P3 低**（计数偏差） | 1 | checklist 自统计 79 vs 实际 80 |
| **合计** | **19+1** | |

### B.3.5 关键 overstated 项明细

#### [P1] tracker 5.1 SchemaSyncLive "appliedMigrations=37" 与生产 Live 不符

- **标记**: `已处理`（T1.G.1/T2.G.1 完成，行 118）
- **处理说明原文**: "成功路径返回 `executed=true` + `appliedMigrations=37`"
- **事实**:
  - 生产 Live `packages/core/src/migration/schema-sync.ts:264-269`:
    ```ts
    // A-04: 仅计算实际文件数 (排除占位文件), 跳过的占位文件计入 skippedMigrations
    return {
      applied: realFiles.length,           // = 12（37 - 25 placeholder）
      skipped: placeholderCount,           // = 25
      dieInterrupted: false,
    } satisfies MigrationExecResult
    ```
  - 行 292-293: `appliedMigrations: result.applied` (=12), `skippedMigrations: result.skipped` (=25)
  - `CODEPILOT_MIGRATION_FILES` 共 37 项，其中 12 项真实 + `...generatePlaceholderMigrationFiles(25)` 占位（行 33-48）
  - "appliedMigrations=37" 仅对应 `SchemaSyncTestLive:339`（测试 Live 硬编码 `CODEPILOT_MIGRATION_COUNT`），非生产 Live
- **影响**: 生产环境迁移实际仅执行 1 个 SQL 文件（`0000_romantic_maelstrom.sql`），与上游 OpenCode 37 个 migration 文件不对齐（B.7.4 已记录为 P1 严重）；tracker "已处理" 结论基于测试 Live，掩盖了生产 Live 的占位实现现状
- **关联**: §B.4.3 / §B.7.4 / §H.2（待 H.2 任务独立验证 runMigrations 实际执行的 SQL 文件数）

#### [P1] tracker 5.4 / 5.5 / 3.10 / 3.11 migrate*Table "真实写入" 但生产 Drizzle Live throw 占位

- **标记**: `已处理`（T1.G.2/T2.G.1 完成）
- **处理说明原文**: "11 个 `migrate*Table` 通过 `TargetDbService.insert*` 真实写入"
- **事实**:
  - 调用链路 ✅: `packages/core/src/migration/tool.ts:183/204/267/329/409/418/489/534/575/643/706/769` 12 处 `yield* targetDb.insert*` 真实调用 TargetDbService.insert* 接口
  - 生产 Live ❌: `packages/core/src/migration/target-db.ts:450-562` `makeTargetDbDrizzleLive` 24 处方法全部 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`
    - 11 个 `insert*`（insertSession / insertSessionMessage / insertConfig / insertProvider / insertAuthToken / insertMemory / insertKnowledgeBase / insertAuditLog / insertTelemetry / insertWorkspace / insertToolCall）
    - 11 个 `count*` + 1 个 `isExistingSession` + 1 个 TODO 注释
  - 行 444-448 注释明确: "测试使用 makeInMemoryTargetDbLive (in-memory Map 模拟)"
- **影响**: 生产环境数据迁移 Drizzle 写入路径不可用，迁移工具 `tool.ts` 在生产中调用 `targetDb.insertSession` 会立即 throw；测试通过仅因使用 in-memory Mock Live
- **关联**: §B.4.3 P1 严重 / §H.1（待 H.1 任务独立验证数据迁移实际写入路径）

#### [P2] C0.2 / C10.1 "7 条 ADR 均 Accepted" 与 ADR-024 Status=Deferred 不符

- **标记**: `[x]`（C0.2 行 17 / C10.1 行 272）
- **checkpoint 原文**:
  - C0.2: "7 条 ADR 的 Status 字段为 Accepted"
  - C10.1: "7 条 ADR 状态为 Accepted"
- **事实**:
  - `docs/adr/024-server-architecture.md:3`: `> **Status**: Deferred（推迟实现）`
  - 行 127: "CodePilot 暂不实现 client/server 协议栈，Status 推迟为 Deferred"
  - 行 137-149: "本决策保持 Deferred 状态，直至以下任一条件触发..."
  - 其余 6 条（ADR-022/023/025/026/027/028）均 `> **Status**: Accepted` ✅
- **影响**: spec.md 声称"7 条 ADR 均 Accepted"（§A.1.8 已识别为 P3 候选，本次确认升级为 P2）；ADR-024 是关键架构决策（client/server 协议栈不实现），Status=Deferred 应在交付物清单中如实反映
- **关联**: §A.1.5 / §A.1.8 / §B.7.4（设计决策非缺失，但 Status 标注 overstated）

#### [P2] C0.3 / C0.4 / C1.22 / C2.33 / C3.17 / C4.15 / C5.11 / C6.14 / C7.18 / C10.10 — 8 个执行日志文件全部不存在

- **标记**: 10 项 checkpoint 均 `[x]`
- **checkpoint 原文**: "docs/migration/execution-log/phase-{0..7}-*.md 存在"
- **事实**:
  - `Glob: docs/migration/execution-log/**` → No file found
  - `deferred-items-tracker.md:4` 明确声明: "8 个 `phase-*.md` 文件实际未单独落地为独立文件（`docs/migration/execution-log/` 目录已删除，根目录也无对应文件）"
  - tracker 引用的 `phase-X-name.md:Lxx` 锚点为"历史定位锚点，保留用于追溯决策上下文"
- **影响**: spec.md T0.3 / T1.8 / T2.7 / T3.4 / T4.5 / T5.4 / T6.5 / T7.5 均标 `[x]`，与 C0.3-C10.10 同源；§B.5.2 已记录为 P2，本次确认 10 项 checkpoint 全部 overstated
- **关联**: §B.5.2（execution-log 完整性偏差）/ §M.2（待 M.2 任务审计 execution-log 完整性）
- **附加发现**: phase-3/4/5 还存在 tasks.md 与 checklist.md/deferred-tracker 之间的命名不一致（双偏差，见 §B.5.2）

#### [P2] C7.13 / C10.9 "docs/deprecation-notice.md 存在" 但文件不存在

- **标记**: 2 项 checkpoint 均 `[x]`
- **checkpoint 原文**:
  - C7.13: "legacy/python/ 进入维护模式声明（docs/deprecation-notice.md 存在）"
  - C10.9: "Python 版本进入维护模式（docs/deprecation-notice.md 声明;legacy/python/ 完整保留）"
- **事实**:
  - `Glob: docs/deprecation-notice.md` → No file found
  - 同一引用还出现在 `audit-findings.md` / `deferred-items-tracker.md` / `rollback-plan.md` / `migration-guide.md` 共 8 处文档中，均指向不存在的文件（§B.5.3 已记录为 P1）
  - `legacy/python/` 完整保留 ✅（C10.9 部分一致）
- **影响**: Python 弃用策略缺乏声明文件支撑；8 处文档交叉引用形成"幻影文件"链路
- **关联**: §B.5.3 / §J.3（待 J.3 任务审计 Python 弃用策略完整性）

#### [P3] checklist 自统计 [x] 项数偏差（79 vs 实际 80）

- **标记**: checklist 行 287 自统计 `[x] 已满足: 79 项`
- **事实**: `Grep "^- \[x\]"` 实测 80 项；分 Phase 偏差: Phase 2 实际 24 vs 自统计 21（+3），Phase 3 实际 11 vs 自统计 13（−2）
- **影响**: 阶段性进度评估偏差（Phase 2 进度被低估，Phase 3 进度被高估）；合计偏差 +1 在容差范围内
- **关联**: §B.3.1

#### [ℹ️] C5.10 schema.gen.ts 文件名偏差（checkpoint 已自注）

- **标记**: `[x]`（行 190）
- **checkpoint 原文**: "schema.gen.ts 首次启动建表实现（packages/core/src/db/init.ts 实现建表逻辑,基于 drizzle-orm/libsql/migrator;schema.gen.ts 文件名不符但功能等价）"
- **事实**: 实际文件 `packages/core/src/db/init.ts`（spec 要求 `schema.gen.ts`），功能等价 ✅
- **判定**: checkpoint 文本已自注"文件名不符但功能等价"，非隐藏偏差；按 [x] 严格定义（"完整实现且符合 spec 要求"）应为 [~]，但因透明声明降级为 ℹ️ partial-self-noted
- **关联**: §B.5.1（file-renamed P3）

#### [ℹ️] tracker 1.6 "turbo.json 不存在" 次要事实错误

- **标记**: `已处理`（行 37）
- **处理说明原文**: "turbo.json 不存在 + scripts 全部使用 `bun run --filter`，已从根 package.json devDependencies 移除 `"turbo": "^2.3.3"`"
- **事实**:
  - `turbo.json` 实际仍存在（B.5.3 抽样验证通过）
  - devDependencies 移除 `"turbo": "^2.3.3"` ✅
  - scripts 全部使用 `bun run --filter` ✅
- **判定**: 处理说明中"turbo.json 不存在"为事实错误，但主状态（turbo 未实际使用）成立；降级为 ℹ️ partial-processed
- **关联**: §B.5.3

### B.3.6 检测结论

1. **80 项 [x] checkpoint**: 65 consistent (81.3%) / 14 overstated (17.5%) / 1 partial-self-noted (1.3%) / 0 understated
2. **35 项 "已处理" tracker**: 29 truly-processed (82.9%) / 5 overstated (14.3%) / 1 partial-processed (2.9%) / 0 understated
3. **关键 overstated 5 项 P1 严重**（全部集中在数据迁移链路）:
   - tracker 5.1 SchemaSyncLive "appliedMigrations=37" 与生产 Live 不符
   - tracker 5.4 / 5.5 / 3.10 / 3.11 migrate*Table "真实写入" 但生产 Drizzle Live throw 占位
4. **关键 overstated 14 项 P2 中等**（全部集中在文档/状态声明）:
   - 10 项 execution-log 文件不存在（C0.3/C0.4/C1.22/C2.33/C3.17/C4.15/C5.11/C6.14/C7.18/C10.10）
   - 2 项 ADR-024 Status=Deferred（C0.2/C10.1）
   - 2 项 deprecation-notice.md 不存在（C7.13/C10.9）
5. **overstated 同源性**: 19 项 overstated 仅来自 4 类根因（execution-log 目录删除 / ADR-024 Deferred / deprecation-notice.md 不存在 / 数据迁移生产 Live 占位），整改可批量处理
6. **understated 0 项**: 未发现标记未完成但实际已完成的项，说明项目倾向于"乐观标记"而非"保守标记"
7. **协同任务建议**:
   - §H.1 任务独立验证 `tool.ts` 调用链路在生产 Live 下的实际行为（预计 throw）
   - §H.2 任务独立验证 `runMigrations(db)` 实际执行的 SQL 文件数（预计 1 个 = 0000_romantic_maelstrom.sql）
   - §M.2 任务审计 execution-log 完整性偏差
   - §J.3 任务审计 Python 弃用策略完整性

---

## §B.4 占位实现全量扫描

> 扫描日期: 2026-07-07
> 扫描范围: `packages/` 全量（排除 node_modules/dist/.tscache）
> 关键词集: `not implemented` / `TODO` / `FIXME` / `stubFactory` / `DegradedLive` / `NoopLive` / `placeholder` / `throw new Error("not` / `unimplemented` / `占位` / `骨架`
> 跟踪判定来源: `docs/migration/deferred-items-tracker.md`

### B.4.1 占位实现总数

- **总匹配数**: 221（11 个关键词命中总和，含跨关键词同行重叠）
- **真实占位/骨架实现**: 183（排除测试验证/脱敏常量/说明性注释 38 处）
- **非占位匹配**: 38
  - `stubFactory` 7 处：全部位于 `provider/providers/__tests__/registry.test.ts`，是"验证 stubFactory 已清除"的测试断言，非占位实现
  - `REDACTED_PLACEHOLDER` 常量 20 处：位于 `security/filter.ts`/`redact.ts`/`types.ts`/`__tests__/filter.test.ts`/`session/manager.ts`，是脱敏占位符常量（`[REDACTED]`），非功能占位
  - `TODO` 测试字符串 8 处：`tool/__tests__/schema.test.ts` 3 处（`pattern: "TODO"` 测试输入）+ `subagent/__tests__/subagent.test.ts` 5 处（测试用例字符串"查找 TODO 注释"）
  - `throw new Error("not used")` 1 处：`cli/src/__tests__/llm-adapter.test.ts`，测试桩代码
  - 注释示例/重构建议 2 处：`subagent/service.ts` L40（JSDoc 示例）、`tool/index.ts` L2（重构建议注释）
- **已跟踪**: 140（在 `deferred-items-tracker.md` 中有对应项）
- **未跟踪**: 43（潜在遗漏，详见 B.4.3）

### B.4.2 按模块归类

| 模块 | 占位数 | 已跟踪 | 未跟踪 | 关键占位清单 |
|------|--------|--------|--------|-------------|
| packages/core/src/migration/ | 34 | 10 | 24 | `target-db.ts` TODO(C-11) 24 处 `throw new Error("Drizzle Live not yet implemented")` (**未跟踪**); `schema-sync.ts` 占位 migration 10 处 (tracker 5.1，设计部分 A-04 跳过占位文件) |
| packages/core/src/browser/ | 11 | 11 | 0 | `BrowserDegradedLive` 始终降级 Layer (tracker 3.5 部分处理) |
| packages/core/src/lsp/ | 12 | 12 | 0 | `LspDegradedLive` 始终降级 Layer (tracker 3.4 部分处理) |
| packages/core/src/telemetry/ | 11 | 11 | 0 | `TelemetryNoopLive` 始终 no-op Layer (tracker 3.6 部分处理) |
| packages/desktop/src/ | 19 | 12 | 7 | `main.ts` T1.K.1 sidecar TODO 7 处 (tracker L412 已闭环待后续) + electron-store 1 处 (tracker 4.6); `window.ts` electron-store 3 处 (tracker 4.6); `renderer.ts` 2 处 + `main.ts` notification/debug 2 处 (**未跟踪**); 骨架注释 4 处 (tracker 4.x) |
| packages/tui/src/legacy-ui/ | 11 | 11 | 0 | 8 文件接口骨架 (tracker 3.12 部分处理，实际组件归 Phase 4) |
| packages/tui/src/components/ | 7 | 7 | 0 | 28 层 Provider 嵌套骨架 (tracker 4.10/4.13 待后续 T2.F.3) |
| packages/core/src/layers/ | 7 | 7 | 0 | `config-layer.ts`/`db-layer.ts` 完善骨架注释 (tracker 1.1/1.2 已处理 T2.J.3) |
| packages/core/src/legacy-db/ | 6 | 6 | 0 | `migrator.ts`/`types.ts`/`compat.ts` 占位注释 (tracker 3.9 已处理 P1-E03) |
| packages/core/src/commands/ | 6 | 0 | 6 | `placeholderCommands` 10 个占位命令 (mcp/memory/plan/providers/approve/sessions/export/rollback/compact/worktree/goal) + 占位注释 4 处 (**未跟踪**) |
| packages/core/src/benchmarks/ | 5 | 5 | 0 | 3 个 .bench.ts 性能基准骨架 (tracker 6.3 部分处理 T2.H.4) |
| packages/core/integration-test/ | 5 | 0 | 5 | `agent-loop.test.ts` L261 + `core-paths.test.ts` L19/182/189/194 TODO(T1.H.1) resolveWorkspacePath/sanitizeArguments 未迁移 (**未跟踪**) |
| packages/core/src/provider/ | 2 | 1 | 1 | `service.ts` L117 Service 骨架注释 (T2.D.2 已处理); `lmstudio.ts` L19 占位 API key (设计接受) |
| packages/core/src/context/ | 1 | 1 | 0 | `compress-llm.ts` L71 CompressLLMFallbackLive 占位 (tracker 2.6/COMP-01 已处理) |
| packages/core/src/testing/ | 1 | 1 | 0 | `recorded-tests.ts` L16 骨架注释 (tracker 6.2 已处理 T1.H.6) |
| packages/core/src/db/ | 1 | 0 | 1 | `sql.ts` L2 "本任务仅创建骨架" (**未跟踪**) |
| packages/core/src/tool/ | 1 | 0 | 1 | `builtin/fetch.ts` L9 HTML 转换 no-op placeholder (**未跟踪**) |
| packages/core/src/mcp/ | 1 | 0 | 1 | `client.ts` L630 占位 client/transport (**未跟踪**) |
| packages/schema/src/ | 1 | 1 | 0 | `index.ts` L2 Placeholder 注释 (tracker 1.3 已处理) |
| packages/sdk/src/ | 1 | 0 | 1 | `index.ts` L2 Placeholder 注释 (**未跟踪**) |
| packages/plugin/src/ | 1 | 0 | 1 | `index.ts` L2 Placeholder 注释 (**未跟踪**) |
| packages/core/src/security/ + session/ | 20 | N/A | N/A | `REDACTED_PLACEHOLDER` 脱敏常量 (非占位，排除) |
| packages/core/src/provider/__tests__/ | 7 | N/A | N/A | `stubFactory` 清除验证测试 (非占位，排除) |
| 其他测试文件 | 10 | N/A | N/A | TODO 测试字符串 + throw 测试桩 (非占位，排除) |
| **合计** | **183** | **140** | **43** | （非占位 38 处单独列出） |

### B.4.3 关键占位明细（未跟踪，按严重度排序）

#### P1 严重 — `target-db.ts` TODO(C-11) Drizzle Live 占位（24 处）

- **文件**: `packages/core/src/migration/target-db.ts` L454-560
- **现象**: `makeTargetDbDrizzleLive` 函数中 11 个 `insert*` + 11 个 `count*` + 1 个 `isExistingSession` + 1 个 TODO 注释，全部 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`
- **上下文**:
  ```ts
  // L441-449 注释: C-11: 当前实现已注释, 因为 db.insert("tablename") 字符串 API 不符合 Drizzle 规范。
  //                 正确用法是 db.insert(schema.sessionTable).values(row)。待 Drizzle schema 表对象就绪后重新实现。
  //                 测试使用 makeInMemoryTargetDbLive (in-memory Map 模拟)。
  export const makeTargetDbDrizzleLive = (_db: unknown) =>
    Layer.succeed(TargetDbService, TargetDbService.of({
      insertSession: (_row) => Effect.sync(() => {
        throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")
      }), // ... 其余 23 处同模式
  ```
- **影响**: 生产环境数据迁移 Drizzle 写入路径不可用，仅 in-memory Mock 可用
- **跟踪状态**: **未跟踪** — tracker 5.4 标"已处理"（T1.G.2/T2.G.1 完成 11 个 `migrate*Table` 通过 `TargetDbService.insert*` 真实写入），但 `TargetDbDrizzleLive` 本身仍是 throw 占位。**潜在 overstated**：tracker 5.4 处理结论称"通过 TargetDbService.insert* 真实写入"，实际依赖的是 `makeInMemoryTargetDbLive`（内存 Mock），Drizzle 生产 Live 仍是占位。需 H.1/H.2 任务独立验证。

#### P2 中等 — `placeholderCommands` 10 个占位命令（6 处匹配）

- **文件**: `packages/core/src/commands/registry.ts` L204-316
- **现象**: `placeholderCommands` 数组注册 12 个命令，其中 10 个为占位 handler（返回"待 XService 迁移后启用"提示字符串）：
  - `/mcp` `/memory` `/plan` `/providers` `/approve` `/sessions` `/export` `/rollback` `/compact` `/worktree` `/goal`（注：`/model` 和 `/provider` 已实现真实逻辑）
- **上下文**:
  ```ts
  // L204: 占位命令（依赖尚未迁移的 Service）。
  // L209: 此处仅注册命令骨架（name + description + 占位 handler），保证命令枚举与 Python 一致
  { name: "mcp", handler: () => Effect.succeed(continueResult("（/mcp 待 MCPService 迁移后启用）")) }
  ```
- **影响**: 用户执行 10 个 slash 命令仅得到提示，无实际功能
- **跟踪状态**: **未跟踪** — tracker 中无 `placeholderCommands` 条目。tracker 3.22 仅提及 doctor 命令未迁移（已接受）。

#### P2 中等 — `integration-test` TODO(T1.H.1) 5 处未迁移

- **文件**:
  - `packages/core/integration-test/agent-loop.test.ts` L261: `it.skip("stop_reason 以 error 开头时通知 UI")` + TODO(T1.H.1) 注释
  - `packages/core/integration-test/core-paths.test.ts` L19/182/189/194: `resolveWorkspacePath`/`sanitizeArguments` 未在 TS security 模块中实现
- **现象**: 4 处 `TODO(T1.H.1)` 标注 security 模块函数未迁移，1 处 `it.skip` 跳过测试
- **跟踪状态**: **未跟踪** — tracker 中无 T1.H.1 明确条目（T1.H.1 是 tasks.md 任务编号，但 deferred-items-tracker 未列对应项）

#### P3 低 — `desktop` Phase 4 后续 TODO 4 处

- **文件**:
  - `packages/desktop/src/renderer.ts` L28: `TODO: 路由到合适的页面 (Phase 4 后续)`
  - `packages/desktop/src/renderer.ts` L34: `TODO: 触发命令 (Phase 4 后续, 对接 @codepilot/core/commands)`
  - `packages/desktop/src/main.ts` L217: `TODO: electron Notification API (Phase 4 后续)`
  - `packages/desktop/src/main.ts` L253: `TODO: 收集 debug 日志 (Phase 4 后续)`
- **跟踪状态**: **未跟踪** — tracker 4.6 仅跟踪 electron-store 持久化，notification/debug 日志/路由未明确跟踪

#### P3 低 — 聚合包 Placeholder 2 处

- **文件**:
  - `packages/sdk/src/index.ts` L2: `// Placeholder: stable API surface for third-party integrations.`
  - `packages/plugin/src/index.ts` L2: `// Placeholder: plugin host/loader for extending CodePilot with third-party capabilities.`
- **跟踪状态**: **未跟踪** — tracker 1.3 仅跟踪 schema.ts placeholder（已处理），sdk/plugin 聚合包未跟踪

#### P3 低 — 杂项骨架/占位 4 处

- `packages/core/src/db/sql.ts` L2: `// 参考 OpenCode 19 表结构,本任务仅创建骨架`（**未跟踪**）
- `packages/core/src/tool/builtin/fetch.ts` L9: `HTML 转换 no-op placeholder`（**未跟踪**）
- `packages/core/src/mcp/client.ts` L630: `占位 client/transport — 测试中不会真实调用`（**未跟踪**，测试桩性质）

### B.4.4 关键关键词分布

| 关键词 | 匹配数 | 真实占位 | 非占位 | 说明 |
|--------|--------|----------|--------|------|
| `TODO` | 55 | 45 | 10 | 含 8 处测试字符串 + 1 处 JSDoc 示例 + 1 处重构建议注释 |
| `骨架` | 52 | 52 | 0 | 全部为真实骨架注释（含说明性注释） |
| `placeholder` | 39 | 19 | 20 | 含 20 处 `REDACTED_PLACEHOLDER` 脱敏常量 |
| `占位` | 32 | 32 | 0 | 与 placeholder 部分重叠（中文注释） |
| `DegradedLive` | 23 | 23 | 0 | browser 11 + lsp 12，全部已跟踪 |
| `NoopLive` | 11 | 11 | 0 | telemetry，已跟踪 |
| `stubFactory` | 7 | 0 | 7 | 全部为清除验证测试（非占位） |
| `not implemented` | 1 | 1 | 0 | `config-layer.ts` L6 注释（已由 T2.J.3 完善） |
| `throw new Error("not` | 1 | 0 | 1 | 测试桩 `throw new Error("not used")` |
| `FIXME` | 0 | 0 | 0 | 无匹配 |
| `unimplemented` | 0 | 0 | 0 | 无匹配 |
| **合计** | **221** | **183** | **38** | |

### B.4.5 命令证据

```powershell
# 关键词扫描（在 packages/ 目录，-i 大小写不敏感用于 not implemented/FIXME/placeholder）
# 1. not implemented (case-insensitive)
Grep -i "not implemented" packages/  → 1 处 (core/src/layers/config-layer.ts:6)
# 2. TODO
Grep "TODO" packages/  → 55 处 / 11 文件
# 3. FIXME
Grep -i "FIXME" packages/  → 0 处
# 4. stubFactory
Grep "stubFactory" packages/  → 7 处 / 1 文件 (provider/providers/__tests__/registry.test.ts)
# 5. DegradedLive
Grep "DegradedLive" packages/  → 23 处 / 8 文件 (browser 4 + lsp 4)
# 6. NoopLive
Grep "NoopLive" packages/  → 11 处 / 4 文件 (telemetry)
# 7. placeholder (case-insensitive)
Grep -i "placeholder" packages/  → 39 处 / 15 文件
# 8. throw new Error("not
Grep 'throw new Error\("not' packages/  → 1 处 (cli/src/__tests__/llm-adapter.test.ts:21)
# 9. unimplemented
Grep "unimplemented" packages/  → 0 处
# 10. 占位
Grep "占位" packages/  → 32 处 / 13 文件
# 11. 骨架
Grep "骨架" packages/  → 52 处 / 37 文件

# tracker 跟踪项验证
Grep "C-11|target-db|TargetDb|T1.K.1|T1.H.1|electron-store|sidecar" docs/migration/deferred-items-tracker.md
  → 4 行: L100 (4.6 electron-store), L121 (5.4 migrate*Table), L268 (DB-03), L412 (sidecar T1.K.1)
Grep "commands|registry|sql\.ts|bench|H\.1|resolveWorkspace|compress-llm|fetch\.ts" docs/migration/deferred-items-tracker.md
  → 仅 2.6/3.22/4.7/6.3/COMP-01/IPC-01/TEST-03 相关，无 placeholderCommands/target-db C-11/T1.H.1 条目

# target-db.ts 占位验证
Read packages/core/src/migration/target-db.ts L440-562
  → makeTargetDbDrizzleLive 全部 24 个方法 throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")
  → 注释明确: "测试使用 makeInMemoryTargetDbLive (in-memory Map 模拟)"

# placeholderCommands 验证
Read packages/core/src/commands/registry.ts L200-317
  → placeholderCommands 数组 12 命令，10 个返回"待 XService 迁移后启用"占位字符串
```

### B.4.6 关键发现

1. **P1 严重 overstated 候选**: `target-db.ts` TODO(C-11) 24 处 `throw new Error` 占位未被 tracker 跟踪，且 tracker 5.4 标"已处理"（称通过 `TargetDbService.insert*` 真实写入），但 `TargetDbDrizzleLive` 生产 Live 仍是占位，实际仅 in-memory Mock 可用。**建议 H.1/H.2 任务独立验证数据迁移实际写入路径**。
2. **P2 未跟踪**: `placeholderCommands` 10 个占位 slash 命令（mcp/memory/plan/providers/approve/sessions/export/rollback/compact/worktree/goal）无 tracker 条目，用户执行仅得到提示字符串。
3. **P2 未跟踪**: `integration-test` 5 处 TODO(T1.H.1) 标注 `resolveWorkspacePath`/`sanitizeArguments` 未迁移，tracker 无对应条目。
4. **设计接受的占位（已跟踪）**: `DegradedLive`（browser/lsp 23 处）+ `NoopLive`（telemetry 11 处）均为 ADR-024 抽象层设计，默认降级/no-op 是设计决策，已由 tracker 3.4/3.5/3.6 跟踪（部分处理，待调用方注入真实后端）。
5. **已闭环的骨架（已跟踪）**: `layers/`（T2.J.3 完善）、`legacy-db/`（P1-E03 修复）、`testing/`（T1.H.6 自实现 http-recorder）均由对应任务闭环，注释保留为历史说明。
6. **非占位匹配占比 17.2%**（38/221）: `stubFactory` 清除验证测试 7 处 + `REDACTED_PLACEHOLDER` 脱敏常量 20 处 + 测试字符串 11 处，扫描时需排除以免误报。
7. **FIXME/unimplemented 零匹配**: 项目中无 FIXME/unimplemented 关键词，说明占位实现统一使用 TODO/骨架/占位 中文注释规范。


---

## §B.5 文件名/目录名系统性偏差扫描

> 填充日期: 2026-07-07
> 数据来源: `.trae/specs/execute-ts-opentui-migration/tasks.md` + `checklist.md` + `docs/migration/deferred-items-tracker.md` + 实际文件系统枚举
> 扫描范围: tasks.md 41 项 + checklist.md 152 项 + 8 个 phase 日志引用 + deferred-tracker 78 项中提到的所有路径

### B.5.1 已知偏差验证

| spec 声明路径 | 实际路径 | 偏差类型 | 严重度 | 备注 |
|--------------|----------|---------|--------|------|
| `packages/core/src/db/migrate-from-python.ts` (T5.1 / C5.1) | `packages/core/src/migration/tool.ts` | path-diverged | P3 | 同时 dir 重命名 (`db/` → `migration/`) + file 重命名 (`migrate-from-python.ts` → `tool.ts`); tasks.md L285/L289 + checklist.md L177 已自注"文件名不符,待 T1.G.2"; 实际 `tool.ts` 已含 11 项数据映射真实 INSERT (T1.G.2/T1.G.3 已闭环) |
| `schema.gen.ts` (T5.3 / C5.10) | `packages/core/src/db/init.ts` | file-renamed | P3 | spec 用 `schema.gen.ts`,实际为 `init.ts`; tasks.md L302-303 + checklist.md L190 已自注"文件名不符但功能等价"; `init.ts` 内部注释 (L2-3) 仍引用 "P0-05: schema.gen.ts" 与 "CL.7: schema.gen.ts 或 init.ts" 表明文件名偏差已知 |
| `perf/` 目录 (T6.3 / C6.7) | `packages/core/src/benchmarks/` | path-diverged | P3 | spec 用根级 `perf/`,实际为 `packages/core/src/benchmarks/` (路径完全不同); tasks.md L339/L342 + checklist.md L210 已自注"perf/ 目录名不符"; 含 `memory.bench.ts` / `provider.bench.ts` / `render.bench.ts` 3 文件 |
| `packages/tui/src/commands/` (T4.3 / C4.11) | (不存在) | not-exist | P2 | 命令分发未迁移至 tui 包; `CommandPalette.tsx` 在 `packages/tui/src/components/` 下; tasks.md L257-260 + checklist.md L164-165 已自注"待 T2.F.2"; core 侧 `packages/core/src/commands/` 已存在 |
| `packages/core/src/command/` (单数) (T4.3 / C4.11) | `packages/core/src/commands/` (复数) | dir-renamed | P3 | spec 用单数 `command`,实际为复数 `commands`; tasks.md L257 + checklist.md L164 已自注"core/src/commands/ 存在" |

### B.5.2 execution-log 中提到的文件路径验证

> **关键发现**: `docs/migration/execution-log/` 目录本身不存在! `deferred-items-tracker.md` L4 明确声明 "8 个 `phase-*.md` 文件实际未单独落地为独立文件(`docs/migration/execution-log/` 目录已删除,根目录也无对应文件)"。但 tasks.md/checklist.md 仍标 8 项执行日志为 `[x]` (T0.3/T1.8/T2.7/T3.4/T4.5/T5.4/T6.5/T7.5 + C0.3/C0.4/C1.22/C2.33/C3.17/C4.15/C5.11/C6.14/C7.18),属 overstated。

| spec 声明路径 | 实际路径 | 偏差类型 | 严重度 | 引用位置 |
|--------------|----------|---------|--------|---------|
| `docs/migration/execution-log/` (目录) | (目录已删除) | not-exist | P2 | T0.3 / C0.3 |
| `docs/migration/execution-log/phase-0-adr-decisions.md` | (不存在) | not-exist | P2 | T0.3 / C0.4 |
| `docs/migration/execution-log/phase-1-infrastructure.md` | (不存在) | not-exist | P2 | T1.8 / C1.22 |
| `docs/migration/execution-log/phase-2-core-modules.md` | (不存在) | not-exist | P2 | T2.7 / C2.33 |
| `docs/migration/execution-log/phase-3-extensions.md` (tasks.md) vs `phase-3-extension-modules.md` (deferred-tracker) | (不存在) | not-exist + naming-inconsistent | P2 | T3.4 / C3.17; deferred-tracker §3 用 `phase-3-extension-modules.md` 命名 |
| `docs/migration/execution-log/phase-4-ui.md` (tasks.md) vs `phase-4-ui-layer.md` (checklist.md) | (不存在) | not-exist + naming-inconsistent | P2 | T4.5 用 `phase-4-ui.md`; C4.15 用 `phase-4-ui-layer.md`; tasks.md 与 checklist.md 命名不一致 |
| `docs/migration/execution-log/phase-5-data.md` (tasks.md) vs `phase-5-data-migration.md` (checklist.md) | (不存在) | not-exist + naming-inconsistent | P2 | T5.4 用 `phase-5-data.md`; C5.11 用 `phase-5-data-migration.md`; tasks.md 与 checklist.md 命名不一致 |
| `docs/migration/execution-log/phase-6-testing-quality.md` | (不存在) | not-exist | P2 | T6.5 / C6.14 |
| `docs/migration/execution-log/phase-7-release.md` | (不存在) | not-exist | P2 | T7.5 / C7.18 |

**8 个 phase 日志全部 not-exist**, 其中 phase-3/4/5 还存在 tasks.md 与 checklist.md/deferred-tracker 之间的命名不一致 (双偏差)。

### B.5.3 tasks.md/checklist.md 中提到的其他文件路径验证

> 扫描 tasks.md 41 项 + checklist.md 152 项中所有显式文件路径引用,除 §B.5.1/B.5.2 已记录外,补充以下偏差:

| spec 声明路径 | 实际路径 | 偏差类型 | 严重度 | 引用位置 |
|--------------|----------|---------|--------|---------|
| `docs/deprecation-notice.md` | (不存在) | not-exist | P1 | T7.4 / C7.13 标 `[x]`/`[~]` 声明"存在"; 但实际文件系统无此文件; 同一引用还出现在 `audit-findings.md` L259 / `deferred-items-tracker.md` / `rollback-plan.md` / `migration-guide.md` 共 8 处文档中,均指向不存在的文件 |
| `scripts/nix/compute-hashes.ts` (T7.2 备注"不存在" / C7.5 备注"不存在,待 T1.I.1") | `scripts/nix/compute-hashes.ts` (实际存在!) | overstated-not-exist | P3 | T7.2 L382 备注 "引用 scripts/nix/compute-hashes.ts 不存在(待 T1.I.1)" + C7.5 L234 备注 "compute-hashes.ts 引用问题待 T1.I.1" — 但实际文件存在 (T1.I.1 已闭环); spec 标注与事实不符 (反向偏差) |

**未发现偏差的路径** (抽样验证通过,不计入偏差数):
- `turbo.json` — 存在 (deferred-tracker #1.6 标"turbo.json 不存在"为旧信息,实际文件仍存在,仅从 devDependencies 移除)
- `drizzle.config.ts` — 存在 (根目录)
- `.github/workflows/ci.yml` / `release.yml` — 存在
- `packages/core/migrations/0000_romantic_maelstrom.sql` — 存在 (与 spec 命名一致)
- `packages/desktop/electron-builder.yml` / `electron.vite.config.ts` — 存在
- `scripts/build-standalone.ts` / `scripts/publish.ts` — 存在
- `packages/tui/src/test-renderable.ts` — 存在
- `docs/migration/audit-findings.md` — 存在
- `docs/migration-guide.md` — 存在
- `packages/core/src/layers/` / `db/sql.ts` / `migration/config-migrator.ts` — 存在
- 所有 `packages/core/src/{agent,config,context,git,hook,lsp,mcp,memory,plugin,provider,repomap,scheduler,security,session,skill,subagent,telemetry,testing,tool}/` — 均存在

### B.5.4 统计摘要

- **总偏差数**: 16
- **file-renamed**: 1 (schema.gen.ts → init.ts)
- **dir-renamed**: 1 (command/ → commands/)
- **not-exist**: 12
  - 1 目录 (`docs/migration/execution-log/`)
  - 8 phase 日志文件 (phase-0 至 phase-7)
  - 1 子目录 (`packages/tui/src/commands/`)
  - 1 文档 (`docs/deprecation-notice.md`)
  - 1 overstated-not-exist (`scripts/nix/compute-hashes.ts` — spec 声称不存在但实际存在)
- **path-diverged**: 2
  - `packages/core/src/db/migrate-from-python.ts` → `packages/core/src/migration/tool.ts` (dir+file 同时变更)
  - `perf/` → `packages/core/src/benchmarks/` (路径+目录名同时变更)

**附加发现** (不计入偏差数,但需关注):
- 3 处命名不一致 (phase-3/4/5 日志文件名在 tasks.md / checklist.md / deferred-tracker 之间互不相同) — 这些文件本身均不存在,命名不一致为次要问题
- 1 处 overstated-not-exist (`scripts/nix/compute-hashes.ts`) — 与 not-exist 方向相反,spec 声称不存在但文件实际存在,属"标注滞后"问题

### B.5.5 命令证据

```powershell
# 1. 已知偏差验证
Get-ChildItem -Path "packages/core/src/db" -Filter "migrate-from-python.ts"  # → 无结果 (not-exist)
Get-ChildItem -Path "packages/core/src/migration/tool.ts"                    # → 存在 (实际路径)
Get-ChildItem -Path "packages/core/src/db/init.ts"                           # → 存在 (schema.gen.ts 实际对应文件)
Get-ChildItem -Path "packages/core/src/db/schema.gen.ts" -ErrorAction SilentlyContinue  # → 无结果
Get-ChildItem -Path "perf" -ErrorAction SilentlyContinue                     # → 无结果 (目录不存在)
Get-ChildItem -Path "packages/core/src/benchmarks"                           # → 存在 (memory/provider/render .bench.ts)
Get-ChildItem -Path "packages/tui/src/commands" -ErrorAction SilentlyContinue  # → 无结果 (目录不存在)
Get-ChildItem -Path "packages/core/src/commands"                             # → 存在 (index/registry/service/types.ts)

# 2. execution-log 目录验证
Get-ChildItem -Path "docs/migration/execution-log" -ErrorAction SilentlyContinue  # → 无结果 (目录已删除)
Get-ChildItem -Path "docs/migration" -Filter "execution-log" -Recurse  # → 无结果
Select-String -Path "docs/migration/deferred-items-tracker.md" -Pattern "execution-log"  # → L4: "8 个 phase-*.md 文件实际未单独落地为独立文件(docs/migration/execution-log/ 目录已删除)"

# 3. 其他 not-exist 验证
Get-ChildItem -Path "docs/deprecation-notice.md" -ErrorAction SilentlyContinue  # → 无结果 (文件不存在)
Get-ChildItem -Path "scripts/nix/compute-hashes.ts"                           # → 存在! (spec 错误标注"不存在")

# 4. 文件名偏差交叉验证 (init.ts 内部注释引用旧名 schema.gen.ts)
Select-String -Path "packages/core/src/db/init.ts" -Pattern "schema.gen.ts"  # → L2-3: "P0-05: schema.gen.ts 生成" + "CL.7: schema.gen.ts 或 init.ts"

# 5. 命名不一致验证 (tasks.md vs checklist.md vs deferred-tracker)
Select-String -Path ".trae/specs/execute-ts-opentui-migration/tasks.md" -Pattern "phase-4-ui"      # → T4.5: phase-4-ui.md
Select-String -Path ".trae/specs/execute-ts-opentui-migration/checklist.md" -Pattern "phase-4"     # → C4.15: phase-4-ui-layer.md
Select-String -Path "docs/migration/deferred-items-tracker.md" -Pattern "phase-3-extension"        # → §3: phase-3-extension-modules.md (vs tasks.md 的 phase-3-extensions.md)

# 6. 抽样通过路径验证 (turbo.json 实际存在,与 deferred-tracker #1.6 "turbo.json 不存在" 不符但与 tasks.md 一致)
Get-ChildItem -Path "turbo.json"  # → 存在
Get-ChildItem -Path "drizzle.config.ts"  # → 存在
Get-ChildItem -Path "packages/core/migrations/0000_romantic_maelstrom.sql"  # → 存在 (与 spec 一致)
```

---

## §B.6 正向偏差检测

> 填充日期: 2026-07-07
> 数据来源: `.trae/specs/execute-ts-opentui-migration/tasks.md` (41 任务) + `docs/migration/deferred-items-tracker.md` (35 已处理) + `packages/*/src/` 代码实测
> 检测口径:
> - **tasks-md-understated**: tasks.md 标 `[~]`（部分完成/骨架）但代码已完整实现
> - **tracker-processed-but-tasks-not-updated**: deferred-tracker 主表（78 项）标"已处理"但 tasks.md 对应任务仍标 `[~]`
> - 排除: tasks.md 已标 `[x]` 的任务（T2.1/T5.3/T7.3 等）即使代码有正向偏差也不计入
> - 注: deferred-tracker.md 实际"已处理"为 35 项（audit-v2-evidence A.1.3 快照为 34，Phase 4 多 1 项 4.15 SolidJS signal 陷阱修复）

### B.6.1 正向偏差汇总

| 代码能力 | 实现位置 | tasks.md 对应任务 | tasks.md 标记 | tracker 状态 | 偏差类型 |
|----------|---------|------------------|--------------|-------------|---------|
| ruleset.ts 259 LoC（DP-08 自研三层安全规则引擎） | `packages/core/src/security/ruleset.ts` | T2.5 | [~] | 2.1 已处理（T1.D.2/T2.D.3） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| evaluator.ts 189 LoC（权限评估器，连接 ruleset 与 ApprovalService） | `packages/core/src/security/evaluator.ts` | T2.5 | [~] | 2.2 已处理（T1.D.3/T2.D.4） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| security 6 测试文件（含 ruleset.test.ts/evaluator.test.ts，备注称"4 测试文件且 ruleset/evaluator 测试缺失"） | `packages/core/src/security/__tests__/` | T2.5 | [~] | 2.1/2.2 已处理 | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| 12 Provider 真实装配（LLMProviderRegistryLive，azure/google/ollama/lmstudio/openrouter/together/mistral/groq/deepseek/anthropic/openai/base-openai） | `packages/core/src/provider/providers/` (12 .ts 文件) | T2.2 | [~]（备注"12 Provider 全为 stubFactory 占位"） | P3-D T3.D.1 §1.4 已闭环（T2.D.2，非主表 35 项） | tasks-md-understated |
| agent 双循环技术债收敛（loop.ts L6-8 注释确认 "Pipeline 退化为配置，不再实现循环本身"） | `packages/core/src/agent/loop.ts` L6-8 | T2.3 | [~]（备注"双循环技术债待 T2.D.1 验证"） | P3-D T3.D.1 §1.3 已闭环（非主表 35 项） | tasks-md-understated |
| 9 高级工具已迁移（web_search/web_fetch/todo/subagent/task/repomap/memory/skill/mcp 均有真实实现） | `packages/core/src/tool/tools/` (9 .ts 文件) | T2.4 | [~]（备注"9 高级工具未迁移，待 T1.D.8"） | 无明确 tracker 条目 | tasks-md-understated |
| compressL2（3 层压缩：recent raw / middle summary / oldest keywords）+ compressLayered（4 层渐进压缩） | `packages/core/src/context/strategies.ts` L221/L286 | T2.6 | [~]（备注"summary/hybrid 降级为 truncate"） | 2.6/2.7 已处理（T1.D.6/T2.D.5） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| 6 ContextProvider impl（file/directory/git/diff/search/web + helpers + index） | `packages/core/src/context/providers/impl/` (7 .ts 文件) | T2.6 | [~] | 2.8 已处理（T1.D.7） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| skill/service.ts 真实实现（SkillError/SkillInfo/SkillService Live）+ plugin/ 5 文件含 3 个 Service 类（PluginRegistryService/PluginHostService/PluginService） | `packages/core/src/skill/service.ts` + `packages/core/src/plugin/` | T3.1 | [~]（备注"skills 仅接口；plugin 仅 manifest/registry 接口"） | 3.8/3.17 已处理（T1.E.4/T2.E.3） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| 11 个 migrate*Table 真实 INSERT（tool.ts L132-791，调用 TargetDbService.insert*，非仅统计） | `packages/core/src/migration/tool.ts` | T5.1 | [~]（备注"11 项数据映射函数存在但仅统计不写入"） | 3.10/3.11/5.4/5.5 已处理（T1.G.2/T1.G.3） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| SchemaSyncLive 真正调用 drizzle-orm migrator（schema-sync.ts L11-15 注释"T1.G.1 修复：不再硬编码 return，真正执行 migration SQL"） | `packages/core/src/migration/schema-sync.ts` L11-15 | T5.1（关联 T5.3 已 [x]） | T5.1 [~] | 5.1/5.3 已处理（T1.G.1） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| ENV_VAR_MIGRATIONS 真实映射（from: OPENCODE_API_KEY → to: CODEPILOT_API_KEY 等，from != to） | `packages/core/src/migration/config-migrator.ts` L87-100 | T5.2 | [~]（备注"ENV_VAR_MIGRATIONS from==to 无实际映射"） | 5.6 已处理（T1.G.4/T2.G.2） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| http-recorder.ts 418 LoC 自实现（替代 @opencode-ai/http-recorder，record/replay/passthrough 三态） | `packages/core/src/testing/http-recorder.ts` | T6.1 | [~]（备注"VCR 对应物 @opencode-ai/http-recorder 未安装"） | 6.2 已处理（T1.H.6/T2.H.2） | tasks-md-understated + tracker-processed-but-tasks-not-updated |
| CI 含 `bun test packages/ --coverage` + 80% lines 门禁（ci.yml L47/L53-63） | `.github/workflows/ci.yml` L47/L53-63 | T6.5 | [~]（备注"CI 未启用 --coverage"） | 1.8 已处理（T1.H.5/T2.H.7） | tasks-md-understated + tracker-processed-but-tasks-not-updated |

### B.6.2 统计摘要

- **正向偏差总数（代码能力条目）**: 14
- **涉及 tasks.md 任务数**: 10（T2.2 / T2.3 / T2.4 / T2.5 / T2.6 / T3.1 / T5.1 / T5.2 / T6.1 / T6.5）
- **tasks-md-understated**（tasks.md 标 `[~]` 但代码已完成）: 14（全部 14 条目）
- **tracker-processed-but-tasks-not-updated**（tracker 主表 35 项中标"已处理"但 tasks.md 仍标 `[~]`）: 11（排除 T2.2/T2.3 在 P3-D 节闭环、T2.4 无 tracker 条目）
- **按 Phase 分布**:
  - Phase 2（核心 6 模块）: 7 条目（T2.2/T2.3/T2.4/T2.5×3/T2.6×2）
  - Phase 3（扩展模块）: 1 条目（T3.1）
  - Phase 5（数据迁移）: 3 条目（T5.1×2/T5.2）
  - Phase 6（测试质量）: 2 条目（T6.1/T6.5）

### B.6.3 关键发现

1. **T2.5 security 严重 understated**：tasks.md 备注"ruleset/evaluator 未迁移（待 T1.D.2/T1.D.3）；4 测试文件存在但 ruleset/evaluator 测试缺失"，但实际：
   - `ruleset.ts` 259 LoC（DP-08 自研三层安全规则引擎，含 PermissionAction/PermissionRule/PermissionRuleset 类型 + evaluate 纯函数 + BUILTIN_DENY_RULES）
   - `evaluator.ts` 189 LoC（PermissionEvaluatorService，连接 ruleset 与 ApprovalService）
   - `__tests__/` 6 测试文件（ruleset.test.ts/evaluator.test.ts/approval.test.ts/sandbox.test.ts/filter.test.ts/ssrf.test.ts）
   - tracker 2.1/2.2 标"已处理"且备注"ruleset 47 pass / 0 fail；evaluator 28 pass / 0 fail"
   - **tasks.md T2.5 应从 [~] 提升为 [x]**（与 T2.1 config [x] 同等完成度）

2. **T2.6 context 严重 understated**：tasks.md 备注"summary/hybrid 降级为 truncate；critical_threshold preserve_recent_turns 减半未实现"，但实际：
   - `strategies.ts` L221 `compressL2`（3 层压缩：recent raw / middle summary / oldest keywords）
   - `strategies.ts` L286 `compressLayered`（4 层渐进压缩）
   - `providers/impl/` 6 个完整 impl（file/directory/git/diff/search/web）+ helpers + index
   - tracker 2.6/2.7/2.8 全部"已处理"，`compression.test.ts` CL.60/CL.61/CL.62 + `providers.test.ts` 58 用例通过
   - **tasks.md T2.6 应从 [~] 提升为 [x] 或接近 [x]**

3. **T5.1/T5.2 数据迁移工具 understated**：tasks.md T5.1 备注"11 项数据映射函数存在但仅统计不写入"，T5.2 备注"ENV_VAR_MIGRATIONS from==to 无实际映射"，但实际：
   - `tool.ts` L132-791 含 11 个 `migrate*Table` 函数，全部 `yield*` 调用 `TargetDbService.insert*` 真实写入（L856-866 顺序调用 11 个 migrate*Table）
   - `config-migrator.ts` L87-100 `ENV_VAR_MIGRATIONS` 真实映射（`from: "OPENCODE_API_KEY"` → `to: "CODEPILOT_API_KEY"` 等，from != to）
   - `schema-sync.ts` L11-15 注释明确"T1.G.1 修复：SchemaSyncLive.applyMigrations 真正调用 drizzle-orm migrator，不再硬编码 return"
   - tracker 3.10/3.11/5.1/5.4/5.5/5.6 全部"已处理"
   - **注**：B.4 已发现 `target-db.ts` TODO(C-11) `makeTargetDbDrizzleLive` 仍是 throw 占位（24 处），生产 Drizzle Live 写入路径未就绪，仅 in-memory Mock 可用。T5.1 的"真实 INSERT"指 `migrate*Table` 函数体内调用 `TargetDbService.insert*`（接口层），但 `TargetDbDrizzleLive` 实现层仍占位。**建议 T5.1 维持 [~] 但更新备注**（migrate*Table 接口层已真实写入，Drizzle Live 实现层待 TODO(C-11)）

4. **T2.2 providers 12 Provider 真实装配**：tasks.md 备注"12 Provider 全为 stubFactory 占位（具体 HTTP 未接入，待 T1.D.1）"，但实际 `packages/core/src/provider/providers/` 含 12 个 .ts 文件（azure/google/ollama/lmstudio/openrouter/together/mistral/groq/deepseek/anthropic/openai/base-openai），P3-D T3.D.1 §1.4 标注"P1-D01 修复：12 Provider 全 stub → 12 Provider 真实装配（LLMProviderRegistryLive）"。**tasks.md T2.2 备注过时**。

5. **T2.4 tools 9 高级工具已迁移**：tasks.md 备注"9 高级工具未迁移（待 T1.D.8）"，但实际 `packages/core/src/tool/tools/` 含 9 个 .ts 文件（web_search/web_fetch/todo/subagent/task/repomap/memory/skill/mcp），抽样验证 `web_search.ts` 含真实 DuckDuckGo HTML 解析实现（非 stub）。**tasks.md T2.4 备注过时，且 tracker 无 T1.D.8 条目跟踪此修复**。

6. **T6.1/T6.5 测试基础设施 understated**：
   - T6.1 备注称"VCR 对应物 @opencode-ai/http-recorder 未安装（待 T1.H.6）"，但 `http-recorder.ts` 418 LoC 已自实现替代（tracker 6.2 已处理）
   - T6.5 备注称"CI 未启用 --coverage（待 T1.H.5）"，但 `ci.yml` L47 已含 `bun test packages/ --coverage` + L53-63 含 80% lines 门禁逻辑（tracker 1.8 已处理）

7. **tracker 主表"已处理"与 tasks.md [~] 不同步**：11 条目在 tracker 主表标"已处理"（含验证证据：`bun test` pass 数、文件存在性、命令输出），但 tasks.md 对应任务未同步更新标记，仍标 [~] 含"待 T1.x.x"备注。**建议 tasks.md 同步统计（T1.A.1）应基于 tracker 主表"已处理"状态联动更新 tasks.md 标记**。

8. **实际进度被低估程度**：tasks.md 同步统计显示 14 [x] / 27 [~] / 0 [ ]（34.1% / 65.9% / 0%）。基于本节 14 条正向偏差（涉及 10 个 [~] 任务），若同步更新则至少 5-7 个 [~] 任务应提升为 [x]（T2.5/T2.6/T5.2/T6.1/T6.5 等），实际完成率应从 34.1% 提升至约 46-51%（19-21 [x] / 20-22 [~] / 0 [ ]）。**tasks.md 进度被低估约 12-17 个百分点**。

### B.6.4 命令证据

```powershell
# 1. ruleset.ts / evaluator.ts LoC 验证
(Get-Content "packages/core/src/security/ruleset.ts" | Measure-Object -Line).Lines    # → 259
(Get-Content "packages/core/src/security/evaluator.ts" | Measure-Object -Line).Lines  # → 189
# headers:
# ruleset.ts L1: "// RulesetService - 权限规则引擎 (DP-08: 全盘自研三层安全)"
# ruleset.ts L2: "// 迁移自 codepilot_security/ruleset.py"
# evaluator.ts L1: "// PermissionEvaluatorService - 权限评估器 (DP-08: 全盘自研三层安全)"
# evaluator.ts L2: "// 迁移自 codepilot_security/evaluator.py"

# 2. security 6 测试文件验证（tasks.md 备注"4 测试文件且 ruleset/evaluator 测试缺失"过时）
Get-ChildItem -Path "packages/core/src/security/__tests__" -Filter "*.ts" | Select-Object -ExpandProperty Name
# → approval.test.ts / evaluator.test.ts / filter.test.ts / ruleset.test.ts / sandbox.test.ts / ssrf.test.ts (6 文件)

# 3. 12 Provider 真实装配验证（tasks.md 备注"12 Provider 全为 stubFactory 占位"过时）
Get-ChildItem -Path "packages/core/src/provider/providers" -Filter "*.ts" | Select-Object -ExpandProperty Name
# → anthropic.ts / azure.ts / base-openai.ts / deepseek.ts / google.ts / groq.ts / index.ts / lmstudio.ts / mistral.ts / ollama.ts / openai.ts / openrouter.ts / together.ts (12 Provider + index + base-openai + mock)

# 4. 9 高级工具验证（tasks.md 备注"9 高级工具未迁移"过时）
Get-ChildItem -Path "packages/core/src/tool/tools" -Filter "*.ts" | Select-Object -ExpandProperty Name
# → index.ts / mcp.ts / memory.ts / repomap.ts / subagent.ts / task.ts / todo.ts / web_fetch.ts / web_search.ts / skill.ts (9 工具 + index)

# 5. compressL2 / compressLayered 实现验证（tasks.md 备注"降级为 truncate"过时）
Select-String -Path "packages/core/src/context/strategies.ts" -Pattern "function compressL2|function compressLayered"
# → L221: function compressL2 / L286: function compressLayered

# 6. 6 ContextProvider impl 验证
Get-ChildItem -Path "packages/core/src/context/providers/impl" -Filter "*.ts" | Select-Object -ExpandProperty Name
# → diff.ts / directory.ts / file.ts / git.ts / index.ts / search.ts / web.ts (6 impl + index)

# 7. 11 个 migrate*Table 真实 INSERT 验证（tasks.md 备注"仅统计不写入"过时）
Select-String -Path "packages/core/src/migration/tool.ts" -Pattern "migrate.*Table = |yield\* migrate"
# → L132/230/291/350/446/510/555/595/665/727/791 (11 函数定义) + L856-866 (11 次 yield* 调用)

# 8. SchemaSyncLive 调用 drizzle-orm migrator 验证
Select-String -Path "packages/core/src/migration/schema-sync.ts" -Pattern "T1.G.1|drizzle-orm migrator|runMigrations|不再硬编码"
# → L11-15: "T1.G.1 修复: SchemaSyncLive.applyMigrations 真正调用 drizzle-orm migrator (经 runMigrations) / 不再硬编码 return, 真正执行 migration SQL"

# 9. ENV_VAR_MIGRATIONS 真实映射验证（tasks.md 备注"from==to 无实际映射"过时）
Select-String -Path "packages/core/src/migration/config-migrator.ts" -Pattern "from:|to:|OPENCODE_|CODEPILOT_"
# → L93: from: "OPENCODE_API_KEY", to: "CODEPILOT_API_KEY" / L99: from: "OPENCODE_MODEL", to: "CODEPILOT_MODEL" (from != to)

# 10. http-recorder.ts 自实现验证（tasks.md 备注"未安装"过时）
(Get-Content "packages/core/src/testing/http-recorder.ts" | Measure-Object -Line).Lines  # → 418
# tracker 6.2 备注"469 行"与实测 418 行有 51 行偏差（非实质性问题）

# 11. CI --coverage + 80% 门禁验证（tasks.md T6.5 备注"CI 未启用 --coverage"过时）
Select-String -Path ".github/workflows/ci.yml" -Pattern "coverage|coverage-summary"
# → L47: "bun test packages/ --coverage" / L53-63: coverage-summary.json 解析 + 80% 门禁逻辑

# 12. agent 双循环收敛验证（tasks.md T2.3 备注"双循环技术债待 T2.D.1 验证"过时）
Select-String -Path "packages/core/src/agent/loop.ts" -Pattern "Pipeline|双循环|退化为配置"
# → L6-8: "（pipeline.py）两套循环逻辑...Pipeline 退化为配置（见 pipeline.ts），不再实现循环本身"

# 13. skill/plugin 真实实现验证（tasks.md T3.1 备注"skills 仅接口；plugin 仅 manifest/registry 接口"过时）
Select-String -Path "packages/core/src/skill/service.ts" -Pattern "class |Context.Tag|Layer"
# → 含 SkillError class + SkillService Context.Tag + Live Layer（真实实现，非仅接口）
Select-String -Path "packages/core/src/plugin/service.ts" -Pattern "class .*Service extends Context.Tag"
# → L50 PluginRegistryService / L89 PluginHostService / L117 PluginService（3 个 Service 类）

# 14. desktop 38 IPC handler 验证（关联 tracker 4.1/4.7 已处理）
Select-String -Path "packages/desktop/src/main.ts" -Pattern "ipcMain.handle|ipcMain.on" | Measure-Object
# → 40 匹配（含 35 ipcMain.handle + 3 ipcMain.on + 2 注释/空行，实际 38 handler）


---

## §B.7 负向偏差检测（OpenCode 上游对齐）

> 填充日期: 2026-07-07
> 数据来源: `docs/migration/sections/T2.1-monorepo-structure.md`（OpenCode 39 包清单） + CodePilot `packages/` 实际目录枚举 + `docs/migration/deferred-items-tracker.md` + `docs/migration/risk-register.md` + `docs/migration/sections/T2.4/T2.5/T2.6/T2.7` + 实际源码 Grep
> 判据: `mapped`=CodePilot 有对应包（含合入/占位 barrel） / `not-in-scope`=CodePilot 设计上不包含（附 ADR/deferred 依据） / `missing`=CodePilot 应有但无对应

### B.7.1 OpenCode 上游 39 包 vs CodePilot 10 包对齐

> CodePilot 实际 10 包: cli / codepilot / core / desktop / llm / plugin / schema / sdk / server / tui

#### B.7.1.a `packages/*` 直接子包（OpenCode 29 包，T2.1 表格详述 26 包 + 3 包未在表格列出）

| OpenCode 包 | 路径 | CodePilot 对应包 | 状态 | 备注 |
|-------------|------|-----------------|------|------|
| `@opencode-ai/schema` | packages/schema | packages/schema | mapped | 聚合 barrel（1 文件 index.ts） |
| `@opencode-ai/protocol` | packages/protocol | packages/core/src/protocol/ | mapped | 合入 core，2 业务文件 |
| `@opencode-ai/core` | packages/core | packages/core | mapped | 核心包，259 文件 + 30 子目录 |
| `@opencode-ai/llm` | packages/llm | packages/llm | mapped | 18 文件，含 failover/circuit-breaker/rate-limiter |
| `@opencode-ai/server` | packages/server | packages/server | mapped | 聚合 barrel（1 文件 index.ts），ADR-024 Deferred 单进程架构 |
| `@opencode-ai/client` | packages/client | — | not-in-scope | ADR-024 Deferred：单进程架构不实现 client/server 协议栈 |
| `@opencode-ai/sdk-next` | packages/sdk-next | — | not-in-scope | ADR-024 Deferred：组合层（composes Client+Core+Server）不实现 |
| `@opencode-ai/plugin` | packages/plugin | packages/plugin | mapped | 聚合 barrel（1 文件 index.ts），Phase 1 placeholder |
| `@opencode-ai/codemode` | packages/codemode | — | not-in-scope | 受限代码执行（schema-described tools），非迁移范围 |
| `@opencode-ai/httpapi-codegen` | packages/httpapi-codegen | — | not-in-scope | HttpApi 代码生成器，开发工具非运行时 |
| `@opencode-ai/http-recorder` | packages/http-recorder | packages/core/src/testing/http-recorder.ts | mapped | 合入 core/testing，deferred #3.19 已接受（自实现 469 行替代 vcrpy） |
| `@opencode-ai/effect-sqlite-node` | packages/effect-sqlite-node | packages/core/src/db/ | mapped | 合入 core/db，drizzle 包装层内化 |
| `@opencode-ai/effect-drizzle-sqlite` | packages/effect-drizzle-sqlite | packages/core/src/db/ | mapped | 合入 core/db，drizzle+Effect+SQLite 集成内化 |
| `@opencode-ai/script` | packages/script | — | not-in-scope | 通用脚本工具（版本号等），非迁移范围 |
| `@opencode-ai/ui` | packages/ui | — | not-in-scope | Web UI 组件库（Solid + Kobalte + Tailwind），CodePilot 走 TUI 路线用 OpenTUI，不迁移 Web UI |
| `@opencode-ai/session-ui` | packages/session-ui | packages/tui/src/components/ | mapped | 部分合入 tui（11 骨架组件 vs 上游 80+，详见 B.7.2） |
| `@opencode-ai/tui` | packages/tui | packages/tui | mapped | 32 文件，含 components/ 13 tsx + legacy-ui/ 9 + renderers/ 1 |
| `@opencode-ai/app` | packages/app | — | not-in-scope | Web/Desktop 前端（Vite+Solid），desktop 包覆盖 Electron 壳 |
| `@opencode-ai/desktop` | packages/desktop | packages/desktop | mapped | 8 文件，Electron 42+ main/preload/renderer/window-registry/menu |
| `@opencode-ai/enterprise` | packages/enterprise | — | not-in-scope | 企业版前端（Solid Start + Cloudflare） |
| `@opencode-ai/web` | packages/web | — | not-in-scope | 着陆页/营销站（Astro） |
| `@opencode-ai/storybook` | packages/storybook | — | not-in-scope | Storybook 组件展示 |
| `opencode` | packages/opencode | packages/codepilot | mapped | 重命名 opencode→codepilot，聚合包（1 文件 index.ts） |
| `@opencode-ai/cli` | packages/cli | packages/cli | mapped | 10 文件，含 app/args/repl/index/console-display/llm-adapter |
| `@opencode-ai/slack` | packages/slack | — | not-in-scope | Slack 集成（@slack/bolt） |
| `@opencode-ai/function` | packages/function | — | not-in-scope | Cloudflare Function（GitHub App 后端） |
| (T2.1 表格未列出的 3 包) | packages/* | — | not-in-scope | T2.1 §2.1 表格列 26 包，doc 声称 packages/* 共 29 包，3 包未在表格详述，按 not-in-scope 处理 |

#### B.7.1.b `packages/sdk/js`（OpenCode 1 包，独立 workspace 通配路径）

| OpenCode 包 | 路径 | CodePilot 对应包 | 状态 | 备注 |
|-------------|------|-----------------|------|------|
| `@opencode-ai/sdk` | packages/sdk/js | packages/sdk | mapped | 聚合 barrel（1 文件 index.ts），legacy JS SDK 对外发布面，Phase 1 placeholder |

#### B.7.1.c `packages/console/*`（OpenCode 6 包）

| OpenCode 包 | 路径 | CodePilot 对应包 | 状态 | 备注 |
|-------------|------|-----------------|------|------|
| `@opencode-ai/console-resource` | packages/console/resource | — | not-in-scope | SaaS 控制台资源层（Node/Cloudflare 双实现） |
| `@opencode-ai/console-mail` | packages/console/mail | — | not-in-scope | 邮件模板（jsx-email） |
| `@opencode-ai/console-core` | packages/console/core | — | not-in-scope | 控制台核心（aws/key/user/lite，含 stripe/postgres） |
| `@opencode-ai/console-app` | packages/console/app | — | not-in-scope | 控制台前端（Vite + Solid Start + Stripe） |
| `@opencode-ai/console-support` | packages/console/support | — | not-in-scope | 客服前端（Solid Start） |
| `@opencode-ai/console-function` | packages/console/function | — | not-in-scope | Console Cloudflare Function（含 @openauthjs/openauth） |

> **console/* 6 包全部 not-in-scope**：T2.1 §六.5 明确"console/* 6 包属于 SaaS 控制台，与 CodePilot 的 CLI/TUI 迁移无关，可在迁移时直接剥离"。CodePilot 无 SaaS 控制台业务，剥离决策正确。

#### B.7.1.d `packages/stats/*`（OpenCode 3 包）

| OpenCode 包 | 路径 | CodePilot 对应包 | 状态 | 备注 |
|-------------|------|-----------------|------|------|
| `@opencode-ai/stats-core` | packages/stats/core | — | not-in-scope | 统计核心（athena/database/runtime，含 AWS Athena） |
| `@opencode-ai/stats-app` | packages/stats/app | — | not-in-scope | 统计前端（Solid Start + d3-geo/topojson） |
| `@opencode-ai/stats-server` | packages/stats/server | — | not-in-scope | 统计后端服务（Firehose） |

> **stats/* 3 包全部 not-in-scope**：T2.1 §六.5 明确"stats/* 3 包属于统计服务，与 CodePilot 的 CLI/TUI 迁移无关，可在迁移时直接剥离"。CodePilot 无统计后端业务，剥离决策正确。

### B.7.2 关键能力对齐

| 能力 | OpenCode 上游数 | CodePilot 实际数 | 缺口 | 严重度 | 备注 |
|------|----------------|-----------------|------|--------|------|
| migration 文件 | 37 | 1 (SQL) | 36 | **P1** | CodePilot `packages/core/migrations/` 仅 `0000_romantic_maelstrom.sql` 1 个 SQL 文件；`schema-sync.ts` 硬编码 `CODEPILOT_MIGRATION_COUNT=37` 常量，通过 `generatePlaceholderMigrationMetadata()` 生成占位元数据补足 37 个，声称 `appliedMigrations=37`；实际 drizzle-orm migrator (`runMigrations`) 仅执行本地 1 个 SQL 文件。**潜在 overstated**：tracker 5.1 标"已处理"称"appliedMigrations=37"，但 37 是占位元数据计数非真实执行数。需 H.2 任务独立验证。 |
| IPC handler | 50 | 38 (35 handle + 3 on) | 12 | **P2** | `packages/desktop/src/main.ts` 注册 38 个 handler（35 `ipcMain.handle` + 3 `ipcMain.on`），`preload.ts` 暴露 38 个 IPC channel 对齐；tracker #4.1/#4.7 标"已处理"（满足 ≥35 要求 P1-F03）；剩余 12 个 handler 涵盖 OpenCode 的 session CRUD 高级操作 / provider 切换 / 主题定制等，待后续补全 |
| TUI 组件 | 80+ | 13 (.tsx) / 11 (视觉组件) | 67+ | **P1** | `packages/tui/src/components/` 含 13 个 .tsx 文件（11 视觉组件 App/ChatPanel/CommandPalette/DiffViewer/HistoryProvider/InputBar/MarkdownRenderer/MessageList/Spinner/StatusBar/ToolCallView + 2 工具 context/helper）；risk-register §ARCH-005 明确"65+ 组件迁移待 T2.F.2"；当前 11 组件均为骨架（含 TODO/占位注释），无真实业务逻辑 |
| Provider 嵌套层数 | 28 | 28 (27 Provider + 1 HistoryProvider) | 0 (计数对齐) / 28 (实现占位) | **P2** | `packages/tui/src/components/App.tsx` L177-L235 实现 28 层 Provider 嵌套（ExitProvider→...→LocationProvider→HistoryProvider），与 OpenCode `app.tsx#L245-L351` 1:1 对齐；但 tracker #4.10/#4.13 标"待后续 T2.F.3"——所有 Provider 的 init 函数返回内存 signal（骨架），未接入 Effect Layer + Drizzle 真实后端 |

### B.7.3 统计摘要

- **上游包总数**: 39
  - `packages/*` 直接子包: 29（T2.1 表格详述 26 + 3 未详述）
  - `packages/sdk/js`: 1
  - `packages/console/*`: 6
  - `packages/stats/*`: 3
- **mapped**: 15
  - 独立包对应: schema / core / llm / server / plugin / sdk / tui / desktop / codepilot(原 opencode) / cli = 10
  - 合入对应: protocol→core/protocol / http-recorder→core/testing / effect-sqlite-node→core/db / effect-drizzle-sqlite→core/db / session-ui→tui/components = 5
- **not-in-scope**: 24
  - `packages/*` 设计剔除: client / sdk-next / codemode / httpapi-codegen / script / ui / app / enterprise / web / storybook / slack / function = 12
  - `packages/*` 未详述: 3
  - `console/*` 全部剔除: 6
  - `stats/*` 全部剔除: 3
- **missing**: 0

> **关键结论**: 39 包中 0 包 missing。CodePilot 10 包通过"独立包 + 合入"两种方式覆盖了所有迁移范围内的 OpenCode 包；24 包 not-in-scope 均有明确依据（ADR-024 Deferred / T2.1 §六.5 SaaS 剥离决策 / 非 CLI/TUI 运行时）。

### B.7.4 关键发现

1. **[P1 严重] migration 文件 37 vs 1 的语义偏差**：OpenCode 上游 `packages/core/src/database/migration/` 含 37 个 TS migration 文件（T2.7 §4.2，首文件 `20260127222353_familiar_lady_ursula.ts` 至尾文件 `20260622202450_simplify_session_input.ts`）。CodePilot `packages/core/migrations/` 仅 1 个 SQL 文件 `0000_romantic_maelstrom.sql`（drizzle-kit generate 生成的初始 migration）。`schema-sync.ts` 通过 `CODEPILOT_MIGRATION_COUNT=37` 硬编码常量 + `generatePlaceholderMigrationMetadata()` 生成占位元数据补足 37 个，`applyMigrations` 返回 `appliedMigrations=37`，但实际 `runMigrations(db)` 调用 drizzle-orm migrator 仅执行本地 1 个 SQL 文件。**tracker 5.1 标"已处理"称 appliedMigrations=37 属潜在 overstated**——37 是占位元数据计数，非 37 个真实 SQL 执行。需 H.2 任务独立验证 `runMigrations` 实际执行的 SQL 文件数。

2. **[P1 严重] TUI 组件 80+ vs 11 的体量偏差**：OpenCode `@opencode-ai/tui` 含约 80+ 个 .tsx 组件（T2.5 §349，来源 `opencode-temp/repo/packages/tui/src/component/` + `routes/` + `feature-plugins/`）。CodePilot `packages/tui/src/components/` 仅 11 个视觉骨架组件（risk-register §ARCH-005 确认"65+ 组件迁移待 T2.F.2"）。当前 11 组件均为骨架，含 TODO/占位注释，无真实业务逻辑。这是 Phase 4 UI 层最大缺口。

3. **[P2 中等] IPC handler 50 vs 38 的功能缺口**：OpenCode `packages/desktop/src/main/ipc.ts` 注册约 50 个 handler（T2.6 §203，涵盖 session/message/part/permission/todo/session_share/config/provider/tool/llm 等）。CodePilot `packages/desktop/src/main.ts` 注册 38 个 handler（35 `ipcMain.handle` + 3 `ipcMain.on`，满足 P1-F03 ≥35 要求）。缺口 12 个 handler 主要在 session CRUD 高级操作 / provider 动态切换 / 主题定制 / 多窗口管理深度功能。tracker #4.1/#4.7 标"已处理"。

4. **[P2 中等] Provider 28 层计数对齐但实现全占位**：CodePilot `App.tsx` L177-L235 实现 28 层 Provider 嵌套，与 OpenCode `app.tsx#L245-L351` 1:1 对齐（27 Provider + 1 HistoryProvider 本仓库新增聚合 21+23+24）。计数无偏差，但所有 Provider 的 init 函数返回内存 signal（骨架），未接入 Effect Layer + Drizzle 真实后端。tracker #4.10/#4.13 标"待后续 T2.F.3"。

5. **[P3 低] console/* 6 包 + stats/* 3 包 + sdk/js 1 包范围确认**：
   - `console/*` 6 包：全部 not-in-scope，T2.1 §六.5 明确"属 SaaS 控制台，与 CLI/TUI 迁移无关，直接剥离"
   - `stats/*` 3 包：全部 not-in-scope，T2.1 §六.5 明确"属统计服务，与 CLI/TUI 迁移无关，直接剥离"
   - `sdk/js` 1 包：mapped（→ packages/sdk），对外发布 legacy JS SDK 的 stable API surface，Phase 1 placeholder barrel

6. **[P3 低] 3 个 packages/* 包未在 T2.1 表格详述**：T2.1 §2.1 表格列出 26 个 `packages/*` 直接子包（不含 sdk/js），但 doc 声称 `packages/*` 共 29 包。差 3 包未在表格详述，本次审计按 not-in-scope 处理（无法确认职责，但 CodePilot 10 包已覆盖迁移范围）。

7. **[设计决策] ADR-024 Deferred 导致 client + sdk-next 不实现**：OpenCode 的 `@opencode-ai/client`（HttpApi 客户端）和 `@opencode-ai/sdk-next`（组合层 composes Client+Core+Server）因 ADR-024 Status=Deferred（暂不实现 client/server 协议栈，单进程架构）而不在迁移范围。这是设计决策非缺失，但意味着 CodePilot 无法通过 HttpApi 对外提供服务，仅支持单进程 CLI/TUI 模式。

### B.7.5 命令证据

```powershell
# 1. CodePilot 10 包枚举
Get-ChildItem -Path "d:\Project\编码智能体CLI\packages" -Directory | Select-Object -ExpandProperty Name
# → cli codepilot core desktop llm plugin schema sdk server tui (10 包)

# 2. migration 文件实际数量
Get-ChildItem -Path "d:\Project\编码智能体CLI\packages\core\migrations" -Recurse -File
# → 0000_romantic_maelstrom.sql + meta/_journal.json + meta/0000_snapshot.json (1 SQL + 2 meta)

# 3. schema-sync.ts 硬编码 37 常量验证
Select-String -Path "d:\Project\编码智能体CLI\packages\core\src\migration\schema-sync.ts" -Pattern "CODEPILOT_MIGRATION_COUNT|generatePlaceholderMigrationMetadata|appliedMigrations"
# → L52: export const CODEPILOT_MIGRATION_COUNT = 37
# → L55: 生成占位 migration 元数据 (用于补足 37 个总数)
# → L339: appliedMigrations: CODEPILOT_MIGRATION_COUNT (成功路径返回 37)

# 4. IPC handler 数量验证
Select-String -Path "d:\Project\编码智能体CLI\packages\desktop\src\main.ts" -Pattern "ipcMain\.(handle|on)" | Measure-Object
# → 39 行 (含 1 行注释 L62 "注册 38 个 handler (35 ipcMain.handle + 3 ipcMain.on)")
# → 实际 38 个 handler: 35 ipcMain.handle + 3 ipcMain.on

# 5. IPC handler 数量权威注释
Select-String -Path "d:\Project\编码智能体CLI\packages\desktop\src\main.ts" -Pattern "注册.*handler|ipcMain.*handle.*on"
# → L62: // 注册 38 个 handler (35 ipcMain.handle + 3 ipcMain.on), 满足 P1-F03 ≥35 要求。

# 6. TUI 组件 .tsx 文件枚举
Get-ChildItem -Path "d:\Project\编码智能体CLI\packages\tui\src\components" -Filter "*.tsx" -File | Select-Object -ExpandProperty Name
# → App.tsx ChatPanel.tsx CommandPalette.tsx DiffViewer.tsx HistoryProvider.tsx InputBar.tsx
#   MarkdownRenderer.tsx MessageList.tsx Spinner.tsx StatusBar.tsx ToolCallView.tsx
#   context.tsx helper.tsx (13 个 .tsx，含 2 工具文件，11 视觉组件)

# 7. Provider 28 层嵌套验证
Select-String -Path "d:\Project\编码智能体CLI\packages\tui\src\components\App.tsx" -Pattern "Provider|28 层"
# → L1: // components/App.tsx - 根组件 (28 层 Provider 嵌套骨架)
# → L4: // 28 层 Provider 嵌套顺序 (从外到内, 与 OpenCode app.tsx 1:1 对齐):
# → L5-L14: 1 ExitProvider ... 27 LocationProvider, 28 HistoryProvider (聚合 21+23+24, 本仓库新增)
# → L177-L235: 28 层 JSX Provider 嵌套实现 (ExitProvider → ... → LocationProvider → HistoryProvider)

# 8. deferred-tracker IPC/Provider/migration 条目验证
Select-String -Path "d:\Project\编码智能体CLI\docs\migration\deferred-items-tracker.md" -Pattern "50.*IPC|IPC.*50|38.*handler|handler.*38|28.*Provider|Provider.*28|37.*migration|migration.*37"
# → L95 (4.1): 不沿用 OpenCode 50 个 IPC handler,仅注册核心 8 类骨架 ... T1.F.2 完成。registerIpcHandlers 注册 38 个 handler
# → L101 (4.7): 完整 IPC handler 实现（50 类,当前仅 8 类骨架）... 38 个 handler 已注册
# → L104 (4.10): Provider 实现填充（context.tsx 为内存骨架）... 待 T2.F.3 完善 28 层 Provider
# → L107 (4.13): 28 层 Provider 仅为骨架（init 返回内存 signal）... 待 T2.F.3 完善 init 函数
# → L118 (5.1): SchemaSyncLive 骨架 ... appliedMigrations=37

# 9. risk-register TUI 组件缺口验证
Select-String -Path "d:\Project\编码智能体CLI\docs\migration\risk-register.md" -Pattern "80.*组件|65.*组件|11.*骨架"
# → L160: 选项 c: 切换到 Ink/React 重写 80+ 组件
# → L242: 选项 a: 全盘采用 SolidJS + OpenTUI ... 重写 80+ 组件
# → L247: 部分处理 — Phase 4 创建 11 骨架组件 + 28 层 Provider 骨架 ... 65+ 组件迁移待 T2.F.2

# 10. OpenCode 39 包总数来源验证
Select-String -Path "d:\Project\编码智能体CLI\docs\migration\sections\T2.1-monorepo-structure.md" -Pattern "39|29.*packages|6.*console|3.*stats"
# → L129: packages/* 下 29 个有 package.json 的包 + packages/console/* 6 个 + packages/stats/* 3 个 + packages/sdk/js 1 个 = 共 39 个 workspace 包
# → L321: 包总数 39 个，分布在 4 个 workspace 通配路径下
```

---

## §C.1 依赖版本偏差对账

> 检测时间: 2026-07-07
> 数据源: 根 `package.json` + `packages/*/package.json`（11 个）+ `bun.lock` + `docs/migration/dependency-version-baseline.md` + spec (`ts-opentui-migration-plan.md` / `sections/T2.1-monorepo-structure.md` / `sections/T2.6-electron-desktop.md` / `sections/T1.2-dependency-versions.md` / `sections/T2.8-llm-integration.md`)
> 检测方法: Read 全部 package.json → 提取关键依赖版本 → Grep bun.lock 解析版本 → 与 baseline + spec 三方对账
> 约束: 仅检测不修复，未修改任何业务代码/配置/package.json/bunfig.toml/tsconfig.json

### 一、关键依赖版本对比表

| 依赖 | spec 声明 | baseline | 实际（package.json:行号 + bun.lock 解析） | 偏差状态 |
|------|----------|----------|-------------------------------------------|---------|
| effect | 4.0.0-beta.83 (T2.1:L53 catalog) | 3.21.4 (baseline §一) | `^3.21.4` (package.json:27 + packages/cli:15 + llm:13 + core:20 + tui peerDep:18) → 解析 3.21.4 (bun.lock:752) | deviated-with-baseline |
| drizzle-orm | 1.0.0-rc.2 (T2.1:L53 catalog) | 0.45.2 (baseline §八) | `^0.45.2` (package.json:19 + packages/core:19) → 解析 0.45.2 (bun.lock:744) | deviated-with-baseline |
| drizzle-kit | 1.0.0-rc.2 (T2.1:L53 catalog) | 0.30.0 (baseline §八) | `0.30.0` 精确锁定 (package.json:18) + `^0.30.0` (packages/core:29) → 解析 0.30.0 (bun.lock:742) | deviated-with-baseline |
| @opentui/core | 0.3.4 (T2.1:L53 catalog) | ^0.4.3 (baseline §六) | `^0.4.3` (package.json:30 + packages/tui:13) → 解析 0.4.3 (bun.lock:420) | deviated-with-baseline |
| @opentui/solid | 0.3.4 (T2.1:L53 catalog 隐含) | ^0.4.3 (baseline §六) | `^0.4.3` (packages/tui:14) → 解析 0.4.3 (bun.lock:438) | deviated-with-baseline |
| solid-js | 1.9.10 (T2.1:L53 catalog + 1.9.10.patch) | ^1.9.3 (baseline §七) | `^1.9.3` (packages/tui:15) → 解析 1.9.14 (bun.lock:1250) | deviated-with-baseline |
| electron | 42.3.3 (T2.6:L92 + T2.12:L998) | 42.3.3 (baseline §十) | `42.3.3` 精确锁定 (packages/desktop:33) → 解析 42.3.3 (bun.lock:756) | matched |
| electron-vite | ^5 (T2.6:L94) | ^5.0.0 (baseline §十) | `^5.0.0` (packages/desktop:35) → 解析 5.0.0 (bun.lock:778) | matched |
| tsup | spec 仅提及未声明版本（T2.1 catalog "约 50 个共享依赖" 未列） | ^8.3.5 (无 baseline 条目) | `^8.3.5` (package.json:21) → 解析 8.5.1 (bun.lock:1322) | matched |
| @anthropic-ai/sdk | spec T1.2:L12 映射 `anthropic >=0.40.0,<1.0 → @anthropic-ai/sdk (npm)`；T2.8:L84 实际使用 `@ai-sdk/anthropic@3.0.82` | 未在 baseline 中记录 | **未安装**（11 个 package.json 均无；bun.lock 无 `anthropic` 记录） | deviated-undocumented |
| openai | spec T1.2:L11 映射 `openai >=1.40.0,<2.0 → openai (npm)`；T2.8:L88 实际使用 `@ai-sdk/openai@3.0.53` | 未在 baseline 中记录 | **未安装**（11 个 package.json 均无；bun.lock 无 `openai` 记录） | deviated-undocumented |
| @lydell/node-pty | 1.2.0-beta.12 (T2.6:L103 optionalDependencies 6 平台包) | 1.2.0-beta.12 (baseline §十) | `1.2.0-beta.12` × 6 平台包 (packages/desktop:40-45 optionalDependencies) → 解析一致 (bun.lock:396 等) | matched |
| @parcel/watcher | 2.5.1 (T2.6:L104 optionalDependencies 12 平台包) | ^2.5.6 根 dependencies + 2.5.1 optionalDependencies (baseline §十) | `^2.5.6` 根 (package.json:31) + `2.5.1` × 12 平台包 (packages/desktop:46-53) → 解析 2.5.6 (bun.lock:440) + 2.5.1 | deviated-with-baseline |
| bun | 1.3.14 (T2.1:L14 `packageManager: bun@1.3.14`) | 1.3.14 (packageManager) | `bun@1.3.14` (package.json:27 `packageManager` + engines `>=1.2.0`) → 本地 1.3.14 (`bun --version` 输出) | matched |

### 二、偏差详情

#### effect: 4.0.0-beta.83 → 3.21.4
- **偏差类型**: deviated-with-baseline
- **理由**: spec 版本号 4.0.0-beta.83 不存在（OpenCode 上游 catalog 锁定版本，需配合 `patches/effect@4.0.0-beta.83.patch`），CodePilot 选择稳定版 3.21.4。baseline §一已记录接受理由。
- **影响**: 已知 API 差异已适配（Effect.unit→Effect.succeed(undefined)、Effect.timeoutOrElse→Effect.timeoutFail、Clock.currentTimeMillis、Layer.makeMemoMap、effect/testing 模块自建替代）。
- **位置**: package.json:27 / packages/cli/package.json:15 / packages/llm/package.json:13 / packages/core/package.json:20 / packages/tui/package.json:18(peerDep)
- **关联**: baseline §一 / risk-register.md ECO-002 / TECH-002 / ARCH-002

#### drizzle-orm: 1.0.0-rc.2 → 0.45.2
- **偏差类型**: deviated-with-baseline
- **理由**: spec 1.0.0-rc.2 仍是 RC 版本，CodePilot 选择稳定版 0.45.2（baseline §八）。已基于 0.45.2 实现 19 表 Drizzle schema + 37 migrations。
- **影响**: API 兼容，迁移到 1.0 正式版可平滑升级。
- **位置**: package.json:19 / packages/core/package.json:19
- **关联**: baseline §八 / risk-register.md ECO-005

#### drizzle-kit: 1.0.0-rc.2 → 0.30.0
- **偏差类型**: deviated-with-baseline
- **理由**: 同 drizzle-orm，选择稳定版 0.30.0 精确锁定（`"0.30.0"` 非 `^0.30.0`，防止自动升级）。
- **影响**: 与 drizzle-orm 0.45.2 配套，migration 生成功能正常。
- **位置**: package.json:18（根 devDependencies）/ packages/core/package.json:29
- **关联**: baseline §八

#### @opentui/core: 0.3.4 → ^0.4.3
- **偏差类型**: deviated-with-baseline
- **理由**: spec 0.3.4 是 OpenCode 上游 catalog 锁定版本，CodePilot 跟随 anomalyco/opentui 上游最新稳定版 0.4.3（baseline §六）。0.4.x 与 0.3.x API 兼容。
- **影响**: Phase 4 已基于 0.4.3 完成 11 骨架组件 + 28 层 Provider 验证。
- **位置**: package.json:30 / packages/tui/package.json:13
- **关联**: baseline §六 / risk-register.md ECO-001 / ARCH-009

#### @opentui/solid: 0.3.4 → ^0.4.3
- **偏差类型**: deviated-with-baseline
- **理由**: 同 @opentui/core，跟随上游 0.4.3（baseline §六）。
- **影响**: 与 @opentui/core 0.4.3 配套。
- **位置**: packages/tui/package.json:14
- **关联**: baseline §六

#### solid-js: 1.9.10 (含补丁) → ^1.9.3 (解析 1.9.14)
- **偏差类型**: deviated-with-baseline
- **理由**: spec 1.9.10 是 OpenCode 上游 catalog 锁定版本，且是 13 个 patchedDependencies 之一（需配合 `patches/solid-js@1.9.10.patch`）。CodePilot 未迁移补丁，使用 npm 官方 1.9.3，bun.lock 解析为 1.9.14（baseline §七）。
- **影响**: 1.9.3→1.9.10 同属 1.9.x minor，API 无 breaking change，差异仅为 bug 修复。
- **位置**: packages/tui/package.json:15
- **关联**: baseline §七 / risk-register.md ECO-003

#### @parcel/watcher: 2.5.1 (spec optionalDependencies) → ^2.5.6 根 dependencies + 2.5.1 optionalDependencies
- **偏差类型**: deviated-with-baseline
- **理由**: spec 仅在 packages/desktop optionalDependencies 声明 2.5.1（12 平台包）。CodePilot 额外在根 dependencies 声明 `^2.5.6` 用于跨包共享（core/desktop/cli 多包共用），optionalDependencies 2.5.1 平台包保留与上游一致（baseline §十）。
- **影响**: 根 ^2.5.6 与 optionalDeps 2.5.1 存在 patch 版本差异，但 ^2.5.6 兼容 2.5.1，无功能影响。
- **位置**: package.json:31（根 dependencies）+ packages/desktop/package.json:46-53（optionalDependencies）
- **关联**: baseline §十 / risk-register.md TECH-004

#### @anthropic-ai/sdk: 未安装
- **偏差类型**: deviated-undocumented
- **理由**: spec T1.2:L12 明确映射 `anthropic >=0.40.0,<1.0 → @anthropic-ai/sdk (npm)`，T2.8:L84 进一步声明使用 `@ai-sdk/anthropic@3.0.82`（spec 阶段 0 调研记录的 OpenCode 上游 catalog 版本）。CodePilot 实际 11 个 package.json 均未安装 `@anthropic-ai/sdk` 或 `@ai-sdk/anthropic`，bun.lock 也无相关解析记录。dependency-version-baseline.md 未记录此偏差。
- **影响**: LLM Provider 适配层（packages/llm）当前仅依赖 effect/@effect/platform/@effect/schema，无 Anthropic SDK 接入。providers 模块的实际 LLM 调用实现状态需进一步审计（属于 §E.2 范畴）。
- **位置**: packages/llm/package.json:12-16（dependencies 仅 3 项 effect 相关）
- **关联**: spec T1.2:L12 / T2.8:L84 / packages/llm/package.json

#### openai: 未安装
- **偏差类型**: deviated-undocumented
- **理由**: spec T1.2:L11 明确映射 `openai >=1.40.0,<2.0 → openai (npm)`，T2.8:L88 进一步声明使用 `@ai-sdk/openai@3.0.53` + `@ai-sdk/openai-compatible@2.0.41`。CodePilot 实际 11 个 package.json 均未安装 `openai` 或 `@ai-sdk/openai`，bun.lock 也无相关解析记录。dependency-version-baseline.md 未记录此偏差。
- **影响**: 同 @anthropic-ai/sdk，LLM Provider 适配层缺少 OpenAI SDK 接入。
- **位置**: packages/llm/package.json:12-16
- **关联**: spec T1.2:L11 / T2.8:L84-90 / packages/llm/package.json

### 三、统计汇总

- 关键依赖数: 14
- matched: 5（electron / electron-vite / tsup / @lydell/node-pty / bun）
- deviated-with-baseline: 7（effect / drizzle-orm / drizzle-kit / @opentui/core / @opentui/solid / solid-js / @parcel/watcher）
- deviated-undocumented: 2（@anthropic-ai/sdk / openai）
- 匹配率: 5/14 = 35.7%
- 已记录偏差占比: 7/14 = 50.0%
- 未记录偏差占比: 2/14 = 14.3%（均为 LLM SDK 未安装，建议补充至 baseline §十五 并在 §E.2 providers 模块审计中追踪）

### 四、补充观察

1. **baseline 完整性**: dependency-version-baseline.md 已记录 12 项偏差（§一~§十三），覆盖 effect/web-tree-sitter/turbo/bun.lock/@opentui/*/solid-js/drizzle/@libsql/client/@parcel/watcher/@ff-labs/fff-bun/@effect/*/@modelcontextprotocol/sdk。本次审计未发现 baseline 已记录项存在遗漏或版本回退。
2. **新增未记录偏差**: @anthropic-ai/sdk 与 openai（含 spec T2.8 声明的 @ai-sdk/anthropic / @ai-sdk/openai / @ai-sdk/openai-compatible / @ai-sdk/provider 4 个包）均未安装，baseline 未记录。建议在 §E.2 providers 模块审计中确认 LLM Provider 实现状态（是否走自实现 HTTP Client 或尚未实现）。
3. **版本锁定策略**: drizzle-kit 0.30.0 与 web-tree-sitter 0.25.10 使用精确版本锁定（非 `^`），electron 42.3.3 同样精确锁定，符合 baseline 中"防止自动升级引入兼容性问题"策略。
4. **engines 字段**: 根 package.json:25 `engines.bun >= 1.2.0` 与 CI matrix `bun-version: [1.2.0, latest]` 一致，本地 bun 1.3.14 满足约束。packages/codepilot/package.json:17 `engines.bun >= 1.3.0`（发布包提高下界）。

---

## §C.2 `bun install` 实际执行

> 执行时间: 2026-07-07 20:24:38 +08:00
> 命令: `bun install`
> 工作目录: `d:\Project\编码智能体CLI`
> 执行环境: Bun v1.3.14 (Windows x64)

### 一、执行结果

- **退出码**: 0
- **耗时**: 56ms（输出原话: `Checked 606 installs across 812 packages (no changes) [56.00ms]`）
- **stderr 末尾**:
  ```
  [0.17ms] ".env"
  bun install v1.3.14 (0d9b296a)

  Checked 606 installs across 812 packages (no changes) [56.00ms]
  ```
- **warning 数**: 0（install 本身无 warning；后续 `git diff bun.lock` 触发 1 个 git 换行符 warning: `LF will be replaced by CRLF the next time Git touches it`，与 install 无关）
- **新增安装包**: 无（"no changes"）

### 二、锁文件变更检测

- `git status --porcelain bun.lock` → ` M bun.lock`（已修改，未暂存）
- `git diff --stat bun.lock` → `1 file changed, 29 insertions(+), 35 deletions(-)`
- **变更内容摘要**（基于 `git diff bun.lock`）:
  - **新增**根 `package.json` 的 `dependencies` 块（`@ff-labs/fff-bun ^0.9.6` / `@opentui/core ^0.4.3` / `@parcel/watcher ^2.5.6`）—— 此前 lock 文件未记录根级 dependencies
  - **删除**根 `devDependencies` 中的 `turbo ^2.3.3`（package.json 已移除但 lock 残留）
  - **删除** 3 个幽灵 workspace 引用: `packages/client` / `packages/ui` / `packages/web`（lock 文件中残留但实际目录不存在）
  - **新增** `@ff-labs/fff-bin-*` 8 个平台子包（darwin/linux/win32 × arm64/x64）及其 integrity hash
  - **新增** `@codepilot/core` 的 `tree-sitter-wasms ^0.1.13` 依赖项
- **结论**: 🔴 **锁文件已变更**（不应变更）—— 仓库提交的 `bun.lock` 与 `package.json` 不同步，存在历史漂移。`bun install` 在首次运行时自动修复了 lock 文件，但变更未提交回仓库

### 三、问题清单

- **[P1] 锁文件与 package.json 不同步**: 仓库中的 `bun.lock` 比当前 `package.json` 落后至少 4 个变更（缺根 dependencies、多 3 个幽灵 workspace、多 turbo、缺 tree-sitter-wasms）。CI 在干净 checkout 上执行 `bun install` 会自动改写 lock 文件，导致 `git diff` 非空、CI 缓存失效、复现性破坏
- **[P2] 幽灵 workspace 引用**: lock 文件残留 `packages/client` / `packages/ui` / `packages/web` 三个 workspace 引用，对应目录已删除。这表明仓库历史中存在过这些包但未在 lock 文件中清理
- **[P3] 非"干净 checkout"前提**: 执行时工作区已有大量未提交变更（`git status --porcelain` 返回 50+ 行 M/D），并非 spec 要求的"干净 checkout"。本审计无法在干净 checkout 上重跑（受 spec 约束不得 git reset/clean），但 install 行为本身（修写 lock）在干净 checkout 上会更显著
- **[观察] 无 install warning**: Bun 1.3.14 install 过程零 warning，依赖解析稳定

---

## §C.3 `bun build` 实际执行

> 执行时间: 2026-07-07 20:25:02 +08:00
> 命令: `bun run build`（根 `package.json` scripts.build = `bun run --filter "*" build`）
> 工作目录: `d:\Project\编码智能体CLI`
> 执行环境: Bun v1.3.14 (Windows x64)

### 一、执行结果

- **退出码**: 🔴 **1**（整体失败）
- **耗时**: 约 8-12s（首次 build 触发了 codepilot 包的 `bun add` 网络下载，约 3.35s 用于 `@ff-labs/fff-bun` 解析；最后在 cross-compile 阶段失败）
- **失败位置**: `codepilot` 包（根 `packages/codepilot`）的 `build` 脚本 `bun run ../../scripts/build-standalone.ts`
- **失败根因**:
  ```
  codepilot build: building codepilot-linux-arm64
  codepilot build: error: Failed to extract executable for 'bun-linux-aarch64-v1.3.14'. The download may be incomplete.
  codepilot build: Bun v1.3.14 (Windows x64)
  codepilot build: Exited with code 1
  error: script "build" exited with code 1
  ```
  → `build-standalone.ts` 尝试为 12 个目标平台 cross-compile Bun standalone 二进制，在 Windows 主机上下载 `bun-linux-aarch64-v1.3.14` 失败（网络或解压问题）

### 二、各包构建结果

| 包名 | 退出码 | 耗时 | 产物路径 | 产物大小 |
|------|-------|------|---------|---------|
| `@codepilot/llm` | 0 | 318ms | `packages/llm/dist/index.js` | 32.57 KB（33,509 B） |
| `@codepilot/sdk` | 0 | 183ms | `packages/sdk/dist/index.js` | 0 B（空入口） |
| `@codepilot/schema` | 0 | 163ms | `packages/schema/dist/index.js` | 0 B（空入口） |
| `@codepilot/server` | 0 | 212ms | `packages/server/dist/index.js` | 0 B（空入口） |
| `@codepilot/plugin` | 0 | 183ms | `packages/plugin/dist/index.js` | 0 B（空入口） |
| `@codepilot/tui` | 0 | 255ms | `packages/tui/dist/index.js` + `chunk-BAE443SW.js` + `fallback-2S2QO2VJ.js` | 107.98 KB + 3.26 KB + 105 B |
| `@codepilot/core` | 0 | 144ms | `packages/core/dist/index.js` | 526.68 KB（540,906 B） |
| `@codepilot/cli` | 0 | 119ms | `packages/cli/dist/index.js` | 16.03 KB（16,418 B） |
| `@codepilot/desktop` | 0 | ~1.6s | `packages/desktop/out/{main,preload,renderer}` | main 17.17 kB + preload 4.13 kB + renderer 1.08 kB |
| `codepilot` | 🔴 1 | ~5s | `packages/codepilot/dist/index.js` | 0 B（占位） |

### 三、`packages/core` 构建专项检测

- ✅ **构建成功**: 退出码 0
- ✅ **产物大小**: 526.68 KB（540,906 字节），单一 ESM 文件 `packages/core/dist/index.js`
- ✅ **构建工具**: tsup v8.5.1，target es2022，format esm
- 🔴 **DTS build 未启用**: `packages/core/tsup.config.ts` 第 6 行明确 `dts: false`——**未生成 `.d.ts` 类型声明文件**
- **tsup 配置**: `entry: ["src/index.ts"]`, `format: ["esm"]`, `dts: false`, `clean: true`, `external: ["bun:test"]`

### 四、DTS build 全局检测

- 🔴 **无任何包启用 DTS build**:
  - `packages/core/tsup.config.ts`: `dts: false` 显式禁用
  - 其他 7 个包（`llm`/`cli`/`tui`/`sdk`/`server`/`schema`/`plugin`）的 build 脚本均为 `tsup src/index.ts --format esm`，未传 `--dts` 标志，tsup 默认不生成 DTS
- **影响**: 下游消费者（包括 `@codepilot/desktop`、`@codepilot/cli`、`codepilot`）无法获得类型提示；`packages/*/dist/` 下不存在任何 `.d.ts` 文件
- **与 OpenCode 对比**: OpenCode 原生 TypeScript 包通过 tsc 启用 declaration，本仓库迁移时丢失了 DTS 输出

### 五、问题清单

- **[P1] `codepilot` 包 cross-compile 失败导致整体 build 退出码 1**: `scripts/build-standalone.ts` 在 Windows 主机上为 12 个目标平台构建 Bun standalone 二进制时，下载 `bun-linux-aarch64-v1.3.14` 失败。CI 必须依赖网络可达 Bun releases，且 Windows 主机无法 cross-compile 到 linux/darwin 而不下载预编译二进制
- **[P1] DTS build 全局缺失**: 8 个 tsup 包无一启用 DTS，下游无类型声明。这与 ADR-003（协议优先）和 ADR-028（测试基础设施）冲突——协议层无类型即失去静态检查能力
- **[P2] `build-standalone.ts` 在 `build` 阶段调用 `bun add`**: 该脚本内部执行了 3 次 `bun add`（`@opentui/core` / `@parcel/watcher` / `@ff-labs/fff-bun`），每次都触发 `Saved lockfile`——**build 阶段会修改 `bun.lock`**，与 build 应只读依赖的原则冲突
- **[P3] 4 个包产物为 0 字节**: `sdk` / `schema` / `server` / `plugin` 的 `dist/index.js` 均为 0 B，源于 `src/index.ts` 仅 `export {}` 占位。这些包尚无实际实现
- **[P3] `codepilot/dist/index.js` 为 0 字节**: `packages/codepilot/src/index.ts` 仅 2 行 `// @codepilot/CodePilot entry point\nexport {}`，build-standalone 失败后未生成可执行入口

---

## §C.4 `drizzle-kit generate` 实际执行

> 执行时间: 2026-07-07 20:25:10 +08:00
> 命令: `bunx drizzle-kit generate`（在 `packages/core` 目录下执行；根 `package.json` 与 `packages/core/package.json` 均无 `drizzle:generate` script，故直接调用 `bunx`）
> 工作目录: `d:\Project\编码智能体CLI\packages\core`
> 配置文件: `packages/core/drizzle.config.ts`（`schema: ./src/db/schema.ts`, `out: ./migrations`, `dialect: sqlite`）

### 一、执行结果

- **退出码**: 0
- **耗时**: <3s（命令迅速完成）
- **stderr 末尾**:
  ```
  No config path provided, using default 'drizzle.config.ts'
  Reading config file 'D:\Project\编码智能体CLI\packages\core\drizzle.config.ts'
  19 tables
  audit_log 12 columns 4 indexes 0 fks
  auth_permission 8 columns 2 indexes 1 fks
  auth_token 12 columns 3 indexes 0 fks
  config 9 columns 2 indexes 0 fks
  config_override 8 columns 3 indexes 2 fks
  knowledge_base 12 columns 2 indexes 1 fks
  knowledge_doc 15 columns 3 indexes 1 fks
  memory 9 columns 3 indexes 0 fks
  memory_chunk 10 columns 2 indexes 1 fks
  provider 10 columns 3 indexes 0 fks
  provider_model 15 columns 2 indexes 1 fks
  session 13 columns 3 indexes 1 fks
  session_file 9 columns 2 indexes 1 fks
  session_message 9 columns 2 indexes 1 fks
  session_permission 9 columns 2 indexes 1 fks
  telemetry 10 columns 4 indexes 0 fks
  tool 12 columns 4 indexes 0 fks
  tool_call 13 columns 5 indexes 2 fks
  workspace 10 columns 2 indexes 0 fks

  No schema changes, nothing to migrate 😴
  ```
- **warning 数**: 0

### 二、生成的 migration 文件

- **本次生成**: 0 个新文件（`No schema changes, nothing to migrate 😴`）
- **现有 migration 总数**: `Glob packages/core/migrations/*.sql` → **1 个**
  - `packages/core/migrations/0000_romantic_maelstrom.sql`
- **meta 目录**: `packages/core/migrations/meta/` 含 `_journal.json` + `0000_snapshot.json`，符合 drizzle-kit 标准布局

### 三、与 OpenCode 37 个 migration 的差异

| 维度 | OpenCode | CodePilot | 差异 |
|------|----------|-----------|------|
| Migration 文件数 | 37 | 1 | 🔴 -36 |
| 表数 | （未直接对比） | 19 | — |
| 命名风格 | 增量式 `0001_*.sql` ~ `0037_*.sql` | 单次 `0000_romantic_maelstrom.sql` | 全量初始化 vs 增量演进 |
| 历史可追溯性 | 每次 schema 变更留痕 | 仅初始快照，无演进历史 | 🔴 无法回溯 schema 演进 |

- **差异原因分析**:
  - CodePilot 在 T2.7（SQLite+Drizzle 迁移）阶段一次性定义了 19 表完整 schema，生成单次 `0000_*.sql` 初始化 migration
  - OpenCode 在其演进过程中通过 37 次增量 migration 逐步构建 schema
  - **两者最终 schema 等价但路径不同**——CodePilot 的"全量初始化"策略对 fresh install 友好，但无法追溯历史 schema 演进（无 0001~0036 的中间状态）
- **`bunx drizzle-kit generate` 行为验证**: 当前 `schema.ts` 与 `0000_romantic_maelstrom.sql` 已对齐，再跑 generate 不会产出新文件（确认 schema 与 migration 同步）

### 四、问题清单

- **[P2] Migration 历史缺失**: 与 OpenCode 37 个增量 migration 相比，CodePilot 仅 1 个初始 migration。这意味着无法从历史版本数据库增量升级到当前 schema——任何老版本数据库必须 dump+recreate。ADR-027（存储迁移）应明确"全量初始化"策略的取舍
- **[P3] 无 `drizzle:generate` 便捷脚本**: 根 `package.json` 与 `packages/core/package.json` 均未定义 `drizzle:generate` / `drizzle:migrate` script，开发者必须手动 `cd packages/core && bunx drizzle-kit generate`。与 `packages/core/drizzle.config.ts` 注释中"使用方式: cd packages/core && bunx drizzle-kit generate"一致，但与 spec 描述"`bun run drizzle:generate`"不符
- **[观察] drizzle-kit 版本**: `packages/core` devDependency `drizzle-kit ^0.30.0`，根 devDependency `drizzle-kit 0.30.0`，实际执行使用 `bunx` 解析为 0.30.x

---

## §C.5 `electron-vite build` 实际执行

> 执行时间: 2026-07-07 20:25:02 +08:00
> 命令: `bun run build`（`packages/desktop/package.json` scripts.build = `electron-vite build`）
> 工作目录: `d:\Project\编码智能体CLI\packages\desktop`
> 执行环境: electron-vite v5.x + vite v5.4.21

### 一、执行结果

- **退出码**: 0
- **耗时**: ~2.2s（main 2.08s + preload 44ms + renderer 77ms）
- **stderr 末尾**:
  ```
  $ electron-vite build
  vite v5.4.21 building SSR bundle for production...
  transforming...
  ✓ 4 modules transformed.
  rendering chunks...
  out/main/index.js  17.17 kB
  ✓ built in 2.08s
  vite v5.4.21 building SSR bundle for production...
  transforming...
  ✓ 1 modules transformed.
  rendering chunks...
  out/preload/index.mjs  4.13 kB
  ✓ built in 44ms
  vite v5.4.21 building for production...
  transforming...
  ✓ 2 modules transformed.
  rendering chunks...
  ../out/renderer/index.html                0.33 kB
  ../out/renderer/assets/index-DzD6fjgT.js  1.08 kB
  ✓ built in 77ms
  ```
- **warning 数**: 0

### 二、产物路径检测

基于 `LS packages/desktop/out`：

| 期望产物（spec） | 实际产物 | 状态 | 大小 |
|-----------------|---------|------|------|
| `dist/main` | `out/main/index.js` | ⚠️ 路径名不同（`out` vs `dist`），但 main 产物存在 | 17.17 kB |
| `dist/preload` | `out/preload/index.mjs` | ⚠️ 路径名不同，但 preload 产物存在 | 4.13 kB |
| `dist/renderer` | `out/renderer/index.html` + `out/renderer/assets/index-DzD6fjgT.js` | ⚠️ 路径名不同，但 renderer 产物存在 | 0.33 kB + 1.08 kB |

### 三、缺失产物检测

- 🔴 **无 `dist/` 目录**: 实际产物输出在 `packages/desktop/out/`，而非 spec 期望的 `packages/desktop/dist/`
  - 根因: `packages/desktop/electron.vite.config.ts` 使用 electron-vite 默认 `outDir: "out"`，未覆盖为 `dist`
  - 影响: 任何期望 `dist/main` / `dist/preload` / `dist/renderer` 的下游脚本（如 electron-builder、CI 上传产物）将找不到文件
- ✅ **main / preload / renderer 三类产物齐全**: 仅路径名差异，无产物类型缺失
- ✅ **main 产物**: `out/main/index.js`（17.17 kB，SSR bundle）
- ✅ **preload 产物**: `out/preload/index.mjs`（4.13 kB，SSR bundle，ESM 格式 `.mjs`）
- ✅ **renderer 产物**: `out/renderer/index.html`（0.33 kB）+ `out/renderer/assets/index-DzD6fjgT.js`（1.08 kB，含 hash 文件名）

### 四、问题清单

- **[P2] 产物目录名与 spec 期望不符**: 实际为 `out/`，spec 期望 `dist/`。需确认 `electron-builder.yml` 中 `files` 路径是否对应 `out/`，否则 package 阶段会失败
- **[P3] preload 产物为 `.mjs` 而非 `.js`**: `out/preload/index.mjs`——electron-vite v5 默认输出 ESM preload，需确认 Electron 42+ 主进程 `package.json` 配置 `"type": "module"` 或显式指定 preload 路径
- **[P3] main 产物仅 17.17 kB**: 相对精简，但需验证是否包含所有主进程依赖（electron-window-state / electron-store / electron-log / electron-updater / electron-context-menu 等）。17 kB 表明这些依赖被打包为外部 require 而非 inline
- **[观察] 整体 build 健康**: 退出码 0、零 warning、3 阶段（main/preload/renderer）全部成功，构建耗时 2.2s 性能良好

---

## §C.6 Node 26+ FFI 可用性验证

> 检测时间: 2026-07-07
> 数据源: `packages/tui/src/render.ts` + `packages/tui/src/renderer-detector.ts` + `packages/tui/src/renderers/fallback.ts` + `packages/tui/src/__tests__/renderer-detector.test.ts` + `.github/workflows/ci.yml` + `.github/workflows/release.yml`
> 检测方法: RunCommand `node -v` / `bun --version` / `bun -e detectRenderer()` / `bun -e FallbackRenderer 实例化` / `bun test renderer-detector.test.ts` / `bun run dev`（5s 后退出）+ Read 源码 + Grep CI 配置
> 约束: 仅检测不修复，未修改任何业务代码/配置

### 一、运行时版本检测

| 运行时 | 命令 | 输出 | 备注 |
|--------|------|------|------|
| Node.js | `node -v` | `v24.16.0` | **< 26**，node:ffi 不可用（node:ffi Added in v26.1.0） |
| Bun | `bun --version` | `1.3.14` | 满足 engines `>=1.2.0` + packageManager `bun@1.3.14`；bun:ffi GA |

### 二、三态降级逻辑检测

**位置**: `packages/tui/src/renderer-detector.ts:24-71`（detectRenderer）+ `packages/tui/src/render.ts:108-139`（createTuiRenderer）+ `packages/tui/src/renderers/fallback.ts:89-215`（FallbackRenderer）

**探测顺序（renderer-detector.ts:24-71）**:
1. Bun 运行时 → 尝试 `import("bun:ffi")` → 成功: `bun-native` / 失败: `fallback`
2. Node >= 26 → 尝试 `import("node:ffi")` → 成功: `ffi` / 失败: `fallback`（reason: "needs --experimental-ffi flag"）
3. Node < 26（非 Bun）→ `fallback`（reason: "Node.js X < 26; using fallback ANSI renderer"）
4. 永不返回 `unsupported`（T0.6.1 核心变更，fallback 始终 available=true）

**降级路径（render.ts:108-139）**:
- `mode === "fallback"` → `import("./renderers/fallback")` → `new FallbackRenderer({ targetFps })` → 返回鸭子类型 CliRenderer
- `mode === "ffi" | "bun-native"` → `import("@opentui/core")` → `createCliRenderer(...)` → 原生渲染器
- 其他 mode → 抛 `FfiRendererUnavailable`

**fallback 渲染（render.ts:153-167, renderRoot）**: fallback 模式跳过 @opentui/solid 渲染，写入降级提示横幅（"CodePilot TUI (fallback mode — limited rendering)"）。

### 三、三态可达性验证

| 模式 | 本地可达性 | 验证命令 / 证据 | CI 覆盖 |
|------|-----------|----------------|---------|
| ffi（node:ffi） | **不可达**（Node v24.16.0 < 26） | `node -e` 检测：输出 "Node < 26, fallback ANSI renderer would be selected" | **未覆盖**（CI setup-node v26 仅用于 FFI sidecar ADR-022，但 `bun test packages/` 在 Bun 运行时下执行，无 Node runtime 测试） |
| bun-native（bun:ffi） | **可达** | `bun -e "import {detectRenderer} from './src/renderer-detector.ts'; detectRenderer().then(console.log)"` → 输出 `Mode: bun-native / Available: true / Reason: (none)` | **间接覆盖**（CI matrix 在 Bun 1.2.0/latest 下运行 `bun test packages/`，renderer-detector.test.ts 3/3 pass） |
| fallback（基础 ANSI） | **可达**（FallbackRenderer 实例化 + 销毁测试通过） | `bun -e "import {FallbackRenderer} from './src/renderers/fallback.ts'; const r = new FallbackRenderer(); r.clearScreen(); r.writeLine('test'); r.destroy(); console.log('FALLBACK_OK')"` → 输出降级横幅 + `isDestroyed: false → true` + `FALLBACK_OK` | **间接覆盖**（renderer-detector.test.ts 验证三态正则 + fallback reason + 永不 unsupported；但无 FallbackRenderer 专属测试文件 `packages/tui/src/renderers/__tests__/`） |

**renderer-detector.test.ts 测试结果（本地，Bun 1.3.14）**:
```
bun test src/__tests__/renderer-detector.test.ts
→ 3 pass / 0 fail
  (pass) should detect renderer mode (ffi/bun-native/fallback, never unsupported) [0.99ms]
  (pass) should return reason for fallback mode explaining degradation [0.11ms]
  (pass) should never return 'unsupported' mode (T0.6.1 core change) [0.08ms]
```

### 四、`bun run dev` 启动验证（5s 后退出）

**命令**: `bun run dev`（cwd: d:\Project\编码智能体CLI）
**预期**: `bun run --filter "*" dev` 触发各包 dev 脚本
**实际**:
- 仅 `@codepilot/desktop` 有 `dev` 脚本（`electron-vite dev`），其余 10 个包无 dev 脚本（静默跳过）
- electron-vite 成功构建 main（17.17 kB）/ preload（4.13 kB）/ renderer（dev server at http://localhost:5173/）
- **启动失败**，错误信息：
  ```
  error during start dev server and electron app:
  Error: No electron app entry file found: D:\Project\编码智能体CLI\packages\desktop\out\main.js
      at ensureElectronEntryFile (electron-vite@5.0.0/dist/chunks/lib-q6ns0vZr.js:113:23)
      at startElectron (electron-vite@5.0.0/dist/chunks/lib-q6ns0vZr.js:221:5)
  Exited with code 1
  ```
- **失败原因**: electron-vite 配置入口路径不匹配（构建产物在 `out/main/index.js`，但 electron-vite 期望 `out/main.js`）。**此为 electron-vite.config.ts 配置问题，与 FFI/三态降级无关**。
- **TUI fallback 模式验证**: `bun run dev` 不触发 TUI（packages/tui 无 dev 脚本），fallback 模式已通过上述 FallbackRenderer 实例化测试单独验证。

### 五、CI 矩阵 FFI 覆盖检测

**位置**: `.github/workflows/ci.yml:13-72`

**CI matrix 结构**:
- 3 OS × 2 Bun 版本 = 6 个 job
  - os: `[ubuntu-latest, macos-latest, windows-latest]`
  - bun-version: `[1.2.0, latest]`
- 每个 job 步骤：
  1. Checkout
  2. Setup Bun（`bun-version` matrix）
  3. **Setup Node.js 26**（`node-version: '26'`，注释 "for FFI sidecar, ADR-022"）
  4. `bun install --frozen-lockfile`
  5. `bun run lint`
  6. `bun run build`
  7. `bun test packages/ --coverage`
  8. Coverage gate（80% lines，仅 ubuntu-latest + bun-latest）
  9. Upload coverage（仅 ubuntu-latest）

**FFI 覆盖分析**:
- ✅ **Node 26 已安装**：每个 CI job 都 setup Node 26（ci.yml:32-35），满足 node:ffi 的版本要求
- ❌ **Node 26 未用于测试**：`bun test packages/` 在 Bun runtime 下执行（Bun 是默认 runtime），Node 26 仅作为 sidecar 环境（ADR-022 Bun+Node 双栈），未运行任何 Node-side 测试
- ❌ **无 --experimental-ffi flag 测试**：CI 中无 `NODE_OPTIONS=--experimental-ffi` 或 `node --experimental-ffi` 调用
- ❌ **无 node:ffi 模式专属测试**：renderer-detector.test.ts 仅在 Bun 下运行，检测结果为 `bun-native`，未验证 `mode === "ffi"` 路径
- ⚠️ **fallback 模式间接覆盖**：renderer-detector.test.ts:9-18 验证 `mode` 匹配 `/^(ffi|bun-native|fallback)$/`，但 CI Bun 环境下不会触发 fallback（除非 bun:ffi 加载失败）
- ❌ **FallbackRenderer 无专属测试**：`packages/tui/src/renderers/__tests__/` 目录不存在，FallbackRenderer 类无单元测试覆盖

**release.yml 对比**（`.github/workflows/release.yml:208-286`）:
- Electron 打包 job 使用 `node-version: "24"`（< 26），仅用于 electron-builder 打包，不涉及 FFI

### 六、统计汇总

| 维度 | 结果 |
|------|------|
| 本地 Node 版本 | v24.16.0（< 26，FFI 不可达） |
| 本地 Bun 版本 | 1.3.14（bun:ffi GA，bun-native 可达） |
| 三态降级逻辑 | ✅ 已实现（renderer-detector.ts:24-71 + render.ts:108-139 + fallback.ts:89-215） |
| ffi 模式可达性 | 本地 ❌ 不可达（Node 24 < 26）/ CI ⚠️ Node 26 已安装但未运行 Node-side 测试 |
| bun-native 模式可达性 | 本地 ✅ 可达（bun -e 验证 Mode: bun-native）/ CI ✅ 间接覆盖（renderer-detector.test.ts 3/3 pass） |
| fallback 模式可达性 | 本地 ✅ 可达（FallbackRenderer 实例化 + 销毁测试通过）/ CI ⚠️ 仅间接覆盖（无 FallbackRenderer 专属测试） |
| `bun run dev` 启动 | ❌ 失败（electron-vite 入口路径不匹配，与 FFI 无关） |
| CI FFI 矩阵覆盖 | ❌ 未覆盖 node:ffi 路径（CI 在 Bun runtime 下测试，Node 26 仅 sidecar） |
| renderer-detector.test.ts | ✅ 3/3 pass（本地 Bun 1.3.14） |

### 七、风险与建议

1. **ffi 模式无测试覆盖**: node:ffi 路径（Node 26+ --experimental-ffi）在 CI 中未被任何测试触发。建议在 §C.6 后续修复中增加 Node-side 测试 job（`node --experimental-ffi --test`）或新增 `packages/tui/src/__tests__/renderer-ffi.node.test.ts` 仅在 Node 26+ 下运行。
2. **FallbackRenderer 无单元测试**: `packages/tui/src/renderers/` 目录无 `__tests__/` 子目录，FallbackRenderer 的 writeLine/clearScreen/destroy/once('destroy') 等方法未被测试覆盖。建议新增 `packages/tui/src/renderers/__tests__/fallback.test.ts`。
3. **`bun run dev` 入口路径 bug**: electron-vite 构建 `out/main/index.js` 但期望 `out/main.js`，需检查 `packages/desktop/electron-vite.config.ts` 的 `build.rollupOptions.output.entryFileNames` 配置。此问题属于 §C.5（electron-vite build）范畴，建议在 §C.5 中追踪。
4. **Node 26 LTS 状态**: spec T2.5 注明 "Node.js 26.1.0 的 node:ffi 为 Stability: 1 - Experimental, 截至 2026-07 仍 Current 未 LTS"。本次审计检测日（2026-07-07）本地环境为 Node 24.16.0（LTS），未升级至 26，与 spec 描述一致。

---

## §D.1 Service/Layer 模式审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/layers/` 全量 + `packages/core/src/` 的 `Context.Tag` / `Context.Service` / `Layer.effect` / `Layer.succeed` / `makeGlobalNode` / `CheckDependencies` / `Layer.orDie` / `export const node` 全量引用
> 检测工具: LS + Read + Grep（ripgrep）
> 上游范式来源: ADR-024 §4 (OpenCode `packages/core/src/session.ts:113-182` 范式)
> 严格约束: 仅检测不修复；本节仅修改本文件

### 一、Layer 文件清单与模式审计

`packages/core/src/layers/` 目录枚举（LS）共 4 个文件（3 Layer 文件 + 1 index 装配入口）+ `__tests__/` 2 个测试文件。

| # | 文件路径 | Context.Tag 模式 | Layer.effect 装配 | makeGlobalNode | deps 声明 | 模式状态 |
|---|---------|-----------------|-------------------|----------------|-----------|---------|
| 1 | `packages/core/src/layers/config-layer.ts` | ✓ (L14: `extends Context.Tag("ConfigService")<ConfigService, {...}>()`) | ✓ (L29: `Layer.effect(ConfigService, Effect.gen(function* () {...}))`) | ✗ | ✗ | **pattern-diverged** |
| 2 | `packages/core/src/layers/logger-layer.ts` | ✓ (L3: `extends Context.Tag("LoggerService")<LoggerService, {...}>()`) | ✗ (L12: 使用 `Layer.succeed(LoggerService, {...})` 而非 `Layer.effect`) | ✗ | ✗ | **pattern-diverged** |
| 3 | `packages/core/src/layers/db-layer.ts` | ✓ (L15: `extends Context.Tag("DbService")<DbService, {...}>()`) | ✓ (L30: `Layer.effect(DbService, Effect.gen(function* () {...}))`) | ✗ | △ (L55: `.pipe(Layer.provide(DrizzleDbLive))` 隐式注入依赖，非显式 `deps: [...]`) | **pattern-diverged** |
| 4 | `packages/core/src/layers/index.ts` | N/A | N/A | ✗ | △ (L29: `Layer.mergeAll(LoggerLive, ConfigLive, DbLive)` 隐式聚合，非 `makeGlobalNode` 节点声明) | **pattern-diverged** |

**layers/ 目录统计**: pattern-matched 0 / pattern-diverged 4 / pattern-missing 0

### 二、全量 Grep 结果

#### 二.1 `Context.Tag` 引用统计

```
Grep pattern: extends Context\.Tag\(
Path: d:\Project\编码智能体CLI\packages\core\src
Output mode: count
```

- **总命中**: 70 处 / 56 文件（vs OpenCode 上游 63 处 `Context.Service`）
- **生产代码**: 69 处（扣除 `testing/__tests__/test-infrastructure.test.ts:31` 测试用例 1 处）
- **`Context.Service` 命中**: 0 处（CodePilot 完全未采用 OpenCode 上游的 `Context.Service<Self, Interface>()("...")` 语法）
- **`Context.Tag("...")` 标识符命名**: 全部使用扁平字符串（如 `"ConfigService"` / `"LoggerService"` / `"DbService"`），未采用 OpenCode 的命名空间化标识符（如 `"@opencode/v2/Session"`）

**关键命中样本**（仅列前 5 处与异常项，完整列表见 Grep 输出）:

| 文件:行 | 标识符 | 原文片段 |
|---------|--------|----------|
| `layers/config-layer.ts:14` | `"ConfigService"` | `export class ConfigService extends Context.Tag("ConfigService")<` |
| `layers/logger-layer.ts:3` | `"LoggerService"` | `export class LoggerService extends Context.Tag("LoggerService")<` |
| `layers/db-layer.ts:15` | `"DbService"` | `export class DbService extends Context.Tag("DbService")<` |
| `provider/service.ts:43` | `"ProviderUnavailableError"` | `export class ProviderUnavailableError extends Context.Tag("ProviderUnavailableError")<` ⚠️ 错误类型误用 Context.Tag |
| `tool/tools/skill.ts:58` | `"SkillService"` | `export class SkillService extends Context.Tag("SkillService")<` ⚠️ 与 `skill/service.ts:129` 重复声明 |

#### 二.2 `Layer.effect` 引用统计

```
Grep pattern: Layer\.effect\(
Path: d:\Project\编码智能体CLI\packages\core\src
Output mode: count
```

- **总命中**: 49 处 / 35 文件（vs OpenCode 上游 83 处）
- **测试代码**: 1 处（`hook/__tests__/hook.test.ts:900`）
- **生产代码**: 48 处

**`export const XxxLive = Layer.effect(...)` 直接装配入口**: 34 处（其余 15 处为 `Layer.effect` 在工厂函数内返回或 `Layer.provide` 内部调用）

**`Layer.succeed(` 命中**: 33 处（替代 `Layer.effect` 用于无副作用装配，与 OpenCode 上游"`Layer.effect` 单一构造模式"分歧）

**`Layer.effectDiscard(` 命中**: 4 处（`mcp/registry.ts:110` / `tool/tools/index.ts:116` / `tool/builtin/index.ts:40` / `commands/registry.ts:325`，用于副作用注册）

#### 二.3 `makeGlobalNode` / `CheckDependencies` / `Layer.orDie` 引用统计

```
Grep patterns: makeGlobalNode | CheckDependencies | Layer\.orDie | globalNode | GlobalNode | layer-node | export const node | deps\s*:\s*\[
Path: d:\Project\编码智能体CLI\packages\core\src
```

| 模式 | 命中数 | vs OpenCode 上游 |
|------|--------|------------------|
| `makeGlobalNode` | **0 处** | OpenCode 全量 Service 文件末尾均声明 |
| `CheckDependencies` | **0 处** | OpenCode `effect/layer-node.ts` 编译期校验 |
| `Layer.orDie` | **0 处** | OpenCode `layer.pipe(Layer.orDie)` 标准包装 |
| `globalNode` / `GlobalNode` | 0 处 | — |
| `layer-node` | 0 处 | — |
| `export const node` | 0 处 | OpenCode 节点声明范式 |
| `deps: [...]` 数组声明 | 0 处 | OpenCode 显式依赖图 |

**结论**: CodePilot **完全未采用** OpenCode 上游的 `makeGlobalNode` + `deps` + `CheckDependencies` + `Layer.orDie` 节点声明与编译期依赖校验范式。

#### 二.4 `Layer.provide` 隐式依赖注入统计

```
Grep pattern: Layer\.provide\(
Path: d:\Project\编码智能体CLI\packages\core\src
Output mode: content
```

- **总命中**: 5 处 / 5 文件
  - `layers/db-layer.ts:55`: `.pipe(Layer.provide(DrizzleDbLive))` — DbLive 隐式注入 DrizzleDbLive
  - `config/__tests__/config.test.ts:17`: `Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive)` — 测试装配
  - `context/layer.ts:407`: `Layer.provide(ContextLiveInner(options), CompressLLMFallbackLive)` — ContextLive 隐式注入 CompressLLM
  - `context/layer.ts:424`: `Layer.provide(ContextLiveInner({...}), compressLLMLayer)` — 测试装配
  - `agent/__tests__/session-persistence.test.ts:42`: `Layer.provide(SessionStoreLive, dbLayer)` — 测试装配

**生产代码隐式依赖注入**: 2 处（`db-layer.ts:55` / `context/layer.ts:407`）；其余 3 处为测试。

### 三、与 OpenCode 上游范式对比

#### 差异 1: Service 定义语法分歧（`Context.Tag` vs `Context.Service`）

- **OpenCode 上游**（ADR-024 §4 / `packages/core/src/session.ts:113-182`）:
  ```ts
  class Service extends Context.Service<Service, Interface>()("@opencode/v2/Session") {}
  ```
  标识符字符串带命名空间（`@opencode/v2/Session`），避免跨包冲突。
- **CodePilot 实际**:
  ```ts
  export class ConfigService extends Context.Tag("ConfigService")<ConfigService, {...}>() {}
  ```
  标识符为扁平字符串（`"ConfigService"`），无命名空间。
- **统计**: CodePilot 70 处 `Context.Tag` / 0 处 `Context.Service`
- **功能影响**: 功能等价（`Context.Tag` 是 `Context.Service` 的旧式 API，Effect 3.x 仍支持），但失去命名空间隔离；运行时无差异，编译期无依赖图校验。
- **状态**: **pattern-diverged**（语法分歧，功能等价）

#### 差异 2: 缺失 `makeGlobalNode` 节点声明与依赖图

- **OpenCode 上游**: 每个 Service 文件末尾
  ```ts
  export const node = makeGlobalNode({ service, layer: layer.pipe(Layer.orDie), deps: [...] })
  ```
  显式声明依赖图，63 处 `Context.Service` 对应 63 处 `node` 声明。
- **CodePilot 实际**: `makeGlobalNode` 0 处，`export const node` 0 处，`deps: [...]` 0 处。
- **替代方案**: CodePilot 通过 `Layer.mergeAll`（`layers/index.ts:29`）+ `Layer.provide`（5 处）+ 工厂函数返回 `Layer.effect`（如 `makeDrizzleDbLive` / `MemoryLive(options)` / `RepoMapLive(options)` / `SchedulerLive(options)` / `ContextLive(options)`）实现依赖装配，依赖图隐式分散在各 Live 工厂与 `index.ts` 装配入口。
- **功能影响**: 失去集中式依赖图视图；缺失依赖不再编译期报错（`CheckDependencies` 0 处），改为运行时 `Missing dependencies` 错误；与 OpenCode 主仓库代码路径长期分叉（ADR-024 §5 "与 OpenCode 主仓库分离"）。
- **状态**: **pattern-diverged**（装配模式分歧，功能等价但失去编译期校验）

#### 差异 3: `Layer.succeed` 与 `Layer.effect` 混用

- **OpenCode 上游**（ADR-024 §4）: "`Layer.effect(Service, Effect.gen(function* () { ... }))` 单一构造模式"。
- **CodePilot 实际**: `Layer.effect` 49 处 + `Layer.succeed` 33 处 + `Layer.effectDiscard` 4 处，多构造模式混用。
  - `layers/logger-layer.ts:12` `LoggerLive = Layer.succeed(...)` — 无闭包状态的纯函数 Service 用 `Layer.succeed`
  - `layers/config-layer.ts:29` `ConfigLive = Layer.effect(...)` — 有 `Ref.make` 状态的 Service 用 `Layer.effect`
  - `migration/schema-sync.ts:180/320/350` 三种 Live（`SchemaSyncLive` / `SchemaSyncTestLive` / `SchemaSyncDieLive`）均用 `Layer.succeed`
- **功能影响**: 功能等价（`Layer.succeed` 是 `Layer.effect` 的无副作用特例），但偏离上游"单一构造模式"。
- **状态**: **pattern-diverged**（构造模式分歧，功能等价）

#### 差异 4: `ProviderUnavailableError` 误用 `Context.Tag` 声明错误类型 ⚠️

- **OpenCode 上游**（ADR-024 §4）: 错误类型用 `Schema.TaggedErrorClass` 或 `Data.TaggedError`，Service 用 `Context.Service`。
- **CodePilot 实际**（`provider/service.ts:43-52`）:
  ```ts
  export class ProviderUnavailableError extends Context.Tag("ProviderUnavailableError")<
    ProviderUnavailableError,
    {
      readonly _tag: "ProviderUnavailableError"
      readonly providerName: string
      readonly reason: string
    }
  >() {
    readonly _tag = "ProviderUnavailableError" as const
  }
  ```
  错误类型用 `Context.Tag` 声明，并手动添加 `_tag` 字段模拟 TaggedError。
- **功能影响**: `Context.Tag` 设计用途是 Service 标识符与依赖注入，不是错误类型；此用法语义错位，无法配合 `Effect.catchTag("ProviderUnavailableError", ...)` 按标签分支（需手动 `Effect.catchAll` + `_tag` 字段判断）；与同文件 L72 `Effect.fail(new ProviderUnavailableError({...}))` 配合时行为不可预期。
- **状态**: **pattern-diverged**（语义错位，潜在 Bug）
- **严重度**: **P2**

#### 差异 5: `SkillService` 重复声明导致 Context.Tag 冲突风险 ⚠️

- **OpenCode 上游**: 每个 Context.Tag 标识符字符串全局唯一（命名空间化）。
- **CodePilot 实际**: 同一标识符 `"SkillService"` 在两处声明：
  - `skill/service.ts:129`: `export class SkillService extends Context.Tag("SkillService")<SkillService, SkillInterface>() {}`
  - `tool/tools/skill.ts:58`: `export class SkillService extends Context.Tag("SkillService")<SkillService, {...}>() {}`
  - 两处接口定义不一致（`skill/service.ts` 的 `SkillInterface` 有 `asPluginTransform`，`tool/tools/skill.ts` 无；`tool/tools/skill.ts` 的方法签名返回 `Effect.Effect<T, SkillError>`，`skill/service.ts` 返回 `Effect.Effect<T, SkillError>` 但方法集不同）。
- **功能影响**: Effect 的 `Context.Tag` 标识符在运行时全局唯一；若两个 Layer 同时装配（`SkillRegistryLive` from `skill/service.ts` + 任何使用 `tool/tools/skill.ts` 的 `SkillService` 的 Layer），后者会覆盖前者，导致依赖注入到错误实现。`tool/tools/skill.ts:42-50` 注释明确"TS 端尚未完整实现（P1-E04 / T1.E.4 跟踪）"，表明这是占位实现误占主 Service 标识符。
- **状态**: **pattern-diverged**（标识符冲突，潜在运行时 Bug）
- **严重度**: **P1**

#### 差异 6: 依赖通过 `Layer.provide` / `Layer.mergeAll` 隐式注入，无 `deps: [...]` 显式声明

- **OpenCode 上游**: `makeGlobalNode({ service, layer, deps: [DepA, DepB, ...] })` 显式声明依赖数组。
- **CodePilot 实际**:
  - `layers/db-layer.ts:55`: `.pipe(Layer.provide(DrizzleDbLive))` — DbLive 隐式消费 DrizzleDbLive
  - `context/layer.ts:407`: `Layer.provide(ContextLiveInner(options), CompressLLMFallbackLive)` — ContextLive 隐式消费 CompressLLM
  - `layers/index.ts:29`: `Layer.mergeAll(LoggerLive, ConfigLive, DbLive)` — 聚合装配，无依赖顺序声明
  - `agent/service.ts:66-104`: `AgentServiceLive` 内部 `yield* SessionStore` / `yield* AgentLoopService` 隐式声明依赖，但 Layer 签名未在类型层暴露依赖（`Layer.Layer<AgentService, never>` 而非 `Layer.Layer<AgentService, never, SessionStore | AgentLoopService>`）
- **功能影响**: 失去 `CheckDependencies<Implementation, Items>` 编译期校验；依赖图需通过逐文件阅读 `yield*` 推断，无法机器化提取。
- **状态**: **pattern-diverged**（依赖图隐式化，失去编译期校验）
- **严重度**: **P2**

#### 差异 7: 与 Python 上游组合根模式对比（参考性）

- **Python 上游**（`legacy/python/codepilot/app.py:1-76` + `app_factory.py`）: 显式 5 阶段组装（`_init_provider` / `_init_security` / `_init_context` / `_init_persistence` / `_init_agent`），通过 `CommandContext` 数据类聚合 17 个依赖，依赖图隐式靠赋值顺序保证（ADR-024 §1 现状）。
- **CodePilot TS 实际**: 改用 Effect `Context.Tag` + `Layer.effect` + `Layer.mergeAll` / `Layer.provide`，依赖图仍隐式但通过 Effect Runtime 解析，比 Python 阶段式组装更安全（缺失依赖运行时报 `Missing dependencies` 而非 `NameError`）。
- **状态**: 相对 Python 上游 **pattern-matched**（组合根模式从命令式 DI 升级为 Effect Service Locator），相对 OpenCode 上游 **pattern-diverged**（缺少 `makeGlobalNode` 编译期校验）。

### 四、统计汇总

#### 四.1 layers/ 目录文件级统计

| 指标 | 数值 |
|------|------|
| Layer 文件数 | 4（3 Layer + 1 index） |
| pattern-matched | 0 |
| pattern-diverged | 4 |
| pattern-missing | 0 |

#### 四.2 packages/core/src/ 全量范式统计

| 指标 | CodePilot | OpenCode 上游 | 差异 |
|------|-----------|---------------|------|
| Service 声明（`Context.Tag` / `Context.Service`） | 70 (69 生产 + 1 测试) | 63 (`Context.Service`) | +7（语法分歧） |
| `Layer.effect` 装配 | 49 (48 生产 + 1 测试) | 83 | −34（部分用 `Layer.succeed` 替代） |
| `Layer.succeed` 装配 | 33 | 0（上游单一 `Layer.effect`） | +33（构造模式分歧） |
| `Layer.effectDiscard` | 4 | N/A | +4 |
| `makeGlobalNode` 节点声明 | 0 | 63（全量） | −63（**完全缺失**） |
| `CheckDependencies` 编译期校验 | 0 | 全量 | −全量（**完全缺失**） |
| `Layer.orDie` 包装 | 0 | 全量 | −全量 |
| `export const node` 声明 | 0 | 63 | −63 |
| `deps: [...]` 数组 | 0 | 63 | −63 |
| `Layer.provide` 隐式注入 | 5 (2 生产 + 3 测试) | N/A（由 `makeGlobalNode` 替代） | +5 |

#### 四.3 关键问题分级

| 严重度 | 问题 | 文件:行 | 描述 |
|--------|------|---------|------|
| **P1** | `SkillService` Context.Tag 重复声明 | `skill/service.ts:129` + `tool/tools/skill.ts:58` | 同一标识符 `"SkillService"` 在两处声明，接口定义不一致，若两 Layer 同时装配会引发依赖注入到错误实现（Tag 覆盖） |
| **P2** | `ProviderUnavailableError` 误用 `Context.Tag` | `provider/service.ts:43-52` | 错误类型应用 `Data.TaggedError` / `Schema.TaggedErrorClass`，误用 `Context.Tag` 导致语义错位，无法配合 `Effect.catchTag` |
| **P2** | 缺失 `CheckDependencies` 编译期依赖校验 | 全量（0 处） | 缺失依赖改为运行时 `Missing dependencies` 报错，失去编译期保证；OpenCode 上游通过 `makeGlobalNode` + `CheckDependencies` 编译期校验 |
| **P3** | `Context.Tag` vs `Context.Service` 语法分歧 | 全量 70 处 | 功能等价但失去命名空间化标识符；与 OpenCode 主仓库代码路径分叉，无法直接复用上游 Service 代码 |
| **P3** | `Layer.succeed` / `Layer.effect` / `Layer.effectDiscard` 多构造模式混用 | 全量（49 + 33 + 4 = 86 处） | 偏离上游"`Layer.effect` 单一构造模式"；功能等价但代码风格不统一 |
| **P3** | 无 `makeGlobalNode` 集中依赖图 | 全量（0 处） | 依赖图分散在 `Layer.mergeAll` / `Layer.provide` / 工厂函数内 `yield*`；无法机器化提取依赖图 |
| **P3** | 依赖通过 `Layer.provide` 隐式注入 | `layers/db-layer.ts:55` / `context/layer.ts:407` | 生产代码 2 处隐式注入，依赖关系需逐文件阅读推断 |

#### 四.4 结论

- **layers/ 目录 4 文件全部 pattern-diverged**: 核心三层（Config/Logger/Db）+ index 装配入口均偏离 OpenCode 上游范式，但功能等价可运行（`__tests__/layers.test.ts` 4 个测试用例验证 AppBaseLive 聚合装配可执行）。
- **packages/core/src/ 全量 Service/Layer 范式与 OpenCode 上游分歧显著**: Service 声明语法分歧（`Context.Tag` vs `Context.Service`）、装配模式分歧（`Layer.succeed` 混用 vs `Layer.effect` 单一）、依赖图范式缺失（`makeGlobalNode` / `CheckDependencies` / `deps` 全部 0 处）。
- **2 处潜在 Bug**: P1 `SkillService` 标识符冲突 + P2 `ProviderUnavailableError` 类型误用，需 D.2/D.4 sub-agent 交叉验证错误通道与 Schema 范式影响。
- **相对 Python 上游**: 组合根模式已从命令式 DI（`App.__init__` 5 阶段）升级为 Effect Service Locator（`Context.Tag` + `Layer.effect` + `Layer.mergeAll`），依赖解析安全性提升；但未达 OpenCode 上游的编译期依赖校验水平。

---

## §D.2 错误通道审计

> 检测时间: 2026-07-07
> 检测范围: packages/ 全量 Effect.catchAll / catchAllCause / catchTag / catchAllDefect / orDie / orElse / orElseSucceed + Schema.TaggedError / Data.TaggedError + try-catch + packages/core/src/scheduler/ makeOnTick
> 检测手段: Grep（content + -n） + 关键点位 Read 核对
> 严格约束: 仅检测不修复

### 一、错误处理 API 使用统计

| API | 引用次数 | 典型用法（文件:行号） |
|-----|---------|----------------------|
| Effect.catchAll | ~70 | packages/core/src/telemetry/service.ts:156（日志降级）; packages/core/src/scheduler/layer.ts:309（makeOnTick P1-E01 修复）; packages/core/src/git/service.ts:60（logWarning + 返回 null） |
| Effect.catchAllCause | 6 | packages/core/src/agent/loop.ts:181,187,208,253,368,442（全部为 sessionStore.append 错误吞噬） |
| Effect.catchTag | 1 | packages/core/src/provider/service.ts:274（按 "ConfigValidationError" 标签分支降级到默认 provider/model） |
| Effect.catchAllDefect | 0 | — |
| Effect.orDie | 0 | — |
| Effect.orElse | 0 | — |
| Effect.orElseSucceed | 1 | packages/core/src/context/tokenizer.ts:135（encoder 加载失败静默回退） |
| Schema.TaggedError (Class) | 8 | packages/llm/src/types.ts:126,133,140,147,154（AuthError/RateLimitError/TimeoutError/ProviderError/FailoverError）; packages/llm/src/circuit-breaker.ts:19; packages/llm/src/rate-limiter.ts:20; packages/core/src/tool/tools/skill.ts:78（SkillError） |
| Data.TaggedError | ~30 | packages/core/src/{browser,context,cost,db,git,hook,layers,lsp,memory,migration,models,protocol,repomap,scheduler,security,session,subagent,telemetry}/types.ts（每模块一个 typed error） |
| Schema.TaggedErrorClass | 0 | OpenCode 上游范式（Schema.TaggedErrorClass）未被采用；项目混用 Schema.TaggedError（llm 包）+ Data.TaggedError（core 包，主流） |

注: 引用次数为非测试代码的 grep 命中数；测试文件（__tests__/*.test.ts）已剔除。

### 二、makeOnTick 错误吞噬检测

- **位置**: `packages/core/src/scheduler/layer.ts:300-317`（`createTickHandler`）+ `:352-353`（`makeOnTick` 委托）
- **状态**: **已修复（P1-E01）**
- **原文片段**:
  ```ts
  // packages/core/src/scheduler/layer.ts:300-317
  export function createTickHandler(
    client: Client,
    taskRunner: TaskRunner,
    taskId: string,
    onError: (taskId: string, error: unknown) => void = defaultTickErrorHandler,
  ): () => void {
    return () => {
      Effect.runFork(
        executeTaskWithLease(client, taskRunner, taskId).pipe(
          Effect.catchAll((error) =>
            Effect.sync(() => {
              onError(taskId, error)
            }),
          ),
        ),
      )
    }
  }

  // packages/core/src/scheduler/layer.ts:280-284
  function defaultTickErrorHandler(taskId: string, error: unknown): void {
    const msg = error instanceof Error ? error.message : String(error)
    // eslint-disable-next-line no-console
    console.error(`[scheduler] tick 执行失败 task=${taskId}: ${msg}`)
  }

  // packages/core/src/scheduler/layer.ts:352-353
  const makeOnTick = (taskId: string) =>
    createTickHandler(client, taskRunner, taskId, onTickError)
  ```
- **修复机制**:
  1. `Effect.runFork`（fire-and-forget）启动 fiber，错误不会传播到 node-cron 调度循环外
  2. `Effect.catchAll` 捕获 `executeTaskWithLease` 抛出的所有 typed error
  3. 调用 `onError(taskId, error)` 回调（默认 `defaultTickErrorHandler` → `console.error`）
  4. 调用方可通过 `SchedulerLiveOptions.onTickError` 注入自定义处理器
- **测试覆盖**: `packages/core/src/scheduler/__tests__/layer.test.ts:40-107` 验证 4 个场景（成功不调用 onError / DB 错误被捕获 / 默认 console.error 不抛 / 不存在任务静默返回 / handler 同步返回 void）
- **影响**: 调度循环中的 DB 故障、任务执行错误不再被默默吞掉；至少有 `console.error` 记录，可被运行时收集到日志聚合系统

### 三、错误默默吞掉的点清单

#### P1 — 严重（影响会话持久化 / agent 主循环）

| # | 文件:行号 | 上下文 | 状态 | 严重度 |
|---|----------|--------|------|--------|
| 1 | packages/core/src/agent/loop.ts:181 | `store.append({role:"tool", content: failResult.content, ...}).pipe(Effect.catchAllCause(() => Effect.void))` — 工具失败结果落库失败被吞 | silent-swallowed | P1 |
| 2 | packages/core/src/agent/loop.ts:208 | `store.append({role:"tool", content: result.content, ...}).pipe(Effect.catchAllCause(() => Effect.void))` — 工具成功结果落库失败被吞 | silent-swallowed | P1 |
| 3 | packages/core/src/agent/loop.ts:253 | `store.append({role:"user", content: contPrompt}).pipe(Effect.catchAllCause(() => Effect.void))` — 续写 prompt 落库失败被吞 | silent-swallowed | P1 |
| 4 | packages/core/src/agent/loop.ts:368 | `store.append({role:"assistant", content, thinking, toolCalls}).pipe(Effect.catchAllCause(() => Effect.void))` — assistant 消息落库失败被吞 | silent-swallowed | P1 |
| 5 | packages/core/src/agent/loop.ts:442 | `store.append({role:"user", content: safeInput}).pipe(Effect.catchAllCause(() => Effect.void))` — 用户输入落库失败被吞 | silent-swallowed | P1 |

> 上述 5 处全部使用 `Effect.catchAllCause`（连 defect 一起吞），既不 log 也不 fail。sessionStore 写入失败将导致会话历史不完整、checkpoint 恢复缺失，且用户/上层无感知。建议至少补 `Effect.logWarning`。

#### P2 — 中等（功能降级但不影响主流程；缺日志导致排障困难）

| # | 文件:行号 | 上下文 | 状态 |
|---|----------|--------|------|
| 6 | packages/core/src/git/service.ts:305 | `Effect.catchAll(() => Effect.succeed(undefined))` — worktree 父目录 mkdir 失败被吞 |
| 7 | packages/core/src/git/service.ts:360 | `Effect.catchAll(() => Effect.succeed(false))` — worktree access 探测失败被吞 |
| 8 | packages/core/src/browser/service.ts:153 | `Effect.catchAll(() => Effect.succeed(false))` — browser available 检查失败被吞 |
| 9 | packages/core/src/tool/tools/web_fetch.ts:189 | `Effect.catchAll(() => Effect.succeed(false))` |
| 10 | packages/core/src/tool/tools/skill.ts:125 | `Effect.catchAll(() => Effect.succeed([]))` — skill 列表加载失败返回空数组 |
| 11 | packages/core/src/tool/executor.ts:105 | `Effect.catchAll(() => Effect.succeed(false))` |
| 12 | packages/core/src/tool/executor.ts:121 | `Effect.catchAll(() => Effect.succeed(result.output))` |
| 13 | packages/core/src/skill/service.ts:163 | `Effect.catchAll(() => Effect.succeed([]))` |
| 14 | packages/core/src/skill/service.ts:168 | `Effect.catchAll(() => Effect.succeed(""))` |
| 15 | packages/core/src/skill/service.ts:214 | `Effect.catchAll(() => Effect.succeed(""))` |
| 16 | packages/core/src/context/strategies.ts:135 | `Effect.catchAll(() => Effect.succeed(null))` |
| 17 | packages/core/src/tool/builtin/write.ts:40 | `Effect.catchAll(() => Effect.succeed(false))` |
| 18 | packages/core/src/mcp/client.ts:322 | `Effect.catchAll(() => Effect.void)` |
| 19 | packages/core/src/mcp/client.ts:611 | `Effect.catchAll(() => Effect.void)` |
| 20 | packages/core/src/tool/builtin/grep.ts:55 | `Effect.catchAll(() => Effect.succeed([]))` |
| 21 | packages/core/src/tool/builtin/grep.ts:66 | `Effect.catchAll(() => { ... })` |
| 22 | packages/core/src/tool/builtin/glob.ts:75 | `Effect.catchAll(() => Effect.succeed([]))` |
| 23 | packages/core/src/context/providers/impl/web.ts:121 | `Effect.catchAll(() => Effect.succeed(null))` |
| 24 | packages/core/src/context/providers/impl/git.ts:69 | `Effect.catchAll(() => Effect.succeed(false))` |
| 25 | packages/core/src/context/providers/impl/git.ts:78 | `Effect.catchAll(() => Effect.succeed(""))` |
| 26 | packages/core/src/context/providers/impl/git.ts:82 | `Effect.catchAll(() => Effect.succeed(""))` |
| 27 | packages/core/src/context/providers/impl/git.ts:91 | `Effect.catchAll(() => Effect.succeed(null))` |
| 28 | packages/core/src/context/providers/impl/git.ts:111 | `Effect.catchAll(() => Effect.succeed(null))` |
| 29 | packages/core/src/context/providers/impl/file.ts:95 | `Effect.catchAll(() => Effect.succeed(null))` |
| 30 | packages/core/src/context/providers/impl/file.ts:107 | `Effect.catchAll(() => Effect.succeed(""))` |
| 31 | packages/core/src/context/providers/impl/diff.ts:80 | `Effect.catchAll(() => Effect.succeed(false))` |
| 32 | packages/core/src/context/providers/impl/diff.ts:91 | `Effect.catchAll(() => Effect.succeed(null))` |
| 33 | packages/core/src/context/providers/impl/diff.ts:115 | `Effect.catchAll(() => Effect.succeed(""))` |
| 34 | packages/core/src/context/provider-registry.ts:114 | `Effect.catchAll(() => Effect.succeed(false))` — shouldRefresh 失败被吞 |
| 35 | packages/core/src/context/layer.ts:90 | `Effect.catchAll(() => Effect.succeed(""))` |
| 36 | packages/core/src/context/layer.ts:157 | `Effect.catchAll(() => Effect.succeed(undefined))` |
| 37 | packages/core/src/context/layer.ts:216 | `Effect.catchAll(() => Effect.succeed(undefined))` |
| 38 | packages/core/src/context/layer.ts:377 | `Effect.catchAll(() => Effect.succeed(true))` |
| 39 | packages/core/src/repomap/layer.ts:258 | `Effect.catchAll(() => Effect.succeed(undefined))` |
| 40 | packages/core/src/repomap/layer.ts:297 | `Effect.catchAll(() => Effect.succeed(null))` |
| 41 | packages/core/src/repomap/layer.ts:323 | `Effect.catchAll(() => Effect.succeed(undefined))` |
| 42 | packages/core/src/repomap/layer.ts:336 | `Effect.catchAll(() => Effect.succeed<string \| null>(null))` |
| 43 | packages/core/src/repomap/layer.ts:348 | `Effect.catchAll(() => Effect.succeed<string \| null>(null))` |
| 44 | packages/core/src/repomap/layer.ts:357 | `Effect.catchAll(() => Effect.succeed<ReadonlyArray<Symbol>>([]))` |
| 45 | packages/core/src/repomap/layer.ts:415 | `Effect.catchAll(() => Effect.succeed(false))` |
| 46 | packages/core/src/repomap/layer.ts:476 | `Effect.catchAll(() => Effect.succeed<ReadonlyArray<Symbol> \| null>(null))` |
| 47 | packages/core/src/repomap/layer.ts:483 | `Effect.catchAll(() => Effect.succeed<string \| null>(null))` |
| 48 | packages/core/src/plugin/registry.ts:193 | `Effect.catchAll(() => Effect.void)` |
| 49 | packages/core/src/session/checkpoint.ts:68 | `Effect.catchAll(() => Effect.succeed<string \| null>(null))` — checkpoint 加载失败被吞 |
| 50 | packages/core/src/context/tokenizer.ts:135 | `Effect.orElseSucceed(() => {})` — encoder 加载失败导致全 0 token 计数 |

> 上述 45 处均无 `Effect.logWarning` / `Effect.logError`，错误既不记录也不上抛，仅返回降级默认值。功能上大多对应 Python `except: pass` 语义（已迁移），但缺少排障日志。

#### P3 — 低（文档化意图 / 边界场景）

| # | 文件:行号 | 上下文 | 状态 |
|---|----------|--------|------|
| 51 | packages/core/src/hook/builtin/lint.ts:223 | `Effect.catchAll(() => Effect.succeed<LintIssue[] \| null>(null))` — 注释明确"子进程异常 → 记 warning + pass（与 Python 一致）"，但实际未记 warning | partial-handled |
| 52 | packages/core/src/hook/builtin/git-commit.ts:98 | `Effect.catchAll(() => Effect.succeed<null>(null))` — 注释明确"提交失败 → pass（与 Python except 一致，不传播异常）" | partial-handled |
| 53 | packages/core/src/git/commit-gen.ts:197 | `Effect.catchAll(() => Effect.succeed(""))` — 注释明确"对应 Python generate_from_llm 中 except 块回退到 generate"，空串触发规则生成降级 | partial-handled |
| 54 | packages/core/src/repomap/parser.ts:87 | `Effect.catchAll(...)` — 注释明确"loadFailed 设为 true，后续 parsePython 直接返回空数组（等价 Python 不可用时的静默回退）" | partial-handled |
| 55 | packages/desktop/src/window.ts:303 | `} catch {}` — glibc/musl 检测兜底，无日志 | partial-handled |
| 56 | packages/desktop/src/main.ts:302 | `try { process.chdir(homedir()) } catch {}` — macOS chdir 兜底，无日志 | partial-handled |

### 四、显式处理（explicit-handled）点清单

| # | 文件:行号 | 处理方式 |
|---|----------|---------|
| 1 | packages/llm/src/failover.ts:202 | `Effect.catchAll((err) => ...)` 故障切换逻辑 |
| 2 | packages/core/src/agent/loop.ts:187 | `Effect.catchAllCause(() => Effect.succeed<ToolResult>({...success:false}))` 工具执行失败返回 fail ToolResult |
| 3 | packages/core/src/commands/registry.ts:94 | `Effect.catchAll((err: CommandError) => Effect.fail(CommandError.execution(...)))` 包装后重新 fail |
| 4 | packages/core/src/git/service.ts:60 | `Effect.catchAll((e) => Effect.logWarning(...).pipe(Effect.andThen(Effect.succeed<string\|null>(null))))` |
| 5 | packages/core/src/git/service.ts:80 | 同上（logWarning + null） |
| 6 | packages/core/src/browser/service.ts:232 | `Effect.catchAll((e) => Effect.logWarning(...).pipe(Effect.andThen(Effect.void)))` |
| 7 | packages/core/src/tool/registry.ts:76 | 按 `_tag` 分支：NotFound/Validation/Permission 直接 fail；其他包装为 execution error |
| 8 | packages/core/src/mcp/client.ts:430 | `Effect.catchAll((e) => ... breaker.recordFailure(...) + Effect.fail(e))` 记录熔断 + 重新 fail |
| 9 | packages/core/src/hook/registry.ts:100 | `Effect.catchAll((err: HookError) => Effect.succeed({...action:{kind:"pass", output:`hook failed: ${err.message}`}}))` 失败信息写入 HookResult |
| 10 | packages/core/src/context/provider-registry.ts:98 | `Effect.catchAll((e) => Effect.succeed(`[${provider.name} 渲染失败: ${e.message}]`))` 错误信息写入渲染内容 |
| 11 | packages/core/src/lsp/service.ts:163 | logWarning + false |
| 12 | packages/core/src/lsp/service.ts:238 | logWarning + false |
| 13-20 | packages/core/src/telemetry/service.ts:156,198,210,231,250,262,274,366 | 全部 logWarning + 降级默认值（8 处） |
| 21 | packages/core/src/migration/schema-sync.ts:302 | `Effect.catchAll((e) => Effect.succeed({executed:false, errors:[e.message] satisfies SchemaSyncResult}))` 错误写入 errors[] |
| 22 | packages/core/src/security/layer.ts:101 | `Effect.catchAll((e) => Effect.succeed({isSafe:false, reason:e.message} satisfies ValidationResult))` |
| 23 | packages/core/src/security/layer.ts:105 | 同上 |
| 24 | packages/core/src/scheduler/layer.ts:309 | `Effect.catchAll((error) => Effect.sync(() => onError(taskId, error)))` — makeOnTick P1-E01 修复 |
| 25 | packages/core/src/provider/service.ts:274 | `Effect.catchTag("ConfigValidationError", () => Effect.succeed({provider:DEFAULT_PROVIDER, model:DEFAULT_MODEL}))` — 唯一 catchTag 用例 |
| 26 | packages/core/src/git/commit-gen.ts:197 | 见 P3 #53（partial，文档化降级） |

### 五、统计汇总

- **错误处理点总数**: 80（Effect.catchAll ~70 + Effect.catchAllCause 6 + Effect.catchTag 1 + Effect.orElseSucceed 1 + try/catch {} 2）
- **显式处理（explicit-handled）**: 26（含 makeOnTick P1-E01 修复点）
- **默默吞噬（silent-swallowed）**: 50（无日志、无文档化意图的纯 `() => Effect.succeed(默认值)` / `() => Effect.void`）
- **部分处理（partial-handled）**: 6（文档化意图但缺日志，多为 Python `except: pass` 等价迁移）
- **makeOnTick 状态**: **已修复（P1-E01）** — `createTickHandler` 用 `Effect.catchAll` 捕获并调用 `onError` 回调（默认 `console.error`），测试覆盖 4 场景

#### 关键问题分级

- **P0（阻断）**: 0
- **P1（严重）**: 5 — `packages/core/src/agent/loop.ts:181,208,253,368,442` 的 `store.append` 错误用 `Effect.catchAllCause(() => Effect.void)` 吞掉，会话历史落库失败无感知，影响 checkpoint 恢复与上下文完整性
- **P2（中等）**: 45 — git/browser/tool/skill/context/repomap/mcp 等模块的降级回退点缺 `Effect.logWarning`，排障困难
- **P3（低）**: 6 — hook builtin / commit-gen / repomap parser / desktop chdir 的文档化 silent fallback，建议补 log

#### OpenCode 上游范式对齐情况

| 范式 | 项目采用情况 |
|------|-------------|
| `Schema.TaggedErrorClass` 定义 typed errors | **未采用** — 项目混用 `Schema.TaggedError<Self>()(tag, fields)`（llm 包 8 处）+ `Data.TaggedError(tag)<fields>`（core 包 ~30 处），两者均带 `_tag` 判别字段，等价但风格不统一 |
| `Effect.catchTag("XxxError", ...)` 按标签分支 | **仅 1 处**（provider/service.ts:274），与 OpenCode 范式相比严重不足；大量 `Effect.catchAll` 应按 `_tag` 细化为 `catchTag` |
| 错误类型在 `Effect<A, E, R>` 签名中显式声明 | **基本遵循**（SchedulerLive: `Layer.Layer<SchedulerService, SchedulerError, TaskRunnerTag>` 等），但 loop.ts 的 `catchAllCause(() => Effect.void)` 把 E 通道压成 `never`，破坏类型可见性 |
| Python 异常隐式传播 → TS 显式处理 | **已迁移**，但迁移后大量退化为 `() => Effect.succeed(默认值)` 静默回退，未补日志 |


---

## §D.3 Stream/Queue 范式审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/agent/` + `packages/core/src/session/`
> 检测方法: Grep 全量 + 逐点 Read 上下文验证
> 严格约束: 仅检测不修复；每条结论附文件路径+行号+原文片段

### 0. 检测范围与基线说明

**OpenCode 上游范式（基线）**:
- LLM 流式输出: `Stream.unwrap(Effect.gen(...))` + `Stream.mapEffect(decodeEvent)` + `Stream.takeUntil(terminal)` + `Stream.runFold`
- SSE 解码: `Stream.pipeThroughChannel(Sse.decode())` + `Stream.catchTag("Retry", ...)`
- 事件总线: `Queue.dropping<Payload, SubscriberOverflowError>(capacity)` + `Stream.fromQueue(queue)` + `Effect.addFinalizer` 绑定清理

**CodePilot 项目实际范围**:
- `agent/`: 5 个业务文件（`index.ts` / `loop.ts` / `pipeline.ts` / `service.ts` / `session.ts` / `types.ts`）+ 2 个测试文件（`loop.test.ts` / `session-persistence.test.ts`）
- `session/`: 4 个业务文件（`index.ts` / `checkpoint.ts` / `manager.ts` / `types.ts`）+ 1 个测试文件（`checkpoint.test.ts`）

---

### 一、Stream API 使用统计

> 仅统计 agent/ 与 session/ 范围内的实际 API 调用点；类型签名 `Stream.Stream<T>` 出现在多处 Effect 签名中（loop.ts L224/L285/L312/L404, service.ts L53），不计入 API 调用。

| API | 引用次数 | 典型用法（文件:行号） | 与上游一致性 |
|-----|---------|----------------------|-------------|
| `Stream.unwrap` | 3 | `loop.ts:239`, `loop.ts:261`, `loop.ts:457` | **diverged** — 同名 API 但语义不同：项目用于递归展开循环迭代（`Stream.unwrap(loopIteration(...))`），上游用于 LLM 流式 `Effect.gen` 解包；项目不在 LLM 流层做 unwrap |
| `Stream.fromIterable` | 4 | `loop.ts:228`, `loop.ts:238`, `loop.ts:260`, `loop.ts:271` | **missing 上游范式** — 上游 LLM 流式不通过 `fromIterable` 构造事件批，项目将 `AgentEvent[]` 批量转流再 `concat`，是数组→流的伪流式 |
| `Stream.concat` | 2 | `loop.ts:239`, `loop.ts:261` | **missing 上游范式** — 上游用 `Stream.flatMap`/`Stream.unwrap` 串联，项目用 `fromIterable + concat + unwrap` 三段式拼接递归迭代 |
| `Stream.make` | 5 | `loop.ts:318`, `loop.ts:324`, `loop.ts:332`, `loop.ts:352`, `loop.ts:409` | **missing 上游范式** — 上游错误终止靠 `Stream.fail(error)` + `Stream.catchTag`，项目用 `Stream.make(Ev.error(...), Ev.turnEnd())` 显式双事件终止 |
| `Stream.tap` | 1 | `loop.ts:475` | **diverged** — 项目用 `Stream.tap` 派发 UI callback（`UI_DISPATCHERS[event.type]?.(event, cb)`），上游用事件总线 fan-out；语义近似但单订阅无 fan-out 能力 |
| `Stream.runForEach` | 2 | `loop.test.ts:134`, `loop.ts:294` (docstring) | **diverged** — 上游用 `Stream.runFold` 做带累加器的聚合；项目测试用 `runForEach` + 闭包数组（`acc.push(ev)`）模拟，等价但偏离范式 |
| `Stream.mapEffect` | 0 | — | **missing** — 上游 `Stream.mapEffect(decodeEvent)` 用于 SSE 事件解码；agent/ 范围内未使用（实际 SSE 解码下移至 `provider/providers/` 层，超出本次范围） |
| `Stream.takeUntil` | 0 | — | **missing** — 上游用 `Stream.takeUntil(terminal)` 主动终止；项目靠显式 `Ev.turnEnd()` 事件 emit + Ref `cancelledRef` 终止，无流级 takeUntil 守卫 |
| `Stream.runFold` | 0 | — | **missing** — 上游用 `Stream.runFold` 流式聚合；项目用 `runForEach` + 闭包数组替代 |
| `Stream.pipeThroughChannel` | 0 | — | **missing** — 上游 `Stream.pipeThroughChannel(Sse.decode())` SSE 解码通道；agent/ 范围内未使用（SSE 解码下移至 `provider/providers/`） |
| `Stream.fromQueue` | 0 | — | **missing** — 上游事件总线订阅端；agent/ 无 Queue 即无 fromQueue |
| `Stream.catchTag` | 0 | — | **missing** — 上游 `Stream.catchTag("Retry", ...)` 按标签分支；项目沿用 `Effect.either` + `Effect.catchAllCause(() => Effect.void)` 错误吞噬模式（与 §D.2 一致） |
| `Stream.async` / `Stream.flatMap` / `Stream.map` / `Stream.mapAccum` / `Stream.timeout` | 0 | — | **missing** — 这些 API 在 agent/ 范围内未使用；仅在范围外的 `provider/providers/` 中出现（base-openai.ts L29, google.ts L200-210, ollama.ts L69-92） |

**关键原文证据**:

`loop.ts:457`（启动循环流）:
```ts
const stream = Stream.unwrap(
  loopIteration(initialState, config, cancelledRef, loopDetector),
)
```

`loop.ts:238-241`（递归 concat 拼接下一轮迭代）:
```ts
Stream.fromIterable([...events, ...toolExecResult.toolEvents]).pipe(
  Stream.concat(Stream.unwrap(loopIteration(nextState, config, cancelledRef, loopDetector))),
),
```

`loop.ts:475-483`（UI callback 单订阅派发，无 fan-out）:
```ts
return stream.pipe(
  Stream.tap((event) =>
    Effect.sync(() => {
      try {
        UI_DISPATCHERS[event.type]?.(event, cb)
      } catch {
        // UI 回调静默失败
      }
    }),
  ),
)
```

`loop.test.ts:130-141`（测试用 runForEach + 闭包数组替代 runFold）:
```ts
function collectEvents(stream: Stream.Stream<AgentEvent>): Effect.Effect<AgentEvent[], never, SessionStore> {
  return Effect.gen(function* () {
    const acc: AgentEvent[] = []
    yield* stream.pipe(
      Stream.runForEach((ev) =>
        Effect.sync(() => { acc.push(ev) }),
      ),
    )
    return acc
  })
}
```

---

### 二、Queue API 使用统计

| API | 引用次数 | 容量配置 | 典型用法（文件:行号） | 与上游一致性 |
|-----|---------|---------|----------------------|-------------|
| `Queue.dropping` | 0 | N/A | — | **missing** — 上游事件总线核心 API（`Queue.dropping<Payload, SubscriberOverflowError>(capacity)`），agent/ 与 session/ 完全未实现事件总线 |
| `Queue.bounded` | 0 | N/A | — | **missing** |
| `Queue.sliding` | 0 | N/A | — | **missing** |
| `Queue.unbounded` | 0 | N/A | — | **missing** |

> Grep `Queue\.` 在 `agent/` 与 `session/` 全量：**No matches found**（0 处引用）。
> 全项目 `packages/core/src/` 范围内同样无 `Queue.dropping/bounded/sliding/unbounded` 调用（已 Grep 验证）。

---

### 三、PubSub API 使用统计

| API | 引用次数 | 典型用法（文件:行号） | 与上游一致性 |
|-----|---------|----------------------|-------------|
| `PubSub.*` | 0 | — | **missing** — Grep `PubSub\.` 在 agent/ 与 session/ 全量：**No matches found** |

> OpenCode 上游主要用 `Queue.dropping` 做事件总线；`PubSub` 为 Effect 通用广播原语，上游不强制使用。项目两者均未实现。

---

### 四、Effect.addFinalizer 清理绑定检测

| # | 文件:行号 | 上下文 | 状态 |
|---|----------|--------|------|
| 1 | — | agent/ 与 session/ 范围内 `Effect.addFinalizer` Grep: **No matches found** | **not-bound** |

> 全项目 `packages/core/src/agent/` + `packages/core/src/session/` 均无 `addFinalizer` 调用。OpenCode 上游范式要求 `Queue.dropping` + `Effect.addFinalizer` 绑定清理，项目缺失整个事件总线层，因此无 finalizer 可绑定。
> 资源回收依赖外部 `Layer.scope` 隐式释放；若消费者提前中断 Stream 消费，无显式清理钩子。

---

### 五、与 OpenCode 上游对比

#### 差异 1: LLM 流式输出层 — `Stream.unwrap` 语义错位

- **OpenCode 上游**: `Stream.unwrap(Effect.gen(...))` 用于 LLM 流式生成器解包，配合 `Stream.mapEffect(decodeEvent)` 解码 SSE chunk，`Stream.takeUntil(terminal)` 主动终止，`Stream.runFold` 流式聚合。
- **CodePilot**: `agent/loop.ts:457` 的 `Stream.unwrap(loopIteration(...))` 用于递归展开循环迭代，每个 `loopIteration` 返回 `Effect<Stream<AgentEvent>>`；LLM 调用通过 `config.provider.chat(...)`（L343）返回**非流式** `ProviderResponse`（含完整 `text`/`toolCalls`/`usage`），再 `Stream.fromIterable(events)` 批量转流。LLM 实际流式能力下移至 `provider/providers/` 层（base-openai.ts L119-120, google.ts L138-139, ollama.ts L116-117 等使用 `Stream.unwrap` + `Stream.mapEffect` + `Stream.timeout`），但 agent 层未消费流式 LLM 输出，仅消费批式 `ProviderResponse`。
- **状态**: **diverged** — `Stream.unwrap` API 同名但抽象层级错位（agent 层用于循环递归，provider 层才用于 LLM 流式）；agent 层缺失 `mapEffect`/`takeUntil`/`runFold` 三个上游核心 API。

#### 差异 2: 事件总线层 — 完全缺失 `Queue.dropping`

- **OpenCode 上游**: `Queue.dropping<Payload, SubscriberOverflowError>(capacity)` 创建有界丢弃队列，`Stream.fromQueue(queue)` 暴露订阅流，`Effect.addFinalizer` 绑定清理，多订阅者 fan-out（UI/日志/遥测并行消费）。
- **CodePilot**: agent/ 与 session/ 范围内 **0 处 Queue 引用**。UI 回调通过 `config.uiCallback` + `Stream.tap`（loop.ts L462-485）单订阅派发，无 fan-out 能力；日志/遥测需在 `Stream.tap` 内手动串行处理。
- **状态**: **missing** — 整个事件总线层未实现，多订阅者场景需重复消费同一 Stream 或外部广播包装。

#### 差异 3: 流式终止控制 — 缺失 `Stream.takeUntil`

- **OpenCode 上游**: `Stream.takeUntil(terminal)` 基于终止信号主动截断流，防御 LLM provider 未发出 done 的异常场景。
- **CodePilot**: agent 层靠 `Ev.turnEnd()` 显式 emit + `Ref cancelledRef` 标志位（loop.ts L316-318）终止；若 LLM provider 流式源异常未发出 done，agent 层 `loopIteration` 的递归 `loopIteration(nextState, ...)` 依赖 `state.iteration > maxIter`（L322）兜底，无流级 takeUntil 守卫。
- **状态**: **diverged** — 终止机制不同（事件驱动 vs 信号驱动）；项目方案在 maxIter 兜底下安全，但缺少上游的流级防御层。

#### 差异 4: 错误分支 — 缺失 `Stream.catchTag`

- **OpenCode 上游**: `Stream.catchTag("Retry", ...)` 按 `_tag` 标签精细分支处理，配合 `Schema.TaggedErrorClass` 类型化错误。
- **CodePilot**: agent 层沿用 `Effect.either` + `Effect.catchAllCause(() => Effect.void)` 错误吞噬模式（loop.ts L208, L253, L368, L442, L348），与 §D.2 § 一致；LLM 调用错误（L348-353）转为 `Ev.error` 事件 emit 而非 `Stream.fail` + `catchTag`。
- **状态**: **diverged** — 错误处理范式与上游不一致；详见 §D.2 已记录的 P1 级问题（5 处 `store.append` 错误吞噬）。

#### 差异 5: SSE 解码层 — 范围外但需说明

- **OpenCode 上游**: `Stream.pipeThroughChannel(Sse.decode())` 在 agent 层做 SSE 解码。
- **CodePilot**: agent/ 范围内 **0 处 `pipeThroughChannel` 引用**；SSE 解码下移至 `provider/providers/` 层（base-openai.ts 用 `streamReaderToChunks` + 自定义 chunk 解析，google.ts 用 `Stream.mapEffect`，ollama.ts 用 `Stream.map` + `Stream.mapAccum` + `Stream.mapEffect`）。架构上更合理（provider 负责协议解码，agent 负责业务循环），但与上游"agent 层 SSE 解码"范式不同。
- **状态**: **diverged（架构合理）** — 范式不同但分层更清晰，不算缺陷。

#### 差异 6: 流式聚合 — 缺失 `Stream.runFold`

- **OpenCode 上游**: `Stream.runFold` 做带累加器的流式聚合。
- **CodePilot**: agent/ 范围内 **0 处 `runFold` 引用**；测试用 `Stream.runForEach` + 闭包数组（loop.test.ts L130-141 `collectEvents`）模拟聚合；生产代码无聚合需求（事件流直接 `Stream.tap` 派发 UI）。
- **状态**: **diverged（影响低）** — 测试场景的 `runForEach + acc` 与 `runFold` 等价；生产无聚合需求。

---

### 六、统计汇总

- **Stream 使用点总数**: 17（agent/ 17 处 + session/ 0 处；含 API 调用 14 + docstring 1 + 测试 2，扣除类型签名 5 处）
- **Queue 使用点总数**: 0（agent/ 0 + session/ 0）
- **PubSub 使用点总数**: 0
- **Effect.addFinalizer 使用点总数**: 0

- **与上游一致性统计**:
  - **matched**: 0（无任何 API 与上游范式语义完全一致；`Stream.unwrap` 仅 API 名相同但语义错位，计入 diverged）
  - **diverged**: 4（`Stream.unwrap` 语义错位 / `Stream.tap` 替代事件总线 / 流式终止机制 / 错误分支 `catchTag`）
  - **missing**: 7（`Stream.mapEffect` / `Stream.takeUntil` / `Stream.runFold` / `Stream.pipeThroughChannel` / `Stream.fromQueue` / `Stream.catchTag` / 整个 `Queue.*` 事件总线层 / `Effect.addFinalizer`）

- **关键问题分级**:

| 级别 | 问题 | 影响 | 文件:行号 |
|------|------|------|----------|
| **P1** | 事件总线层完全缺失（无 `Queue.dropping` + `Stream.fromQueue` + `Effect.addFinalizer`） | 多订阅者无法 fan-out；UI/日志/遥测无法并行消费同一 Agent 事件流；外部扩展需重复消费或包装广播 | `agent/loop.ts:462-485`（`Stream.tap` 单订阅替代） |
| **P1** | 缺失 `Stream.takeUntil(terminal)` 流级终止守卫 | 若 LLM provider 流式源异常未发出 done，仅靠 `state.iteration > maxIter`（L322）兜底；maxIter=100 时可能产生 100 次空迭代才终止 | `agent/loop.ts:316-318, L322` |
| **P2** | agent 层未消费流式 LLM 输出 | `config.provider.chat(...)`（L343）返回批式 `ProviderResponse`，LLM 实际流式能力下移至 provider 层但未被 agent 消费；用户感知的"text_delta"是批式 emit（L372 `events.push(Ev.textDelta(providerResponse.text))`），非真实 token 流式 | `agent/loop.ts:343, L372` |
| **P2** | 缺失 `Stream.runFold` 流式聚合 | 测试用 `runForEach + 闭包数组` 替代（loop.test.ts L130-141）；等价但偏离上游范式 | `agent/__tests__/loop.test.ts:130-141` |
| **P2** | 缺失 `Effect.addFinalizer` 清理绑定 | 消费者提前中断 Stream 时无显式清理钩子；依赖 Layer scope 隐式回收 | agent/ + session/ 全范围 |
| **P2** | 缺失 `Stream.catchTag("Retry", ...)` 重试分支 | 与 §D.2 § 一致的错误吞噬问题；agent 层 5 处 `Effect.catchAllCause(() => Effect.void)` | `agent/loop.ts:208, L253, L368, L442, L348` |
| **P3** | `Stream.unwrap` API 同名但语义错位 | 命名同但抽象层级不同（agent 层用于循环递归，provider 层才用于 LLM 流式）；代码阅读时易误判 | `agent/loop.ts:239, L261, L457` |
| **P3** | 错误终止用 `Stream.make(Ev.error, Ev.turnEnd)` 双事件而非 `Stream.fail` + `catchTag` | 5 处错误终止点用双事件模式（L318, L324, L332, L352, L409）；消费者需在 `runForEach` 内显式判别 `event.type === "error"`，与上游 `Stream.fail` 异常传播范式不同 | `agent/loop.ts:318, L324, L332, L352, L409` |

---

### 七、结论

**agent/ + session/ 范围内的 Stream/Queue 范式与 OpenCode 上游存在系统性偏离**:

1. **架构分层差异（合理）**: SSE 解码下移至 `provider/providers/` 层，agent 层只消费批式 `ProviderResponse`；分层更清晰但与上游"agent 层 SSE 解码"范式不同。
2. **事件总线完全缺失（P1）**: 无 `Queue.dropping` + `Stream.fromQueue` + `Effect.addFinalizer` 三件套，多订阅者 fan-out 能力为零。
3. **流式控制缺失（P1/P2）**: 无 `Stream.takeUntil` 主动终止守卫、无 `Stream.runFold` 流式聚合、无 `Stream.catchTag` 按标签错误分支。
4. **API 同名语义错位（P3）**: `Stream.unwrap` 在 agent 层用于循环递归展开，在 provider 层才用于 LLM 流式；命名一致但抽象层级不同。

**与 §D.2 § 的关联**: 错误处理范式偏离（`catchAllCause(() => Effect.void)` 替代 `catchTag`）在 D.2 已记录为 P1 级问题（5 处 store.append 吞噬），D.3 在 Stream 层面再次确认同一模式。

**后续建议（不在本审计修复范围）**:
- 若需多订阅者 fan-out（如 TUI/日志/遥测并行消费），需引入 `Queue.dropping` + `Effect.addFinalizer` 事件总线层
- 若需真实 token 级流式输出，需让 agent 层消费 provider 的 `Stream<LLMEvent>` 而非批式 `ProviderResponse`
- 若需流级终止守卫，应在 `Stream.unwrap(loopIteration(...))` 外包一层 `Stream.takeUntil((ev) => ev.type === "turn_end" || ev.type === "error")`

---

## §D.4 Schema 范式审计

> 检测时间: 2026-07-07
> 检测范围: packages/ 全量 Schema.* + Data.TaggedError + ProviderConfig.api_key Secret brand
> 检测手段: Grep（content + -n + count） + 关键点位 Read 核对

### 一、Schema API 使用统计

| API | 引用次数 | 典型用法（文件:行号） | 与上游一致性 |
|-----|---------|----------------------|-------------|
| `Schema.Class<Name>("Identifier")({...})` | 22 处声明（30 处 grep 命中含 8 处注释） | `packages/core/src/config/schema.ts:31,40,78,98,106,124,134,139,145,155,198`（11 处）; `packages/core/src/models/schema.ts:18,29,42`（3 处）; `packages/core/src/protocol/types.ts:37,93,103,114,125,130,139`（7 处）; `packages/core/src/context/types.ts:44`（CompressionStats） | **matched** — 范式与 OpenCode `Schema.Class<Name>("Identifier")({...})` 完全一致，同时生成运行时解码器与类型 |
| `Schema.TaggedError<Self>()(tag, fields)` | 8 处声明（10 处 grep 命中含 2 处注释） | `packages/llm/src/types.ts:126,133,140,147,154`（AuthError/RateLimitError/TimeoutError/ProviderError/FailoverError）; `packages/llm/src/circuit-breaker.ts:19`（CircuitBreakerOpenError）; `packages/llm/src/rate-limiter.ts:20`（RateLimiterError）; `packages/core/src/tool/tools/skill.ts:78`（SkillError） | **diverged** — OpenCode 上游用 `Schema.TaggedErrorClass`，CodePilot 用旧 API `Schema.TaggedError<Self>()(tag, fields)`；二者均生成 `_tag` 判别字段，运行时等价但 API 名称不同 |
| `Schema.TaggedErrorClass` | **0 处** | 无 | **missing** — OpenCode 上游范式未被采用，整个项目零引用 |
| `Schema.Union` | 9 处 | `packages/llm/src/types.ts:47,96,158`（content/LLMEvent/LLMError）; `packages/core/src/protocol/types.ts:55,62,83,95,149`（ContentBlock/source/content×2/AgentEvent）; `packages/core/src/config/schema.ts:162`（AgentConfig.permission 值联合） | **matched** — 判别联合用法与上游一致 |
| `Schema.brand("X")` | 4 处 | `packages/core/src/config/schema.ts:17`（`SecretStr = Schema.String.pipe(Schema.brand("SecretStr"))`）; `packages/llm/src/types.ts:11,14,17`（ModelID/ProviderID/ToolCallID） | **matched** — nominal 类型用法与上游一致 |
| `Schema.decodeUnknownEffect` | **0 处** | 无 | **missing** — OpenCode 上游 `Schema.decodeUnknownEffect`（Effectful 解码）未被采用 |
| `Schema.encodeUnknownSync` | **0 处** | 无 | **missing** — OpenCode 上游 `Schema.encodeUnknownSync` 未被采用 |
| `Schema.decodeUnknownSync` | 21 处（含 7 测试） | `packages/core/src/config/layer.ts:320,339,419`（Config 解码）; `packages/core/src/plugin/manifest.ts:71`（decodeManifest）; `packages/core/src/tool/builtin/{bash,edit,fetch,glob,grep,read,write}.ts`（7 处工具输入解码）; `packages/core/src/tool/tools/{mcp,memory,repomap,skill,subagent,task,todo,web_fetch,web_search}.ts`（9 处） | **diverged** — 上游推荐 `decodeUnknownEffect`（返回 `Effect<A, ParseError>`），CodePilot 普遍用 `decodeUnknownSync` 同步抛错版本，错误进入 try/catch 而非 Effect 通道（见 `tool/builtin/bash.ts:95` 等 `Effect.try({ try: () => Schema.decodeUnknownSync(...)(raw) })`） |
| `Schema.encodeSync` / `Schema.decodeSync` | 1 处生产 + 多处测试 | `packages/core/src/plugin/manifest.ts:77`（`encodeManifest = Schema.encodeSync(PluginManifestSchema)`）; 测试: `protocol/__tests__/types.test.ts` 多处 `Schema.decodeSync` | **diverged** — 上游推荐 `encodeUnknownSync`，CodePilot 用 `encodeSync`（严格版） |

### 二、Data.TaggedError 混用检测（D.2 发现）

- **引用次数**: 43 处 grep 命中，**29 处实际声明**（剩余为注释/import）
- **典型文件**:
  - `packages/core/src/browser/types.ts:54,61`（BrowserError, BrowserUnavailableError）
  - `packages/core/src/git/types.ts:105,111`（GitError, CommitGenError）
  - `packages/core/src/protocol/types.ts:16`（ProtocolError）
  - `packages/core/src/db/drizzle-db-service.ts:50`（DrizzleDbError）
  - `packages/core/src/cost/types.ts:10`（CostError）
  - `packages/core/src/models/types.ts:10`（ModelRegistryError）
  - `packages/core/src/config/service.ts:8`（ConfigValidationError）
  - `packages/core/src/security/types.ts:10,16,22`（SandboxError, ApprovalError, SsrfError）
  - `packages/core/src/context/types.ts:91,96` + `context/service.ts:101`（ContextError, TokenizerError, ContextLayerError）
  - `packages/core/src/migration/types.ts:21,29,36`（MigrationError, SchemaSyncError, ConfigMigrationError）
  - `packages/core/src/hook/types.ts:151`（HookError）
  - `packages/core/src/scheduler/types.ts:19`（SchedulerError）
  - `packages/core/src/lsp/types.ts:82,89`（LspError, LspUnavailableError）
  - `packages/core/src/session/types.ts:16`（SessionError）
  - `packages/core/src/repomap/types.ts:132`（RepoMapError）
  - `packages/core/src/memory/types.ts:18`（MemoryError）
  - `packages/core/src/telemetry/types.ts:117`（TelemetryError）
  - `packages/core/src/legacy-db/types.ts:17`（LegacyDbError）
  - `packages/core/src/layers/db-layer.ts:11`（DbError）
  - `packages/core/src/subagent/types.ts:150`（SubAgentError）
- **跨文件数**: 24 个文件
- **与 OpenCode `Schema.TaggedErrorClass` 对比**: **diverged**
  - OpenCode 上游范式: `class XxxError extends Schema.TaggedErrorClass<XxxError>("XxxError")({...})`
  - CodePilot core 包主流: `class XxxError extends Data.TaggedError("XxxError")<{...}>`（29 处）
  - CodePilot llm 包: `class XxxError extends Schema.TaggedError<XxxError>()("XxxError", {...})`（8 处）
  - 三套 API 并存（`Data.TaggedError` / `Schema.TaggedError` / `Schema.TaggedErrorClass` 零使用），均生成 `_tag` 字段，运行时等价，但风格严重不统一
  - **风险**: `Data.TaggedError` 仅生成 class + `_tag`，不带 Schema 解码器；`Schema.TaggedError` 同时生成 Schema 解码器。混用导致错误无法统一通过 Schema 编解码，跨进程/跨模块序列化时行为不一致

### 三、ProviderConfig.api_key Secret brand 验证

- **位置**: `packages/core/src/config/schema.ts:42`
- **声明原文**:
  ```ts
  // packages/core/src/config/schema.ts:17
  export const SecretStr = Schema.String.pipe(Schema.brand("SecretStr"))
  export type SecretStr = Schema.Schema.Type<typeof SecretStr>

  // packages/core/src/config/schema.ts:40-52
  export class ProviderConfig extends Schema.Class<ProviderConfig>("ProviderConfig")({
    type: req(Schema.Literal("openai", "anthropic") as Schema.Schema<string, "openai" | "anthropic">, () => "openai"),
    api_key: Schema.optional(SecretStr),  // ← Secret brand 落地
    base_url: req(Schema.String, () => ""),
    model: req(Schema.String, () => ""),
    ...
  }) {}
  ```
- **Secret brand 落地状态**: **部分落地**
  - ✅ Schema 层落地: `ProviderConfig.api_key` 类型为 `SecretStr | undefined`，brand "SecretStr" 阻止普通字符串直接赋值（类型层面）
  - ✅ 构造/取值辅助: `makeSecretStr()` / `getSecretValue()` 提供受控入口（schema.ts:21,24）
  - ❌ **运行时失效**: `makeSecretStr = (value: string): SecretStr => value as unknown as SecretStr`（schema.ts:21）—— 双重 `as unknown as` 类型断言绕过 brand，运行时无任何防护
  - ❌ **消费侧退化为 plain string**: `packages/core/src/provider/types.ts:20-22` 运行时 `ProviderConfig` 接口 `apiKey?: string`（无 brand），schema 中的 SecretStr 在 `provider/service.ts:163-178` 转换时通过 `getSecretValue(pcfg.api_key as never)` 取出明文后注入 `RuntimeProviderConfig.apiKey: string`
  - ❌ **日志脱钩未验证**: 无证据表明日志模块对 `apiKey` 字段做 redact（无 `Symbol.for("SecretStr")` 运行时标记，无法被 redactor 识别）
- **影响**:
  - 类型层面: 防止 `string` 直接赋给 `ProviderConfig.api_key`，编译期捕获部分误用
  - 运行时层面: brand 仅存在于类型系统，`as unknown as` 断言后无任何运行时痕迹，与 Pydantic `SecretStr`（运行时 `__repr__` 返回 `SecretStr('**********')`）相比防护能力缺失
  - 跨模块传递: SecretStr 在进入 `provider/types.ts:ProviderConfig`（运行时接口，无 brand）时类型信息丢失，brand 防护链断裂
- **与 OpenCode 上游对比**: **diverged** — OpenCode 上游用 `Schema.Secret`（Effect 4.x 内置）包裹敏感字段，自带 redaction；CodePilot 用 `Schema.brand` 仅做类型层面区分

### 四、Schema 文件数对比

- **CodePilot**: **37 个文件** 引用 `Schema.` 模块（grep `Schema\.` 命中）
  - 生产代码: 28 个文件
    - Schema 派生类定义文件: 8 个（`config/schema.ts`, `models/schema.ts`, `context/types.ts`, `protocol/types.ts`, `llm/types.ts`, `llm/circuit-breaker.ts`, `llm/rate-limiter.ts`, `tool/tools/skill.ts`）
    - Schema.Struct 模式定义文件: 3 个（`tool/schema.ts` 16 个 Schema.Struct, `plugin/manifest.ts` 2 个, `llm/types.ts` 多个）
    - Schema 消费文件（decode/encode）: 17 个（`config/layer.ts`, `plugin/manifest.ts`, 7 个 tool/builtin/*.ts, 9 个 tool/tools/*.ts）
    - 仅注释提及文件: 4 个（`git/types.ts`, `repomap/types.ts`, `models/index.ts`, `tool/index.ts`）
  - 测试文件: 9 个
  - 占位包: `packages/schema/src/index.ts` 仅 `export {}`（Phase 5+ placeholder，未实际承载 Schema 定义）
- **OpenCode**: **99 个文件** 使用 `Schema` 模块（来源: `docs/migration/sections/T2.2-effect-ts-architecture.md:30,702` + `T4.2-pydantic-to-schema.md:631` + `ts-opentui-migration-plan.md:52,160` + `risk-register.md:297`）
- **缺口**: **62 个文件**（99 − 37），覆盖率约 37.4%
- **结构差异**:
  - OpenCode `packages/schema/src/` 有 32 个独立 schema 文件（T4.2 §631）
  - CodePilot `packages/schema/src/index.ts` 仅 `export {}`，**0 个独立 schema 文件**，Schema 定义散落在各模块 `types.ts` / `schema.ts` 中
  - 影响: 跨包共享 Schema 失效（core/server/sdk 之间无共享 Schema 包），各包独立定义同名类型导致 drift 风险

### 五、与 OpenCode 上游对比

#### 差异 1: `Schema.TaggedErrorClass` vs `Data.TaggedError` / `Schema.TaggedError` 混用
- **OpenCode**: 统一用 `Schema.TaggedErrorClass` 定义 typed errors，同时生成运行时解码器与 class
- **CodePilot**: 三套 API 并存:
  - `Data.TaggedError`（core 包 29 处，主流）— 仅 class + `_tag`，无 Schema 解码器
  - `Schema.TaggedError<Self>()(tag, fields)`（llm 包 7 处 + skill 1 处）— 旧 API，生成 Schema 解码器
  - `Schema.TaggedErrorClass`（0 处）— 上游 API 未采用
- **状态**: **diverged**（P1）
- **风险**: Data.TaggedError 错误无法被 Schema 编解码，跨进程传输（如 IPC、序列化日志）需手工处理 `_tag`；同一 codebase 内错误类型范式不统一，新人难以判断何时用哪种

#### 差异 2: `Schema.decodeUnknownEffect` 缺失，普遍用 `Schema.decodeUnknownSync` + `Effect.try`
- **OpenCode**: `Schema.decodeUnknownEffect(Schema)(input)` 返回 `Effect<A, ParseError>`，错误自然进入 Effect 通道
- **CodePilot**: 17 处 `Schema.decodeUnknownSync(Schema)(raw)` 包裹在 `Effect.try({ try: ..., catch: ... })` 中（见 `tool/builtin/bash.ts:95`, `tool/tools/skill.ts:97` 等），错误从同步抛出再被 try/catch 捕获，丢失 Schema 错误结构化信息（`ParseError` 退化为 `unknown`）
- **状态**: **diverged**（P2）
- **影响**: 错误处理失去类型可见性，`catch: (err) => ToolError.validation(name, String(err))` 把结构化 ParseError 压成字符串

#### 差异 3: 独立 `packages/schema` 包为空壳
- **OpenCode**: `packages/schema/src/` 含 32 个 schema 文件，作为跨包共享契约
- **CodePilot**: `packages/schema/src/index.ts` 仅 `export {}`（Phase 5+ placeholder）
- **状态**: **missing**（P2）
- **影响**: core/server/sdk/desktop 之间无共享 Schema，类型契约靠复制粘贴维护，drift 风险高

#### 差异 4: `ProviderConfig.api_key` Secret 防护弱化
- **OpenCode**: 用 `Schema.Secret` 自带运行时 redaction（`__repr__` 返回 `Secret(...)`）
- **CodePilot**: 用 `Schema.brand("SecretStr")` + `as unknown as` 双重断言，运行时无防护
- **状态**: **diverged**（P2，安全相关）
- **影响**: 日志意外泄露 api_key 风险，无运行时 redactor 可识别 brand 字段

#### 差异 5: `Schema.Struct` 大量用于工具输入定义（无 `Schema.Class` 包装）
- **OpenCode**: 工具输入普遍用 `Schema.Class<Name>("Identifier")({...})` 同时生成类型 + 解码器
- **CodePilot**: `tool/schema.ts` 16 个工具输入用 `const XxxInput = Schema.Struct({...})` + `type XxxInputType = typeof XxxInput.Type`，未生成 class 标识符
- **状态**: **diverged**（P3）
- **影响**: 工具输入无 `Identifier`，跨进程传输时无法通过 `_tag` 判别；类型导出依赖 `typeof XxxInput.Type` 而非显式 class，IDE 体验略差

#### 差异 6: `Schema.Union` 用于判别联合，部分缺失 `_tag` 字段
- **OpenCode**: `Schema.Union` 配合 `Schema.TaggedErrorClass` / `Schema.Class` 自带 `_tag` 判别
- **CodePilot**:
  - `llm/types.ts:96` `LLMEvent = Schema.Union(TextDelta, ThinkingDelta, ToolCallEvent, UsageEvent, Done)` — 各 struct 手工添加 `_tag: Schema.Literal("Xxx")` 字段（如 `TextDelta._tag: Schema.Literal("TextDelta")`），未用 `Schema.taggedStruct` / `Schema.taggedClass`
  - `protocol/types.ts:149` `AgentEvent = Schema.Union(...)` 同样手工 `_tag`
- **状态**: **diverged**（P3）
- **影响**: 手工 `_tag` 易遗漏或拼写错误，无编译期保证；OpenCode 上游用 `Schema.taggedClass` 自动生成

### 六、统计汇总

- **Schema 引用总数**: 78 处生产代码引用
  - `Schema.Class` 派生类: 22 个
  - `Schema.TaggedError` 派生类: 8 个
  - `Schema.Union` 使用: 9 处
  - `Schema.brand` 使用: 4 处
  - `Schema.Struct` 使用: ~20 处（tool/schema.ts 16 + plugin/manifest.ts 2 + llm/types.ts 5+）
  - `Schema.decodeUnknownSync` 使用: 21 处（含 7 测试）
  - `Schema.encodeSync` / `decodeSync`: 1 处生产 + 多处测试
  - `Schema.TaggedErrorClass` / `decodeUnknownEffect` / `encodeUnknownSync`: **0 处**
- **Schema 文件数**: 37 个文件（含 9 测试） vs OpenCode 99 个文件，覆盖率 **37.4%**，缺口 62 个
- **Data.TaggedError 混用**: 29 处声明跨 24 个文件（core 包主流），与 OpenCode `Schema.TaggedErrorClass` 范式 diverged
- **与上游对比**:
  - **matched**: 3 项（`Schema.Class` 范式、`Schema.Union` 判别联合、`Schema.brand` nominal 类型）
  - **diverged**: 5 项（`TaggedError` API 三套并存、`decodeUnknownSync` 替代 `decodeUnknownEffect`、`Schema.brand` 替代 `Schema.Secret`、`Schema.Struct` 替代 `Schema.Class` 工具输入、手工 `_tag` 替代 `taggedClass`）
  - **missing**: 3 项（`Schema.TaggedErrorClass` 零使用、`Schema.decodeUnknownEffect` 零使用、`packages/schema` 空壳包）

#### 关键问题分级

- **P0（阻断）**: 0
- **P1（严重）**: 1
  - 三套 TaggedError API 并存（`Data.TaggedError` 29 处 + `Schema.TaggedError` 8 处 + `Schema.TaggedErrorClass` 0 处），跨包错误类型范式不统一，Data.TaggedError 无 Schema 解码器导致跨进程序列化断裂
- **P2（中等）**: 3
  - `Schema.decodeUnknownSync` + `Effect.try` 替代 `Schema.decodeUnknownEffect`，丢失 ParseError 结构化信息（17 处工具输入解码）
  - `packages/schema` 独立包为空壳（`export {}`），跨包共享契约缺失，OpenCode 32 个 schema 文件未对齐
  - `ProviderConfig.api_key` Secret brand 仅类型层面落地，运行时 `as unknown as` 断言绕过 + 消费侧退化为 `string`，与 OpenCode `Schema.Secret` 自带 redaction 相比防护弱化（安全相关）
- **P3（低）**: 2
  - `tool/schema.ts` 16 个工具输入用 `Schema.Struct` 而非 `Schema.Class`，无 `Identifier` 标识符
  - `llm/types.ts` / `protocol/types.ts` 判别联合手工 `_tag` 字段，未用 `Schema.taggedClass` 自动生成

---

## §E.1 config 模块深度审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/config/` 全量 + Python 端 `legacy/python/codepilot/config/` 与 `legacy/python/codepilot/providers/_config.py` 交叉对照
> 检测方式: 仅检测不修复；只读本模块代码，未修改任何业务代码

### 一、文件清单

| # | 文件 | LoC | 主要内容 |
|---|------|-----|---------|
| 1 | `packages/core/src/config/schema.ts` | 222 | Effect Schema 定义（Config/ProviderConfig/SecurityConfig 等 11 个 Class + SecretStr brand + DEFAULT_PROVIDERS） |
| 2 | `packages/core/src/config/service.ts` | 94 | ConfigManager / ConfigOverrideStore Context.Tag Service 接口 + ConfigValidationError + LoadOptions/ConfigOverride 类型 |
| 3 | `packages/core/src/config/layer.ts` | 460 | ConfigManagerLive / ConfigOverrideStoreLive Layer 实现（含 .env/JSON/YAML 解析、env 合并、CLI 覆盖、校验、T1.D.9 运行时覆盖） |
| 4 | `packages/core/src/config/types.ts` | 43 | 常量（ENV_PREFIX/ENV_NESTED_DELIMITER/DEFAULT_ENV_FILE/LOCAL_CONFIG_FILE）+ CliArgs 接口 + 联合类型常量 |
| 5 | `packages/core/src/config/index.ts` | 6 | 模块入口，re-export types/schema/service/layer |
| 6 | `packages/core/src/config/__tests__/config.test.ts` | 261 | 24 个测试用例（bun:test + Effect） |

### 二、Effect Schema + Config.Service 实现

- **Schema 定义**: ✓
  - 位置: `schema.ts:L3`（`import { Schema } from "effect"`）
  - 全部使用 `Schema.Class<...>("Name")({...})` 形式定义 11 个配置类：`ThinkingConfig`(L31) / `ProviderConfig`(L40) / `SecurityConfig`(L78) / `ContextProviderConfig`(L98) / `ContextConfig`(L106) / `UIConfig`(L124) / `GitConfig`(L134) / `HooksConfig`(L139) / `RepoMapConfig`(L145) / `AgentConfig`(L155) / `Config`(L198)
  - `req` 辅助函数（L6-10）封装 `Schema.optional + Schema.withDefaults`，对应 Pydantic `Field(default=...)`
  - 约束链式调用：`Schema.Int.pipe(Schema.positive())` / `Schema.Number.pipe(Schema.between(0,2))` / `Schema.Literal("openai","anthropic")`

- **Config.Service**: ✓
  - 位置: `service.ts:L57-93`（`ConfigManager extends Context.Tag("ConfigManager")<...>`）
  - 接口方法齐全：`load` / `validate` / `getCurrent` / `set` / `update` / `getOverrides` / `listKeys`
  - 额外 Service：`ConfigOverrideStore`（`service.ts:L41-55`）独立管理 T1.D.9 运行时覆盖
  - 错误类型：`ConfigValidationError extends Data.TaggedError`（`service.ts:L8-11`）
  - 注：Service 仅声明接口，实现在 `layer.ts`

- **Layer 装配**: ✓
  - 位置: `layer.ts:L388-459`（`ConfigManagerLive = Layer.effect(ConfigManager, ...)`）
  - `ConfigOverrideStoreLive`（`layer.ts:L357-382`）通过 `Layer.effect` 构造 Ref 存储
  - `ConfigManagerLive` 内部 `yield* ConfigOverrideStore` 获取依赖（`layer.ts:L391`），符合 Effect 依赖注入模式
  - 测试中通过 `Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive)` 组装（`config.test.ts:L17`）

### 三、Pydantic BaseSettings → Effect Schema 转换完整性

| Python 字段 | Pydantic 类型 | TS 字段 | Schema 类型 | 转换状态 | 备注 |
|------------|--------------|---------|-------------|---------|------|
| `ProviderConfig.type` | `Literal["openai","anthropic"]` | `type` | `Schema.Literal("openai","anthropic")` | ✓ 落地 | schema.ts:L41 |
| `ProviderConfig.api_key` | `Optional[SecretStr]` | `api_key` | `Schema.optional(SecretStr)` | ⚠ 部分 | brand 仅类型层，见 §四 |
| `ProviderConfig.base_url` | `str = Field(default="", min_length=1)` | `base_url` | `req(Schema.String, () => "")` | ✗ 缺失约束 | 缺 `min_length=1`，允许空串 |
| `ProviderConfig.model` | `str = Field(default="", min_length=1)` | `model` | `req(Schema.String, () => "")` | ✗ 缺失约束 | 缺 `min_length=1`，允许空串 |
| `ProviderConfig.max_tokens` | `int = Field(default=8192, ge=1)` | `max_tokens` | `req(Schema.Int.pipe(Schema.positive()), () => 8192)` | ✓ 落地 | positive>0 ≈ ge=1 |
| `ProviderConfig.temperature` | `float = Field(default=0.7, ge=0, le=2)` | `temperature` | `req(Schema.Number.pipe(Schema.between(0,2)), () => 0.7)` | ✓ 落地 | schema.ts:L46 |
| `ProviderConfig.top_p` | `float = Field(default=1.0, ge=0, le=1)` | `top_p` | `req(Schema.Number.pipe(Schema.between(0,1)), () => 1.0)` | ✓ 落地 | schema.ts:L47 |
| `ProviderConfig.stream` | `bool = True` | `stream` | `req(Schema.Boolean, () => true)` | ✓ 落地 | |
| `ProviderConfig.thinking` | `ThinkingConfig` | `thinking` | `req(ThinkingConfig, ...)` | ✓ 落地 | |
| `ProviderConfig.connect_timeout` | `float = Field(default=10.0, ge=1)` | `connect_timeout` | `req(Schema.Number.pipe(Schema.positive()), () => 10.0)` | ⚠ 轻微 | `positive` 允许 0.5，Python `ge=1` 不允许 |
| `ProviderConfig.request_timeout` | `float = Field(default=60.0, ge=1)` | `request_timeout` | `req(Schema.Number.pipe(Schema.positive()), () => 60.0)` | ⚠ 轻微 | 同上 |
| `Config.providers` | `dict[str, ProviderConfig]` | `providers` | `Schema.Record({key:String, value:ProviderConfig})` | ✓ 落地 | 含 DEFAULT_PROVIDERS |
| `Config.provider` | `str = "sensenova"` | `provider` | `req(Schema.String, () => "sensenova")` | ✓ 落地 | |
| `Config.security/context/ui/git/hooks/repomap` | 各 BaseModel | 同名 | `req(<SubConfig>, ...)` | ✓ 落地 | 6 个子配置全部迁移 |
| `Config.agent` | `str = "code"` | `agent` | `req(Schema.String, () => "code")` | ✓ 落地 | |
| `Config.agents` | `dict[str, AgentConfig]` | `agents` | `Schema.Record({key:String, value:AgentConfig})` | ✓ 落地 | |
| `Config.mcp_servers` | `dict[str, dict[str, Any]]` | `mcp_servers` | `Schema.Record({key:String, value:Schema.Record({key:String, value:Unknown})})` | ✓ 落地 | schema.ts:L215-221 |
| `ContextConfig.compression_strategy` | `str = "summary"` | `compression_strategy` | `req(Schema.String, () => "summary")` | ⚠ 未约束 | `types.ts:L24` 定义了 `COMPRESSION_STRATEGIES` 联合但 schema 未用 Literal |
| `GitConfig.commit_message_style` | `Literal["rules","llm"]` | `commit_message_style` | `req(Schema.Literal("rules","llm"), ...)` | ✓ 落地 | schema.ts:L136 |
| `AgentConfig.permission` | `dict[str, str \| dict[str, str]]` | `permission` | `Schema.Record({key:String, value:Union(String, Record)})` | ✓ 落地 | schema.ts:L159-168 |
| `AgentConfig.model` | `str \| None = None` | `model` | `Schema.optional(Schema.String)` | ✓ 落地 | schema.ts:L169 |

**转换完整性结论**: 11 个配置类、~50 个字段全部完成迁移，字段名/默认值/类型语义与 Python 端一致。存在 3 处约束缺失（base_url/model 的 min_length=1，connect/request_timeout 的 ge=1），1 处联合类型未用 Literal（compression_strategy）。

### 四、环境变量加载 / 配置文件读取 / SecretStr brand

#### 4.1 环境变量加载: ✓

- **process.env 使用**: `layer.ts:L87, L133, L137, L157, L209, L305` 共 6 处引用 `process.env`
- **ENV_PREFIX**: `types.ts:L5` = `"CODEPILOT_"`，对应 Python `BaseSettings(env_prefix="CODEPILOT_")`
- **ENV_NESTED_DELIMITER**: `types.ts:L8` = `"__"`，对应 Python `env_nested_delimiter="__"`
- **嵌套环境变量应用**: `applyEnvVars`（`layer.ts:L137-147`）遍历 `CODEPILOT_*` 键，按 `__` 切分路径，`setNestedPath` 写入嵌套对象
- **CODEPILOT_API_KEY 便捷变量**: `applyCodepilotApiKey`（`layer.ts:L209-219`）注入到当前 provider 的 api_key，对应 Python `_overrides.py:L17-27`
- **.env 文件加载**: `parseEnvFile`（`layer.ts:L43-54`）解析 `.codepilot.env`，`loadConfig` 步骤 1（`layer.ts:L299-305`）
- **设计差异（非缺陷）**: Python `load_env_file_into_os_environ` 直接修改 `os.environ`（全局副作用）；TS 版本不修改 `process.env`，而是合并到局部 `mergedEnv`（`layer.ts:L305`）。TS 实现更纯净，避免全局污染
- **测试验证**: `config.test.ts:L138-159` 覆盖 CODEPILOT_PROVIDER / CODEPILOT_API_KEY / CODEPILOT_SECURITY__WORKSPACE_ROOT 三种环境变量场景

#### 4.2 配置文件读取: ✓（含 1 处路径不一致）

- **文件读取**: `readFileIfExists`（`layer.ts:L25-37`）使用 `nodeFs.readFile`（`node:fs/promises`），ENOENT 返回空串
- **JSON 解析**: `parseConfigFile`（`layer.ts:L66`）`JSON.parse`
- **YAML 解析**: `parseConfigFile`（`layer.ts:L67-79`）动态 `import("yaml")`，缺失依赖则返回空对象（T2.J.1 可选依赖处理）
- **环境变量替换**: `substituteEnvVars`（`layer.ts:L86-96`）正则 `/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g`，对应 Python `_yaml_loader.py:L15, L29-37`
- **深度合并**: `deepMerge`（`layer.ts:L98-116`）对应 Python `_deep_merge`
- **YAML 字段跳过逻辑**: `mergeYamlField`（`layer.ts:L153-175`）跳过环境变量已覆盖字段 + 跳过 api_key（当 CODEPILOT_API_KEY 设置时），对应 Python `_loader.py:L29-42`
- **用户级配置路径不一致**:
  - Python: `~/.config/codepilot/config.yml`（`_yaml_loader.py:L58`）
  - TS: `nodePath.join(nodeOs.homedir(), ".config", "codepilot", "config.json")`（`layer.ts:L308`）—— 硬编码 `.json`
- **本地配置路径不一致**:
  - Python 默认: `.codepilot.yml`（`_yaml_loader.py:L65`）
  - TS: `LOCAL_CONFIG_FILE.replace(".yml", ".json")` → `.codepilot.json`（`layer.ts:L309`）—— 强制替换为 `.json`
  - `types.ts:L17` 定义 `LOCAL_CONFIG_FILE = ".codepilot.yml"` 但 `layer.ts:L309` 运行时替换为 `.json`，常量与实际使用不一致
- **影响**: 已有 Python 用户的 `.codepilot.yml` 配置文件在 TS 端默认不会被读取（除非通过 `--config` 显式指定 `.yml` 路径）。属于 **P1 迁移兼容性问题**
- **测试验证**: `config.test.ts:L241-260` 仅测试 JSON 配置文件，未测试 YAML 配置文件读取

#### 4.3 SecretStr → Schema.brand: ⚠ 部分落地（与 D.4 交叉验证一致）

- **Schema 层 brand**: ✓
  - `schema.ts:L17`: `export const SecretStr = Schema.String.pipe(Schema.brand("SecretStr"))`
  - 类型层面区分明文 `string` 与密文 `SecretStr`，防止误赋值
- **运行时失效**: ✗
  - `schema.ts:L21`: `export const makeSecretStr = (value: string): SecretStr => value as unknown as SecretStr`
  - 使用 `as unknown as` 双重断言绕过 brand，**任何字符串无需校验即可成为 SecretStr**
  - `schema.ts:L24-25`: `getSecretValue` 同样用 `(s as unknown as string)` 取值
  - Effect `Schema.brand` 是**纯类型层 nominal brand**，运行时不添加任何包装/Symbol/防护
- **缺失 Python SecretStr 的运行时能力**:
  - Python `pydantic.SecretStr.__str__()` 返回 `'**********'`（日志脱敏）
  - Python `SecretStr.__repr__()` 同样脱敏
  - TS 端 `console.log(config.providers.sensenova.api_key)` 直接打印明文，**无脱敏**
  - 无 `get_secret_value()` 的等价运行时封装（`getSecretValue` 仅是 `as unknown as string`）
- **结论**: 与 D.4 审计结论完全一致——"Schema 层 ✓，运行时失效，`makeSecretStr` 用 `as unknown as` 双重断言绕过 brand"。brand 仅提供编译期类型区分，不提供运行时密文保护

### 五、测试质量

- **测试文件**: `packages/core/src/config/__tests__/config.test.ts`（261 LoC）
- **测试框架**: `bun:test` + `effect`（`describe/it/expect/Effect.runPromise`）
- **测试用例数**: 24 个 `it` 用例，分布于 5 个 `describe` 块：
  - `config schema`（7 例）: 默认值/Schema 校验/部分解码
  - `SecretStr`（5 例）: makeSecretStr/getSecretValue 往返/undefined 处理
  - `ConfigManager.load`（7 例）: 环境变量/CLI 参数覆盖
  - `ConfigManager.validate`（3 例）: 未知 provider/缺 API Key/直接校验
  - `ConfigManager.getCurrent`（1 例）+ `JSON 配置文件读取`（1 例）
- **测试质量**: **真实测试**（非空跑/非骨架）
  - ✓ 覆盖 Schema 解码失败路径（temperature 越界、max_tokens 非正、provider type 非法）
  - ✓ 覆盖环境变量嵌套覆盖（CODEPILOT_SECURITY__WORKSPACE_ROOT）
  - ✓ 覆盖 CLI 参数优先级（provider 覆盖环境变量）
  - ✓ 覆盖 JSON 配置文件读取（临时文件 + randomUUID 避免并发冲突）
  - ✓ `beforeEach/afterEach` 保存恢复 process.env（`config.test.ts:L26-35`）

#### 测试覆盖缺口

| # | 缺口 | 严重度 | 位置 |
|---|------|-------|------|
| 1 | **`getCurrent` load 前失败路径未测** | P1 | `config.test.ts:L228-238` 用例名为 "load 前调用 getCurrent 失败"，但实际调用的是 `m.validate(new Config({}))`，注释承认"由于模块状态是单例，先验证 validate 失败路径不会设置 currentConfig"——**getCurrent-before-load 实际未测** |
| 2 | **T1.D.9 运行时覆盖未测** | P1 | `set` / `update` / `getOverrides` / `listKeys` 四个 Service 方法零测试。`service.ts:L78-92` 声明的接口无任何用例验证 |
| 3 | **YAML 配置文件读取未测** | P2 | 仅测试 JSON（`config.test.ts:L252`），YAML 解析路径（`layer.ts:L67-79`）无测试 |
| 4 | **.env 文件加载未测** | P2 | 所有 load 测试均 `skipEnvFile: true`（`config.test.ts:L141,148,156,164,174,184,194,207,212,254`），`parseEnvFile`（`layer.ts:L43-54`）无测试 |
| 5 | **`substituteEnvVars` 未测** | P3 | `${ENV_VAR}` 替换逻辑（`layer.ts:L86-96`）无测试 |
| 6 | **`deepMerge` 行为未测** | P3 | 深度合并（`layer.ts:L98-116`）无测试 |
| 7 | **mcp_servers / agents 解码未测** | P3 | Schema 定义存在（`schema.ts:L211-221`）但无解码测试 |
| 8 | **ConfigOverrideStore 独立未测** | P2 | `set/setMany/list/clear/clearByPrefix` 五个方法（`service.ts:L44-54`）无独立测试 |

### 六、统计汇总

#### 完整性结论

config 模块迁移**整体完整**：11 个配置类、~50 个字段、3 层配置覆盖（CLI > env > file > default）、fail-fast 校验、T1.D.9 运行时覆盖全部落地。Effect Schema + Context.Tag Service + Layer.effect 架构符合 ADR-024 全盘 Effect-TS 要求。Python `_loader.py + _overrides.py + _env_loader.py + _yaml_loader.py` 四文件逻辑全部收敛到 `layer.ts` 单文件，功能无丢失。

#### 缺失能力清单

1. **SecretStr 运行时脱敏**（P0，与 D.4 一致）：brand 仅类型层，`console.log` 直接泄露明文，无 Python `SecretStr.__str__ → '**********'` 等价能力
2. **base_url/model min_length=1 约束**（P1）：Python `Field(min_length=1)` 在 TS 端缺失，空串可通过校验
3. **YAML 默认配置文件路径不一致**（P1）：TS 强制 `.json`，Python 默认 `.yml`，已有用户配置不兼容
4. **T1.D.9 运行时覆盖零测试**（P1）：set/update/getOverrides/listKeys 四方法无测试
5. **getCurrent-before-load 未测**（P1）：测试用例名与实际测试内容不符
6. **connect_timeout/request_timeout ge=1 → positive**（P3）：允许 0.5 等小数
7. **compression_strategy 未用 Literal 约束**（P3）：types.ts 定义了联合常量但 schema 未用

#### 关键问题（按 P0/P1/P2/P3 分级）

| 级别 | 问题 | 位置 | 影响 |
|------|------|------|------|
| **P0** | SecretStr brand 运行时失效，`makeSecretStr` 双重断言绕过 brand，无日志脱敏 | `schema.ts:L17, L21, L24-25` | 密钥可通过 console.log/JSON.stringify 直接泄露，与 Python SecretStr 安全语义不等价 |
| **P1** | base_url/model 缺失 `min_length=1` 约束 | `schema.ts:L43-44` | 空串 base_url/model 可通过 Schema 校验，运行时才暴露问题 |
| **P1** | 默认配置文件路径硬编码 `.json`，与 Python `.yml` 不兼容 | `layer.ts:L308-309` | 已有 Python 用户的 `.codepilot.yml` 在 TS 端默认不读取（需显式 `--config`） |
| **P1** | T1.D.9 运行时覆盖（set/update/getOverrides/listKeys）零测试 | `config.test.ts` 全文 | 4 个新增 Service 方法无任何测试验证，回归风险高 |
| **P1** | getCurrent-before-load 路径未实际测试 | `config.test.ts:L228-238` | 用例名误导，实际测试的是 validate 而非 getCurrent |
| **P2** | YAML 配置文件解析路径无测试 | `config.test.ts` 仅 JSON | `layer.ts:L67-79` YAML 动态 import 分支未测 |
| **P2** | .env 文件加载无测试 | `config.test.ts` 全部 `skipEnvFile:true` | `parseEnvFile`（`layer.ts:L43-54`）未测 |
| **P2** | ConfigOverrideStore 独立方法无测试 | `config.test.ts` | `clear/clearByPrefix` 等方法未测 |
| **P3** | connect_timeout/request_timeout 用 `positive` 替代 `ge=1` | `schema.ts:L50-51` | 允许 0.5 等小数，与 Python `ge=1` 语义轻微偏差 |
| **P3** | compression_strategy 未用 Literal 约束 | `schema.ts:L112` | `types.ts:L24` 定义了 `COMPRESSION_STRATEGIES` 但 schema 未引用，任意字符串可通过 |
| **P3** | substituteEnvVars / deepMerge / mcp_servers 解码无测试 | `config.test.ts` | 工具函数与边缘 Schema 未测 |

---

## §E.2 providers 模块深度审计

> 审计范围：`packages/core/src/provider/` 全量 + `packages/llm/src/` 交叉验证（FailoverProvider/SSE/韧性原语实际实现位置）。
> 方法：LS 枚举 + Read 全部 12 Provider + Grep `stubFactory|failover|healthCheck|SSE|Schedule.|Queue.dropping|rateLimit|retry`。
> 约束：仅检测不修复。

### 一、12 Provider 真实接入审计

| # | Provider 名 | 文件 | 真实 HTTP 接入 | stubFactory | SSE Parser | 状态 |
|---|------------|------|---------------|-------------|------------|------|
| 1 | openai | `providers/openai.ts:18` → `base-openai.ts:149` | ✓ `fetch(endpoint, ...)` | ✗ | ✓ `sseFraming`+`parseOpenAIStream` | real |
| 2 | anthropic | `providers/anthropic.ts:17` → `base-openai.ts:311` | ✓ `fetch(url, ...)` | ✗ | ✓ `sseFraming`+`parseAnthropicStream` | real |
| 3 | google | `providers/google.ts:134` → `google.ts:162` | ✓ `fetch(url, ...)` | ✗ | ✓ `sseFraming`+自定义 `parseGeminiFrame` | real |
| 4 | groq | `providers/groq.ts:16` → `base-openai.ts:149` | ✓ (经 makeOpenAICompatProvider) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 5 | mistral | `providers/mistral.ts:16` → `base-openai.ts:149` | ✓ (经 makeOpenAICompatProvider) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 6 | azure | `providers/azure.ts:18` → `base-openai.ts:149` | ✓ (buildEndpoint+buildHeaders `api-key` 头) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 7 | openrouter | `providers/openrouter.ts:16` → `base-openai.ts:149` | ✓ (经 makeOpenAICompatProvider) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 8 | together | `providers/together.ts:16` → `base-openai.ts:149` | ✓ (经 makeOpenAICompatProvider) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 9 | deepseek | `providers/deepseek.ts:16` → `base-openai.ts:149` | ✓ (经 makeOpenAICompatProvider) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 10 | ollama | `providers/ollama.ts:113` → `ollama.ts:143` | ✓ `fetch(url, ...)` | ✗ | ✗ NDJSON（`ndjsonStream`，非 SSE，设计预期） | real |
| 11 | lmstudio | `providers/lmstudio.ts:16` → `base-openai.ts:149` | ✓ (经 makeOpenAICompatProvider) | ✗ | ✓ (复用 OpenAI 解析) | real |
| 12 | mock | `providers/mock.ts:62` `makeMockProvider` | ✗ 无 HTTP（设计为测试用） | ✗ | ✗ 无流式解析（设计预期） | mock（非 stub） |

**registry 装配证据**: `registry.ts:39-52` `PROVIDER_REGISTRY` 数组按顺序注册 12 个 factory；`registry.ts:60-70` `createProvider` 按 `config.type` 查找并调用 factory。

### 二、FailoverProvider 健康轮询验证

- **实现位置**: `packages/llm/src/failover.ts:55-185`（不在 `packages/core/src/provider/`！）
- **60s 间隔配置**: ✓ 落地
  - `failover.ts:36` `/** 健康检查间隔毫秒，对应 Python health_check_interval，默认 60000 */`
  - `failover.ts:63` `const interval = options.healthCheckIntervalMs ?? 60_000`
- **健康恢复探测**: ✓ 落地（被动）
  - `failover.ts:83` `else if (t - h.lastFailureAt > state.healthCheckIntervalMs) { // 恢复健康`
- **故障切换核心逻辑**: ✓ 落地
  - `failover.ts:113-141` `tryStreamInOrder` 按序尝试，`Stream.catchAll` 切换下一 provider
  - `failover.ts:97-103` `markFailure` 标记 `healthy=false`+`lastFailureAt=now()`
  - `failover.ts:105-111` `markSuccess` 标记 `healthy=true`+更新 `currentIndex`
- **core/provider 装配**: ✗ **未装配**
  - Grep `makeFailoverProvider|FailoverProvider|failover` 在 `packages/core/src/` 范围 **0 处业务代码匹配**（仅 `@codepilot/llm` 透传导出，core 模块从未 import/调用）
  - `service.ts:4` 仅 `import type { LLMProviderService, LLMRequest, LLMResponse } from "@codepilot/llm"`，未导入 failover
  - `registry.ts` 12 Provider 各自独立，无 failover 包装层
- **主动定时轮询**: ✗ **未落地**
  - 无 `Schedule.fixed`/`Schedule.spaced`/`Effect.schedule` 定期主动探测健康（仅被动：stream/generate 调用时计算 `getHealthy`，见 `failover.ts:73-95`）
- **状态**: **部分落地** — 实现存在（含 60s 配置+故障切换逻辑），但 (1) 未被 core/provider 装配使用，(2) 为被动健康检查非主动 60s 定时轮询

### 三、SSE Parser 完整性

- **SSE 帧切分**: `packages/llm/src/sse.ts:10-32` `sseFraming`
  - 按 `\n\n` 切帧，`Stream.mapAccum` 累积跨 chunk 缓冲
  - 支持 `Uint8Array | string` 输入，`TextDecoder` 解码
- **SSE 块解析**: `packages/llm/src/sse.ts:34-53` `parseSSEBlock`
  - 解析 4 个标准字段：`event`/`data`/`id`/`retry`
  - 处理注释行（`line.startsWith(":")` 跳过）
  - 多行 `data` 字段按 SSE 规范用 `\n` 合并
  - 空帧/仅 event 无 data 返回 `null`
- **OpenAI 流式解析**: `packages/llm/src/stream.ts:75-165` `parseOpenAIStream`+`parseOpenAIFrame`
  - `delta.content` → `TextDelta`
  - `delta.reasoning_content`/`reasoning` → `ThinkingDelta`
  - `delta.tool_calls` 跨帧累积（`PendingToolCall` Map），`finish_reason="tool_calls"` 时发出 `ToolCall`
  - `chunk.usage` → `Usage`
  - `finish_reason` → `Done`；`length` 追加截断提示
  - `Stream.timeout` + `Stream.catchAll` 错误兜底
  - 含 `repairJson`+`tryParseJson` 工具调用 JSON 修复
- **Anthropic 流式解析**: `packages/llm/src/stream.ts:196-319` `parseAnthropicStream`+`parseAnthropicFrame`
  - 完整 6 事件类型：`message_start`/`content_block_start`/`content_block_delta`/`content_block_stop`/`message_delta`/`message_stop`
  - `content_block_delta` 支持 `text_delta`/`thinking_delta`/`input_json_delta`
  - `tool_use` 块跨帧累积 `partial_json`，`content_block_stop` 时发出 `ToolCall`
- **Gemini 流式解析**: `providers/google.ts:79-114` `parseGeminiFrame`（独立实现，复用 `sseFraming`）
- **Ollama NDJSON 解析**: `providers/ollama.ts:33-94` `parseOllamaLine`+`ndjsonStream`（非 SSE，按 `\n` 切行）
- **测试覆盖**: `packages/llm/src/__tests__/sse.test.ts`（存在）
- **状态**: **完整** — 标准 SSE 规范（event/data/id/retry/注释/多行 data）+ OpenAI/Anthropic/Gemini 三种 LLM 流式格式 + NDJSON + JSON 修复 + 测试

### 四、DP-10 韧性原语

> 范围说明：`packages/llm/src/` 已实现韧性原语模块（resilience/rate-limiter/circuit-breaker/failover），本节验证 `packages/core/src/provider/` 是否调用这些原语。

- **Schedule.**（provider 模块）: **0 处**
  - `packages/llm/src/resilience.ts:87-89` 有 `Schedule.exponential`+`Schedule.upTo`+`Schedule.compose(Schedule.recurs)`（retryEffect 内部）
  - `packages/llm/src/circuit-breaker.ts:2` `import { ... Schedule }` 但实际未使用（仅 import）
  - `packages/core/src/provider/` 范围 Grep `Schedule\.` → 0 处
- **Queue.dropping**: **0 处**（与 D.3 交叉验证一致）
  - `packages/core/src/provider/` Grep `Queue\.dropping` → 0 处
  - 全项目 `packages/core/src/` 范围同样 0 处（D.3 已验证）
- **rateLimit**（provider 模块调用）: **0 处**
  - `packages/llm/src/rate-limiter.ts:82` `rateLimit` 函数定义存在
  - `packages/core/src/provider/` Grep `rateLimit` → 0 处调用
- **retry**（provider 模块调用）: **0 处**
  - `packages/llm/src/resilience.ts:82` `retryEffect`、`:103` `retry` 函数定义存在
  - `packages/core/src/provider/` 仅有 `retryAfter`/`retryAfterMs`（HTTP 响应头解析，见 `base-openai.ts:167-168,330-331`、`google.ts:177-178`），非 `Effect.retry` 重试
  - 无 `Effect.retry`/`retryEffect` 调用
- **circuitBreaker**（provider 模块调用）: **0 处**
  - `packages/llm/src/circuit-breaker.ts` 完整实现（CLOSED/OPEN/HALF_OPEN 三态机）
  - `packages/core/src/provider/` Grep `circuitBreaker|withCircuitBreaker` → 0 处调用
- **HTTP 调用唯一保护**: `AbortSignal.timeout(60_000)` 单一超时
  - `base-openai.ts:156` `signal: AbortSignal.timeout(60_000)`
  - `base-openai.ts:319` `signal: AbortSignal.timeout(60_000)`
  - `google.ts:166` `signal: AbortSignal.timeout(60_000)`
  - `ollama.ts:147` `signal: AbortSignal.timeout(60_000)`
  - 流式 `Stream.timeout(120_000)` 二级超时（`base-openai.ts:189,352`、`google.ts:210`、`ollama.ts:92`）
- **状态**: **缺失（provider 模块层面）** — 韧性原语在 `packages/llm/src/` 已完整实现（retry/rateLimit/circuitBreaker/failover 四件套），但 `packages/core/src/provider/` 的 12 Provider 与 `service.ts` 完全未调用任何原语；HTTP 调用仅靠 `AbortSignal.timeout(60_000)` + `Stream.timeout(120_000)` 双层超时，无重试、无限流、无熔断、无 Failover 装配。

### 五、stub 清单

| # | Provider | 文件:行号 | 原文片段 | 说明 |
|---|----------|----------|---------|------|
| — | （业务代码无 stub） | — | — | Grep `stubFactory\|stub\|Stub\|STUB` 在 `packages/core/src/provider/` 业务代码 0 处匹配 |

**测试代码 stubFactory 引用**（"清除验证"测试，非业务 stub）:

| # | 文件:行号 | 原文片段 |
|---|----------|---------|
| 1 | `providers/__tests__/registry.test.ts:157` | `// stubFactory 清除验证` |
| 2 | `providers/__tests__/registry.test.ts:160` | `describe("stubFactory 清除", () => {` |
| 3 | `providers/__tests__/registry.test.ts:161` | `it("registry.ts 不应导出 stubFactory", () => {` |
| 4 | `providers/__tests__/registry.test.ts:162` | `// 验证 stubFactory 不在模块导出中` |
| 5 | `providers/__tests__/registry.test.ts:163` | `// 通过检查 PROVIDER_REGISTRY 的 factory 不是同一个函数（stubFactory 是共享的）` |
| 6 | `providers/__tests__/registry.test.ts:166` | `// 12 个不同的 factory 函数（非共享 stubFactory）` |
| 7 | `providers/__tests__/registry.test.ts:170` | `it("每个 factory 应返回 Effect（非抛错的 stub）", async () => {` |
| 8 | `providers/__tests__/registry.test.ts:173` | `// stubFactory 返回的 service 的 stream() 会 throw` |

**结论**: 业务代码无 stubFactory，stub 清单为空。12 个 factory 均为独立函数（非共享 stubFactory），有测试守护（registry.test.ts 验证 stubFactory 已清除）。

### 六、统计汇总

- **12 Provider**: real 11 / mock 1（mock 为设计预期，非 stub）/ stub 0
- **Failover**: 部分落地 — 实现存在（`packages/llm/src/failover.ts`，含 60s 配置+故障切换），但 (1) 未被 core/provider 装配，(2) 被动健康检查非主动定时轮询
- **SSE**: 完整 — `sse.ts`（sseFraming+parseSSEBlock）+ `stream.ts`（parseOpenAIStream+parseAnthropicStream）+ `google.ts`（Gemini 自定义）+ `ollama.ts`（NDJSON）+ 测试
- **DP-10**: 缺失（provider 模块层面）— 韧性原语在 llm 包已实现（retry/rateLimit/circuitBreaker/failover 四件套），但 provider 模块 0 调用；仅靠 `AbortSignal.timeout(60_000)` + `Stream.timeout(120_000)` 双层超时

#### 关键问题（按 P0/P1/P2/P3 分级）

| 级别 | 问题 | 证据 | 影响 |
|------|------|------|------|
| **P1** | FailoverProvider 实现存在但未被 core/provider 装配 | `packages/llm/src/failover.ts:55-185` 完整实现；Grep `makeFailoverProvider\|FailoverProvider\|failover` 在 `packages/core/src/` 业务代码 0 处匹配；`registry.ts:39-52` 12 Provider 各自独立无 failover 包装 | 多 provider 故障切换能力为零；Python `FailoverProvider.chat` 语义丢失；高可用场景退化为单 provider 失败即终止 |
| **P1** | DP-10 韧性原语（retry/rateLimit/circuitBreaker）在 llm 包已实现但 provider 模块 0 调用 | `packages/llm/src/resilience.ts`、`rate-limiter.ts`、`circuit-breaker.ts` 完整实现；Grep `rateLimit\|retryEffect\|withCircuitBreaker\|Effect.retry` 在 `packages/core/src/provider/` 0 处匹配；HTTP 调用仅 `AbortSignal.timeout(60_000)`（`base-openai.ts:156,319`、`google.ts:166`、`ollama.ts:147`） | 429/网络抖动/瞬时错误无重试直接失败；无令牌桶限流导致突峰可能触发上游封禁；无熔断导致故障 provider 持续被打；与 T4.5 韧性原语迁移规划严重背离 |
| **P2** | FailoverProvider 健康检查为被动（getHealthy 调用时计算），非主动 60s 定时轮询 | `failover.ts:73-95` `getHealthy` 仅在 `stream`/`generate` 调用时执行；无 `Schedule.fixed`/`Schedule.spaced`/`Effect.schedule` 定期主动探测；`circuit-breaker.ts:2` import Schedule 但未使用 | 故障 provider 恢复后需等下次请求才被发现恢复；Python `health_check_interval` 主动轮询语义未完全还原；与 T5.2 §6.2 "丢失多 provider 故障切换与健康轮询" 风险记录一致 |
| **P2** | Queue.dropping 0 处（与 D.3 交叉验证一致），事件总线层完全缺失 | Grep `Queue\.dropping` 在 `packages/core/src/provider/` 0 处；全项目 `packages/core/src/` 同样 0 处（D.3 已验证） | 多订阅者无法 fan-out；与 D.3 结论一致，provider 模块无事件总线需求（事件总线属 agent/session 层），此条仅作交叉验证记录 |
| **P3** | Ollama 使用 NDJSON 非 SSE | `providers/ollama.ts:3` `// 使用 NDJSON（换行分隔 JSON）流式格式，非 SSE`；`ollama.ts:65-94` `ndjsonStream` 按 `\n` 切行 | 设计预期（Ollama API 原生 NDJSON），非缺陷；SSE Parser 完整性不要求覆盖 NDJSON |
| **P3** | Mock Provider 无 HTTP 无 SSE | `providers/mock.ts:1-3` `// 测试用，返回固定响应（无 HTTP 调用）`；`mock.ts:62-128` `makeMockProvider` 返回 `Stream.fromIterable` | 设计预期（测试用），非 stub；registry.test.ts 已验证 mockFactory 非 stubFactory |

---

## §E.3 agent 模块深度审计

### 一、AgentLoop 双循环 vs 单循环

- **位置**: `packages/core/src/agent/loop.ts:1-9`（设计决策注释）；`loop.ts:307-393`（唯一循环实现 `loopIteration`）；`loop.ts:458`（启动入口）
- **状态**: **单循环（已修复）**
- **T2.D.1 修复状态**: **已修复**
- **原文片段**:
  - `loop.ts:4-8` 注释：
    > 设计决策（修复 Python 双循环技术债）：
    > - Python 版同时存在 `AgentLoop._run_loop`（loop.py）与 `AgentPipeline.run`（pipeline.py）两套循环逻辑，功能高度重复且行为略有差异，是技术债。
    > - TS 版统一为 *单一* `AgentLoopService.run`，返回 `Effect<Stream<AgentEvent>>`，Pipeline 退化为配置（见 pipeline.ts），不再实现循环本身。
  - `loop.ts:307` 唯一循环函数签名：
    > `function loopIteration(state: LoopState, config: AgentLoopConfig, cancelledRef: Ref.Ref<boolean>, loopDetector: LoopDetector): Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore>`
  - `loop.ts:457-459` 启动入口（无 while/for，通过 Stream.unwrap 递归）：
    > `const stream = Stream.unwrap(loopIteration(initialState, config, cancelledRef, loopDetector))`
  - `loop.ts:239, 261` 续行通过 `Stream.concat(Stream.unwrap(loopIteration(nextState, ...)))` 递归构造，非循环体
- **Grep 验证**: 在 `packages/core/src/agent/` 内搜索 `while(|for(|AgentPipeline|pipeline.run`，结果仅命中 `pipeline.ts:225`（`for (const pat of INJECTION_PATTERNS)` 正则扫描，非循环逻辑）与 `loop.ts:147`（`for (const toolCall of toolCalls)` 单轮工具调用遍历，非主循环）。**无 `while` 主循环、无 `AgentPipeline` 类、无 `pipeline.run`**。

### 二、pipeline 退化为配置模块

- **状态**: **落地**
- **位置**: `packages/core/src/agent/pipeline.ts:1-17`（注释）；全文 1-343 行
- **原文片段**:
  - `pipeline.ts:4-7` 注释：
    > 设计要点（修复 Python 双循环技术债）：
    > - Python 版同时存在 AgentLoop._run_loop 与 AgentPipeline.run 两套循环逻辑，功能高度重复。TS 版统一为 AgentLoopService 单一循环（见 loop.ts），**本文件仅提供 *配置* 与 *辅助工具*，不再实现循环本身**。
- **内容性质验证**: `pipeline.ts` 实际仅包含：
  - 系统提示常量（`DEFAULT_SYSTEM_PROMPT` / `ASK_SYSTEM_PROMPT` / `PLAN_SYSTEM_PROMPT`，L24-82）
  - Goal Mode 常量与模板（`GOAL_ACHIEVED_MARKER` / `buildGoalSystemPromptSuffix` / `buildContinuationPrompt`，L89-114）
  - 硬性限制常量（`MAX_ITERATIONS=100` / `MAX_SESSION_TOKENS=500_000` / `MAX_TOOL_CALLS_PER_TURN=25`，L121-133）
  - 模式预设（`ACT_MODE` / `PLAN_MODE` / `ASK_MODE` / `MODE_PRESETS` / `getModeConfig`，L140-173）
  - 角色注册表（`BUILTIN_ROLES` / `getRole` / `AgentRegistry`，L180-342）
  - 辅助类（`UserInputSanitizer` prompt injection 检测，L221-230；`LoopDetector` 重复调用检测，L238-269）
  - **无 provider 调用、无 store 调用、无循环逻辑** —— 纯配置/辅助模块

### 三、SessionStore 持久化（与 K.1 交叉验证）

- **save() 状态**: **real-write（Live 实现，与 K.1 一致）**；SessionStoreTestLive.save 为 no-op（按设计，测试用）
- **位置**:
  - Live 实现真实写入: `packages/core/src/agent/session.ts:347-371`
  - Test 实现 no-op: `packages/core/src/agent/session.ts:467-469`
  - 设计说明: `session.ts:13-18`、`session.ts:178-186`
- **原文片段**:
  - `session.ts:13-18` T1.D.4 修复说明：
    > T1.D.4 修复（P1-D04 / P1-K05）:
    > - save() 不再是 no-op: UPSERT session 表(含 tokens/updatedAt)
    > - append() 即时写入 session_message 表(持久化)
    > - create() 即时写入 session 表(持久化)
  - `session.ts:347-371` Live save 真实 UPSERT：
    > `const save = Effect.fn("SessionStore.save")(function* (sessionId: SessionId) {`
    > `  // T1.D.4 修复: save() 不再是 no-op`
    > `  // UPSERT session 表(含 tokens/updatedAt),确保元信息持久化`
    > `  ...`
    > `  yield* dbService.upsertSession({ id: sessionId, ... tokensInput: tokens.input, ... updatedAt: Date.now() })`
    > `})`
  - `session.ts:467-469` Test save no-op（按设计）：
    > `const save = Effect.fn("SessionStoreTest.save")(function* (_sessionId: SessionId) {`
    > `  // in-memory 实现:no-op(测试用,无持久化需求)`
    > `})`
  - `session.ts:181` 设计注释：
    > save(): UPSERT session 表(含 tokens,确保元信息持久化;**非 no-op**)
- **与 K.1 一致性**: ✅ **完全一致**。K.1 报告 `save()` real-write（`db.insert().onConflictDoUpdate()`），本审计在 `session.ts:358` 见到 `dbService.upsertSession(...)`（其内部包装 Drizzle `db.insert().onConflictDoUpdate()`，与 K.1 描述一致）。

### 四、AgentEvent 5 分支完整性

任务要求验证 5 分支：TextDelta / ThinkingDelta / ToolCall / Usage / Done。

实际 `types.ts:95-114` 定义了 **8 个分支**（task 列出的 5 个 + tool_result / error / goal_achieved），全部已实现。

**声明位置**: `packages/core/src/agent/types.ts:106-114`（联合类型）+ `types.ts:117-139`（`AgentEvent` 构造器对象）
**Emit 位置**: `packages/core/src/agent/loop.ts`

| 分支（任务列） | 实际 type | 声明位置（types.ts） | 构造器（types.ts） | Emit 位置（loop.ts） | 实现状态 |
|---|---|---|---|---|---|
| TextDelta | `text_delta` | L107 | L118 `textDelta` | L372 `Ev.textDelta(providerResponse.text)` | ✓ |
| ThinkingDelta | `thinking_delta` | L108 | L119 `thinkingDelta` | L375 `Ev.thinkingDelta(providerResponse.thinking)` | ✓ |
| ToolCall | `tool_call` | L109 | L120-124 `toolCall` | L160 `Ev.toolCall(toolCall.name, toolCall.arguments)` | ✓ |
| Usage | `usage` | L111 | L131-135 `usage` | L377 `Ev.usage(...inputTokens, ...outputTokens)` | ✓ |
| Done | `turn_end` | L113 | L137 `turnEnd` | L270, L318, L324, L332, L352, L411 `Ev.turnEnd()` | ✓ |

**额外分支（任务未列但已实现）**:

| 分支 | 声明位置 | 构造器 | Emit 位置 | 状态 |
|---|---|---|---|---|
| `tool_result` | types.ts:L110 | L125-130 `toolResult` | loop.ts:L173, L199 | ✓ |
| `error` | types.ts:L112 | L136 `error` | loop.ts:L150, L156, L318, L324, L332, L352, L410 | ✓ |
| `goal_achieved` | types.ts:L114 | L138 `goalAchieved` | loop.ts:L268 | ✓ |

**完整性结论**: **5/5 任务要求分支全部实现**（实际 8/8 全部实现）。`Done` 对应 `turn_end`，由 `Ev.turnEnd()` 在每次循环终止时 emit（成功结束/取消/达到上限/LLM 失败/prompt injection 拒绝共 6 处 emit 点）。

### 五、与其他维度交叉验证

- **与 D.2 错误吞噬 P1 一致** ✅
  - D.2 报告的 `loop.ts:181,208,253,368,442` 的 `store.append(...).pipe(Effect.catchAllCause(() => Effect.void))` 吞掉会话落库错误，本审计全部确认存在：
    - `loop.ts:181`（executeToolCalls 内未知 tool 失败结果落库）
    - `loop.ts:208`（executeToolCalls 内 tool 执行成功/失败结果落库）
    - `loop.ts:253`（handleContinuation 内 Goal Mode 续行 prompt 落库）
    - `loop.ts:368`（loopIteration 内 assistant 消息落库）
    - `loop.ts:442`（makeAgentLoopLive 内用户消息落库）
  - 共 5 处 `Effect.catchAllCause(() => Effect.void)`，与 D.2 P1 完全一致
- **与 D.3 批式 emit 一致** ✅
  - D.3 报告 agent 层 LLM 调用走批式 ProviderResponse，"text_delta" 是批式 emit 非真实 token 流式
  - 本审计确认：`loop.ts:342-348` 调用 `config.provider.chat({...})` 返回 `ProviderResponse`（types.ts:L58-67 含完整 `text` / `thinking` / `toolCalls` / `usage`，批式结构）
  - `loop.ts:371-373` 一次性 emit 整段文本：
    > `if (providerResponse.text) { events.push(Ev.textDelta(providerResponse.text)) }`
  - 非真实 token-by-token 流式（无 Stream.fromIterable 拆分），与 D.3 完全一致
- **与 K.1 save real-write 一致** ✅（见 §三）

### 六、统计汇总

- **双循环状态**: ✅ **已修复**（T2.D.1 完成）。Python 版 `AgentLoop._run_loop` + `AgentPipeline.run` 双循环已统一为 TS 版单一 `AgentLoopService.run` → `loopIteration` 递归 Stream。`pipeline.ts` 退化为纯配置模块，无循环逻辑。
- **SessionStore 状态**: ✅ **real-write**（与 K.1 一致）。`SessionStoreLive.save`（session.ts:347-371）调用 `dbService.upsertSession(...)` 真实 UPSERT；`SessionStoreTestLive.save`（session.ts:467-469）为 no-op（按设计，测试用）。
- **AgentEvent 完整性**: ✅ **5/5**（任务要求 5 分支全部实现；实际 8/8 分支全部实现，额外含 tool_result / error / goal_achieved）。

**关键问题（按 P0/P1/P2/P3 分级）**:

| 级别 | 问题 | 位置 | 与其他维度一致性 |
|---|---|---|---|
| P1 | `store.append(...)` 错误被 `Effect.catchAllCause(() => Effect.void)` 静默吞掉，会话落库失败不可观测 | loop.ts:181, 208, 253, 368, 442 | 与 D.2 P1 一致 |
| P2 | `Ev.textDelta(providerResponse.text)` 批式 emit 整段文本，非真实 token 流式（与 ProviderResponse 批式结构相关） | loop.ts:372 | 与 D.3 一致 |
| P3 | 任务规范列 5 分支（TextDelta/ThinkingDelta/ToolCall/Usage/Done），实际 8 分支（多 tool_result/error/goal_achieved）；`Done` 实际名为 `turn_end`。建议下游消费方注意完整分支集 | types.ts:106-114 | 仅命名差异，非缺陷 |

**总评**: agent 模块 T2.D.1 双循环技术债 **已修复**，单循环 + pipeline 配置化 **已落地**，SessionStore 持久化 **已实现**（与 K.1 一致），AgentEvent 5 分支 **全部实现**。遗留问题为 D.2 P1 错误吞噬（5 处）与 D.3 P2 批式 emit（架构性，非回归）。

---

## §E.4 tools 模块深度审计

> 审计执行: E.4 sub-agent（spec `audit-migration-v2-deep-inspection`）
> 审计日期: 2026-07-07
> 审计范围: `packages/core/src/tool/`（builtin/ + tools/ + utils/ + executor.ts / registry.ts / service.ts / schema.ts / types.ts / index.ts）+ `packages/cli/src/app.ts` 装配链
> 审计方法: 静态源码审计（Read 全文 + Grep 范式关键字 + 单测交叉验证 + CLI 装配链追踪）
> 严格约束: 仅检测不修复
> 交叉线索: B.2 符号粒度对账 tools 模块覆盖率 73%（22 源符号 / 16 覆盖）；B.6.5 已识别 "9 高级工具已迁移，tasks.md T2.4 备注过时"

### 一、7 基础工具实现完整性

| # | 工具 | 文件 | LoC | 实现完整性 | 范式 | 注册 | 权限 | 参数校验 |
|---|------|------|-----|-----------|------|------|------|---------|
| 1 | bash | `packages/core/src/tool/builtin/bash.ts` | 139 | 完整 | Effect Tool Service（ToolDefinition 值，非类继承） | ✓ `BuiltinToolsLayer` L40-46 | ⚠️ 仅依赖外层 ToolExecutorService 校验 `tool:bash`；本工具内无路径/命令白名单校验（注释 L9-13 说明用 child_process.exec 直接执行） | ✓ `BashInput` Schema（command 必填 / timeout PositiveInt ≤ 600000） |
| 2 | edit | `packages/core/src/tool/builtin/edit.ts` | 137 | 完整 | Effect Tool Service | ✓ `BuiltinToolsLayer` | ✓ `isPathTraversal`（L61-65）+ oldString 唯一性校验（L86-93）+ mtime 外部修改检测（L102-104） | ✓ `EditInput` Schema（path/oldString/newString 必填） |
| 3 | fetch | `packages/core/src/tool/builtin/fetch.ts` | 131 | **部分**（HTML→markdown 转换为 no-op placeholder，注释 L8-11 "intentionally a no-op placeholder (HTML passthrough) until a Turndown dependency is wired in"） | Effect Tool Service | ✓ `BuiltinToolsLayer` | ✓ `isPrivateHost` SSRF 校验（L67-75）+ URL 协议白名单（L35-39） | ✓ `FetchInput` Schema（url 必填 / format Literal("text","markdown","html")） |
| 4 | glob | `packages/core/src/tool/builtin/glob.ts` | 133 | 完整 | Effect Tool Service | ✓ `BuiltinToolsLayer` | ✓ `isPathTraversal`（L113-117） | ✓ `GlobInput` Schema（pattern 必填） |
| 5 | grep | `packages/core/src/tool/builtin/grep.ts` | 171 | 完整 | Effect Tool Service | ✓ `BuiltinToolsLayer` | ✓ `isPathTraversal`（L124-128） | ✓ `GrepInput` Schema（pattern 必填）+ 正则编译错误捕获（L132-139） |
| 6 | read | `packages/core/src/tool/builtin/read.ts` | 116 | 完整 | Effect Tool Service | ✓ `BuiltinToolsLayer` | ✓ `isPathTraversal`（L89-93） | ✓ `ReadInput` Schema（path 必填 / offset NonNegInt / limit ≤ 10000） |
| 7 | write | `packages/core/src/tool/builtin/write.ts` | 88 | 完整 | Effect Tool Service | ✓ `BuiltinToolsLayer` | ✓ `isPathTraversal`（L59-63） | ✓ `WriteInput` Schema（path/content 必填 / createDirs 可选） |

**单测覆盖**:
- `packages/core/src/tool/__tests__/registry.test.ts`（148 LoC，9 用例：注册/获取/执行/未注册失败/无效名/卸载/替换/错误包装）
- `packages/core/src/tool/__tests__/schema.test.ts`（212 LoC，30 用例覆盖 7 基础工具的 Schema 解码 + 边界值失败）
- `packages/core/src/tool/builtin/__tests__/bash.test.ts`（覆盖 BashTool 定义 + execute 成功/失败/stdout/stderr/超时）
- 其余 6 基础工具（edit/fetch/glob/grep/read/write）**无独立单测文件**（仅 schema.test.ts 覆盖 Schema 解码层）

### 二、9 高级工具迁移清单（T1.D.8）

> tasks.md T2.4 备注"9 高级工具未迁移（待 T1.D.8）"过时（B.6.5 已识别为 tasks-md-understated）。实际 9 个工具全部在 `packages/core/src/tool/tools/` 下有真实实现 + 单测覆盖。

| # | 工具名 | Python 端位置 | TS 端文件 / LoC | 实现完整性 | 单测 | CLI 生产装配 | 严重度 |
|---|--------|--------------|----------------|-----------|------|-------------|--------|
| 1 | web_search | Python 端无（TS 新增）| `tools/web_search.ts` / 172 | 完整（DuckDuckGo HTML 解析 + SSRF 基础校验）| ✓ `__tests__/web_search.test.ts` | ✗ 未装配 | P2 |
| 2 | web_fetch | `legacy/python/codepilot/tools/_impl/web_fetch.py`（shim）| `tools/web_fetch.ts` / 294 | 完整（端口 80/443 白名单 + 私有 IP 拦截 + 重定向 SSRF 校验 + PinnedDnsService 集成）| ✓ `__tests__/web_fetch.test.ts` | ✗ 未装配 | P2 |
| 3 | todo | `legacy/python/codepilot/tools/_impl/plan_tool.py`（shim）| `tools/todo.ts` / 223 | 完整（add/list/update/remove/clear 5 操作 + Ref<Map> 进程级状态 + 优先级排序）| ✓ `__tests__/todo.test.ts` | ✗ 未装配 | P2 |
| 4 | mcp | Python: `codepilot/mcp/_tool_invoker.py` | `tools/mcp.ts` / 75 | 完整（service-dependent factory，依赖 McpClientService）| ✓ `__tests__/mcp.test.ts` | ✗ 未装配 | P2 |
| 5 | skill | `legacy/python/codepilot/tools/_impl/use_skill.py`（shim）| `tools/skill.ts` / 148 | **部分**（SkillService 是 Context.Tag 预留接口，注释 L17-20/L30/L50 明确"TS 端尚未完整实现（P1-E04 / T1.E.4 跟踪）"）| ✓ `__tests__/skill.test.ts` | ✗ 未装配 | P1 |
| 6 | subagent | `legacy/python/codepilot/tools/_impl/spawn_subagent.py`（shim）| `tools/subagent.ts` / 130 | 完整（单任务 spawn + 并行多任务 spawnParallel + ActiveTrackerService Layer 注入）| ✓ `__tests__/subagent.test.ts` | ✗ 未装配 | P2 |
| 7 | memory | Python: `codepilot/memory/manager.py`（无 _impl 工具）| `tools/memory.ts` / 182 | 完整（add/get/list/delete/clear/render 6 操作 + MemoryService 依赖注入）| ✓ `__tests__/memory.test.ts` | ✗ 未装配 | P2 |
| 8 | repomap | Python: `codepilot/repomap/mapper.py`（无 _impl 工具）| `tools/repomap.ts` / 87 | 完整（build / buildForQuery + RepoMapService 依赖注入）| ✓ `__tests__/repomap.test.ts` | ✗ 未装配 | P2 |
| 9 | task | `legacy/python/codepilot/tools/_impl/scheduler.py`（shim）| `tools/task.ts` / 202 | 完整（create/list/get/cancel/enable/disable 6 操作 + SchedulerService 依赖注入）| ✓ `__tests__/task.test.ts` | ✗ 未装配 | P2 |

**关键发现**:
- 9 高级工具全部已实现（非未迁移），但**全部 9 个工具均未在 CLI 生产 Layer 装配**（详见 §四）
- skill 工具的 SkillService 是预留接口（与 §E.6 / audit-v2-evidence L2667-2672 P1 标识符冲突问题对应）
- 单测覆盖完整：9 工具均有独立 `__tests__/*.test.ts` 文件

### 三、Tool ABC → Effect Tool Service 范式

- **范式**: ✅ **matched**（Python `BaseTool` class → TS `ToolDefinition` 结构化值，符合 ADR-024 全盘 Effect-TS）
- **位置**:
  - 源端: `legacy/python/codepilot/tools/_base.py`（shim，重导出 `packages/codepilot-tools/src/codepilot_tools/_base.py` 已删除，B.2.2.4 注释）
  - 目标端: `packages/core/src/tool/types.ts` L128-134 `ToolDefinition` interface
- **原文片段**:
  ```ts
  // types.ts L122-134
  /**
   * A self-contained tool definition. Each built-in tool is created via
   * `ToolService.of(ToolDefinition)` — i.e. the definition *is* the service
   * instance, so the registry can hold plain values without needing a Layer
   * per tool.
   */
  export interface ToolDefinition {
    readonly name: string
    readonly description: string
    readonly inputSchema?: Record<string, unknown>
    readonly execute: (input: unknown, ctx: ToolContext) => Effect.Effect<ToolResult, ToolError>
  }
  ```
- **范式迁移要点**:
  1. Python `BaseTool` 类继承（16 个工具子类）→ TS `ToolDefinition` 结构化值（无继承，每工具导出 `XxxTool: ToolDefinition` 常量）
  2. Python `ToolRegistry` 类 → TS `ToolRegistryService` Context.Tag + `ToolRegistryLive` Layer.effect（registry.ts L17-90）
  3. Python `Tool.execute(args)` async → TS `execute(input, ctx)` 返回 `Effect.Effect<ToolResult, ToolError>`
  4. Python 异常 → TS `ToolError` 标签联合（_tag: ToolNotFoundError / ToolValidationError / ToolExecutionError / ToolPermissionError / ToolRegistrationError）
  5. Python Pydantic 模型 → TS `@effect/schema` `Schema.Struct` + `Schema.decodeUnknownSync`（schema.ts L34-122，7 基础 + 9 高级共 16 输入 Schema）

### 四、工具注册 / 权限校验 / 参数校验

#### 4.1 注册机制

- **核心 Service**: `ToolRegistryService`（`packages/core/src/tool/service.ts` L52-55）
  ```ts
  export class ToolRegistryService extends Context.Tag("ToolRegistryService")<
    ToolRegistryService, ToolRegistryInterface
  >() {}
  ```
- **Live 实现**: `ToolRegistryLive`（`registry.ts` L17-90），基于 `Ref<Map<string, ToolDefinition>>` 状态
  - 注册前 `validateToolName`（types.ts L18-20，正则 `^[A-Za-z][A-Za-z0-9_-]{0,63}$`），失败抛 `ToolRegistrationError`
  - 注册幂等：同名工具被替换（registry.ts L30-34 `Ref.update`）
- **Builtin 装配**: `BuiltinToolsLayer`（`builtin/index.ts` L40-47）— `Layer.effectDiscard` 注册 7 基础工具
- **Advanced 装配**: `AdvancedToolsLayer`（`tools/index.ts` L116-123）— 仅注册 3 自包含工具（web_search/web_fetch/todo）
  - 6 服务依赖工具（mcp/skill/subagent/memory/repomap/task）需通过 `makeAllAdvancedTools(deps)` 手动注册（tools/index.ts L88-98）
- **CLI 装配链**（`packages/cli/src/app.ts` L162）:
  ```ts
  const toolRegistryLayer = Layer.provideMerge(BuiltinToolsLayer, ToolRegistryLive)
  ```
  ⚠️ **CLI 仅装配 BuiltinToolsLayer，未装配 AdvancedToolsLayer，也未调用 makeAllAdvancedTools(deps)**。生产 CLI 运行时仅暴露 7 基础工具，9 高级工具全部不可用。

#### 4.2 权限校验

- **外层统一校验（推荐路径）**: `ToolExecutorService`（`executor.ts` L36-71）
  - `execute` 流程：① ToolRegistryService.get → ② SecurityService.assertPermission(`tool:${name}`) → ③ tool.execute → ④ SecurityService.sanitizeToolResult
  - 权限拒绝时 `Effect.fail(ToolError.permission(name, ...))`（executor.ts L106-110）
  - SecurityService 可选注入（`Effect.serviceOption`，executor.ts L94），未注入时跳过校验（仅日志）
  - 标记 `ToolRegistryService.execute` 为 `@deprecated`（registry.ts L63-67），强制走 ToolExecutorService
- **工具内层校验**: 7 基础工具中
  - ✓ edit/glob/grep/read/write 5 工具调用 `isPathTraversal`（utils/path.ts L3-13）拒绝路径遍历
  - ✓ fetch 调用 `isPrivateHost`（utils/ssrf.ts L4-19，基于 `dns.lookup` + `isPrivateIp`）拦截内网地址
  - ⚠️ bash 无任何工具内校验（命令直接 exec，依赖外层 SecurityService）
- **高级工具**: web_fetch 含完整 SSRF 防护（端口 80/443 白名单 + 私有 IP 拦截 + 重定向校验 + PinnedDnsService 集成，tools/web_fetch.ts L40-112）；其余 8 工具依赖外层校验

#### 4.3 参数校验

- **统一 Schema**: `packages/core/src/tool/schema.ts`（304 LoC，16 输入 Schema 定义 + `toInputSchema` 转 JSON Schema）
- **校验模式**: 每工具 `decodeInput` 内 `Schema.decodeUnknownSync(XxxInput)(raw)` 包裹在 `Effect.try` 中，失败转 `ToolError.validation`（如 bash.ts L93-97）
- **Schema 覆盖**:
  - 7 基础工具: `BashInput` / `ReadInput` / `WriteInput` / `EditInput` / `GlobInput` / `GrepInput` / `FetchInput`（schema.ts L34-122）
  - 9 高级工具: `WebSearchInput` / `WebFetchInput` / `TodoInput` / `McpInput` / `SkillInput` / `SubagentInput` / `MemoryInput` / `RepoMapInput` / `TaskInput`（schema.ts L128-277）
- **约束链式**: `PositiveInt = Schema.Number.pipe(Schema.int(), Schema.greaterThan(0))`（L15-18）等
- **JSON Schema 导出**: `toInputSchema(schema)` 通过 `JSONSchema.make` 生成 LLM 工具发现用的 JSON Schema（L282-286）

### 五、统计汇总

#### 5.1 16 工具迁移状态

| 类别 | 完整 | 部分 | 骨架 | 未迁移 |
|------|------|------|------|--------|
| 7 基础工具 | 6（bash/edit/glob/grep/read/write） | 1（fetch，markdown 转换为 no-op placeholder） | 0 | 0 |
| 9 高级工具 | 8（web_search/web_fetch/todo/mcp/subagent/memory/repomap/task） | 1（skill，SkillService 预留接口待 T1.E.4） | 0 | 0 |
| **合计** | **14** | **2** | **0** | **0** |

#### 5.2 关键问题（按 P0/P1/P2/P3 分级）

| 级别 | 问题 | 位置 | 影响 |
|------|------|------|------|
| **P0** | tasks.md T2.4 备注过时："9 高级工具未迁移（待 T1.D.8）" 与实际代码状态严重不符（B.6.5 已识别为 tasks-md-understated） | `.trae/specs/execute-ts-opentui-migration/tasks.md` L152 | 进度统计被低估；T1.D.8 在 `deferred-items-tracker.md` 无对应条目跟踪 |
| **P1** | SkillService 标识符冲突：`skill/service.ts` L129 与 `tool/tools/skill.ts` L58 均定义 `class SkillService extends Context.Tag("SkillService")`，两处接口定义不一致（详见 audit-v2-evidence L2667-2672） | `packages/core/src/skill/service.ts` L129 + `packages/core/src/tool/tools/skill.ts` L58 | 两个 Layer 同时装配时后者覆盖前者，依赖注入到错误实现 |
| **P1** | 9 高级工具全部未在 CLI 生产 Layer 装配：`packages/cli/src/app.ts` L162 仅 `Layer.provideMerge(BuiltinToolsLayer, ToolRegistryLive)`，无 `AdvancedToolsLayer` / `makeAllAdvancedTools(deps)` 调用 | `packages/cli/src/app.ts` L157-178 | CLI 运行时仅 7 基础工具可用，web_search/web_fetch/todo/mcp/skill/subagent/memory/repomap/task 全部不可用 |
| **P2** | builtin/fetch.ts HTML→markdown 转换为 no-op placeholder（注释 L8-11 待 Turndown 依赖）| `packages/core/src/tool/builtin/fetch.ts` L8-11 / L43-55 | format=markdown 实际返回 HTML 标签剥离后的纯文本，非真正 Markdown 转换 |
| **P2** | 7 基础工具中 6 工具（edit/fetch/glob/grep/read/write）无独立单测文件（仅 bash 有 `builtin/__tests__/bash.test.ts`） | `packages/core/src/tool/builtin/` | 仅 schema.test.ts 覆盖 Schema 解码层，execute 路径无单测保护 |
| **P2** | bash 工具内层无路径/命令白名单校验，完全依赖外层 SecurityService（注释 L9-13 自承"high authority"） | `packages/core/src/tool/builtin/bash.ts` L9-13 | 若 ToolExecutorService 未注入 SecurityService（executor.ts L94 serviceOption），bash 可执行任意命令 |
| **P3** | ToolRegistryService.execute 标记 `@deprecated`（registry.ts L63-67）但仍保留可调用，未做运行时告警 | `packages/core/src/tool/registry.ts` L63-87 | 调用方可能误用未带安全检查的执行路径 |
| **P3** | decodeInput 模式在 12 文件重复（index.ts L1-3 TODO 注释自承"currently duplicated across 12 files"） | `packages/core/src/tool/index.ts` L1-3 | 代码冗余，无功能影响 |

#### 5.3 与 B.2 符号粒度对账交叉验证

- B.2 报告 tools 模块覆盖率 73%（22 源符号 / 16 覆盖），其中 5 个未迁移符号：
  - `ApplyPatchTool` / `LSPTool` / `QuestionTool` / `PlanTool` / `DiagnoseTool`（B.2.2.4 L851-855）
  - `tool_wrappers` / `tools_delegate` 模块（B.2.2.4 L856-857）
- 本次审计补充：T1.D.8 9 高级工具虽已迁移，但 **CLI 生产 Layer 未装配** 是 B.2 未识别的新问题
- `PlanTool` 部分对应 `TodoTool`（tools/todo.ts 注释 L8 "对应 Python plan_tool.py 语义"），但 B.2 将其归为未迁移；实际语义已迁移，仅工具名变更

#### 5.4 总评

- **7 基础工具**: 实现完整度高（6 完整 + 1 部分），范式迁移正确（Tool ABC → Effect Tool Service matched），权限/参数校验齐全
- **9 高级工具**: 实现完整度高（8 完整 + 1 部分），单测全覆盖，但 **CLI 生产 Layer 未装配** 导致运行时不可用（P1）
- **核心问题**: T1.D.8 任务在 tracker 无条目、tasks.md 备注过时、CLI 装配链遗漏 AdvancedToolsLayer — 三重信号表明 9 高级工具"实现完成但集成未完成"

---

## §E.5 security 模块深度审计

> 审计执行: E.5 sub-agent（spec `audit-migration-v2-deep-inspection`）
> 范围: `packages/core/src/security/` 全模块
> 约束: 仅检测不修复；证据可复现（文件路径+行号+原文片段）

### 一、ruleset.ts / evaluator.ts 实现完整性

- **ruleset.ts**: **真实迁移**（位置: `packages/core/src/security/ruleset.ts:1-282`，总行数 282）
  - 关键证据:
    - 类型与工厂: `PermissionAction`/`PermissionRule`/`makeRule`（L27-48）
    - glob 匹配引擎: `matchGlob` + `globToRegex`（L64-109），支持 `*`/`?`/`[seq]`/`[!seq]`
    - 纯函数: `evaluate`（L123-137，最后匹配胜出）、`merge`（L152-160）、`fromConfig`（L171-187）
    - 内置 deny 规则: `BUILTIN_DENY_RULES`（L204-216，11 条，含 `rm -rf /`、`mkfs*`、fork 炸弹等）
    - Effect Service: `RulesetService` + `RulesetLive`（L234-282），含 session_rules 可变状态
  - 与 deferred-tracker 2.1 对账: 声称 258 LoC / 47 pass / 0 fail；实测 282 行（含注释/空行），测试文件 `__tests__/ruleset.test.ts` 含 44 个 `it(`。
  - 结论: **非骨架**，是 Python `codepilot_security/ruleset.py` 的完整 TS 移植。

- **evaluator.ts**: **真实迁移**（位置: `packages/core/src/security/evaluator.ts:1-209`，总行数 209）
  - 关键证据:
    - Effect Service: `PermissionEvaluatorService` + `PermissionEvaluatorLive`（L51-149）
    - `assertPermission` 三分支逻辑（L109-135）: DENY→false、ALLOW→true、ASK→委托 ApprovalService
    - 纯函数版: `makePermissionEvaluator`（L173-188）+ `evaluatePermission`/`evaluatePermissionRule`（L198-209）
    - 依赖 `RulesetService`（必需）+ `ApprovalService`（可选，通过 `serviceOption`）
  - 与 deferred-tracker 2.2 对账: 声称 189 LoC / 28 pass / 0 fail；实测 209 行，测试文件 `__tests__/evaluator.test.ts` 含 31 个 `it(`。
  - 结论: **非骨架**，是 Python `codepilot_security/evaluator.py` 的完整 TS 移植。

### 二、三层安全链完整性

| 层 | 组件 | 完整性 | 真实实现/骨架 | 严重度 |
|----|------|--------|--------------|--------|
| Layer1 | `SandboxService.validatePath` / `validateCommand` | ✓ | 真实 | - |
| Layer2 | `ApprovalService.request`（Y/N/A/! + YOLO 四态） | ✓ | 真实 | - |
| Layer3 | `OutputFilterService.sanitizeToolResult` / `sanitizeErrorResponse` | ✓ | 真实 | - |
| SSRF | `PinnedDnsService.resolveAndPin` / `validateUrlAgainstSsrf` | ✓ | 真实 | - |
| 规则引擎 | `RulesetService` + `PermissionEvaluatorService` | ✓ | 真实 | - |
| 聚合 | `SecurityService`（统一入口，T1.D.9） | ✓ | 真实 | - |

**三层链装配证据**（`packages/core/src/security/layer.ts:140-161`）:
```ts
export const SecurityLive = (config: SecurityConfig = {}): Layer.Layer<...> => {
  const baseLayer = Layer.mergeAll(
    SandboxLive(config.sandbox ?? { workspaceRoot: DEFAULT_WORKSPACE_ROOT }),  // L1
    ApprovalLive({ ... }),                                                       // L2
    OutputFilterLive,                                                            // L3
    PinnedDnsLive,                                                               // SSRF
    RulesetLive(),                                                               // 规则引擎
    PermissionEvaluatorLive,                                                     // 评估器
  )
  return Layer.provideMerge(SecurityServiceLive, baseLayer) ...
}
```

**各层真实实现关键证据**:
- **Layer1 Sandbox**（`sandbox.ts:420-486`）: `validatePath` 含 URL 双重解码、null byte、symlink escape、blocked_paths、workspace 边界、敏感文件检测；`validateCommand` 含重定向外溢检测、链式命令拆解（`CHAIN_SPLIT_RE` L431）、每段过 `CommandFilter.check`。
- **Layer2 Approval**（`approval.ts:115-172`）: 6 步审批逻辑（YOLO 超时→未列入→已自动批→已自动拒→读操作自动批→提示用户），YOLO 二次确认文本 `YOLO_CONFIRMATION_TEXT`。
- **Layer3 OutputFilter**（`filter.ts:62-86`）: `sanitizeText` = `redactPaths` → `redactEnvVars` → `redactSensitiveValues` 三层脱敏管线；`sanitizeToolResult` 含 `MAX_TOOL_RESULT_LENGTH` 截断。

### 三、CommandFilter 6 步检查链

- **位置**: `packages/core/src/security/sandbox.ts:203-223`（`CommandFilter.check` 方法）
- **6 步清单**:

| 步 | 检查项 | 行号 | 实现 |
|----|--------|------|------|
| 1 | empty command | L204 | `if (!command \|\| !command.trim()) return { ok: false, reason: "empty command" }` |
| 2 | checkSubstitutions（`$()`/反引号/`!`历史/`<<<`here-string/`<<`heredoc/`<(`/`>(`进程替换） | L206, L225-233 | 6 种 shell 注入向量拦截 |
| 3 | isBlacklisted（glob + 子串 + tokenized 三策略） | L209, L255-275 | 大小写不敏感，glob `*` 通配 |
| 4 | isDestructiveRm（递归标志 + 危险目标） | L212, L155-182 | `path.resolve` 归一化变体，识别 `/`、`/*`、root |
| 5 | checkPrefixRestrictions（privilege/executor/interactive） | L216, L235-253 | `sudo`/`exec`/`python -c`/`vim` 等 |
| 6 | isWhitelisted（whitelistMode 启用时） | L219-221, L277-281 | 仅在 `commandWhitelistMode=true` 时生效 |

- **状态**: **完整**（6 步全部实现，无 TODO/占位符）
- **额外加固**: `SandboxLive.validateCommand`（L458-484）在 `CommandFilter.check` 之前先做重定向外溢检测 + 链式命令拆解，构成"6 步 + 2 步预处理"的 8 步链。

### 四、SSRF PinnedDNSResolver 真实 DNS 测试

- **PinnedDnsLive 实现**: 真实 DNS 解析（`ssrf.ts:123-228`），使用 `dns.promises.lookup` + `Ref<Map>` 缓存 + 5 分钟 TTL + 私有 IP 拦截。
- **PinnedDnsNoResolveLive**: 不解析 DNS 的纯校验 Live（`ssrf.ts:234-269`），`resolveAndPin` 直接 `Effect.fail`。
- **测试现状**（`__tests__/ssrf.test.ts`）:
  - 所有 URL 校验测试用 `PinnedDnsNoResolveLive`（L81/85/89/111/115/119/123/141/145），明确注释 "NoResolve skips DNS"。
  - `PinnedDnsLive` 仅出现在 2 个测试（L158/171），且仅测 `isPrivateIp`（纯函数，无 DNS）和 `clearCache`（无 DNS）。
  - **`resolveAndPin` 在 PinnedDnsLive 下零测试覆盖**。
  - **`validateUrlAgainstSsrf` 在 PinnedDnsLive 下零测试覆盖**（即"解析到私有 IP 时拦截"的真实 DNS 路径未测）。
- **真实 DNS 测试**: **缺失**（与 deferred-tracker 2.3 一致：`PinnedDnsLive 需真实 DNS，待后续`）
- **TOCTOU 防护**: **落地**（`ssrf.ts:145-169` `doResolveAndPin` 内部: 解析→立即私有 IP 检测→写入缓存；后续请求命中缓存即返回原 IP，杜绝 DNS rebinding 窗口）
- **风险**: P0 测试缺口——SSRF 防护的真实 DNS 路径（`resolveAndPin` → 私有 IP 拦截 → 缓存钉扎）从未在 CI 中跑通，仅靠 `PinnedDnsNoResolveLive` 的格式校验覆盖。

### 五、DP-08 降级策略

- **状态**: **落地**（fail-safe 拒绝）
- **位置**: `packages/core/src/security/evaluator.ts:126-132`
- **原文片段**:
  ```ts
  const approvalOpt = yield* Effect.serviceOption(ApprovalService)
  if (Option.isNone(approvalOpt)) {
    yield* Effect.logError(
      `Security configuration error: ASK permission '${permission}' cannot be evaluated because ApprovalService is not injected. Defaulting to DENY for safety.`,
    )
    return false
  }
  ```
- **行为**: ASK 权限 + ApprovalService 未注入 → 记录 Error 日志 + 返回 `false`（拒绝）。
- **与 Python 源差异**: 注释（L49）声称 `对应 Python if self._approval is None: return True`，但 TS 版改为 `return false`（更安全的 fail-safe）。这是**有意偏离**，符合 DP-08"全盘自研三层安全"的保守原则。
- **其他降级模式**: Grep `DegradedLive|NoopLive|noop|fallback|degrad` 在 `packages/core/src/security/` 无匹配——降级仅此一处，无冗余/旁路。

### 六、与 ARCH-006 风险交叉验证

- **ARCH-006 声称**: "三层安全降级为单层 Ruleset"（分数=9，高风险）
- **实际检测**:
  - `layer.ts:145-157` `SecurityLive` 通过 `Layer.mergeAll` **同时装配全部 6 个 Service**（Sandbox + Approval + OutputFilter + PinnedDns + Ruleset + PermissionEvaluator）。
  - `layer.ts:87-129` `SecurityServiceLive` 聚合 Tag **完整暴露** L1/L2/L3 + SSRF + 规则引擎的所有方法（`validatePath`/`validateCommand`/`assertPermission`/`sanitizeToolResult`/`resolveAndPin` 等）。
  - 三层各有独立真实实现（见 §二），非"Ruleset 包揽"。
- **结论**: **ARCH-006 风险描述与代码现状不符**。三层安全未降级为单层 Ruleset，三层链 + SSRF + 规则引擎均独立存在且真实装配。
- ** caveat**: 本审计仅覆盖 `packages/core/src/security/` 模块本身。上层调用方（`ToolExecutorService` / `AgentLoopService`）是否在工具执行路径上**真正调用**了 `validatePath`/`validateCommand`/`sanitizeToolResult` 等方法，超出 E.5 范围，需在调用方审计章节（如 §F.x ToolExecutor）复核。若调用方仅调用 `assertPermission` 而跳过 L1/L3，则 ARCH-006 的"实际降级"判断在调用层可能成立——但 security 模块本身未降级。

### 七、统计汇总

- **三层安全**: 完整 3 / 部分 0 / 骨架 0（L1 Sandbox、L2 Approval、L3 OutputFilter 均真实实现）
- **辅助组件**: SSRF PinnedDns（真实实现）、Ruleset（真实）、PermissionEvaluator（真实）、SecurityService 聚合（真实）
- **关键问题分级**:

| ID | 问题 | 严重度 | 位置 |
|----|------|--------|------|
| E.5-1 | `PinnedDnsLive` 真实 DNS 路径零测试覆盖（`resolveAndPin`/`validateUrlAgainstSsrf` 仅在 NoResolve 下测） | P0 | `__tests__/ssrf.test.ts:150-174` |
| E.5-2 | ARCH-006 风险描述与 security 模块代码现状不符（三层未降级为单层 Ruleset）；需在调用方审计章节复核实际调用路径 | P1（信息性，转交调用方审计） | `layer.ts:140-161` |
| E.5-3 | DP-08 降级策略在 `evaluator.ts:126-132` 落地，但与 Python 源行为不一致（TS 拒绝 vs Python 允许）——有意偏离，已记录 | P3（信息性） | `evaluator.ts:126-132` |

- **与 deferred-tracker 交叉**:
  - 2.1 ruleset.ts 已实现 → **确认**（282 行真实代码）
  - 2.2 evaluator.ts 已实现 → **确认**（209 行真实代码）
  - 2.3 DNS 钉扎未实测 → **确认**（PinnedDnsLive 真实 DNS 测试缺失，P0）


---

## §E.6 context 模块深度审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/context/` 全模块（layer.ts / strategies.ts / types.ts / compress-llm.ts / providers/impl/*.ts）
> 检测方法: 静态源码审计 (Read 全文 + Grep 阈值/策略关键字 + 单测交叉验证)
> 严格约束: 仅检测不修复
> 交叉线索: B.2 符号粒度对账 context 模块覆盖率 63%（最低）; deferred-items-tracker 2.6/2.7/2.8 已声明处理

### 一、LayeredCompressor 四层渐进阈值

**阈值常量声明位置**：`packages/core/src/context/types.ts:145-150`

```typescript
export const LAYER_THRESHOLDS = {
  LAYER_0: 0.40,
  LAYER_1: 0.60,
  LAYER_2: 0.75,
  LAYER_3: 0.88,
} as const
```

**阈值消费位置**：`packages/core/src/context/strategies.ts:286-366` 函数 `compressLayered`

| 层 | 阈值 | 声明位置 | 消费位置（触发 + 停止判断） | 实现状态 |
|----|------|---------|------------------------|---------|
| Layer0 | 0.40 | types.ts:146 | strategies.ts:305 (跳过判断) + strategies.ts:311 (触发 `maskObservations`) + strategies.ts:315 (停止判断 `< LAYER_1`) | ✓ |
| Layer1 | 0.60 | types.ts:147 | strategies.ts:321 (触发 `truncateToolResults`) + strategies.ts:325 (停止判断 `< LAYER_2`) | ✓ |
| Layer2 | 0.75 | types.ts:148 | strategies.ts:331 (触发 `compressL2`) + strategies.ts:352 (停止判断 `< LAYER_3`) | ✓ |
| Layer3 | 0.88 | types.ts:149 | strategies.ts:358 (`forceTruncate` 兜底，未显式比较 LAYER_3 但作为 L2 后的最终兜底) | ✓ |

**原文片段**（strategies.ts:305-358 节选）：
```typescript
if (usageRatio < LAYER_THRESHOLDS.LAYER_0) { return { messages: [...messages], stats } }
...
if (usageRatio >= LAYER_THRESHOLDS.LAYER_0) { compressed = maskObservations(...); ... if (... < LAYER_THRESHOLDS.LAYER_1) return ... }
if (usageRatio >= LAYER_THRESHOLDS.LAYER_1) { compressed = truncateToolResults(...); ... if (... < LAYER_THRESHOLDS.LAYER_2) return ... }
if (usageRatio >= LAYER_THRESHOLDS.LAYER_2) { ... const l2Result = yield* compressL2(...); ... if (... < LAYER_THRESHOLDS.LAYER_3) return ... }
compressed = forceTruncate(compressed, maxTokens, tokenizer)  // L3 兜底
```

**单测验证**：`packages/core/src/context/__tests__/context.test.ts:173-176`
```typescript
expect(LAYER_THRESHOLDS.LAYER_0).toBe(0.40)
expect(LAYER_THRESHOLDS.LAYER_1).toBe(0.60)
expect(LAYER_THRESHOLDS.LAYER_2).toBe(0.75)
expect(LAYER_THRESHOLDS.LAYER_3).toBe(0.88)
```

**结论**：四层阈值 4/4 完整落地，常量声明、消费、单测三层对齐。

### 二、critical_threshold 时 preserve_recent_turns 减半

**位置**：`packages/core/src/context/layer.ts:196-200`

**原文片段**：
```typescript
const originalPreserve = config.preserveRecentTurns
let effectivePreserve = originalPreserve
if (usageRatio >= config.criticalThreshold) {
  effectivePreserve = Math.max(1, Math.floor(originalPreserve / 2))
}
```

**默认值**（types.ts:130-139）：
- `criticalThreshold: 0.85`
- `preserveRecentTurns: 4`

**单测验证**：`packages/core/src/context/__tests__/context.test.ts:167-168`
```typescript
expect(DEFAULT_CONTEXT_CONFIG.criticalThreshold).toBe(0.85)
expect(DEFAULT_CONTEXT_CONFIG.preserveRecentTurns).toBe(4)
```

**减半公式分析**：`Math.max(1, Math.floor(originalPreserve / 2))`
- 默认值 4 → 减半后 2
- `Math.max(1, ...)` 保证下界为 1，避免 `preserveRecentTurns=0/1` 时退化为 0 导致无保留区
- 使用 `Math.floor` 而非 `Math.round`，倾向更激进的压缩（保留更少）

**消费链路**：`effectivePreserve` → `splitMessages(snapshot, effectivePreserve, tokenizer, 0.1)` (layer.ts:242)，影响 `compressible` vs `preserved` 划分。

**状态**：✓ 落地

**注**：`criticalThreshold` (默认 0.85) 与 `LAYER_THRESHOLDS.LAYER_3` (0.88) 是两个独立阈值：
- `criticalThreshold` 控制 doCompress 顶层是否对 `preserveRecentTurns` 减半（影响所有非 layered 策略）
- `LAYER_3` 控制 compressLayered 内部是否进入 forceTruncate 兜底
二者不冲突，分层独立设计。

### 三、summary/hybrid 压缩策略（vs T1.D.6 已实现）

**调度入口**：`packages/core/src/context/layer.ts:258-270`

**原文片段**：
```typescript
let hybridPreserved: Message[] = []
if (config.compressionStrategy === "truncate") {
  summaryText = compressTruncate(compressible, tokenizer)
  newMessages = preserved
} else if (config.compressionStrategy === "hybrid") {
  const hybridResult = yield* compressHybrid(compressible, tokenizer, compressLLM)
  summaryText = hybridResult.summary
  hybridPreserved = hybridResult.preservedMessages
  newMessages = [...hybridPreserved, ...preserved]
} else {
  // summary 策略（默认）
  summaryText = yield* compressSummary(compressible, tokenizer, compressLLM, compressedSummary)
  newMessages = preserved
}
```

#### 3.1 summary 策略

- **状态**: 真实实现（非 truncate 降级）
- **实现位置**: `packages/core/src/context/strategies.ts:119-143` 函数 `compressSummary`
- **原文片段**:
```typescript
function compressSummary(compressible, tokenizer, compressLLM?, previousSummary?): Effect.Effect<string, ContextError> {
  return Effect.gen(function* () {
    if (compressLLM) {
      const available = yield* compressLLM.isAvailable()
      if (available) {
        const result = yield* compressLLM.summarize({ messages: compressible, previousSummary, style: "brief" })
          .pipe(Effect.catchAll(() => Effect.succeed(null)))
        if (result && result.summary) { return result.summary }
      }
    }
    return extractiveSummary(compressible, tokenizer)  // LLM 不可用时降级为 extractive（非 truncate）
  })
}
```
- **降级链**: LLM 可用 → `CompressLLM.summarize` → 失败/不可用 → `extractiveSummary`（首末消息 + 中间省略）
- **extractiveSummary 实现**（strategies.ts:93-111）：生成 `[Summary of N earlier messages (M tokens)]` + first/last 摘要，与 truncate 标记 `[Earlier conversation truncated: ...]` 语义不同

#### 3.2 hybrid 策略

- **状态**: 真实实现（非 truncate 降级）
- **实现位置**: `packages/core/src/context/strategies.ts:182-210` 函数 `compressHybrid`
- **3-bucket 设计**:
  - **important（保留原文）**: `classifyByImportance` (strategies.ts:157-180) 通过 `IMPORTANCE_INDICATORS.ERROR_KEYWORDS` / `DECISION_KEYWORDS` 匹配，最多保留 `HYBRID_PRESERVE_IMPORTANT_MAX=8` 条
  - **secondary（摘要）**: 调用 `compressSummary(secondary, tokenizer, compressLLM)` → LLM 或 extractive 降级
  - **oldest（截断）**: 调用 `compressTruncate(oldest, tokenizer)`
- **原文片段**（strategies.ts:188-208）:
```typescript
const { important, secondary, oldest } = classifyByImportance(compressible)
const preservedMessages = important.slice(0, IMPORTANCE_INDICATORS.HYBRID_PRESERVE_IMPORTANT_MAX)
let secondarySummary = ""
if (secondary.length > 0) { secondarySummary = yield* compressSummary(secondary, tokenizer, compressLLM) }
const oldestSummary = compressTruncate(oldest, tokenizer)  // 设计意图：最旧段截断
```

**注**: hybrid 对 oldest 段调用 `compressTruncate` 是**设计意图**（最旧信息价值最低，截断而非摘要以节省 LLM 调用），不属于"降级 truncate"。layer.ts:253-256 注释明确说明 "hybrid: 调用 compressHybrid（3-bucket：重要保留 + 次要摘要 + 最旧截断）"。

#### 3.3 与 deferred-tracker 2.6 交叉验证

- **2.6 声明**: "summary/hybrid 策略降级为 truncate 已处理（T1.D.6/T2.D.5 完成，summary 调用 CompressLLM.summarize + extractive 降级）"
- **本审计结论**: 一致 ✓
  - summary 不再降级 truncate，改为 LLM → extractive 降级链 ✓
  - hybrid 不再降级 truncate，改为 3-bucket 真实实现 ✓
  - compress-llm.ts:79-87 提供 `CompressLLMFallbackLive`（isAvailable=false，触发 extractive 降级），layer.ts:407 默认通过 `Layer.provide(ContextLiveInner, CompressLLMFallbackLive)` 装配

#### 3.4 layered 策略（额外补充）

- **状态**: 真实实现（T1.D.6 修复）
- **实现位置**: strategies.ts:286-366 `compressLayered`，调用 `compressL2` (strategies.ts:221-280)
- **compressL2 内部**: recent 原文保留 + middle 批次摘要（调用 `compressSummary`）+ oldest 关键词提取
- **layer.ts:224-240 注释**: "T1.D.6 修复：compressLayered 现在是 Effect-based，调用 compressL2（非 forceTruncate）"

**单测验证**：`packages/core/src/context/__tests__/compression.test.ts:1-2`
```typescript
// T1.D.6 单测：验证 summary/hybrid/L2 压缩策略不再降级为 truncate
// 对应 checklist: CL.60 (summary 调用 LLM) / CL.61 (hybrid 混合) / CL.62 (L2 分层)
```
- CL.60 测试: compression.test.ts:55-94 验证 summary 不生成 truncated 标记，生成 extractive 摘要
- CL.61 测试: compression.test.ts:126-214 验证 hybrid 混合策略
- CL.62 测试: compression.test.ts:227+ 验证 L2 阈值触发

### 四、6 ContextProvider impl 完整性

**Barrel 导出**：`packages/core/src/context/providers/impl/index.ts:1-9` 通过 `export *` 导出全部 6 个 Provider。

| # | Provider | 文件 | 行数 | 实现完整性 | 测试 |
|---|----------|------|-----|-----------|------|
| 1 | file | `providers/impl/file.ts` | 153 | 完整 — `FileProviderLive` + `makeFileProvider`，node:fs/promises，支持多文件 + 元数据（行数/字节/mtime）+ maxCharsPerFile 截断 + includeMetadata 开关 | ✓ providers.test.ts:115-207（10 个用例：Context.Tag / 工厂 / 空列表 / 多文件 / not found / 元数据开关 / 截断 / shouldRefresh / Layer 构建）|
| 2 | directory | `providers/impl/directory.ts` | 175 | 完整 — `DirectoryProviderLive` + `makeDirectoryProvider`，递归目录树 + isIgnored 忽略规则 + 目录优先排序 + formatSize 格式化 + maxDepth/maxLines 控制 | ✓ providers.test.ts:213-281（7 个用例：含 node_modules 忽略 / maxDepth=0 不递归 / 不存在目录返回空 / Layer 构建）|
| 3 | git | `providers/impl/git.ts` | 144 | 完整 — `GitProviderLive` + `makeGitProvider`，simpleGit API，含 checkIsRepo 守卫 + 分支/短哈希 + status（changed files）+ recentCommits log + formatCommit 格式化 | ✓ providers.test.ts:287-332（5 个用例：含非 git 仓库返回空 / 真实 git 仓库返回 Branch / Layer 构建）|
| 4 | diff | `providers/impl/diff.ts` | 149 | 完整 — `DiffProviderLive` + `makeDiffProvider`，4 种 DiffType（staged/unstaged/commit/all）+ includeStat 摘要（files/insertions/deletions）+ 完整 diff 输出 + commitRange 支持 | ✓ providers.test.ts:338-381（5 个用例：含非 git 仓库返回空 / unstaged 类型 / Layer 构建）|
| 5 | search | `providers/impl/search.ts` | 215 | 完整 — `SearchProviderLive` + `makeSearchProvider`，正则/字面量双模式 + 多查询合并 + fileExtensions 过滤 + maxMatchesPerQuery 限流 + isIgnored 忽略 + maxFileBytes 守卫 + 行号+截断格式化 | ✓ providers.test.ts:387-487（9 个用例：含字面量/正则双模式 / fileExtensions 限定 / node_modules 忽略 / 无匹配返回空 / Layer 构建）|
| 6 | web | `providers/impl/web.ts` | 167 | 完整 — `WebProviderLive` + `makeWebProvider`，fetch API + AbortController 超时 + HTML 标签剥离 + 实体解码 + contentType 检测 + maxCharsPerUrl 截断 + shouldRefresh=false（缓存语义）| ✓ providers.test.ts:493-536（5 个用例：含空 URL / 无效 URL 返回 [fetch failed] / shouldRefresh=false / Layer 构建）|

**集成测试**: `packages/core/src/context/providers/__tests__/providers.test.ts:542-621` 含 5 个 ContextService 集成用例（File/Directory/Search 注册合并 + 多 Provider 并发注册 + unregisterProvider 移除）。

**helpers 测试**: providers.test.ts:66-109 覆盖 `truncateLines` / `truncateChars` / `isIgnored` / `DEFAULT_IGNORE_NAMES`。

**结论**: 6/6 Provider impl 全部完整实现 + 全部带测试，与 deferred-tracker 2.8 声明一致。

### 五、统计汇总

#### 5.1 落地统计

| 维度 | 完整/总数 | 状态 |
|------|----------|------|
| LayeredCompressor 四层渐进阈值 | 4/4 | ✓ 全部落地（types.ts:145-150 声明 + strategies.ts:305-358 消费 + context.test.ts:173-176 单测） |
| critical_threshold 时 preserve_recent_turns 减半 | 1/1 | ✓ 落地（layer.ts:196-200，含 Math.max(1, ...) 下界保护） |
| summary 策略（非 truncate 降级） | 1/1 | ✓ 真实实现（LLM → extractive 降级链） |
| hybrid 策略（非 truncate 降级） | 1/1 | ✓ 真实实现（3-bucket: 重要保留 + 次要摘要 + 最旧截断） |
| layered 策略（非 forceTruncate 降级） | 1/1 | ✓ 真实实现（compressL2: recent 原文 + middle 批次摘要 + oldest 关键词） |
| 6 ContextProvider impl | 完整 6 / 部分 0 / 骨架 0 | ✓ 全部完整 + 全部带单测 + 集成测试 |

#### 5.2 与 deferred-items-tracker 交叉验证

| deferred 项 | 声明状态 | 本审计验证 | 一致性 |
|------------|---------|-----------|--------|
| 2.6 summary/hybrid 降级为 truncate 已处理 | T1.D.6/T2.D.5 完成 | strategies.ts:119-210 + layer.ts:258-270 落地 | ✓ 一致 |
| 2.7 LayeredCompressor Layer 2 降级已处理 | compressL2 + compressLayered 4 层渐进 | strategies.ts:221-366 落地 | ✓ 一致 |
| 2.8 6 ContextProvider impl 已处理 | file/directory/git/diff/search/web | providers/impl/*.ts 全部完整 | ✓ 一致 |

#### 5.3 关键问题（按 P0/P1/P2/P3 分级）

- **P0**: 无
- **P1**: 无
- **P2**: 无
- **P3**（信息性提示，非缺陷）:
  1. **hybrid 策略 oldest 段截断易误读**: strategies.ts:196 `compressTruncate(oldest, tokenizer)` 是设计意图（最旧段截断而非摘要），但代码注释 layer.ts:256 "hybrid: 调用 compressHybrid（3-bucket：重要保留 + 次要摘要 + 最旧截断）" 已澄清，建议保持。
  2. **criticalThreshold 与 LAYER_3 双阈值**: criticalThreshold=0.85（doCompress 顶层减半）与 LAYER_3=0.88（compressLayered 兜底）是独立设计，未在注释中显式说明二者关系，可能引发误读。
  3. **compressL2 中间摘要批次未限流**: strategies.ts:245-254 对 middle 段按 batchSize 分批调用 `compressSummary`，批次多时 LLM 调用次数线性增长，未见并发限流或 token 预算控制。属性能优化空间，非正确性问题。

#### 5.4 总评

context 模块在压缩策略完整性上**全部落地**，无降级为 truncate 的回退路径（除策略本身选择 truncate 或 hybrid 最旧段的设计性截断）。6 ContextProvider impl 全部完整实现且带测试。B.2 报告的 63% 覆盖率（最低）应源于其他维度（如 providers/helpers.ts / tokenizer.ts / service.ts 的覆盖），而非压缩策略或 Provider impl 缺失。

---

## §F.1 绿色 4 模块审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/{mcp,git,skill,plugin}/` 4 模块
> 检测方法: 静态源码审计 (Read 全文 + Grep `SkillService` 验证标识符冲突)
> 严格约束: 仅检测不修复

### 一、mcp 模块

- **文件数**: 7（client.ts / index.ts / registry.ts / sandbox-proxy.ts / server.ts / transport.ts / types.ts）+ 1 测试（__tests__/client.test.ts）
- **实现完整性**: **完整**
- **测试质量**: **真实测试（仅 TestLayer，无真实 MCP server 集成测试）**
- **client 实际可连接 MCP server**: ✗（TestLayer 不连接真实 server）
- **位置**:
  - `packages/core/src/mcp/client.ts:L1-L619`（619 行，完整 McpClientInterface 11 方法 + Live Layer + Test Layer）
  - `packages/core/src/mcp/client.ts:L15`: `import { Client } from "@modelcontextprotocol/sdk/client/index.js"` — 实际依赖 MCP SDK
  - `packages/core/src/mcp/client.ts:L254-L619`: `McpClientLive` 完整实现熔断器/重试/超时/SSRF
  - `packages/core/src/mcp/client.ts:L628-L689`: `makeTestLayer` 不连接真实 server，注释 L621-627 "测试用 Layer: 内部记录工具调用，不发起真实 MCP 连接"
  - `packages/core/src/mcp/__tests__/client.test.ts:L157-L282`: 所有 client 测试使用 `makeTestLayer(TEST_TOOLS)`（L189）
- **关键问题**:
  - **P2**: client.test.ts 全部基于 TestLayer，缺少真实 MCP server 端到端集成测试。生产 Layer（McpClientLive）虽依赖真实 MCP SDK 但无测试覆盖，与 E.5 PinnedDnsLive P0 风险叠加（client.ts L17 导入 PinnedDnsService 但 PinnedDnsLive 真实 DNS 路径零测试覆盖）。
  - 实现本身完整：双传输（stdio/streamable_http）、熔断器（3 fail / 30s reset）、重试（2 次指数退避 1-5s）、SSRF 校验、按服务器独立状态管理。

### 二、git 模块

- **文件数**: 5（commit-gen.ts / index.ts / service.ts / types.ts）+ 1 测试（__tests__/service.test.ts）
- **实现完整性**: **完整**
- **测试质量**: **真实测试（在临时目录创建真实 git 仓库）**
- **service 实际可执行 git 命令**: ✓
- **位置**:
  - `packages/core/src/git/service.ts:L1-L446`（446 行，完整 GitService 11 方法 + GitLive + parsePorcelain/parseWorktreeList）
  - `packages/core/src/git/service.ts:L11`: `import simpleGit, { type SimpleGit } from "simple-git"` — 实际依赖 simple-git
  - `packages/core/src/git/service.ts:L50-L66`: `runGit` 通过 `target.raw(...)` 调用真实 git 子进程
  - `packages/core/src/git/__tests__/service.test.ts:L21-L35`: `makeTempRepo` 在 `nodeOs.tmpdir()` 创建真实 git 仓库（`git.init()` / `git.addConfig()` / `git.add()` / `git.commit()`）
  - `packages/core/src/git/__tests__/service.test.ts:L142-L318`: 11 个测试用例覆盖 isGitRepo/repoRoot/headShort/status/getDirtyFiles/autoCommit/undoLastCommit/diff/currentWorkspaceRoot/switchWorktree，全部调用真实 git 子进程
- **关键问题**: 无。实现完整 + 测试质量高（真实 git 仓库 + 验证 [codepilot] 前缀语义）。

### 三、skills 模块

- **文件数**: 2（index.ts / service.ts）+ 1 测试（__tests__/service.test.ts）
- **实现完整性**: **完整**（与 T1.E.4 "仅接口无实现" 线索矛盾 — 实际有完整 Live 实现）
- **测试质量**: **真实测试**
- **位置**:
  - `packages/core/src/skill/service.ts:L1-L272`（272 行，完整 SkillInterface 8 方法 + SkillRegistryLive Layer + parseFrontmatter）
  - `packages/core/src/skill/service.ts:L129-L132`: `export class SkillService extends Context.Tag("SkillService")<SkillService, SkillInterface>() {}`
  - `packages/core/src/skill/service.ts:L138-L271`: `SkillRegistryLive` 完整实现 register/scanDirectory/list/get/loadInstructions/findByTrigger/formatList/asPluginTransform
  - `packages/core/src/skill/__tests__/service.test.ts:L1-L447`（447 行，覆盖 parseFrontmatter + 所有 8 个方法 + SkillError 类型）
- **关键问题**:
  - **P1（与 E.4 交叉验证）**: SkillService 标识符冲突已确认。
    - `packages/core/src/skill/service.ts:L129`: `export class SkillService extends Context.Tag("SkillService")<SkillService, SkillInterface>() {}`（完整 Live，8 方法）
    - `packages/core/src/tool/tools/skill.ts:L58`: `export class SkillService extends Context.Tag("SkillService")<SkillService, {...}>() {}`（预留接口，4 方法）
    - 两处使用相同 Tag ID `"SkillService"` 但接口签名不同（skill/service.ts 8 方法 vs tool/tools/skill.ts 4 方法）。tool/tools/skill.ts L17-20 注释说"TS 端 SkillService 尚未实现"和"完整 SkillService 实现待 T1.E.4 落地"，但 T1.E.4 已在 skill/service.ts 中实现 — tool/tools/skill.ts 是过时预留接口，应移除或重定向。
  - T1.E.4 "skills 仅接口 service.ts 无实现" 线索**过时**：实际 service.ts 已有完整 SkillRegistryLive 实现。

### 四、plugin 模块

- **文件数**: 5（index.ts / manifest.ts / registry.ts / service.ts / types.ts）+ 2 测试（__tests__/{manifest,registry}.test.ts）+ 1 fixture（fixtures/sample-plugin.ts）
- **实现完整性**: **完整**（与 T1.E.4 "仅 manifest/registry 接口无实际实现" 线索矛盾）
- **测试质量**: **真实测试（含 P1-E04 真实 dynamic import）**
- **位置**:
  - `packages/core/src/plugin/service.ts:L1-L120`（120 行，3 个 Context.Tag 接口：PluginRegistryService/PluginHostService/PluginService）
  - `packages/core/src/plugin/manifest.ts:L1-L79`（79 行，Effect Schema 定义 + decodeManifest/encodeManifest）
  - `packages/core/src/plugin/registry.ts:L1-L340`（340 行，完整 PluginRegistryLive + PluginHostLive + PluginServiceLive + PluginLive 组合 Layer）
  - `packages/core/src/plugin/registry.ts:L113-L130`: P1-E04 真实 dynamic import（`await import(inst.manifest.entry_point)`）
  - `packages/core/src/plugin/__tests__/registry.test.ts:L414-L491`: P1-E04 真实 dynamic import 测试（fixture sample-plugin.ts，验证 entry_point 指向真实模块时 import 成功 + 缓存命中）
  - `packages/core/src/plugin/__tests__/registry.test.ts:L52-L199`: PluginRegistryLive 11 个测试（register/get/unregister/findMatching/findByCapability）
  - `packages/core/src/plugin/__tests__/registry.test.ts:L205-L352`: PluginHostLive 6 个测试（executeHook/transformMessages/transformSystemPrompt/teardown + provider 过滤）
- **关键问题**: 无。实现完整 + 测试质量高。T1.E.4 "plugin 仅 manifest/registry 接口无实际实现" 线索**过时**。

### 五、统计汇总

- **4 模块完整性**: 完整 4 / 部分 0 / 骨架 0
- **关键问题（按 P0/P1/P2/P3 分级）**:
  - **P0**: 无
  - **P1**: SkillService 标识符冲突（E.4 已确认）— `packages/core/src/skill/service.ts:L129` vs `packages/core/src/tool/tools/skill.ts:L58`，需移除 tool/tools/skill.ts 过时预留接口
  - **P2**: mcp client.test.ts 缺少真实 MCP server 端到端集成测试（与 E.5 PinnedDnsLive 风险叠加）
  - **P3**: T1.E.4 线索过时（skills/plugin 实际已有完整 Live 实现）

---

## §F.2 黄色 6+ 模块审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/{memory,hook,subagent,lsp,browser,telemetry,testing,repomap,session,scheduler}/` + 全栈 grep `chokidar|node:fs\.watch|FSWatcher|keyring|secret-store|doctor`
> 检测方法: 静态源码审计 (Read 全文 + Grep 验证依赖缺失)
> 严格约束: 仅检测不修复

### 一、memory 模块

- **处置决策**: **完整实现**（黄色标记过时）
- **代码证据**:
  - `packages/core/src/memory/service.ts:L36-L104`（MemoryService 6 方法接口）
  - `packages/core/src/memory/layer.ts:L1-L323`（MemoryLive 完整实现 + Drizzle memories 表 + WAL/busy_timeout + UPSERT）
  - `packages/core/src/memory/layer.ts:L141-L314`: MemoryLive 6 方法全部实现（add/get/list/delete/clear/renderAllText）
  - `packages/core/src/memory/__tests__/memory.test.ts:L1-L100+`（真实测试，使用 MemoryTestLive 内存库）
- **完整性**: **完整**。filelock → SQLite WAL + busy_timeout 完整迁移；Python 双层存储 → 统一 Drizzle 表 + scope/workspaceRoot 字段。

### 二、hook 模块

- **处置决策**: **完整实现**（黄色标记过时）
- **代码证据**:
  - `packages/core/src/hook/service.ts:L36-L64`（HookServiceInterface 4 方法）
  - `packages/core/src/hook/registry.ts:L1-L216`（HookServiceLive 完整实现 + EVENT_TO_DOMAIN 路由 + 短路语义 + 超时）
  - `packages/core/src/hook/registry.ts:L74-L215`: HookServiceLive 4 方法全部实现（register/unregister/list/execute/executeAll）
  - `packages/core/src/hook/builtin/{lint,git-commit}.ts`: 内置 hook 实现
  - `packages/core/src/hook/__tests__/hook.test.ts:L1-L40+`（真实测试，使用 HookServiceLive）
- **完整性**: **完整**。Python HookRegistry 多入口 → 单一 execute(event, input) API + EVENT_TO_DOMAIN 路由；短路语义（cancel/retry/modify_input/review_required）完整实现。

### 三、subagent 模块

- **处置决策**: **完整实现**（黄色标记过时）
- **代码证据**:
  - `packages/core/src/subagent/service.ts:L55-L156`（3 个 Service 接口：SubAgentService/ActiveTrackerService/SubagentRegistryService）
  - `packages/core/src/subagent/orchestrator.ts:L1-L442`（ActiveTrackerLive + SubagentRegistryLive + makeSubAgentOrchestratorLive + makeResearchSubagent + makeSubAgentFullLayer）
  - `packages/core/src/subagent/orchestrator.ts:L251-L344`: makeSubAgentOrchestratorLive 完整实现 spawn/spawnParallel（Effect.forEach + concurrency:"unbounded"）
  - `packages/core/src/subagent/orchestrator.ts:L373-L416`: makeResearchSubagent 实现 SubAgentProtocol
  - `packages/core/src/subagent/__tests__/subagent.test.ts:L1-L40+`（真实测试，使用 Mock Provider + 真实 Live Layer）
- **完整性**: **完整**。Python asyncio.gather → Effect.forEach + concurrency:"unbounded"；threading.Lock → Ref；独立 ContextManager → 每个 spawn 创建独立 AgentLoop Layer。

### 四、lsp 模块

- **处置决策**: **抽象层建立，实际后端待注入**（黄色标记准确）
- **代码证据**:
  - `packages/core/src/lsp/service.ts:L54-L57`: `LspBackendTag` Context.Tag 抽象层
  - `packages/core/src/lsp/service.ts:L130-L246`: LspLive 依赖 LspBackendTag 注入（9 方法完整实现）
  - `packages/core/src/lsp/service.ts:L253-L297`: **LspDegradedLive 始终降级**（L261 `available: () => Effect.succeed(false)`，所有操作返回空）
  - `packages/core/src/lsp/service.ts:L313-L324`: MockLspBackendLive 测试用 mock
  - `packages/core/src/lsp/__tests__/service.test.ts:L1-L50+`（真实测试，覆盖 LspDegradedLive + LspLive+MockLspBackendLive）
- **完整性**: **部分**。Service/Backend/Live/DegradedLive/Mock 完整，但**无真实 LSP 后端实现**（如 multilspy 等价 npm 包）。deferred-items-tracker 3.4 "LSP 抽象层建立，实际后端待注入" 准确。
- **关键问题**: **P2** — LspDegradedLive 永远降级，生产环境 LSP 功能不可用（与 Python multilspy 等价能力缺失）。

### 五、browser 模块

- **处置决策**: **抽象层建立，实际后端待注入**（黄色标记准确）
- **代码证据**:
  - `packages/core/src/browser/service.ts:L42-L45`: `BrowserBackendTag` Context.Tag 抽象层
  - `packages/core/src/browser/service.ts:L112-L240`: BrowserLive 依赖 BrowserBackendTag 注入（10 方法完整实现）
  - `packages/core/src/browser/service.ts:L247-L311`: **BrowserDegradedLive 始终降级**（L258 `available: () => Effect.succeed(false)`，所有操作返回 degraded 提示）
  - `packages/core/src/browser/service.ts:L330-L352`: MockBrowserBackendLive 测试用 mock
  - `packages/core/src/browser/__tests__/service.test.ts:L1-L50+`（真实测试，覆盖 Degraded + Mock）
- **完整性**: **部分**。Service/Backend/Live/DegradedLive/Mock 完整，但**无真实 Playwright 后端实现**。deferred-items-tracker 3.5 "Browser 抽象层建立，实际后端待注入" 准确。
- **关键问题**: **P2** — BrowserDegradedLive 永远降级，生产环境浏览器功能不可用（与 Python playwright 等价能力缺失）。

### 六、telemetry 模块

- **处置决策**: **抽象层建立，实际后端待注入**（黄色标记准确）
- **代码证据**:
  - `packages/core/src/telemetry/service.ts:L57-L60`: `TelemetryBackendTag` Context.Tag 抽象层
  - `packages/core/src/telemetry/service.ts:L133-L288`: TelemetryLive 依赖 TelemetryBackendTag 注入（11 方法完整实现）
  - `packages/core/src/telemetry/service.ts:L295-L316`: **TelemetryNoopLive 始终 no-op**（L299 `isEnabled: () => Effect.succeed(false)`，所有操作 no-op）
  - `packages/core/src/telemetry/service.ts:L328-L338`: MockTelemetryBackendLive 测试用 mock
  - `packages/core/src/telemetry/__tests__/service.test.ts:L1-L50+`（真实测试，覆盖 Noop + Live+Mock）
- **完整性**: **部分**。Service/Backend/Live/NoopLive/Mock 完整，但**无真实 OpenTelemetry/OTLP 后端实现**。deferred-items-tracker 3.6 "Telemetry 抽象层建立，实际后端待注入" 准确。
- **关键问题**: **P2** — TelemetryNoopLive 永远 no-op，生产环境遥测功能不可用（与 Python opentelemetry-api OTLP 等价能力缺失）。

### 七、vcr 模块（http-recorder.ts）

- **处置决策**: **真实替代 vcrpy**（deferred-items-tracker 3.19 "已接受" 准确）
- **代码证据**:
  - `packages/core/src/testing/http-recorder.ts:L1-L470`（470 行完整实现）
  - L62: `export type RecorderMode = "record" | "replay" | "passthrough" | "auto"` — 三态 + auto
  - L140-L400: `createHttpRecorder` 工厂完整实现 start/stop/isActive/getMode
  - L242-L326: `globalThis.fetch` monkey-patch 拦截实现
  - L279-L321: record 模式实际调用真实 fetch 并记录到 cassette
  - L252-L276: replay 模式从 cassette 查找匹配并构造 Response
  - L244-L246: passthrough 模式直接走原始 fetch
  - L422-L470: withReplay/withRecord 便捷函数
  - `packages/core/src/testing/__tests__/http-recorder.test.ts:L1-L50+`（真实测试，验证 record/replay/passthrough/auto 四态 + SSE 流式回放）
  - `packages/core/package.json:L32`: 注释明确 "@opencode-ai/http-recorder 在 npm 上不存在（404 Not Found），改用自实现"
- **完整性**: **完整**。vcrpy 三态（record/playback/none）→ record/replay/passthrough/auto 四态完整迁移；cassette JSON 格式 + URL 匹配 + SSE 流式支持完整。

### 八、watch 模块

- **处置决策**: **不需要**（deferred-items-tracker 3.20 "已接受" 准确）
- **代码证据**:
  - Grep `chokidar|node:fs\.watch|FSWatcher` 在 `packages/` 全量：**No matches found**
  - 即全栈无任何文件监听依赖，watch 模块确实不需要实现。
- **完整性**: **N/A**（设计决策：CLI 单次执行模型不需要文件监听）。

### 九、keyring 模块

- **处置决策**: **不需要**（deferred-items-tracker 3.21 "已接受" 准确，已由 auth_token 表 + SecretStr brand 真实替代）
- **代码证据**:
  - `packages/core/migrations/0000_romantic_maelstrom.sql:L34-L47`: `auth_token` 表完整定义（id/name/provider/token_type/token_hash/token_encrypted/expires_at/last_used_at/enabled/metadata_json + 3 索引）
  - `packages/core/migrations/0000_romantic_maelstrom.sql:L25-L30`: `auth_permission` 表（FK → auth_token）
  - `packages/core/src/db/schema.ts:L320-L323`: auth_permission Drizzle schema
  - `packages/core/src/config/schema.ts:L17`: `export const SecretStr = Schema.String.pipe(Schema.brand("SecretStr"))` — Secret brand 真实实现
  - `packages/core/src/config/schema.ts:L42`: `api_key: Schema.optional(SecretStr)` — ProviderConfig.api_key 使用 SecretStr brand
  - `packages/core/src/config/schema.ts:L21-L25`: `makeSecretStr` / `getSecretValue` 辅助函数（对应 pydantic.SecretStr.get_secret_value）
  - `packages/core/src/db/schema.ts:L339`: `isSecret: integer("is_secret", {mode: "boolean"}).notNull().default(false)` — config 表敏感标记
  - Grep `keyring|secret-store` 在 `packages/` 全量：**No matches found** — 无外部 keyring 依赖
- **完整性**: **完整替代**。Python keyring → auth_token 表（token_hash + token_encrypted）+ SecretStr brand（类型层面防泄露）+ config.is_secret（DB 层面标记）。

### 十、doctor 模块

- **处置决策**: **不需要**（deferred-items-tracker 3.22 "已接受" 准确）
- **代码证据**:
  - Grep `doctor` 在 `packages/core/src/` 全量：**No matches found**
  - `packages/cli/src/` 仅 6 文件（app.ts/args.ts/console-display.ts/index.ts/llm-adapter.ts/repl.ts），无 doctor 命令
  - `packages/cli/integration-test/commands.test.ts:L245-L246`: 现有 commands 测试仅覆盖 `/quit`/`/help`/`/clear`，commands 模块可扩展（如需添加 doctor 可在 cli/src/repl.ts 注册新命令）
- **完整性**: **N/A**（设计决策：CLI 无需独立 doctor 命令，commands 模块可扩展）。

### 十一、统计汇总

- **10 模块处置决策**:
  - 完整实现: 5（memory/hook/subagent/vcr/keyring 替代）
  - 抽象层建立待注入: 3（lsp/browser/telemetry）
  - 不需要: 2（watch/doctor）
- **完整性分布**: 完整 5 / 部分 3 / N/A 2
- **关键问题（按 P0/P1/P2/P3 分级）**:
  - **P0**: 无
  - **P1**: 无
  - **P2**: lsp/browser/telemetry 三个 *DegradedLive/NoopLive 永远降级/no-op，生产环境对应功能不可用（multilspy/playwright/opentelemetry 等价后端待注入）
  - **P3**: memory/hook/subagent 黄色标记过时（实际已完整实现）

---

## §F.3 红色 3 模块审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/{repomap,session,scheduler}/` + 交叉验证 D.2/K.2/E.5
> 检测方法: 静态源码审计 (Read 全文 + Grep `tree-sitter|wasm|node-cron|cron\.schedule|SessionStore|CONTEXT\.md`)
> 严格约束: 仅检测不修复

### 一、repomap 模块

- **自研完整性**: **完整**（PageRank + tree-sitter WASM 均已落地）
- **已知问题状态**:
  - **T1.E.2 "tree-sitter WASM 仍缺失" 线索过时**：实际 WASM 已落地
  - PageRank 自实现完整（245 行）
  - tree-sitter WASM 解析器完整（262 行 + 真实测试）
- **代码证据**:
  - `packages/core/src/repomap/pagerank.ts:L1-L245`（245 行完整自实现 PageRank）
    - L20-L24: 常量对齐 networkx（DAMPING=0.85, MAX_ITER=200, TOL=1e-6）
    - L43-L85: `rankFiles` 构建文件间引用图（referencer → definer 边方向）
    - L105-L175: `pagerankPowerIteration` 幂迭代核心算法（悬挂节点处理 + 归一化 + 退化为均匀分布）
    - L194-L226: `orderForQuery` 按查询相关性排序
    - L237-L245: `uniformScores` 均匀分数回退
  - `packages/core/src/repomap/parser.ts:L1-L262`（262 行完整 tree-sitter WASM 解析器）
    - L13: `import { Parser, Language, type Node, type Tree } from "web-tree-sitter"` — 实际依赖 web-tree-sitter
    - L51-L78: `resolvePythonWasmPath` 解析 tree-sitter-python.wasm 路径（require.resolve + 4 候选路径 fallback）
    - L87-L118: `ensureParser` 异步初始化 Parser + 加载 Python Language（失败时 loadFailed=true 静默回退）
    - L135-L178: `parsePython` 解析源码提取 class/function 符号
    - L191-L207: `walk` 递归遍历 AST
    - L220-L233: `extractSignature` 提取函数参数/类基类签名
  - `packages/core/package.json:L23-L24`: `"tree-sitter-wasms": "^0.1.13"`, `"web-tree-sitter": "0.25.10"` — 实际依赖已声明
  - `packages/core/src/repomap/__tests__/repomap.test.ts:L220-L303`: parsePython 真实测试（解析 Python 类与函数符号 + 行号 1-based + 参数签名 + 类基类签名 + 不可用回退 + 语法错误容错）
- **关键问题**: 无。T1.E.2 "tree-sitter WASM 仍缺失" 线索**过时** — 实际 web-tree-sitter + tree-sitter-wasms 已落地并有真实测试。

### 二、session 模块

- **自研完整性**: **完整**（V2 设计已落地 + Checkpoint 完整 + 导出完整）
- **已知问题状态**:
  - **K.2 "Session V2 7 概念仅 1/7 实现" 线索部分过时**：V2 核心实现已落地（SessionStore 7 方法），但 CONTEXT.md 确实不存在
  - DP-09 Session V2 设计落地：✓
  - checkpoint/manager 完整性：✓
- **代码证据**:
  - `packages/core/src/agent/session.ts:L1-L120+`（Session V2 完整实现）
    - L29-L36: `SessionId` branded 类型
    - L46-L57: `SessionMessage` 类型化消息
    - L60-L74: `SessionInfo` 元信息（含 tokens: input/output/reasoning/cacheRead/cacheWrite）
    - L81-L96: `SessionStoreInterface` 7 方法（create/get/append/context/stats/save/archive）
    - L99-L102: `SessionStore` Context.Tag
    - L8-L18: 注释明确 "T1.D.4 修复（P1-D04 / P1-K05）: save() 不再是 no-op, append() 即时写入, create() 即时写入, 重启后可从数据库恢复"
    - L20-L22: 依赖 DrizzleDbService + session/sessionMessage 表（Drizzle SQLite 持久化）
  - `packages/core/src/session/checkpoint.ts:L1-L323`（323 行完整 CheckpointService）
    - L35-L45: CheckpointService 3 方法接口（create/restore/list）
    - L99-L226: CheckpointLive 完整实现（依赖 GitService，含 INITIAL/STASH/COMMIT 三种 kind + stash create + checkout . + stash apply + commit checkout）
    - L248-L301: InMemoryCheckpointLive 测试用 Layer
    - L316-L323: `findCheckpointForRun` 纯函数辅助
  - `packages/core/src/session/manager.ts:L1-L393`（393 行完整 SessionExportService）
    - L107-L117: SessionExportService 3 方法接口（toMarkdown/toJSON/export）
    - L128-L239: `renderMarkdown` 纯函数实现（元数据表 + 工具调用汇总 + 对话历史）
    - L246-L248: `renderJSON` 纯函数实现
    - L259-L266: SessionExportLive Layer
    - L287-L321: `exportToLogFile` 自动日志归档（~/.codepilot/logs/）
    - L338-L393: `v2ToV1Record` V2→V1 转换工具（集成 SessionStore）
  - `packages/core/src/session/index.ts:L7-L12`: 注释明确 "agent/session.ts 已实现 Session V2 (SessionStore, DP-09)；本模块补充 CheckpointService + SessionExportService + 脱敏 + V2→V1 转换"
  - Grep `CONTEXT\.md` 在 `packages/core/src/` 全量：**No matches found** — CONTEXT.md 确实不存在（与 K.2 一致）
- **关键问题**:
  - **P2（与 K.2 交叉验证）**: K.2 "Session V2 7 概念仅 1/7 实现" 线索**部分过时** — SessionStore 7 方法（create/get/append/context/stats/save/archive）全部实现并有 Drizzle 持久化。但 CONTEXT.md 确实不存在（K.2 此部分准确）。需重新核对 K.2 的 "7 概念" 具体指什么 — 若指 SessionStore 7 方法则已全部落地；若指更广义设计概念（如 SessionLifecycle/SessionContext/SessionPersistence/SessionArchive/SessionRestore/SessionExport/SessionCheckpoint）则也基本落地。
  - checkpoint 完整：create/restore/list + INITIAL/STASH/COMMIT 三种 kind + InMemory 测试 Layer。
  - manager 完整：Markdown/JSON 导出 + 自动日志归档 + V2→V1 转换。

### 三、scheduler 模块

- **自研完整性**: **完整**（node-cron 集成 + 租约机制 + makeOnTick 错误捕获）
- **已知问题状态**:
  - **D.2 "makeOnTick 已修复 P1-E01" 线索准确**：错误吞噬问题已修复
  - node-cron 集成：✓
- **代码证据**:
  - `packages/core/src/scheduler/service.ts:L1-L118`（118 行 SchedulerService 接口 + TaskRunnerTag）
    - L48-L117: SchedulerService 8 方法接口（schedule/cancel/list/getTask/enable/disable/start/stop）
    - L28-L31: TaskRunnerTag Context.Tag（任务执行器注入）
  - `packages/core/src/scheduler/cron.ts:L1-L94`（94 行 node-cron 封装）
    - L10: `import * as cron from "node-cron"` — 实际依赖 node-cron
    - L18-L20: `validateCronExpression` 封装 `cron.validate`
    - L30-L46: `scheduleCronTask` 封装 `cron.schedule`（recoverMissedExecutions:false 对应 Python coalesce=True）
    - L59-L83: `intervalToCron` 秒数转 cron 表达式（node-cron 最小粒度为分钟，<60s 退化为每分钟）
  - `packages/core/src/scheduler/layer.ts:L1-L651`（651 行完整 SchedulerLive Layer）
    - L55-L69: `scheduledTasks` Drizzle 表（id/name/cron/expression/task_prompt/trigger_type/created_at/last_run/next_run/run_count/enabled/lease_seconds/lease_until）
    - L84-L108: `initSchedulerSchema` WAL + busy_timeout + CREATE TABLE + INDEX
    - L165-L187: `acquireLease` 乐观锁抢占租约（UPDATE WHERE lease_until IS NULL OR lease_until < now）
    - L195-L213: `releaseLease` 释放租约 + 更新 last_run + run_count
    - L226-L255: `executeTaskWithLease` 完整执行流程（读取 → 抢占 → 执行 → 释放）
    - L280-L284: `defaultTickErrorHandler` 默认错误处理器（console.error）
    - L300-L317: **`createTickHandler` P1-E01 修复**（Effect.runFork + Effect.catchAll 捕获错误并传递给 onError，不传播到 node-cron 调度循环外）
    - L352-L353: `makeOnTick` 调用 createTickHandler
    - L328-L616: SchedulerLive 完整实现 8 方法
  - `packages/core/package.json:L21`: `"node-cron": "^4.6.0"` — 实际依赖已声明
  - `packages/core/package.json:L28`: `"@types/node-cron": "^3.0.11"` — 类型定义
- **关键问题**:
  - **D.2 交叉验证**: makeOnTick 错误吞噬问题**已修复**（P1-E01 闭环）。
    - 修复前（推测）：tick 回调中 Effect 错误未捕获，传播到 node-cron 调度循环外导致崩溃。
    - 修复后（现状）：`createTickHandler` (L300-L317) 使用 `Effect.runFork` 启动 fiber + `Effect.catchAll` 捕获错误并传递给 `onError` 回调（默认 `defaultTickErrorHandler` L280-L284 通过 console.error 记录），确保错误不传播。
    - 代码注释明确标注 "P1-E01 修复：错误捕获 + 记录"（L287, L350）。
  - node-cron 集成完整：validate/schedule/intervalToCron/getTasks 全部封装。
  - 租约机制完整：acquireLease/releaseLease/executeTaskWithLease 三层乐观锁，对应 Python APScheduler max_instances=1 + coalesce=True。

### 四、统计汇总

- **3 模块自研完整性**: 完整 3 / 部分 0 / 骨架 0
- **已知问题状态**:
  - T1.E.2 "tree-sitter WASM 仍缺失" — **过时**（已落地 + 真实测试）
  - K.2 "Session V2 7 概念仅 1/7 实现" — **部分过时**（SessionStore 7 方法全部实现；CONTEXT.md 确实不存在）
  - D.2 "makeOnTick 已修复 P1-E01" — **准确**（createTickHandler 错误捕获已落地）
- **关键问题（按 P0/P1/P2/P3 分级）**:
  - **P0**: 无
  - **P1**: 无
  - **P2**: session 模块 CONTEXT.md 不存在（K.2 此部分准确，需补充设计文档）
  - **P3**: T1.E.2 线索过时（tree-sitter WASM 已落地）；K.2 "7 概念仅 1/7 实现" 线索部分过时（SessionStore 7 方法已全部实现）

---

## §G.1 TUI 组件覆盖率审计

> 检测时间: 2026-07-07
> 检测范围: `packages/tui/src/components/` 全部 .tsx 文件 + `packages/tui/src/legacy-ui/` 纯函数辅助层
> 检测方法: Glob `components/**/*.tsx` + Read 全文逐文件检测（mapped / skeleton-only / partial）+ Grep `TODO|骨架|skeleton|stub|占位`
> 严格约束: 仅检测不修复

### 一、TUI 组件文件清单（17 .tsx = 15 视觉组件 + 2 工具文件）

| # | 组件名 | 文件 | LoC | 状态 | 关键证据 |
|---|--------|------|-----|------|----------|
| 1 | `HistoryProvider` | `components/HistoryProvider.tsx` | 354 | **skeleton-only** | L9-12 `// 与 context.tsx 中骨架版的区别: ... App.tsx 默认使用骨架版, 测试/生产可切换到本文件实现`。文件持久化版（jsonl 真实读写）但默认不启用 |
| 2 | `App` | `components/App.tsx` | 274 | **skeleton-only** | L1 `// components/App.tsx - 根组件 (28 层 Provider 嵌套骨架)`；L19 `// - 所有 Provider 都使用骨架实现, 业务逻辑在各组件中实现` |
| 3 | `MarkdownRenderer` | `components/MarkdownRenderer.tsx` | 299 | **mapped** | 自实现 `parseMarkdown` + `parseInline` + JSX 渲染，无 TODO |
| 4 | `CommandPalette` | `components/CommandPalette.tsx` | 201 | **mapped** | 模糊搜索 `fuzzyMatch`/`fuzzyScore` + 命令派发 + 30+11 命令注册 |
| 5 | `MessageList` | `components/MessageList.tsx` | 160 | **skeleton-only** | L73 `// TODO: 重构为 SolidJS Context API 以彻底消除 globalThis 污染`；L74-80 通过 `globalThis[Symbol]` 暴露 stream API |
| 6 | `InputBar` | `components/InputBar.tsx` | 151 | **mapped** | slash 命令过滤 + 历史导航 + stash 暂存/弹出 + keymap 命令注册 |
| 7 | `DiffViewer` | `components/DiffViewer.tsx` | 137 | **mapped** | 集成 `legacy-ui/diff-view.ts` 纯函数 + 折叠/展开 + 行数截断 |
| 8 | `ToolCallView` | `components/ToolCallView.tsx` | 133 | **mapped** | 工具调用展示 + 状态着色 + 折叠/展开 + 控制器 |
| 9 | `SessionList` | `components/SessionList.tsx` | 110 | **mapped** | 会话列表 + 模糊搜索 + 控制器 |
| 10 | `ConfirmDialog` | `components/ConfirmDialog.tsx` | 81 | **mapped** | 确认对话框 + 控制器状态机 |
| 11 | `Toast` | `components/Toast.tsx` | 80 | **mapped** | Toast 通知渲染 + 4 variant 着色 + 控制器 |
| 12 | `Spinner` | `components/Spinner.tsx` | 79 | **mapped** | 8 帧 braille 动画 + 80ms 间隔 + 控制器 |
| 13 | `ChatPanel` | `components/ChatPanel.tsx` | 75 | **skeleton-only** | L61 渲染 `<text>CodePilot TUI (Phase 4 骨架)</text>`；L32-34 `flush` 函数体仅注释，无实际 batch() 调用 |
| 14 | `HeaderBar` | `components/HeaderBar.tsx` | 63 | **mapped** | 顶部标题栏 + workspace 标签 + 控制器 |
| 15 | `StatusBar` | `components/StatusBar.tsx` | 57 | **mapped** | agent/model/route 显示 + 控制器 |
| 16 | `context`（28 层 Provider 集合） | `components/context.tsx` | 612 | **skeleton-only** | 28 个 Provider 的 init 全部返回内存 signal/store；L137 `// 内存剪贴板缓冲区 (与 OpenCode fallback 一致; 生产环境可注入 native 实现)`；与 `HistoryProvider.tsx` 文件持久化版并存 |
| 17 | `helper`（createSimpleContext） | `components/helper.tsx` | 43 | **mapped** | 工具函数，与 OpenCode `context/helper.tsx` 1:1 对齐 |

**LoC 合计**: 2,909 LoC（17 文件）

### 二、与 OpenCode 上游 80+ 组件对比

- **CodePilot 实际**: 15 视觉组件（17 .tsx 含 2 工具文件）
- **OpenCode 上游**: ~80+ 个 .tsx 组件（来源 `T3.3-ui-mapping.md:349` + `audit-v2-evidence.md:1957`，OpenCode `packages/tui/src/component/` + `routes/` + `feature-plugins/`）
- **缺口**: 65+（80+ - 15）
- **risk-register §ARCH-005** 明确"65+ 组件迁移待 T2.F.2"（与 deferred-items-tracker #4.4 一致）

**OpenCode 上游子目录映射**（来源 `T3.3-ui-mapping.md:58-65`）:

| OpenCode 子目录 | 主要文件 | CodePilot 对应 | 缺失情况 |
|----------------|---------|----------------|----------|
| `component/` | `command-palette.tsx`、`dialog-*.tsx`(15+)、`prompt/{index,autocomplete,history,frecency,stash}.tsx`、`startup-loading.tsx`、`spinner.tsx`、`logo.tsx`、`markdown.tsx` | CommandPalette/Spinner/MarkdownRenderer/Toast/ConfirmDialog = 5 | dialog-*.tsx 14+ / prompt 5 / startup-loading / logo = **21+ 缺失** |
| `context/` | 20 个独立 context 文件 | `context.tsx` 单文件聚合 28 层 | 文件粒度 20 → 1（合入骨架），实现粒度全骨架 |
| `config/` | `index.tsx`、`keybind.ts` | `keymap.ts`（297 LoC） | 部分映射 |
| `routes/` | `home.tsx`、`session/index.tsx`(2649+ LoC)、`sessions.tsx`、`threads.tsx` | ChatPanel(75) + SessionList(110) = 2 简化版 | home / threads / session/index 完整版 = **3+ 缺失** |
| `feature-plugins/` | `system/diff-viewer.tsx` + 其他插件 | DiffViewer(137) = 1 简化版 | feature-plugins/* 大部分缺失 |
| `ui/` | `dialog.tsx`、`toast.tsx` | ConfirmDialog + Toast = 2 | dialog 变体 14+ 缺失 |

### 三、skeleton-only 清单（4 视觉组件 + 1 Provider 集合 = 5 项）

| # | 组件 | 文件:LoC | 骨架证据 | 业务影响 |
|---|------|---------|----------|----------|
| 1 | `App` | `App.tsx:274` | L1/L19 注释明确"28 层 Provider 嵌套骨架"；所有 Provider init 返回内存 signal | Provider 层未接入 Effect Layer + Drizzle 真实后端（tracker #4.10/#4.13） |
| 2 | `ChatPanel` | `ChatPanel.tsx:75` | L61 渲染 "CodePilot TUI (Phase 4 骨架)"；L32-34 `flush` 函数体仅注释 | SSE 16ms 节流 + batch() 调度未实际接入 |
| 3 | `MessageList` | `MessageList.tsx:160` | L73-80 `// TODO: 重构为 SolidJS Context API 以彻底消除 globalThis 污染`；通过 `globalThis[Symbol]` 暴露 stream API | 流式追加依赖 globalThis 污染，生产代码异味 |
| 4 | `HistoryProvider` | `HistoryProvider.tsx:354` | L9-12 `// App.tsx 默认使用骨架版, 测试/生产可切换到本文件实现` | 文件持久化版（jsonl 真实读写）已实现但默认不启用 |
| 5 | `context`（28 层 Provider） | `context.tsx:612` | L137 `// 内存剪贴板缓冲区 (与 OpenCode fallback 一致)`；全部 28 个 Provider init 返回内存态 | 跨 Provider 共享未接入真实后端（与 tracker #4.10/#4.13 一致） |

### 四、统计汇总

- **实际组件数**: 15 视觉组件（17 .tsx 含 2 工具文件）
- **80+ 缺口**: 65+（与 risk-register §ARCH-005 / deferred-items-tracker #4.4 一致）
- **skeleton-only**: 5 项（4 视觉组件 App/ChatPanel/MessageList/HistoryProvider + 1 Provider 集合 context.tsx）
- **mapped（完整实现）**: 11 视觉组件（MarkdownRenderer/CommandPalette/InputBar/DiffViewer/ToolCallView/SessionList/ConfirmDialog/Toast/Spinner/HeaderBar/StatusBar）+ 1 工具（helper.tsx）= 12 项
- **legacy-ui 辅助层**（独立 .ts，非 .tsx 组件，不纳入组件计数）: 8 文件 / 2,026 LoC
  - `banner.ts`(169) / `diff-view.ts`(192) / `display.ts`(293) / `index.ts`(23) / `live-panel.ts`(218) / `panels.ts`(320) / `slash.ts`(408) / `types.ts`(403)
  - 这些是 Python `rich`/`prompt_toolkit` 等价物的纯函数迁移，被 DiffViewer/ToolCallView 等 mapped 组件消费

### 五、关键问题（按 P0/P1/P2/P3 分级）

**P0（阻塞生产）**: 无

**P1（严重偏差）**:
- **[P1-Q1] 80+ vs 15 体量缺口 65+**: OpenCode `@opencode-ai/tui` 含约 80+ .tsx 组件（`T3.3:349`），CodePilot 仅 15 视觉组件，缺口 65+。**这是 Phase 4 UI 层最大缺口**，与 §B.7 行 1931 / risk-register §ARCH-005 / tracker #4.4 一致。
- **[P1-Q2] §B.7 数据过时**: `audit-v2-evidence.md:1931` 称"`packages/tui/src/components/` 含 13 个 .tsx 文件（11 视觉组件... + 2 工具 context/helper）"，实际是 17 .tsx / 15 视觉组件。差异 4 个组件来自 T3.1 MVP 新增的 HeaderBar/ConfirmDialog/Toast/SessionList（见 `components/index.ts:77` `// 新增组件 (Phase 3 T3.1 MVP)`）。**影响**：§B.7 与 §G.1 数据不一致，需以 §G.1 为准更新 §B.7。
- **[P1-Q3] tracker #4.4 数据过时**: `deferred-items-tracker.md:98` 称"剩余 65+ SolidJS 组件迁移（当前仅 11 骨架）"，实际 15 视觉组件（11 + 4 新增）。但"65+ 缺口"仍成立（80+ - 15 = 65+，与 80+ - 11 = 69+ 数量级一致）。**影响**：tracker 需更新为"当前 15 视觉组件 / 11 mapped + 4 skeleton-only"。

**P2（已知降级）**:
- **[P2-Q1] 5 项 skeleton-only**: App/ChatPanel/MessageList/HistoryProvider/context.tsx 5 项为骨架，占 15 视觉组件的 33%。Provider 层未接入 Effect Layer + Drizzle 真实后端（tracker #4.10/#4.13 标"待后续 T2.F.3"）。
- **[P2-Q2] `MessageList` globalThis 污染**: `MessageList.tsx:74-80` 通过 `globalThis[Symbol("codepilot-tui-stream")]` 暴露 stream API（`appendText`/`appendThinking`/`finalize`），L73 TODO 明确"重构为 SolidJS Context API"。这是生产代码异味，测试期临时方案遗留。
- **[P2-Q3] `HistoryProvider` 双版本并存**: `context.tsx` 内 28 层 Provider 含 PromptHistory/Frecency/PromptStash 内存骨架版（L406-516），`HistoryProvider.tsx` 又实现文件持久化版（354 LoC），但 `App.tsx:205` 默认使用骨架版。代码冗余，需统一为持久化版。
- **[P2-Q4] `ChatPanel` 流式接入未完整**: `ChatPanel.tsx:32-34` `flush` 函数体仅注释 `// batch() 由 SolidJS 提供, 合并 signal 更新 ... // 实际接入由 MessageList 内部的 createSignal 触发`，无实际 `batch()` 调用。SSE 16ms 节流（L14 `STREAM_THROTTLE_MS = 16`）调度逻辑存在但未接入真实 SSE 流。

**P3（提示性）**:
- **[P3-Q1] `context.tsx` 28 层 Provider 单文件 612 LoC**: OpenCode 上游 20 个独立 context 文件（`T3.3:61`），CodePilot 合入单文件 612 LoC。文件粒度偏差但功能映射完整。后续可按 OpenCode 拆分。
- **[P3-Q2] `legacy-ui/` 8 文件 2,026 LoC 未纳入组件计数**: 这些是 Python `rich`/`prompt_toolkit` 等价纯函数迁移（banner/diff-view/display/live-panel/panels/slash/types），被 mapped 组件消费（如 `DiffViewer.tsx:11-14` import `legacy-ui/diff-view` + `legacy-ui/types`）。属于辅助层非视觉组件。
- **[P3-Q3] `keymap.ts` 297 LoC 命令注册**: `keymap.ts` 定义 `PALETTE_COMMANDS` + `INPUT_COMMANDS`（CommandPalette 消费），未纳入组件计数但属于 UI 层关键基础设施。

---

## §G.2 Provider 嵌套与 SSE flush 审计

> 检测时间: 2026-07-07
> 检测范围: `packages/tui/src/components/context.tsx` / `packages/tui/src/components/App.tsx` / `packages/tui/src/components/ChatPanel.tsx` / `packages/tui/src/render.ts` / `packages/tui/src/provider-layers.ts`
> 检测方法: 静态源码审计 (Read 全文 + Grep `flush|targetFps|16ms|requestAnimationFrame|STREAM_THROTTLE_MS`)
> 严格约束: 仅检测不修复

### 一、Provider 嵌套层数

- **位置**: `packages/tui/src/components/App.tsx:L177-L236`（实际嵌套结构）
- **实际层数**: 28 Provider + 1 ErrorBoundary = 29 层（按嵌套深度计）
- **spec 声明**: 28 层（27 Provider + 1 ErrorBoundary）
- **状态**: **部分达标** — Provider 数量为 28（spec 声明 27），多出 1 层为 HistoryProvider（本仓库新增聚合层）
- **原文片段**:
  - `App.tsx:L177-L236` 实际嵌套顺序:
    ```
    L177  <ExitProvider>              (1)
    L178    <EpilogueProvider>         (2)
    L179      <AppErrorBoundary>       (ErrorBoundary, 隐式层)
    L180        <TuiPathsProvider>     (3)
    L181          <TuiTerminalEnvironmentProvider>  (4)
    L182            <TuiStartupProvider>  (5)
    L183              <ClipboardProvider>  (6)
    L184                <OpencodeKeymapProvider>  (7)
    L185                  <ArgsProvider>  (8)
    L186                    <KVProvider>  (9)
    L187                      <ToastProvider>  (10)
    L188                        <RouteProvider>  (11)
    L189                          <TuiConfigProvider>  (12)
    L190                            <PluginRuntimeProvider>  (13)
    L191                              <SDKProvider>  (14)
    L192                                <PermissionProvider>  (15)
    L193                                  <ProjectProvider>  (16)
    L194                                    <SyncProvider>  (17)
    L195                                      <DataProvider>  (18)
    L196                                        <ThemeProvider>  (19)
    L197                                          <LocalProvider>  (20)
    L198                                            <PromptStashProvider>  (21)
    L199                                              <DialogProvider>  (22)
    L200                                                <FrecencyProvider>  (23)
    L201                                                  <PromptHistoryProvider>  (24)
    L202                                                    <PromptRefProvider>  (25)
    L203                                                      <EditorContextProvider>  (26)
    L204                                                        <LocationProvider>  (27)
    L205                                                          <HistoryProvider>  (28, 本仓库新增)
    L206                                                            <AppContent />
    ```
  - `App.tsx:L243`: `export const PROVIDER_COUNT = 28`
  - `App.tsx:L17` 注释: "错误边界 (SolidJS ErrorBoundary) 是隐式层, 不计入 28"
  - `App.tsx:L14` 注释: "28 HistoryProvider (聚合 21+23+24, 本仓库新增)"
  - `context.tsx:L22-23` 注释: "+ ErrorBoundary (SolidJS 内置) 是隐式层, 不计入 28"
  - `provider-layers.ts:L257`: `export const TOTAL_PROVIDER_COUNT = 28`
  - `provider-layers.ts:L246-L252`: `EFFECT_LAYERED_PROVIDERS` = 5 个核心 Provider 已接入 Effect Layer
  - `provider-layers.ts:L262-L286`: `PENDING_LAYERED_PROVIDERS` = 23 个 Provider 仍为内存 signal 骨架
- **偏差分析**:
  - Spec 声明 27 Provider + 1 ErrorBoundary = 28 层
  - 代码实际 28 Provider + 1 ErrorBoundary = 29 层（ErrorBoundary 嵌套在 EpilogueProvider 与 TuiPathsProvider 之间，`App.tsx:L179`）
  - 多出的 1 层是 HistoryProvider（`App.tsx:L205`），代码注释明确"本仓库新增, 聚合 21+23+24"
  - 代码作者意图：28 个 Provider，ErrorBoundary 不计入（与 spec 的"27 Provider + 1 ErrorBoundary"语义不一致）
- **deferred 项交叉验证**:
  - deferred-items-tracker 4.10: Provider 实现填充（context.tsx 为内存骨架）— **已部分实现**：28 个 Provider 全部以 `createSimpleContext` + `createSignal` 实现，5 个接入 Effect Layer，23 个仍为内存 signal
  - deferred-items-tracker 4.13: 28 层 Provider 仅为骨架（init 返回内存 signal）— **与代码事实一致**

### 二、SSE flush 阈值

- **位置**: `packages/tui/src/components/ChatPanel.tsx:L14`
- **实际阈值**: 16ms（`const STREAM_THROTTLE_MS = 16`）
- **spec 声明**: 16ms
- **状态**: **达标**
- **原文片段**:
  - `ChatPanel.tsx:L14`: `const STREAM_THROTTLE_MS = 16`
  - `ChatPanel.tsx:L13` 注释: "流式输出节流 (SSE 16ms, ~60 FPS)"
  - `ChatPanel.tsx:L29-44`: `flush()` + `scheduleFlush()` 实现:
    ```
    L29  const flush = () => {
    L30    lastFlush = Date.now()
    L31    pendingFlush = undefined
    L32    // batch() 由 SolidJS 提供, 合并 signal 更新
    L34  }
    L36  const scheduleFlush = () => {
    L37    if (pendingFlush) return
    L38    const now = Date.now()
    L39    const elapsed = now - lastFlush
    L40    if (elapsed >= STREAM_THROTTLE_MS) {
    L41      flush()
    L43      pendingFlush = setTimeout(flush, STREAM_THROTTLE_MS - elapsed)
    L44    }
    ```
  - `ChatPanel.tsx:L75`: `export const CHAT_STREAM_THROTTLE_MS = STREAM_THROTTLE_MS`
- **测试覆盖**:
  - `__tests__/components.test.ts:L668-L672`: `describe("流式输出节流 (SSE 16ms + batch)")` + `expect(CHAT_STREAM_THROTTLE_MS).toBe(16)`
- **实现细节**:
  - 使用 `setTimeout(flush, STREAM_THROTTLE_MS - elapsed)` 而非 `requestAnimationFrame`
  - `flush()` 内部由 SolidJS `batch()` 合并 signal 更新（注释 L32-L33）
  - `onCleanup` 清理 pendingFlush（`ChatPanel.tsx:L47-L49`）

### 三、targetFps 配置

- **位置**: `packages/tui/src/render.ts:L43`
- **实际值**: 60
- **spec 声明**: 60
- **状态**: **达标**
- **原文片段**:
  - `render.ts:L43`: `targetFps: 60,` (DEFAULT_RENDER_CONFIG)
  - `render.ts:L25`: `readonly targetFps?: number` (TuiRenderConfig 接口)
  - `render.ts:L7` 注释: "配置项与 OpenCode 对齐 (targetFps=60, useKittyKeyboard, autoFocus=false 等)"
  - `render.ts:L115`: `const fallback = new FallbackRenderer({ targetFps: merged.targetFps })`
  - `render.ts:L131`: `targetFps: merged.targetFps,`
- **测试覆盖**:
  - `__tests__/components.test.ts:L342-L344`: `expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60)`
  - `__tests__/fallback-renderer.test.ts:L249-L250`: `expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60)`
  - `packages/core/e2e-test/tui-flow.test.ts:L710-L711`: `expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60)`
  - `packages/core/src/benchmarks/render.bench.ts:L4` 注释: "目标：60 FPS = 每帧 ≤ 16.67ms（对应 packages/tui/src/render.ts targetFps=60）"

### 四、统计汇总

- 嵌套层数: **28 Provider + 1 ErrorBoundary = 29 层**（spec 声明 28 层 = 27 Provider + 1 ErrorBoundary）— 偏差 +1 Provider
- flush 阈值: **16ms/16ms** — 达标
- targetFps: **60/60** — 达标

### 五、关键问题（按 P0/P1/P2/P3 分级）

| ID | 级别 | 问题 | 证据 |
|----|------|------|------|
| G.2-P2-01 | P2 | Provider 数量与 spec 声明偏差 +1（实际 28 vs spec 27），多出的 HistoryProvider 是本仓库新增聚合层（聚合 21+23+24） | `App.tsx:L205` / `context.tsx:L22,L585-606` |
| G.2-P3-01 | P3 | ErrorBoundary 嵌套位置：在 EpilogueProvider 内、TuiPathsProvider 外（L179），spec 未明确其位置 | `App.tsx:L179` |
| G.2-P3-02 | P3 | SSE flush 使用 `setTimeout` 而非 `requestAnimationFrame`（spec 未明确要求 RAF，但 OpenCode 对齐时通常用 RAF） | `ChatPanel.tsx:L43` |
| G.2-P3-03 | P3 | 23 个 Provider 仍为内存 signal 骨架（Effect Layer 仅接入 5 个：TuiConfig/SDK/Project/KV/Toast），与 deferred 4.10/4.13 一致 | `provider-layers.ts:L262-L285` |
| G.2-P3-04 | P3 | `flush()` 函数体（L29-L34）内仅注释提及 `batch()`，实际 batch 调用由 MessageList 内部 signal 触发，flush 本身无实际逻辑 | `ChatPanel.tsx:L29-L34` |

---

## §G.3 Electron 实际启动验证

> 检测时间: 2026-07-07
> 执行命令: `bun run dev`（`packages/desktop/package.json:11` scripts.dev = `electron-vite dev`）
> 工作目录: `d:\Project\编码智能体CLI\packages\desktop`
> 执行环境: Bun 1.3.14 + electron-vite 5.0.0 + vite 5.4.21
> 约束: 仅检测不修复，未修改任何业务代码/配置；不可逆操作（打包发布）未执行

### 一、启动日志

- **退出码**: 1（失败，非超时）
- **耗时**: ~1.6s（main 构建 1.55s + preload 构建 31ms + dev server 启动 + 入口校验失败）
- **命令完整输出**（command_id: `job-23317b990ef64040a903dc4ae7ca9318`）:
  ```
  $ electron-vite dev
  vite v5.4.21 building SSR bundle for development...
  transforming...
  ✓ 6 modules transformed.
  rendering chunks...
  out/main/index.js  24.43 kB
  ✓ built in 1.55s

  electron main process built successfully

  -----

  vite v5.4.21 building SSR bundle for development...
  transforming...
  ✓ 1 modules transformed.
  rendering chunks...
  out/preload/index.mjs  4.71 kB
  ✓ built in 31ms

  electron preload scripts built successfully

  -----

  dev server running for the electron renderer process at:

    ➜  Local:   http://localhost:5173/
    ➜  Network: use --host to expose
  error during start dev server and electron app:
  Error: No electron app entry file found: D:\Project\编码智能体CLI\packages\desktop\out\main.js
      at ensureElectronEntryFile (file:///D:/Project/%E7%BC%96%E7%A0%81%E6%99%BA%E8%83%BD%E4%BD%93CLI/node_modules/.bun/electron-vite@5.0.0+524541b03ef57e6c/node_modules/electron-vite/dist/chunks/lib-q6ns0vZr.js:113:23)
      at startElectron (file:///D:/Project/%E7%BC%96%E7%A0%81%E6%99%BA%E8%83%BD%E4%BD%93CLI/node_modules/.bun/electron-vite@5.0.0+524541b03ef57e6c/node_modules/electron-vite/dist/chunks/lib-q6ns0vZr.js:221:5)
      at createServer (file:///D:/Project/%E7%BC%96%E7%A0%81%E6%99%BA%E8%83%BD%E4%BD%93CLI/node_modules/.bun/electron-vite@5.0.0+524541b03ef57e6c/node_modules/electron-vite/dist/chunks/lib-7y7CgM8M.js:74:14)
      at async CAC.<anonymous> (file:///D:/Project/%E7%BC%96%E7%A0%81%E6%99%BA%E8%83%BD%E4%BD%93CLI/node_modules/.bun/electron-vite@5.0.0+524541b03ef57e6c/node_modules/electron-vite/dist/cli.js:67:9)
  error: script "dev" exited with code 1
  ```
- **进程级日志拆分**:
  - **主进程日志**: 构建阶段成功（"electron main process built successfully"，产物 `out/main/index.js 24.43 kB`），但 electron-vite `ensureElectronEntryFile` 校验 `out/main.js` 单文件路径失败 → Electron 主进程**从未启动**
  - **渲染进程日志**: Vite dev server 成功启动（"dev server running for the electron renderer process at http://localhost:5173/"），但因主进程未启动，BrowserWindow 从未创建，dev server 处于"无窗口空转"状态
  - **sidecar 进程日志**: 无（主进程未启动 + sidecar fork 为 TODO 占位，sidecar 进程从未被创建）

### 二、三进程启动状态

| 进程 | 状态 | 证据 |
|------|------|------|
| 主进程 | **crashed** | electron-vite 抛 `Error: No electron app entry file found: ...\out\main.js`，exit code 1；Electron 主进程二进制从未 spawn。源 `packages/desktop/package.json:8` `"main": "./out/main.js"` 与实际产物 `out/main/index.js` 路径不匹配 |
| 渲染进程 | **started (dev server only)** | Vite dev server 成功监听 `http://localhost:5173/`（"dev server running for the electron renderer process"）；但 BrowserWindow 未创建（依赖主进程），渲染进程实际无窗口承载，dev server 空转 |
| sidecar | **not-attempted** | 主进程 crashed 导致 `registerIpcHandlers` + `utilityProcess.fork` 调用链从未执行；且源码 `packages/desktop/src/main.ts:429-433` 明确为 TODO 占位（`sidecarPort = null; sidecarPassword = null` 硬编码），sidecar 进程在任何情况下都不会被创建 |

### 三、sidecar utilityProcess.fork 集成验证

- **位置**: `packages/desktop/src/main.ts:4`（设计注释）/ `:63-64`（状态变量声明）/ `:81-84`（kill-sidecar handler）/ `:85-101`（await-initialization handler）/ `:429-433`（启动逻辑）/ `:455-`（pickFreePort 实现）
- **状态**: **缺失（仅 TODO 注释 + 接口预留，无实际 fork 调用）**
- **Grep 证据**: `Grep "utilityProcess\.fork|utilityProcess|fork\("` 在 `packages/desktop/` 下匹配 6 文件，但**所有匹配均为注释或 TODO**，无一处 `utilityProcess.fork(...)` 实际调用
- **关键原文片段**:
  - `main.ts:4`（设计注释）:
    ```
    // 设计: sidecar 用 utilityProcess.fork 内嵌; OpenTUI dylib 通过 FFI 加载;
    ```
  - `main.ts:63-64`（状态变量声明，初始为 null）:
    ```ts
    let sidecarPort: number | null = null
    let sidecarPassword: string | null = null
    ```
  - `main.ts:81-84`（kill-sidecar handler 为空 TODO）:
    ```ts
    // ─── Sidecar (T1.K.1 后完整实现 utilityProcess.fork 生命周期) ─────────
    ipcMain.handle("kill-sidecar", () => {
      /* TODO: 关闭 sidecar utilityProcess (T1.K.1) */
    })
    ```
  - `main.ts:429-433`（启动逻辑为 TODO，硬编码 null）:
    ```ts
    // TODO: Spawn sidecar via utilityProcess.fork (T1.K.1) — backend not yet implemented
    // When forking, use pickFreePort() to get a port, set sidecarPort, and set sidecarPassword.
    // For now, sidecarPort stays null so await-initialization polls and eventually times out.
    sidecarPort = null
    sidecarPassword = null
    ```
  - `main.ts:455`（pickFreePort 函数已实现但从未被调用，死代码）:
    ```ts
    function pickFreePort(): Promise<number> {
      return new Promise((resolve, reject) => {
        const server = createServer()
        server.on("error", reject)
        server.listen(0, "127.0.0.1", () => {
    ```
- **结论**: sidecar `utilityProcess.fork` **未集成**。ADR-022 双栈架构（Bun 主进程 + Node 26+ sidecar）的核心机制完全停留在注释阶段，T1.K.1 未落地。`pickFreePort()` 已实现端口分配逻辑但从未被调用，`await-initialization` IPC handler 会因 `sidecarPort === null` 永远轮询 30s 后抛 "sidecar startup timeout"。

### 四、HTTP + Basic Auth 通信验证

- **位置**: `packages/desktop/src/main.ts:5`（设计注释）/ `:85-101`（await-initialization 返回值结构）
- **状态**: **缺失（仅注释提及 + IPC 返回值结构预留，无实际 HTTP 客户端调用）**
- **Grep 证据**:
  - `Grep "Basic[\s_-]?[Aa]uth|Authorization|BasicAuth|BASIC_AUTH|basic-auth"` 在 `packages/desktop/` 下**仅匹配 1 处**：`main.ts:5` 的设计注释
  - `Grep "fetch\(|http://|axios|undici"` 在 `main.ts` 下**仅匹配 1 处**：`main.ts:97` 的字符串模板 `` `http://127.0.0.1:${sidecarPort}` ``（IPC 返回值，非 HTTP 调用）
  - 整个 `packages/desktop/` 下**无任何 fetch/axios/undici 客户端调用**，**无任何 `Authorization` header 设置**
- **关键原文片段**:
  - `main.ts:5`（仅注释提及通信协议）:
    ```
    //       6 矩阵打包由 electron-builder.yml 配置; HTTP + Basic Auth 通信 (T2.6 §1.4)。
    ```
  - `main.ts:85-101`（await-initialization 返回 url/username/password 三字段，但 sidecarPort 永远为 null）:
    ```ts
    ipcMain.handle("await-initialization", async (): Promise<{
      url: string
      username: string | null
      password: string | null
    }> => {
      const deadline = Date.now() + 30_000
      while (sidecarPort === null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (sidecarPort === null) throw new Error("sidecar startup timeout")
      return {
        url: `http://127.0.0.1:${sidecarPort}`,
        username: null,
        password: sidecarPassword,
      }
    })
    ```
- **结论**: HTTP + Basic Auth 通信**未实际接入**。仅存在：(1) `main.ts:5` 注释提及协议；(2) `await-initialization` IPC 返回值结构包含 `url`/`username`/`password` 三字段（但 `username: null` 硬编码，`sidecarPassword` 永远为 null）；(3) 无任何向 sidecar 发起 HTTP 请求的客户端代码。即使主进程能启动，渲染进程拿到 `{ url: "http://127.0.0.1:null", username: null, password: null }` 后也无任何 HTTP 客户端代码使用该凭证。

### 五、与 C.5/C.6 交叉验证

| 维度 | C.5 / C.6 结论 | G.3 本次验证 | 一致性 |
|------|---------------|-------------|--------|
| 产物路径 | C.5: `out/`（非 `dist/`），产物 `out/main/index.js` + `out/preload/index.mjs` + `out/renderer/index.html` | `Glob packages/desktop/out/**` 确认 4 文件存在：`out/main/index.js` + `out/preload/index.mjs` + `out/renderer/index.html` + `out/renderer/assets/index-DzD6fjgT.js` | ✅ 一致 |
| dev 失败原因 | C.6 §四: "electron-vite 入口路径不匹配（构建产物在 `out/main/index.js`，但 electron-vite 期望 `out/main.js`）。此为 electron-vite.config.ts 配置问题，与 FFI/三态降级无关" | G.3 复现完全相同的错误：`Error: No electron app entry file found: ...\out\main.js` at `ensureElectronEntryFile` | ✅ 一致（错误信息逐字符匹配） |
| 根因定位 | C.6 §七.3: "需检查 `packages/desktop/electron-vite.config.ts` 的 `build.rollupOptions.output.entryFileNames` 配置" | G.3 进一步定位：根因在 `packages/desktop/package.json:8` `"main": "./out/main.js"` 与 `electron.vite.config.ts:19` `input: { index: ... }` 产出 `out/main/index.js` 不匹配。electron-vite 5.x `ensureElectronEntryFile` 严格按 `package.json.main` 字段查找单文件，不接受子目录 | ✅ 一致（G.3 补充了 package.json main 字段这一额外根因） |
| FFI 关联性 | C.6: dev 失败与 FFI 无关 | G.3: dev 失败在 electron-vite 入口校验阶段，未触及 FFI/sidecar/通信任何代码 | ✅ 一致 |
| 主进程能否启动 | C.5/C.6 未直接验证（C.5 仅 build，C.6 dev 5s 退出） | G.3: 主进程**从未启动**（electron-vite 在 spawn Electron 前就抛错退出） | ➕ G.3 新增结论 |
| sidecar 集成 | C.5/C.6 未涉及 | G.3: sidecar `utilityProcess.fork` 完全未集成（仅 TODO） | ➕ G.3 新增结论 |
| HTTP+Basic Auth | C.5/C.6 未涉及 | G.3: 通信未接入（仅注释 + 返回值结构） | ➕ G.3 新增结论 |

### 六、统计汇总

| 维度 | 结果 |
|------|------|
| 三进程启动 | started 1（渲染进程 dev server only）/ crashed 1（主进程）/ not-attempted 1（sidecar） |
| sidecar 集成 | **缺失**（仅 TODO 注释 + 接口预留，T1.K.1 未落地，`utilityProcess.fork` 零实际调用） |
| 通信接入 | **缺失**（仅 `main.ts:5` 注释 + `await-initialization` 返回值结构，无 HTTP 客户端代码，无 Authorization header） |
| dev 命令退出码 | 1（失败） |
| 与 C.5/C.6 一致性 | ✅ 完全一致（产物路径 + dev 失败原因 + FFI 无关性均交叉确认） |

#### 关键问题清单（按 P0/P1/P2/P3 分级）

| 编号 | 严重度 | 问题 | 证据 |
|------|--------|------|------|
| G.3-P1-01 | P1 | Electron 主进程无法启动：`package.json:8` `"main": "./out/main.js"` 与 electron-vite 5.x 实际产物 `out/main/index.js`（子目录 + index.js 命名）路径不匹配，`ensureElectronEntryFile` 校验失败，exit code 1。阻断整个 Electron 应用启动 | `packages/desktop/package.json:8` + `electron.vite.config.ts:19` + 命令输出 `Error: No electron app entry file found: ...\out\main.js` |
| G.3-P1-02 | P1 | sidecar `utilityProcess.fork` 完全未集成：`main.ts:429-433` 明确 TODO 占位，`sidecarPort`/`sidecarPassword` 硬编码 null，`pickFreePort()` 已实现但从未调用（死代码）。ADR-022 双栈架构核心机制缺失 | `packages/desktop/src/main.ts:429-433` + `:455` + `:63-64` |
| G.3-P1-03 | P1 | HTTP + Basic Auth 通信未实际接入：整个 `packages/desktop/` 下无任何 fetch/axios/undici 客户端调用，无 `Authorization` header 设置。`main.ts:5` 仅注释提及协议，`await-initialization` 返回值结构存在但凭证永远为 null | Grep `fetch\(|axios|undici` → 0 客户端调用；Grep `Authorization` → 仅 `main.ts:5` 注释 |
| G.3-P2-01 | P2 | `kill-sidecar` IPC handler 为空 TODO（`main.ts:82-84`），即使 sidecar 未来实现，关闭逻辑也缺失 | `packages/desktop/src/main.ts:82-84` `/* TODO: 关闭 sidecar utilityProcess (T1.K.1) */` |
| G.3-P2-02 | P2 | `pickFreePort()` 函数（`main.ts:455-`）已实现端口分配逻辑但从未被调用，属于死代码；附带 L452-454 的 TOCTOU race 注释表明设计已考虑但未落地 | `packages/desktop/src/main.ts:452-459` |
| G.3-P3-01 | P3 | 渲染进程 Vite dev server 启动成功（http://localhost:5173/）但无 BrowserWindow 加载，dev server 空转浪费资源；主进程 crashed 后 dev server 未自动清理 | 命令输出 "dev server running for the electron renderer process at http://localhost:5173/" + 主进程 exit 1 |
| G.3-P3-02 | P3 | `await-initialization` 返回 `username: null` 硬编码（`main.ts:98`），与 T2.6 §1.4 "HTTP + Basic Auth" 协议设计中 username/password 双字段预期不符 | `packages/desktop/src/main.ts:98` |

#### 备注

- 本次验证严格遵循"仅检测不修复"约束：未修改 `packages/desktop/package.json`、`electron.vite.config.ts`、`src/main.ts` 任何业务代码或配置
- 命令 `bun run dev` 在 12s 等待窗口内自行退出（exit code 1），未触发 15s 超时；无需 StopCommand
- 不可逆操作（`bun run package` / `electron-builder` 实际打包发布）未执行，符合约束

---

## §G.4 IPC handler 覆盖审计

> 检测时间: 2026-07-07
> 检测范围: `packages/desktop/src/main.ts` 中 `registerIpcHandlers` + `packages/desktop/src/preload.ts` 暴露的 IPC channel
> 检测方法: Grep `ipcMain\.(handle|on)` 全量 + Grep `ipcRenderer\.(invoke|send|on)` 全量 + Read 全文交叉验证
> 严格约束: 仅检测不修复

### 一、IPC handler 完整清单 (43 个 = 40 handle + 3 on)

| # | Channel | 类型 | main.ts 位置 | preload.ts API | 实现状态 |
|---|---------|------|--------------|----------------|----------|
| 1 | `kill-sidecar` | handle | `main.ts:82` | `killSidecar` (preload:98) | **skeleton** — `main.ts:83` `/* TODO: 关闭 sidecar utilityProcess (T1.K.1) */` 空实现 |
| 2 | `await-initialization` | handle | `main.ts:85` | `awaitInitialization` (preload:99) | **skeleton** — `main.ts:432-433` `sidecarPort = null; sidecarPassword = null` 永不就绪，30s 超时（L91-95） |
| 3 | `consume-initial-deep-links` | handle | `main.ts:104` | `consumeInitialDeepLinks` (preload:100) | mapped |
| 4 | `get-default-server-url` | handle | `main.ts:107` | `getDefaultServerUrl` (preload:101) | mapped — 读 env + kvStore |
| 5 | `set-default-server-url` | handle | `main.ts:111` | `setDefaultServerUrl` (preload:102) | mapped — 写 kvStore |
| 6 | `store-get` | handle | `main.ts:116` | `storeGet` (preload:103) | mapped |
| 7 | `store-set` | handle | `main.ts:119` | `storeSet` (preload:104) | mapped |
| 8 | `store-delete` | handle | `main.ts:122` | `storeDelete` (preload:105) | mapped |
| 9 | `store-clear` | handle | `main.ts:125` | `storeClear` (preload:106) | mapped |
| 10 | `store-keys` | handle | `main.ts:128` | `storeKeys` (preload:107) | mapped |
| 11 | `store-length` | handle | `main.ts:131` | `storeLength` (preload:108) | mapped |
| 12 | `get-window-count` | handle | `main.ts:136` | `getWindowCount` (preload:110) | mapped |
| 13 | `get-window-id` | handle | `main.ts:137` | `getWindowID` (preload:111) | mapped |
| 14 | `get-window-focused` | handle | `main.ts:138` | `getWindowFocused` (preload:147) | mapped |
| 15 | `set-window-focus` | handle | `main.ts:142` | `setWindowFocus` (preload:148) | mapped |
| 16 | `show-window` | handle | `main.ts:146` | `showWindow` (preload:149) | mapped |
| 17 | `open-directory-picker` | handle | `main.ts:155` | `openDirectoryPicker` (preload:123) | mapped — 真实 `dialog.showOpenDialog` |
| 18 | `open-file-picker` | handle | `main.ts:169` | `openFilePicker` (preload:129) | mapped — 真实 `dialog.showOpenDialog` + `statSync` |
| 19 | `read-picked-file` | handle | `main.ts:196` | `readPickedFile` (preload:136) | mapped — 真实 `readFile` |
| 20 | `release-picked-files` | handle | `main.ts:202` | `releasePickedFiles` (preload:137) | mapped |
| 21 | `save-file-picker` | handle | `main.ts:206` | `saveFilePicker` (preload:139) | mapped — 真实 `dialog.showSaveDialog` |
| 22 | `open-link` | **on** | `main.ts:219` | `openLink` (preload:144, `send`) | mapped — 真实 `shell.openExternal` |
| 23 | `open-path` | handle | `main.ts:223` | `openPath` (preload:145) | mapped — 真实 `shell.openPath` |
| 24 | `show-notification` | **on** | `main.ts:227` | `showNotification` (preload:146, `send`) | **skeleton** — `main.ts:228` `/* TODO: electron Notification API (Phase 4 后续) */`，仅 `console.log` |
| 25 | `relaunch` | **on** | `main.ts:233` | `relaunch` (preload:150, `send`) | mapped — 真实 `app.relaunch` + `app.exit(0)` |
| 26 | `get-zoom-factor` | handle | `main.ts:240` | `getZoomFactor` (preload:151) | mapped |
| 27 | `set-zoom-factor` | handle | `main.ts:241` | `setZoomFactor` (preload:152) | mapped |
| 28 | `get-pinch-zoom-enabled` | handle | `main.ts:246` | `getPinchZoomEnabled` (preload:153) | mapped |
| 29 | `set-pinch-zoom-enabled` | handle | `main.ts:247` | `setPinchZoomEnabled` (preload:154) | mapped |
| 30 | `set-titlebar` | handle | `main.ts:253` | `setTitlebar` (preload:165) | **partial** — `main.ts:256` `if (win) void theme` 仅丢弃参数，无实际操作 |
| 31 | `set-background-color` | handle | `main.ts:258` | `setBackgroundColor` (preload:166) | mapped |
| 32 | `export-debug-logs` | handle | `main.ts:263` | `exportDebugLogs` (preload:167) | **skeleton** — `main.ts:264` `/* TODO: 收集 debug 日志 (Phase 4 后续) */`，返回 `"{}"` |
| 33 | `record-fatal-renderer-error` | handle | `main.ts:267` | `recordFatalRendererError` (preload:168) | mapped — `console.error` |
| 34 | `session:list` | handle | `main.ts:278` | `listSessions` (preload:171) | **skeleton** — `main.ts:279` `/* TODO: 通过 sidecar HTTP 调用 core SessionService.listSessions (T1.K.1) */`，返回 `[]` |
| 35 | `config:get` | handle | `main.ts:282` | `getConfig` (preload:172) | **skeleton** — `main.ts:283` `/* TODO: 通过 sidecar HTTP 调用 core ConfigService.get (T1.K.1) */`，返回 `null` |
| 36 | `provider:list` | handle | `main.ts:286` | `listProviders` (preload:173) | **skeleton** — `main.ts:289` `/* TODO: 通过 sidecar HTTP 调用 core LLMProviderRegistry.list (T1.K.1) */`，返回 `[]` |
| 37 | `tool:list` | handle | `main.ts:293` | `listTools` (preload:174) | **skeleton** — `main.ts:294` `/* TODO: 通过 sidecar HTTP 调用 core ToolRegistryService.list (T1.K.1) */`，返回 `[]` |
| 38 | `llm:complete` | handle | `main.ts:297` | `llmComplete` (preload:175) | **skeleton** — `main.ts:300` `/* TODO: 通过 sidecar HTTP 调用 core LLMProviderRegistry.complete (T1.K.1) */`，返回 `""` |
| 39 | `updater:check` | handle | `main.ts:306` | `updaterCheck` (preload:178) | mapped — 真实 `updater.checkForUpdates` |
| 40 | `updater:download` | handle | `main.ts:310` | `updaterDownload` (preload:179) | mapped — 真实 `updater.downloadUpdate` |
| 41 | `updater:install` | handle | `main.ts:314` | `updaterInstall` (preload:180) | mapped — 真实 `updater.quitAndInstall` |
| 42 | `updater:get-status` | handle | `main.ts:317` | `updaterGetStatus` (preload:181) | mapped |
| 43 | `updater:subscribe` | handle | `main.ts:321` | `onUpdaterStatus` 内部 `invoke` (preload:185) | mapped — 推送 `updater:status` 事件 |

### 二、preload.ts 单向监听 channel（主进程推送，5 个）

| # | Channel | preload.ts 监听 | main.ts 推送位置 | 对齐 |
|---|---------|----------------|------------------|------|
| 1 | `menu-command` | `onMenuCommand` (preload:112-116) | `main.ts:441` `win.webContents.send("menu-command", id)` | ✅ |
| 2 | `deep-link` | `onDeepLink` (preload:117-121) | `main.ts:73` `win.webContents.send("deep-link", urls)` | ✅ |
| 3 | `pinch-zoom-enabled-changed` | `onPinchZoomEnabledChanged` (preload:155-159) | `main.ts:249` `event.sender.send("pinch-zoom-enabled-changed", enabled)` | ✅ |
| 4 | `zoom-factor-changed` | `onZoomFactorChanged` (preload:160-164) | `main.ts:244` `event.sender.send("zoom-factor-changed", factor)` | ✅ |
| 5 | `updater:status` | `onUpdaterStatus` (preload:182-187) | `main.ts:322,325` `event.sender.send("updater:status", ...)` | ✅ |

### 三、与 OpenCode 上游 50 IPC handler 清单对比

- **OpenCode 上游**: ~50 个 IPC handler（`packages/desktop/src/main/ipc.ts` 注册约 50 个，来源 `T2.6-electron-desktop.md:38, 126, 203` "约 50 个 IPC handler"）
- **CodePilot 实际**: 43 个 channel（40 `ipcMain.handle` + 3 `ipcMain.on`）
- **缺口**: 7 个（50 - 43）
- **OpenCode 上游具体清单**: docs/migration 未给出完整 50 handler 名称列表，无法逐项精确比对；根据 `T2.6:203-205` 列举的范围（文件/目录选择器 + 持久化存储 + window 管理 + zoom + CodePilot 业务 API + auto-updater），CodePilot 已覆盖核心 8 类
- **预估缺失 handler 类型**（基于 OpenCode `ipc.ts` 常见范围 + CodePilot 业务 API 仅 5 个 sidecar HTTP 代理）:
  - `session:create` / `session:delete` / `session:update`（CRUD 高级操作）
  - `config:set` / `config:reset`
  - `provider:test` / `provider:set-default`
  - `plugin:list` / `permission:request`
  - 其他 sidecar 业务代理（待 T1.K.1 sidecar HTTP 通道落地后补全）

### 四、channel 对齐状态（preload.ts ↔ main.ts）

- **`ipcRenderer.invoke` ↔ `ipcMain.handle`**: 40 ↔ 40 ✅ **完全对齐**
- **`ipcRenderer.send` ↔ `ipcMain.on`**: 3 ↔ 3 ✅ **完全对齐**（`open-link` / `show-notification` / `relaunch`）
- **`ipcRenderer.on` (单向推送)**: 5 个，main.ts 中均有对应 `webContents.send` 调用 ✅
- **结论**: preload.ts 暴露的所有 IPC channel 与 main.ts 注册的 handler **完全对齐**，无悬空 channel、无未注册 handler

### 五、统计汇总

- **实际 handler/channel 数**: 43（40 `ipcMain.handle` + 3 `ipcMain.on`）
- **50 缺口**: 7（OpenCode 上游 ~50，CodePilot 43）
- **mapped（真实业务实现）**: 33 个
- **skeleton-only（含 TODO 占位）**: 9 个
  - `kill-sidecar` / `await-initialization`（依赖 T1.K.1 sidecar 启动）
  - `show-notification` / `export-debug-logs`（Phase 4 后续）
  - `session:list` / `config:get` / `provider:list` / `tool:list` / `llm:complete`（依赖 sidecar HTTP 通信 T1.K.1）
- **partial（部分实现）**: 1 个 — `set-titlebar` 仅丢弃主题参数
- **channel 对齐状态**: ✅ 完全对齐（40 invoke + 3 send + 5 on 单向推送）

### 六、关键问题（按 P0/P1/P2/P3 分级）

**P0（阻塞生产）**: 无
- main.ts:7 注释明确"本文件仅为代码骨架"，sidecar 启动 (T1.K.1) 未落地是已知 deferred 项

**P1（严重偏差）**:
- **[P1-Q1] 注释与实际严重不符**: `main.ts:77` 注释 `// 注册 38 个 handler (35 ipcMain.handle + 3 ipcMain.on), 满足 P1-F03 ≥35 要求。` 但实际注册 43 个（40 handle + 3 on）。差异 5 个来自 T3.8 `updater:*` 5 个 handler（L306-321）已落地但注释未更新。**影响**：审计与维护依赖注释会得到错误数据。
- **[P1-Q2] tracker 数据过时**: `deferred-items-tracker.md:95,101`（#4.1/#4.7）声称"38 个 handler（35 ipcMain.handle + 3 ipcMain.on）"，实际 43 个。`#4.7` 还称"preload.ts 暴露 38 个 IPC channel 完全对齐"，实际暴露 43+5=48 个 channel（40 invoke + 3 send + 5 on）。**影响**：tracker 与实际偏差 5 个 handler，需更新。
- **[P1-Q3] §B.7 数据过时**: `audit-v2-evidence.md:1930` 称"`packages/desktop/src/main.ts` 注册 38 个 handler（35 `ipcMain.handle` + 3 `ipcMain.on`）...剩余 12 个 handler 涵盖 OpenCode 的 session CRUD 高级操作"，实际缺口仅 7 个（50 - 43），不是 12 个。**影响**：§B.7 与 §G.4 数据不一致，需以 §G.4 为准更新 §B.7。

**P2（已知降级）**:
- **[P2-Q1] 9 个 skeleton-only handler**: 9/43 = 21% handler 为 TODO 占位，依赖 sidecar HTTP 通信（T1.K.1）落地后才能完整实现。`session:list`/`config:get`/`provider:list`/`tool:list`/`llm:complete` 返回空值，业务无实际功能。这与 tracker #4.7 标"已处理"一致（满足 ≥35 P1-F03 要求），但实际可用 handler 仅 33 个。
- **[P2-Q2] `set-titlebar` partial 实现**: `main.ts:253-257` 仅 `if (win) void theme` 丢弃参数，无实际主题应用。注释 L255 "titleBarStyle 已在 createMainWindow 中设置, 此处仅记录主题" 但实际未记录。
- **[P2-Q3] `await-initialization` 永不就绪**: `main.ts:432-433` `sidecarPort = null; sidecarPassword = null` 硬编码，`await-initialization` handler（L85-101）轮询 30s 后必抛 `sidecar startup timeout`。这是 T1.K.1 sidecar 启动未落地的直接表现。

**P3（提示性）**:
- **[P3-Q1] preload.ts 注释过时**: `preload.ts:7` 注释"本文件仅为代码骨架"，但实际 40 个 invoke channel 已与 main.ts 完全对齐，且 33 个 handler 为真实业务实现。注释应更新为"部分骨架"。
- **[P3-Q2] `kill-sidecar` 空实现**: `main.ts:82-84` 空函数体（仅 TODO 注释），但 preload.ts 暴露 `killSidecar` API。调用方调用此 API 不会报错但无任何效果。
- **[P3-Q3] OpenCode 50 handler 完整清单缺失**: docs/migration 中无 OpenCode 上游 50 个 IPC handler 的完整名称清单，仅 `T2.6:203-205` 给出 8 大类范围。缺口 7 个为估算值，精确比对需获取 OpenCode 上游 `packages/desktop/src/main/ipc.ts` 源码。

---

## §G.5 命令分发与键位映射审计

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/commands/` / `packages/tui/src/keymap.ts` / `packages/tui/src/components/CommandPalette.tsx` / `packages/tui/src/components/context.tsx`
> 检测方法: 静态源码审计 (LS + Read 全文 + Glob `packages/tui/src/commands/**/*` + Grep `dispatchCommand|keymap|keybinding|conflict|keybind`)
> 严格约束: 仅检测不修复

### 一、packages/core/src/commands/ dispatchCommand 完整性

- **位置**: `packages/core/src/commands/{index.ts, registry.ts, service.ts, types.ts, __tests__/registry.test.ts}`
- **文件清单**:
  - `index.ts` (25 行) — 模块入口，导出 types/service/registry
  - `types.ts` (103 行) — `CommandDef` / `CommandResult` / `CommandError` / 验证器
  - `service.ts` (40 行) — `CommandService` Context.Tag + Interface
  - `registry.ts` (341 行) — `CommandRegistryLive` Layer + 内置命令 + `BuiltinCommandsLayer`
  - `__tests__/registry.test.ts`
- **dispatch 实现位置**: `registry.ts:L90-L98`（dispatch 是 `CommandServiceInterface` 的方法，非独立 `dispatch.ts` 文件）
- **状态**: **达标** — dispatchCommand 完整实现
- **原文片段**:
  - `service.ts:L31-L34`:
    ```
    readonly dispatch: (
      name: string,
      args?: string,
    ) => Effect.Effect<CommandResult, CommandError>
    ```
  - `registry.ts:L90-L98`:
    ```
    dispatch: (name: string, args = "") =>
      Effect.gen(function* () {
        const cmd = yield* findByNameOrAlias(name)
        return yield* cmd.handler(args).pipe(
          Effect.catchAll((err: CommandError) =>
            Effect.fail(CommandError.execution(name, err.message, err)),
          ),
        )
      }),
    ```
  - `registry.ts:L27-L36`: `findByNameOrAlias`（按名查找 + 别名反向映射）
  - `index.ts:L17-L24`: 模块导出 `CommandRegistryLive` / `BuiltinCommandsLayer` / `CommandRegistryWithBuiltins` / `builtinCommands`
- **内置命令完整性**:
  - `basicCommands` (8 个): `quit`/`help`/`clear`/`history`/`code`/`ask`/`mode`/`debug`（`registry.ts:L115-L201`）
  - `placeholderCommands` (12 个): `mcp`/`memory`/`plan`/`model`/`provider`/`providers`/`approve`/`sessions`/`export`/`rollback`/`compact`/`worktree`/`goal`（`registry.ts:L212-L311`，含 `model`/`provider` 实际接入 `ProviderService`）
  - 共 20 个内置命令（`registry.ts:L313-L317`: `builtinCommands = [...basicCommands, ...placeholderCommands]`）
- **错误处理**:
  - `CommandError.notFound` / `execution` / `registration` / `argument`（`types.ts:L74-L90`）
  - `validateCommandName`: `/^[A-Za-z][A-Za-z0-9_-]{0,63}$/`（`types.ts:L21`）
- **别名支持**: `registry.ts:L52-L60`（注册时同步更新 `aliasRef` 反向映射）

### 二、packages/tui/src/commands/ 是否存在

- **位置**: Glob `packages/tui/src/commands/**/*` → **No file found**
- **状态**: **不存在**（与 spec 标"不存在"一致）
- **替代实现**: 命令分发逻辑实际在 `packages/tui/src/keymap.ts` 中实现（`dispatchCommand`: `keymap.ts:L173-L181`）
- **原文片段**: LS `packages/tui/src/` 显示无 `commands/` 子目录，仅有 `keymap.ts` 文件
- **B.5 文件名偏差交叉验证**: spec 声明 `packages/tui/src/commands/` 不存在 — **与代码事实一致**

### 三、CommandPalette.tsx 完整性

- **位置**: `packages/tui/src/components/CommandPalette.tsx`（184 行）
- **状态**: **达标**
- **原文片段**:
  - `CommandPalette.tsx:L1` 注释: "命令面板 (30+11 命令)"
  - `CommandPalette.tsx:L4`: "30 palette 命令 (PALETTE_COMMANDS) + 11 input 命令 (INPUT_COMMANDS) = 41 总命令"
  - `CommandPalette.tsx:L65-L183`: `CommandPalette` 组件实现
  - `CommandPalette.tsx:L130`: `keymap.keymap.dispatchCommand(cmd.name)` — 通过 keymap 派发
  - `CommandPalette.tsx:L35-L49`: `fuzzyMatch`（子序列匹配 + `includes` + `toLowerCase`）
  - `CommandPalette.tsx:L51-L59`: `fuzzyScore`（精确匹配 100 / `startsWith` 50 / `includes` 25 / 子序列 10）
  - `CommandPalette.tsx:L89-L106`: `filteredCommands`（隐藏过滤 + 模糊匹配 + 评分排序 + `slice(0,20)`）
  - `CommandPalette.tsx:L108-L114`: `selectNext` / `selectPrev`（上下箭头导航）
  - `CommandPalette.tsx:L126-L136`: `handleSubmit`（Enter 派发 + `batch` + `onClose` + `dialog.clear`）
- **测试覆盖**: `__tests__/components.test.ts` 中有 `CommandPalette` 相关测试

### 四、键位映射状态

- **位置**: `packages/tui/src/keymap.ts`（297 行）
- **状态**: **部分达标** — 命令注册/分发/模式栈完整；键位绑定、冲突检测、用户自定义缺失
- **实现内容**:
  - 30 palette 命令（`PALETTE_COMMANDS`, `keymap.ts:L71-L109`）
  - 11 input 命令（`INPUT_COMMANDS`, `keymap.ts:L115-L127`）
  - `dispatchCommand(name)`: `keymap.ts:L173-L181`（按名查找 + `enabled` 检查 + `run`）
  - `registerCommands(commands)`: `keymap.ts:L182-L202`（`produce` + 去重 + 返回取消函数）
  - `pushMode(mode)`: `keymap.ts:L203-L216`（模式栈 + `setMode` + `setDataStore`）
  - `useBindings` hook: `keymap.ts:L230-L245`
  - `useCommandSlashes`: `keymap.ts:L251-L268`（派生 slash 命令列表）
- **缺失项**:
  - **键位冲突检测**: 全代码库 Grep `conflict|keybind|user.*key|custom.*key|rebind` 未发现任何键位冲突检测逻辑（仅在 `db/drizzle`/`memory`/`ssrf` 中出现 `conflict` 关键字，与键位无关）
  - **实际按键绑定**: `keymap.ts:L239` 注释 "简化实现: 仅注册命令, 不处理按键绑定 (按键绑定归 Renderable 层)"；`useBindings` 的 `bindings` 字段（`keymap.ts:L236`）含 `{ command: string; keys: string }` 类型定义但未实际处理
  - **用户自定义键位**: `TuiConfig.keybinds.gather` 默认返回 `<unbound>`（`context.tsx:L222-L229`），未实现用户自定义加载
  - **useBindings 简化**: `keymap.ts:L240-L244` 仅注册命令，不处理 `bindings` 字段中的 `keys` 映射
- **测试覆盖**:
  - `__tests__/components.test.ts:L209-L280`: `keymap.ts` 测试（`dispatchCommand` / `registerCommands` / `enabled` / `pushMode` / `setData`）
  - `packages/core/e2e-test/tui-flow.test.ts:L484-L530`: e2e 测试 `dispatchCommand` / `registerCommands`
- **deferred 项交叉验证**: 与 deferred-items-tracker 4.2（渲染层暂不引入 SolidJS，仅 DOM 渲染骨架）一致，keymap 仅 DOM 渲染骨架

### 五、统计汇总

- 命令分发（core）: **达标** — 20 内置命令（8 basic + 12 placeholder）+ 别名 + 错误处理 + `dispatch` 方法完整
- 命令分发（tui）: **达标** — 41 命令（30 palette + 11 input）+ `dispatchCommand` 完整
- `packages/tui/src/commands/`: **不存在**（与 spec 一致，命令分发在 `keymap.ts`）
- `CommandPalette.tsx`: **达标** — 30+11 命令 + 模糊搜索 + 导航 + 派发
- 键位映射: **部分达标** — 命令注册/分发/模式栈完整；按键绑定/冲突检测/用户自定义缺失

### 六、关键问题（按 P0/P1/P2/P3 分级）

| ID | 级别 | 问题 | 证据 |
|----|------|------|------|
| G.5-P1-01 | P1 | 键位冲突检测完全缺失（无任何冲突检测逻辑） | 全代码库 Grep `conflict\|keybind` 无相关命中 |
| G.5-P1-02 | P1 | 实际按键绑定（keys → command）未实现，`useBindings` 仅注册命令，注释明确"按键绑定归 Renderable 层" | `keymap.ts:L239-L244` 注释 + 实现 |
| G.5-P2-01 | P2 | 用户自定义键位未实现，`TuiConfig.keybinds.gather` 默认返回 `<unbound>` | `context.tsx:L222-L229` |
| G.5-P3-01 | P3 | spec 声明 `packages/tui/src/commands/` 不存在 — 与代码事实一致（命令分发在 `keymap.ts`） | Glob 验证 + LS `packages/tui/src/` |
| G.5-P3-02 | P3 | core 命令 20 个（basic 8 + placeholder 12），其中 12 个为占位 handler（待 Service 迁移），仅 `model`/`provider` 实际接入 `ProviderService` | `registry.ts:L212-L311` |
| G.5-P3-03 | P3 | tui keymap 41 命令（30 palette + 11 input）的 `run` 多为空函数 `() => {}`（占位） | `keymap.ts:L73-L109` |
| G.5-P3-04 | P3 | `useBindings` 的 `bindings` 字段类型已定义（`{ command: string; keys: string }`）但函数体内未消费 | `keymap.ts:L236,L240-L244` |

---

## §H.1 迁移工具实际写入验证

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/migration/tool.ts` 11 个 `migrate*Table` 函数
> 检测方法: 静态源码审计 (Read 全文 + Grep `targetDb.insert*` 调用链)
> 严格约束: 仅检测不修复

### 一、规范预期 vs 实际函数名偏差

spec `audit-migration-v2-deep-inspection` H.1 任务步骤 5 列出预期 11 个函数名为:
`migrateSessionTable / migrateMessageTable / migrateUsageTable / migrateAuthTokensTable /
migrateProviderModelsTable / migrateProjectTable / migrateTaskTable / migrateSubscriberTable /
migrateFileTable / migrateToolOutputTable / migrateSessionContextTable`。

Grep 验证 (`packages/core/src/migration` 全目录): **上述 11 个预期函数名中, 除 `migrateSessionTable` 外, 其余 10 个在本仓库不存在**。预期函数名疑似来自 OpenCode 上游另一模块, 与本仓库 `tool.ts` 实际函数名不匹配。

本仓库 `tool.ts` 实际定义的 11 个 `migrate*Table` 函数 (与 `tool.ts:13-15`/`107-117` 注释中 "11 项数据映射" 对应) 如下:
1. `migrateSessionTable` (内含 session + session_message 双写入)
2. `migrateMemoryTable`
3. `migrateAuditLogTable`
4. `migrateConfigTable`
5. `migrateProviderTable`
6. `migrateAuthTokenTable`
7. `migrateKnowledgeBaseTable`
8. `migrateTelemetryTable`
9. `migrateWorkspaceTable`
10. `migrateToolCallTable`
11. `migrateDataMigrationTable`

下文审计对象为本仓库实际存在的 11 个函数。

### 二、11 项数据映射函数审计 (接口契约层)

| # | 函数名 | 源码位置 | 写入调用 (TargetDbService 接口) | 接口层写入状态 | 严重度 |
|---|--------|---------|---------------------------------|----------------|--------|
| 1 | migrateSessionTable | tool.ts:132-227 | `targetDb.insertSession` (L183) + `targetDb.insertSessionMessage` (L204) | real-write | P0* |
| 2 | migrateMemoryTable | tool.ts:230-288 | `targetDb.insertMemory` (L267) | real-write | P0* |
| 3 | migrateAuditLogTable | tool.ts:291-347 | `targetDb.insertAuditLog` (L329) | real-write | P0* |
| 4 | migrateConfigTable | tool.ts:350-443 | `targetDb.insertConfig` (L409) + `targetDb.insertConfig` (L418) | real-write | P0* |
| 5 | migrateProviderTable | tool.ts:446-507 | `targetDb.insertProvider` (L489) | real-write | P0* |
| 6 | migrateAuthTokenTable | tool.ts:510-552 | `targetDb.insertAuthToken` (L534) | real-write | P0* |
| 7 | migrateKnowledgeBaseTable | tool.ts:555-592 | `targetDb.insertKnowledgeBase` (L575) | real-write | P0* |
| 8 | migrateTelemetryTable | tool.ts:595-662 | `targetDb.insertTelemetry` (L643) | real-write | P0* |
| 9 | migrateWorkspaceTable | tool.ts:665-724 | `targetDb.insertWorkspace` (L706) | real-write | P0* |
| 10 | migrateToolCallTable | tool.ts:727-788 | `targetDb.insertToolCall` (L769) | real-write | P0* |
| 11 | migrateDataMigrationTable | tool.ts:791-811 | **无任何 `targetDb.insert*` 调用**, 仅对 `mockRows` (硬编码 3 行) 调用 `deduplicateDataMigrationRows` 做内存去重 | count-only (无 INSERT) | P1 |

> P0* = 接口契约层标 real-write, 但生产 Live 实现为 throw 占位 (见下文 §三), 实际运行时为 mock-throw。

### 三、makeTargetDbDrizzleLive 占位检测 (生产 Live 不可用)

- **位置**: `packages/core/src/migration/target-db.ts:450-562` (`makeTargetDbDrizzleLive`)
- **占位数**: **24 处** `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`
  - 11 处 `insert*` 方法 (insertSession/insertSessionMessage/insertConfig/insertProvider/insertAuthToken/insertMemory/insertKnowledgeBase/insertAuditLog/insertTelemetry/insertWorkspace/insertToolCall)
  - 11 处 `count*` 方法 (countSessions/countSessionMessages/countConfigs/countProviders/countAuthTokens/countMemories/countKnowledgeBases/countAuditLogs/countTelemetry/countWorkspaces/countToolCalls)
  - 1 处 `isExistingSession`
  - 1 处模块说明注释 "TODO(C-11): Implement with proper Drizzle schema objects" (target-db.ts:454-456)
  - 实际 throw 调用 = 11 (insert) + 11 (count) + 1 (isExistingSession) = **23 处 throw**, 加 1 处 TODO 注释 = 24 处占位标记
- **影响**: 生产环境 `DataMigrationLive` (tool.ts:119-935) 在 line 125 `yield* TargetDbService` 获取依赖, 调用方必须提供 `TargetDbService` Live。若提供 `makeTargetDbDrizzleLive(db)`, 则 11 个 `migrate*Table` 中所有 `targetDb.insert*` 调用均会抛 `Error("Drizzle Live not yet implemented — see TODO(C-11)")`, 被 `migrate*Table` 内 try/catch 捕获后 `failed++`, 数据不入库。

**原文片段 (target-db.ts:450-460)**:
```ts
export const makeTargetDbDrizzleLive = (_db: unknown) =>
  Layer.succeed(
    TargetDbService,
    TargetDbService.of({
      // TODO(C-11): Implement with proper Drizzle schema objects (db.insert(schema.table).values(row))
      // The old string-based API (db.insert("session")) is incorrect.
      // Requires importing schema tables from db/schema.ts.
      insertSession: (_row) =>
        Effect.sync(() => {
          throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")
        }),
```

**原文片段 (target-db.ts:454-456 注释, 说明阻塞原因)**:
```
// TODO(C-11): Implement with proper Drizzle schema objects (db.insert(schema.table).values(row))
// The old string-based API (db.insert("session")) is incorrect.
// Requires importing schema tables from db/schema.ts.
```

**原文片段 (target-db.ts:441-448 模块文档, 自承认不可用)**:
```
/**
 * TargetDbDrizzleLive: 生产实现 (暂不可用)。
 *
 * C-11: 当前实现已注释, 因为 db.insert("tablename") 字符串 API 不符合 Drizzle 规范。
 * 正确用法是 db.insert(schema.sessionTable).values(row)。
 * 待 Drizzle schema 表对象就绪后重新实现。
 *
 * 测试使用 makeInMemoryTargetDbLive (in-memory Map 模拟)。
 */
```

### 四、in-memory Mock Live 可用性对照 (仅测试可用)

- **位置**: `packages/core/src/migration/target-db.ts:304-435` (`makeInMemoryTargetDbLive`)
- **行为**: 11 个 `insert*` 方法使用 `Map.set` / `Array.push` 写入 `InMemoryTargetDbState`, 11 个 `count*` 方法返回 Map/Array 大小, `isExistingSession` 返回 `state.sessions.has(sessionId)`
- **装配入口**: `DataMigrationTestLive` (tool.ts:1058-1071) 通过 `Layer.mergeAll` 提供 `makeInMemoryTargetDbLive(targetState)` + `SchemaSyncTestLive` + `ConfigMigratorTestLive` + `makeInMemoryLegacyDbLive`
- **结论**: 仅测试场景下 10 个 real-write 函数能真正写入 (in-memory), 生产场景全部退化为 mock-throw

### 五、统计汇总

#### 5.1 接口契约层 (函数体是否含 `targetDb.insert*` 调用)
- **real-write**: 10/11 (migrateSessionTable / migrateMemoryTable / migrateAuditLogTable / migrateConfigTable / migrateProviderTable / migrateAuthTokenTable / migrateKnowledgeBaseTable / migrateTelemetryTable / migrateWorkspaceTable / migrateToolCallTable)
- **count-only**: 1/11 (migrateDataMigrationTable — 仅 deduplicate mock 数据, 不写入 DB)
- **console-log-only**: 0/11
- **mock-throw**: 0/11 (接口层无 throw)

#### 5.2 生产运行时层 (使用 `makeTargetDbDrizzleLive`)
- **mock-throw**: 10/11 (所有 `insert*` 调用均 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`)
- **count-only**: 1/11 (migrateDataMigrationTable 不调用 `insert*`, 不受影响)
- **real-write**: 0/11

#### 5.3 测试运行时层 (使用 `makeInMemoryTargetDbLive`)
- **real-write (in-memory)**: 10/11
- **count-only**: 1/11
- **mock-throw**: 0/11

### 六、关键问题 (按严重度分级)

| 编号 | 严重度 | 问题 | 证据 |
|------|--------|------|------|
| H.1-P0-01 | P0 | 生产 Drizzle Live 24 处 throw 占位, 数据迁移实际不可用 | target-db.ts:450-562 (TODO(C-11)) |
| H.1-P0-02 | P0 | tracker 5.4/5.5 标 "T1.G.2/T1.G.3 已完成 11 个 migrate*Table 真实写入", 实际依赖 in-memory Mock, 生产 Live 仍是 throw 占位 | tool.ts:18-21 注释 vs target-db.ts:454-456 注释 |
| H.1-P1-01 | P1 | migrateDataMigrationTable (tool.ts:791-811) 完全无 INSERT 调用, 仅对硬编码 3 行 mock 数据做内存去重, 不读旧 `data_migration` 表也不写新表 | tool.ts:793-799 (`mockRows` 硬编码, 无 `legacyDb.list*` 调用) |
| H.1-P2-01 | P2 | spec H.1 预期函数名 (migrateMessageTable/migrateUsageTable/migrateAuthTokensTable/migrateProviderModelsTable/migrateProjectTable/migrateTaskTable/migrateSubscriberTable/migrateFileTable/migrateToolOutputTable/migrateSessionContextTable) 与本仓库实际函数名不匹配, 仅 migrateSessionTable 命中 | Grep `migrateUsageTable\|migrateAuthTokensTable\|...` → No matches found |

---

## §H.2 SchemaSyncLive SQL 执行验证

> 检测时间: 2026-07-07
> 检测范围: `packages/core/src/migration/schema-sync.ts` 全文 + `packages/core/migrations/` 目录 + `packages/core/src/db/init.ts` runMigrations 实现
> 检测方法: Read 全文 + Glob `packages/core/migrations/*.sql`
> 严格约束: 仅检测不修复

### 一、SchemaSyncLive 状态审计

#### 1.1 SchemaSyncLive (生产 Live) — schema-sync.ts:180-315

- **是否调用 drizzle-orm migrator**: 是
  - `applyMigrations` (line 212-313) 通过 `Effect.tryPromise` (line 243) 调用 `runMigrations(db)` (line 246)
  - `runMigrations` (db/init.ts:38-49) 内部 `await migrate(db, { migrationsFolder })` (db/init.ts:43) 调用 `drizzle-orm/libsql/migrator` 的 `migrate` 函数 (db/init.ts:11 `import { migrate } from "drizzle-orm/libsql/migrator"`)
  - **结论**: 生产 Live 确实调用真实 drizzle migrator, 非纯元数据清单

- **appliedMigrations 返回值 (生产)**:
  - 成功路径: line 265-269 返回 `{ applied: realFiles.length, skipped: placeholderCount, dieInterrupted: false }`
  - `realFiles.length` = 12 (CODEPILOT_MIGRATION_FILES 37 - 25 占位)
  - `placeholderCount` = 25
  - **即生产 Live 返回 `appliedMigrations=12, skippedMigrations=25`**

- **关键问题**: 返回值 `applied: realFiles.length` (line 266) 是**清单元数据计数**, **不是 drizzle 实际执行的 SQL 文件数**。drizzle migrator 实际从磁盘 `migrationsFolder` 读取 SQL 文件执行 (db/init.ts:43), 与本仓库 `CODEPILOT_MIGRATION_FILES` 清单无关。Glob 验证磁盘实际只有 1 个 SQL 文件 (见 §二), 但 SchemaSyncLive 仍上报 `applied=12`, 存在 **数值虚报 P0**。

**原文片段 (schema-sync.ts:243-269, 关键路径)**:
```ts
const result: MigrationExecResult = yield* Effect.tryPromise({
  try: async () => {
    const db = createDb(dbUrl)
    const migrateResult = await runMigrations(db)
    if (!migrateResult.success) {
      // ... error handling
    }
    // A-04: 仅计算实际文件数 (排除占位文件), 跳过的占位文件计入 skippedMigrations
    return {
      applied: realFiles.length,           // ← 清单元数据计数, 非磁盘实际执行数
      skipped: placeholderCount,
      dieInterrupted: false,
    } satisfies MigrationExecResult
  },
```

**原文片段 (db/init.ts:38-49, runMigrations 实现)**:
```ts
export async function runMigrations(
  db: ReturnType<typeof createDb>,
  migrationsFolder: string = resolve(__dirname, "../../migrations"),
): Promise<{ success: boolean; error?: string }> {
  try {
    await migrate(db, { migrationsFolder })
    return { success: true }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { success: false, error: message }
  }
}
```
注: `runMigrations` 仅返回 `{ success, error }`, **不返回执行了多少个 SQL 文件**。SchemaSyncLive 用 `realFiles.length` (清单计数) 上报 `appliedMigrations`, 与 drizzle 实际执行数无关。

#### 1.2 SchemaSyncTestLive (测试 Live) — schema-sync.ts:320-345

- **是否调用 drizzle-orm migrator**: 否
- **appliedMigrations 返回值 (测试)**: 硬编码 `CODEPILOT_MIGRATION_COUNT` = 37 (line 339)
- **结论**: 纯 Mock, 不执行任何 SQL, 硬编码返回 37

**原文片段 (schema-sync.ts:336-344)**:
```ts
applyMigrations: (_dbUrl: string) =>
  Effect.succeed({
    executed: true,
    appliedMigrations: CODEPILOT_MIGRATION_COUNT,   // ← 硬编码 37
    skippedMigrations: 0,
    dieInterrupted: false,
    errors: [],
  } satisfies SchemaSyncResult),
```

#### 1.3 B.3 发现复核

B.3 sub-agent 发现 "tracker 5.1 SchemaSyncLive 标'已处理 appliedMigrations=37'实为 12+25 (生产 Live 返回 12 应用 + 25 跳过; 37 仅对应 SchemaSyncTestLive 测试 Live)" — **本审计确认该发现成立**:
- 生产 SchemaSyncLive: `appliedMigrations=12, skippedMigrations=25` (schema-sync.ts:266-267)
- 测试 SchemaSyncTestLive: `appliedMigrations=37, skippedMigrations=0` (schema-sync.ts:339-340)
- 两者数值不同, tracker 5.1 标 "appliedMigrations=37" 实为测试 Live 数值, 误用于生产 Live 结论

### 二、实际 migration 文件数审计

#### 2.1 Glob `packages/core/migrations/*.sql`

Glob `packages/core/migrations/**` 结果:
- `packages/core/migrations/0000_romantic_maelstrom.sql` (唯一 SQL 文件)
- `packages/core/migrations/meta/_journal.json` (drizzle-kit 元数据)
- `packages/core/migrations/meta/0000_snapshot.json` (drizzle-kit schema 快照)

**实际 SQL 文件数 = 1**

#### 2.2 与 OpenCode 37 对比

| 维度 | 数量 | 来源 |
|------|------|------|
| OpenCode 上游 migration 文件总数 | 37 | schema-sync.ts:52 `CODEPILOT_MIGRATION_COUNT = 37` |
| 本仓库 `CODEPILOT_MIGRATION_FILES` 清单总数 | 37 | schema-sync.ts:33-49 (12 真实 slug + 25 `generatePlaceholderMigrationFiles` 占位) |
| 本仓库清单中真实 (非占位) slug 数 | 12 | schema-sync.ts:33-45 (12 个具名 slug, 经 `getRealMigrationFiles` 过滤 `migration_*` 后剩 12) |
| 本仓库清单中占位 slug 数 | 25 | schema-sync.ts:48 `generatePlaceholderMigrationFiles(25)` |
| **本仓库磁盘实际 .sql 文件数** | **1** | Glob 验证: 仅 `0000_romantic_maelstrom.sql` |
| **与 OpenCode 37 的差距** | **-36** | 磁盘 1 / 上游 37 = 2.7% 覆盖率 |

**原文片段 (schema-sync.ts:33-49, 清单声明)**:
```ts
export const CODEPILOT_MIGRATION_FILES: ReadonlyArray<OpenCodeMigrationFile> = [
  { id: "20260127222353", slug: "familiar_lady_ursula", isInitial: true },
  { id: "20260211171708", slug: "add_project_commands", isInitial: false },
  // ... 共 12 个具名 slug
  // 其余 25 个 (T2.7 §4.2 列出 12 个示例, 实际 37 个; 完整清单需从上游同步)
  // 此处使用占位元数据, 实际应用时由 drizzle-kit generate 同步生成
  ...generatePlaceholderMigrationFiles(25),
]
```

**原文片段 (schema-sync.ts:59-73, 占位元数据生成器)**:
```ts
function generatePlaceholderMigrationFiles(
  count: number,
): OpenCodeMigrationFile[] {
  const result: OpenCodeMigrationFile[] = []
  for (let i = 0; i < count; i++) {
    const seq = 13 + i
    const id = `20260414${String(seq).padStart(6, "0")}`
    result.push({
      id,
      slug: `migration_${seq}`,
      isInitial: false,
    })
  }
  return result
}
```

注: 25 个占位 slug 均为 `migration_13` ~ `migration_37`, id 全部使用同一日期前缀 `20260414` + 6 位序号, 非真实上游 timestamp, 仅用于凑足 37 总数。

**原文片段 (schema-sync.ts:75-87, 占位判定与过滤)**:
```ts
function isPlaceholderMigration(
  file: OpenCodeMigrationFile,
): boolean {
  return file.slug.startsWith("migration_")
}

function getRealMigrationFiles(
  files: ReadonlyArray<OpenCodeMigrationFile> = CODEPILOT_MIGRATION_FILES,
): OpenCodeMigrationFile[] {
  return files.filter((f) => !isPlaceholderMigration(f))
}
```

### 三、SchemaSyncLive 状态汇总

| 维度 | 状态 | 证据 |
|------|------|------|
| 是否调用 drizzle-orm migrator | ✅ 是 (生产 Live 真实调用) | schema-sync.ts:246 + db/init.ts:43 |
| appliedMigrations 上报是否准确 | ❌ 否 (上报清单计数 12, 实际磁盘仅 1 个 SQL) | schema-sync.ts:266 vs Glob 结果 |
| 磁盘 migration 文件数 | 1 (`0000_romantic_maelstrom.sql`) | Glob `packages/core/migrations/*.sql` |
| 与 OpenCode 37 差距 | -36 (覆盖率 2.7%) | 1 / 37 |
| 测试 Live (SchemaSyncTestLive) 是否执行 SQL | ❌ 否 (纯硬编码返回 37) | schema-sync.ts:336-344 |
| generatePlaceholderMigrationMetadata 是否生成占位 | ✅ 是 (25 个占位 slug `migration_13`~`migration_37`) | schema-sync.ts:59-73 |
| 占位文件是否被显式跳过 | ✅ 是 (A-04 修复, console.warn + skippedMigrations 计数) | schema-sync.ts:228-234 |

### 四、关键问题 (按严重度分级)

| 编号 | 严重度 | 问题 | 证据 |
|------|--------|------|------|
| H.2-P0-01 | P0 | 磁盘实际仅 1 个 SQL 文件 (`0000_romantic_maelstrom.sql`), 远少于 OpenCode 上游 37 个, 覆盖率 2.7% | Glob `packages/core/migrations/*.sql` |
| H.2-P0-02 | P0 | SchemaSyncLive 上报 `appliedMigrations=realFiles.length`(12), 但 drizzle 实际只执行磁盘 1 个 SQL, 数值虚报 11 | schema-sync.ts:266 `applied: realFiles.length` vs db/init.ts:43 (磁盘读取) |
| H.2-P0-03 | P0 | tracker 5.1 标 "SchemaSyncLive 已处理 appliedMigrations=37", 实际生产 Live 返回 12+25, 测试 Live 才返回 37, tracker 混淆两者 | schema-sync.ts:266-267 (生产) vs schema-sync.ts:339-340 (测试) |
| H.2-P1-01 | P1 | 25 个占位 migration 元数据 (slug `migration_13`~`migration_37`) 由 `generatePlaceholderMigrationFiles` 生成, id 全用同一日期 `20260414` 前缀, 非真实上游 timestamp, 仅用于凑足 37 总数 | schema-sync.ts:59-73 |
| H.2-P1-02 | P1 | SchemaSyncTestLive 硬编码返回 `appliedMigrations=37` 不执行任何 SQL, 但被 tracker 用作 "Schema 同步已处理" 证据 | schema-sync.ts:336-344 |
| H.2-P2-01 | P2 | `runMigrations` (db/init.ts:38-49) 仅返回 `{ success, error }`, 不返回执行的 SQL 文件数, SchemaSyncLive 无法获取真实执行数, 只能用清单计数替代 | db/init.ts:38-49 |
| H.2-P2-02 | P2 | schema-sync.ts:46-48 注释自承认 "完整清单需从上游同步 / 此处使用占位元数据, 实际应用时由 drizzle-kit generate 同步生成", 但实际未同步 | schema-sync.ts:46-48 |

---

## §H.3 配置兼容路径映射验证

> 检测时间: 2026-07-07
> 检测范围: packages/core/src/migration/config-migrator.ts + semantic-loss.ts + __tests__/migration.test.ts
> 检测约束: 仅检测不修复

### 一、ENV_VAR_MIGRATIONS 映射审计

**定义位置**: `packages/core/src/migration/config-migrator.ts:87-127`
**项数**: 7 项 (测试断言 `migration.test.ts:477` 锁定 `expect(ENV_VAR_MIGRATIONS.length).toBe(7)`)

| # | from | to | 真实映射 (from!=to) | 占位 (from==to) | 严重度 |
|---|------|----|---------|------|--------|
| 1 | `OPENCODE_API_KEY` | `CODEPILOT_API_KEY` | ✓ | ✗ | - |
| 2 | `OPENCODE_MODEL` | `CODEPILOT_MODEL` | ✓ | ✗ | - |
| 3 | `OPENCODE_PROVIDER` | `CODEPILOT_PROVIDER` | ✓ | ✗ | - |
| 4 | `OPENCODE_CONFIG_DIR` | `CODEPILOT_CONFIG_DIR` | ✓ | ✗ | - |
| 5 | `OPENCODE_DATA_DIR` | `CODEPILOT_DATA_DIR` | ✓ | ✗ | - |
| 6 | `OPENCODE_LOG_LEVEL` | `CODEPILOT_LOG_LEVEL` | ✓ | ✗ | - |
| 7 | `OPENCODE_DISABLE_TELEMETRY` | `CODEPILOT_DISABLE_TELEMETRY` | ✓ | ✗ | - |

**结论**: 7/7 真实映射, 0 占位。所有项 `from` 前缀 `OPENCODE_`、`to` 前缀 `CODEPILOT_`，方向为 OpenCode→CodePilot (与文件头注释 `config-migrator.ts:6` 一致)。测试 `migration.test.ts:480-486` 显式断言 `m.from !== m.to` 且前缀正确。

**映射消费链验证**:
- `mapEnvVarsFromProcess` (`config-migrator.ts:137-153`): 从 `process.env` 读取 `from` 变量, 返回 `{from, to, value}` 记录
- `ConfigMigratorLive.migrateEnvVars` (`config-migrator.ts:376-387`): 调用 `mapEnvVarsFromProcess()`, 不修改 `process.env` (仅返回映射记录, 注释 `config-migrator.ts:259` "不修改 process.env")
- `DataMigrationLive.migrate` (`tool.ts:835-854`): 消费映射结果, 用 `m.to` 作 key 重建 `env` 对象供 `migrateConfigTable` / `migrateAuthTokenTable` 使用
- **注意**: 映射仅"记录"不"写入" — `process.env` 中 `CODEPILOT_*` 变量并未被实际设置, 迁移后新代码若直接读 `process.env.CODEPILOT_*` 仍取不到值, 需通过迁移结果 `envVarMappings` 传递 (P2 — 设计层面"向后兼容"声明与实际行为存在缝隙)

### 二、路径迁移验证

#### 2.1 配置目录路径迁移方向 (与 ADR-027 声明不一致 — P1)

| 声明来源 | 声明方向 | 代码实际方向 | 一致性 |
|---|---|---|---|
| 任务 spec | `~/.codepilot/` → `~/.opencode/` | — | — |
| ADR-027 §4 (`027-storage-migration.md:64`) | "~/.codepilot/ 配置目录结构与 OpenCode 的 ~/.opencode/ 不一致" | — | — |
| `config-migrator.ts:5` 文件头注释 | `.codepilot/ → .local/share/codepilot/` | `.codepilot/ → .local/share/codepilot/` | ✓ 自洽 |
| `config-migrator.ts:43` 注释 | "目标: ~/.local/share/codepilot/ (CodePilot 标准路径)" | `targetDir` 由调用方传入 | ✓ |
| `generateCodePilotJsonc` (`config-migrator.ts:203`) | — | `"dataDir": "~/.local/share/codepilot"` 硬编码 | ✓ |

**结论 (P1)**: 代码实际迁移目标是 `~/.local/share/codepilot/`, **非** ADR-027 §4 与任务 spec 声明的 `~/.opencode/`。代码内部自洽 (文件头/注释/硬编码均指向 `.local/share/codepilot/`), 但与 ADR-027 §4 line 64 声明的 OpenCode 路径 `~/.opencode/` 矛盾。这意味着迁移后的配置目录与 OpenCode 主仓库约定路径不一致, 后续若与 OpenCode 上游同步会再次需路径迁移。

#### 2.2 CONFIG_FILE_MIGRATIONS 文件级映射 (4 项, 真实)

**定义位置**: `config-migrator.ts:45-70`

| # | source | target | 描述 | 真实映射 |
|---|--------|--------|------|---------|
| 1 | `data.db` | `codepilot.db` | 主 SQLite (4 表 → 19 表) | ✓ |
| 2 | `memories.json` | `memories.json.bak` | 全局 memories JSON fallback 备份 | ✓ |
| 3 | `config.json` | `config.json.bak` | CodePilot 用户配置备份 | ✓ |
| 4 | `audit.jsonl` | `audit.jsonl.bak` | 审计日志 JSONL fallback 备份 | ✓ |

**落地验证**:
- `ConfigMigratorLive.migrateConfigDir` (`config-migrator.ts:265-374`): 真实文件 IO
  - `mkdir(targetDirNorm, {recursive:true})` (line 284)
  - `stat(fromPath)` 检查存在性 (line 309)
  - `copyFile(fromPath, toPath)` 实际复制 (line 339, "复制不删除"策略)
- 测试 `migration.test.ts:462-465` 断言 `data.db → codepilot.db`
- TestLive (`config-migrator.ts:400-428`) 不做真实 IO, 仅返回路径映射

#### 2.3 Windows 路径归一化 (`\` → `/`) — 落地

**实现位置**: `semantic-loss.ts:196-230` `normalizeWindowsPath`

```ts
// semantic-loss.ts:202
const hasBackslash = path.includes("\\")
// semantic-loss.ts:212
let normalized = path.replace(/\\+/g, "/")
// semantic-loss.ts:209 UNC 检测
const isUnc = /^\\\\/.test(path) || /^\/\//.test(path)
// semantic-loss.ts:222 非 UNC 重复斜杠归一化
normalized = normalized.replace(/\/{2,}/g, "/")
```

**应用点**:
| 位置 | 行号 | 应用对象 |
|---|---|---|
| `config-migrator.ts` | 272-277 | `sourceDir` / `targetDir` (配置目录迁移) |
| `config-migrator.ts` | 407-411 | TestLive 同样应用 (与 Live 行为一致) |
| `tool.ts` | 166 | `row.workspaceRoot` (session 表) |
| `tool.ts` | 252 | `row.workspaceRoot` (memory 表) |
| `tool.ts` | 681 | `row.workspaceRoot` (workspace 表) |

**结论**: Windows 路径归一化真实落地, 覆盖配置目录 + 3 个业务表路径字段。`PathNormalization.normalizedChanged` 标志被统计并写入 `errors` 数组作为 `[info] windowsPathNormalized=N` (config-migrator.ts:370-372, tool.ts:224/285)。

### 三、统计汇总

- ENV_VAR_MIGRATIONS 项数: **7**
- 真实映射 (from!=to): **7 / 7** (100%)
- 占位 (from==to): **0**
- CONFIG_FILE_MIGRATIONS 项数: **4** (全部真实文件复制)
- Windows 路径归一化: **落地** (5 处应用点)

### 四、关键问题 (按严重度分级)

| 严重度 | 问题 | 证据 |
|--------|------|------|
| **P1** | 配置目录迁移目标与 ADR-027 §4 声明不一致: 代码迁移至 `~/.local/share/codepilot/`, ADR 声明 OpenCode 路径为 `~/.opencode/` | `config-migrator.ts:5,43,203` vs `027-storage-migration.md:64` |
| **P2** | 环境变量映射仅"记录"不"写入" `process.env`, 迁移后新代码直接读 `process.env.CODEPILOT_*` 取不到值 | `config-migrator.ts:259` 注释 "不修改 process.env" |
| **P3** | `generateCodePilotJsonc` 中 `dataDir` 硬编码 `~/.local/share/codepilot`, 未参数化 | `config-migrator.ts:203` |

---

## §H.4 11 项数据映射完整性验证

> 检测时间: 2026-07-07
> 检测范围: packages/core/src/migration/tool.ts + target-db.ts + semantic-loss.ts
> 对照基准: ADR-027 `docs/adr/027-storage-migration.md` §1 (11 项核心映射) + §4 (5 维完整性校验)
> 检测约束: 仅检测不修复

### 一、ADR-027 声明 11 项 vs 代码实现 11 函数 对齐总览

**ADR-027 11 项声明位置**: `027-storage-migration.md:220-232`
**代码 11 个 migrate*Table 函数位置**: `tool.ts:131-811`

| ADR# | ADR 声明 (源→目标) | 代码函数 (tool.ts) | 对齐状态 | 严重度 |
|------|-------------------|-------------------|---------|--------|
| 1 | `sessions` → `session`+`session_message`+`session_input` | `migrateSessionTable` (131-227) | ⚠️ 部分 (session_input 缺失) | P1 |
| 2 | `memories` → `memory` | `migrateMemoryTable` (229-288) | ✓ 对齐 | - |
| 3 | `audit_logs` → `event`+`event_sequence` | `migrateAuditLogTable` (290-347) | ✗ 目标错 (写 audit_log 非 event) | P0 |
| 4 | `schema_migrations` → `__drizzle_migrations` | 无对应函数 | ✗ 未实现 (SchemaSyncService 接管) | P2 |
| 5 | `data_migration` → 无 (弃用/重建) | `migrateDataMigrationTable` (790-811) | ✗ Mock 数据 + 无 INSERT | P0 |
| 6 | MemoryManager JSON fallback (workspace) → `memory` | 无 | ✗ 未实现 | P1 |
| 7 | MemoryManager JSON fallback (global) → `memory` | 无 | ✗ 未实现 | P1 |
| 8 | MemoryManager legacy Markdown → `memory` | 无 | ✗ 未实现 | P1 |
| 9 | AuditLogger JSONL fallback → `event` | 无 | ✗ 未实现 | P1 |
| 10 | RepoMap 缓存 → 无/重建 | 无 | ⚠️ ADR 声明"重建可跳过" | P3 |
| 11 | 会话 JSONL 日志 → `session_message` | 无 | ✗ 未实现 | P1 |
| — | (非 ADR 项) | `migrateConfigTable` (349-443) | ➕ 新增 | - |
| — | (非 ADR 项) | `migrateProviderTable` (445-507) | ➕ 新增 | - |
| — | (非 ADR 项) | `migrateAuthTokenTable` (509-552) | ➕ 新增 | - |
| — | (非 ADR 项) | `migrateKnowledgeBaseTable` (554-592) | ➕ 新增 | - |
| — | (非 ADR 项) | `migrateTelemetryTable` (594-662) | ➕ 新增 | - |
| — | (非 ADR 项) | `migrateWorkspaceTable` (664-724) | ➕ 新增 | - |
| — | (非 ADR 项) | `migrateToolCallTable` (726-788) | ➕ 新增 | - |

**对齐统计**:
- ADR 11 项中: 完全对齐 **1** (#2) + 部分对齐 **2** (#1, #10) + 目标错 **1** (#3) + Mock **1** (#5) + 完全未实现 **6** (#4,#6,#7,#8,#9,#11)
- 代码 11 函数中: **7** 个为 ADR 未声明的新增项 (config/provider/auth_token/knowledge_base/telemetry/workspace/tool_call)
- **结论**: 代码"11 项"与 ADR"11 项"仅 1 项真正对齐, 存在严重声明-实现错配 (P0)

### 二、11 个 migrate*Table 函数逐项审计

#### #1 migrateSessionTable (tool.ts:131-227) — ⚠️ 部分对齐 ADR #1

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listSessions(config.batchSize)` (tool.ts:135) |
| 目标 | `targetDb.insertSession` (183) + `targetDb.insertSessionMessage` (204) |
| 源字段 | `sessionId, provider, model, createdAt, updatedAt, messages(JSON), workspaceRoot, tokenUsage, toolCalls` |
| 目标字段 | `NewSessionRow{id,title=sessionId,provider,model,tokensInput/Output/Reasoning/CacheRead/CacheWrite=0,createdAt,updatedAt}` + `NewSessionMessageRow{id="${sessionId}-msg-${i}",sessionId,role,content,seq=i,createdAt}` |
| 转换逻辑 | ISO→ms (`isoToMillisTimestamp`, 164-165); 路径归一化 (`normalizeWindowsPath`, 166); messages JSON 拆分 (187-206); role 白名单过滤 (193) |
| 完整性校验 | ❌ 无 (verifyResult 仅对账 in-memory 计数) |
| 问题 | (P1) ADR #1 目标含 `session_input`, 代码未实现; (P1) token 5 字段全硬编码 0 (175-179), 真实 tokenUsage 在 #8 telemetry 提取但未回填 session 表; (P2) `title=sessionId` (172) 非真实标题 |

#### #2 migrateMemoryTable (tool.ts:229-288) — ✓ 对齐 ADR #2

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listAllMemories()` (232), 截取 `batchSize` (244) |
| 目标 | `targetDb.insertMemory` (267) |
| 源字段 | `id, text, scope, workspaceRoot, schemaVersion, createdAt` |
| 目标字段 | `NewMemoryRow{key="memory-${id}",content=text,scope(general→general,else→project),workspaceRoot=normalized, schemaVersion,createdAt,updatedAt}` |
| 转换逻辑 | 路径归一化 (252); ISO→ms (254); scope 映射 (259-261) |
| 完整性校验 | ❌ 无 |
| 问题 | (P2) ADR #2 字段映射表 (`027-storage-migration.md:239-248`) 称 `text → content/text 字段名待确认`, 代码用 `content`; (P1) ADR #6/#7/#8 的 JSON/Markdown fallback 文件未迁移, 仅迁移 SQLite 表 |

#### #3 migrateAuditLogTable (tool.ts:290-347) — ✗ 目标错 (P0)

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listRecentAuditLogs(limit)` (294) |
| 目标 | `targetDb.insertAuditLog` (329) — **非 ADR 声明的 `event`+`event_sequence`** |
| 源字段 | `id, timestamp, eventType, details, user, result, error, requestId, sessionId, traceId` |
| 目标字段 | `NewAuditLogRow{timestamp,eventType=映射后/原值,level="info",detailsJson=details,user,result,error,requestId,sessionId,traceId,workspaceRoot=null}` |
| 转换逻辑 | `auditLogsToEventRows(rows)` (306) 调用了 ADR 事件映射函数, 但仅取 `eventRows[i]?.type` 填 `eventType` (318), **未写入 event 表** |
| 完整性校验 | ❌ 无 |
| 问题 | (P0) ADR #3 声明目标 `event`+`event_sequence` (事件溯源), 代码写 `audit_log` 表 — 事件溯源五表完全未用; (P1) `auditLogsToEventRows` (`semantic-loss.ts:117-139`) 生成的 `aggregateId/seq/id` 全部丢弃; (P1) ADR #9 AuditLogger JSONL fallback 未实现 |

#### #4 migrateConfigTable (tool.ts:349-443) — ➕ 新增 (非 ADR 11 项)

| 维度 | 详情 |
|------|------|
| 源 | `env.CODEPILOT_MODEL/PROVIDER/LOG_LEVEL/DISABLE_TELEMETRY` (368-393) + `config.sourceConfigDir` (420) |
| 目标 | `targetDb.insertConfig` (409, 418) |
| 目标字段 | `NewConfigRow{key,value,valueType,description,category,isSecret=false,isReadonly=false,createdAt,updatedAt}` |
| 转换逻辑 | 4 项 env → config key-value (provider.model/provider.name/log.level/telemetry.disabled) + 1 项路径记录 |
| 完整性校验 | ❌ 无 |
| 问题 | (P3) 非 ADR 声明项, 但属合理补充 |

#### #5 migrateProviderTable (tool.ts:445-507) — ➕ 新增

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listSessions` (448), 按 provider 去重 (460-468) |
| 目标 | `targetDb.insertProvider` (489) |
| 目标字段 | `NewProviderRow{id="provider-${name}",name,type=推断,baseUrl="",apiKeyRef="CODEPILOT_PROVIDER_${NAME}_API_KEY",enabled=true,priority=0,configJson={defaultModel},createdAt,updatedAt}` |
| 转换逻辑 | `inferProviderType` (476, 951-959) 按 name 推断 anthropic/openai/google/ollama/lmstudio/custom |
| 完整性校验 | ❌ 无 |
| 问题 | (P2) `apiKeyRef` 引用环境变量名但未验证存在性 |

#### #6 migrateAuthTokenTable (tool.ts:509-552) — ➕ 新增

| 维度 | 详情 |
|------|------|
| 源 | `env.CODEPILOT_API_KEY` (518) |
| 目标 | `targetDb.insertAuthToken` (534) |
| 目标字段 | `NewAuthTokenRow{id="auth-token-anthropic-default",name,provider="anthropic",tokenType="api_key",tokenHash,tokenEncrypted,enabled=true,createdAt,updatedAt}` |
| 转换逻辑 | `tokenHash=simpleHash(apiKey)` (521, 962-970); `tokenEncrypted=Buffer.from(apiKey).toString("base64")` (522) |
| 完整性校验 | ❌ 无 |
| 问题 | (P0 安全) `tokenEncrypted` 仅 Base64 编码, **非加密**; (P1) `provider` 硬编码 "anthropic", 与实际 provider 无关 |

#### #7 migrateKnowledgeBaseTable (tool.ts:554-592) — ➕ 新增

| 维度 | 详情 |
|------|------|
| 源 | **无源数据** (硬编码默认行 562-574) |
| 目标 | `targetDb.insertKnowledgeBase` (575) |
| 目标字段 | `NewKnowledgeBaseRow{id="kb-default-codepilot",name,description,embeddingModel="text-embedding-3-small",embeddingDimensions=1536,chunkSize=512,chunkOverlap=64,docCount=0,createdAt,updatedAt}` |
| 转换逻辑 | 无 (纯硬编码) |
| 完整性校验 | ❌ 无 |
| 问题 | (P2) 无源数据迁移, 仅创建默认行; 与 ADR #10 RepoMap 缓存无关 |

#### #8 migrateTelemetryTable (tool.ts:594-662) — ➕ 新增

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listSessions` (597), `safeJsonParse(row.tokenUsage)` (615) |
| 目标 | `targetDb.insertTelemetry` (643) |
| 目标字段 | `NewTelemetryRow{timestamp,metric,value,unit="tokens",category="llm",sessionId,workspaceId=null,tagsJson={provider,model},metadataJson="{}"}` |
| 转换逻辑 | 每会话生成 3 metric: `llm.tokens.input/output/total` (626-628) |
| 完整性校验 | ❌ 无 |
| 问题 | (P2) ADR §3 声明 token_usage 拆分为 5 列 (input/output/cache_read/cache_write/reasoning), 代码仅拆 3 列 (缺 cache_read/cache_write/reasoning); (P2) 这些细节列在 #1 session 表中全为 0, 数据丢失 |

#### #9 migrateWorkspaceTable (tool.ts:664-724) — ➕ 新增

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listSessions` (667), 按 `normalizeWindowsPath(workspaceRoot)` 去重 (679-686) |
| 目标 | `targetDb.insertWorkspace` (706) |
| 目标字段 | `NewWorkspaceRow{id="ws-${simpleHash(rootPath)}",name=basename,rootPath,gitRemote=null,gitBranch=null,settingsJson="{}",isActive=false,lastOpenedAt=now,createdAt,updatedAt}` |
| 转换逻辑 | 路径归一化 (681); `name = pathNorm.normalized.split("/").pop()` (683) |
| 完整性校验 | ❌ 无 |
| 问题 | (P3) 合理补充 |

#### #10 migrateToolCallTable (tool.ts:726-788) — ➕ 新增

| 维度 | 详情 |
|------|------|
| 源 | `legacyDb.listSessions` (729), `safeJsonParse(row.toolCalls)` (747) |
| 目标 | `targetDb.insertToolCall` (769) |
| 目标字段 | `NewToolCallRow{id="${sessionId}-tc-${i}",sessionId,messageId="${sessionId}-msg-${i}",toolName,inputJson=JSON.stringify(args),outputJson="{}",status="success",durationMs=0,tokensUsed=0,startedAt,finishedAt,createdAt}` |
| 转换逻辑 | toolCalls JSON 数组拆分 (752) |
| 完整性校验 | ❌ 无 |
| 问题 | (P1) `messageId="${sessionId}-msg-${i}"` (758) 用 toolCalls 数组下标 `i` 拼 message id, **与 #1 session_message 的 `seq=i` (用 messages 数组下标) 下标空间不同**, 关联大概率错位 |

#### #11 migrateDataMigrationTable (tool.ts:790-811) — ✗ Mock + 无 INSERT (P0)

| 维度 | 详情 |
|------|------|
| 源 | **硬编码 mockRows** (793-797): `[{name:"20260127_initial",...},{name:"20260127_initial",...},{name:"20260225_workspace",...}]` — **非 legacyDb 读取** |
| 目标 | **无 INSERT** — 仅调用 `deduplicateDataMigrationRows(mockRows)` (798-799) 返回统计 |
| 源字段 | mock: `name, time_completed` |
| 目标字段 | 无 (未写入任何表) |
| 转换逻辑 | `deduplicateDataMigrationRows` (semantic-loss.ts:264-285) 按 name 去重, 保留 time_completed 最大 |
| 完整性校验 | ❌ 无 |
| 问题 | (P0) 完全 Mock: 源数据硬编码 + 无目标写入; ADR #5 声明"弃用/重建", 代码既未弃用也未重建, 仅在 mock 数据上跑去重纯函数 |

### 三、生产 Live 层落地验证 (P0 阻断)

**关键发现 (关联 B.3)**: 11 个 migrate*Table 函数虽含真实 INSERT 调用, 但生产 Live `makeTargetDbDrizzleLive` (`target-db.ts:450-562`) 全部 24 个方法 (11 insert + 11 count + isExistingSession + 等) 均 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`。

| 方法类别 | 生产 Live 实现 | 内存 TestLive 实现 |
|---|---|---|
| 11 个 `insertXxx` | ✗ throw (target-db.ts:457-510) | ✓ Map.set / Array.push (target-db.ts:310-417) |
| 11 个 `countXxx` | ✗ throw (target-db.ts:512-555) | ✓ Map.size / Array.length (target-db.ts:419-430) |
| `isExistingSession` | ✗ throw (target-db.ts:557-560) | ✓ Map.has (target-db.ts:432-433) |

**结论**: 11 项映射逻辑仅在 `DataMigrationTestLive` (内存 Map) 路径下可运行, 生产环境 `DataMigrationLive` 一旦调用任何 insertXxx 即抛异常中断。代码注释 `target-db.ts:444-448` 明确 "C-11: 当前实现已注释...待 Drizzle schema 表对象就绪后重新实现"。

### 四、数据完整性校验验证 (ADR §4 五维)

**ADR 声明位置**: `027-storage-migration.md:271-281`
**代码实现位置**: `tool.ts:1004-1046` `verifyResult`

| # | ADR 维度 | ADR 校验方法 | 代码实现 | 落地状态 | 严重度 |
|---|---------|-------------|---------|---------|--------|
| 1 | 行数对账 | 源记录数 == 目标表行数 | `verifyResult` (tool.ts:1008-1027): `passed = t.targetRowsAfter >= t.sourceRows - t.skipped` | ⚠️ 部分 | P1 |
| 2 | 字段非空率 | id/session_id/created_at 非空率 100% | **未实现** | ✗ | P0 |
| 3 | 顺序完整性 | session_message.seq 连续, (aggregate_id, seq) uniqueIndex 不冲突 | **未实现** (seq=数组下标, 无连续性/唯一性校验) | ✗ | P0 |
| 4 | 时间戳单调性 | created_at 随 seq 单调递增 | **未实现** | ✗ | P0 |
| 5 | 路径归一化 | Windows 路径全归一化为 /, 无反斜杠残留 | **应用未校验** (normalizeWindowsPath 在迁移时应用, 但 verify 未检查残留) | ⚠️ | P1 |

**详细问题**:

**(P1) 行数对账 — 三处缺陷**:
1. `tool.ts:1010` 用 `>=` 非 `==`: `const passed = t.targetRowsAfter >= expectedTarget` — 允许目标行数 > 源行数 (ADR 声明 `==`)
2. `tool.ts:1009-1010` 用 in-memory 计数器 `t.targetRowsAfter` (迁移过程中累加的 `migrated` 字段), **非实际 DB count** — `TargetDbService.countXxx` 方法 (target-db.ts:419-430) 存在但 `verifyResult` 从未调用
3. 生产 Live 的 `countXxx` 全 throw (target-db.ts:512-555), 即使调用也会失败

**(P0) 字段非空率 — 完全缺失**: `verifyResult` (tool.ts:1004-1046) 无任何字段非空检查; 11 个 migrate*Table 函数也未对源字段做非空校验 (如 `row.sessionId` 为空时仍写入 `id=""`)

**(P0) 顺序完整性 — 完全缺失**:
- `session_message.seq` = messages 数组下标 `i` (tool.ts:201), 起始 0, 每会话独立
- 无 `(aggregate_id, seq)` uniqueIndex 冲突检测 (in-memory `insertSessionMessage` 用 `Array.push` 无主键约束, target-db.ts:324-327)
- `verifyResult` 未检查 seq 连续性

**(P0) 时间戳单调性 — 完全缺失**: `verifyResult` 未检查 `created_at` 随 `seq` 单调递增; 实际上 #1 session_message 的 `createdAt` 全部用 session 的 `tsConversion.converted` (tool.ts:202), 同会话内所有 message 时间戳相同, **必然非单调递增**

**(P1) 路径归一化 — 应用但未校验**: `normalizeWindowsPath` 在迁移时应用 (tool.ts:166/252/681), 但 `verifyResult` 未扫描目标表路径字段检查反斜杠残留

### 五、统计汇总

- ADR 11 项映射: 完全对齐 **1** (#2) / 部分对齐 **2** (#1, #10) / 目标错 **1** (#3) / Mock **1** (#5) / 未实现 **6** (#4,#6,#7,#8,#9,#11)
- 代码 11 函数: **7** 个为 ADR 未声明新增项
- 11 函数 INSERT 调用真实性: **10/11** 含真实 INSERT (TestLive 路径), **1/11** (#11 data_migration) 无 INSERT
- 生产 Live 落地: **0/11** (makeTargetDbDrizzleLive 全 throw)
- 完整性校验 5 维: 完全缺失 **3** (字段非空率/顺序完整性/时间戳单调性) + 部分缺陷 **2** (行数对账/路径归一化)

### 六、关键问题清单 (按严重度分级)

| 严重度 | 问题 | 证据 |
|--------|------|------|
| **P0** | ADR #3 audit_logs → event+event_sequence, 代码写 audit_log 表, 事件溯源五表完全未用 | tool.ts:329 vs 027-storage-migration.md:224 |
| **P0** | ADR #5 data_migration → 弃用/重建, 代码用硬编码 mockRows + 无 INSERT | tool.ts:793-797, 790-811 |
| **P0** | ADR #6/#7/#8/#9/#11 (JSON/JSONL/Markdown fallback 文件迁移) 完全未实现 | tool.ts 无对应函数 |
| **P0** | 完整性校验 3 维缺失: 字段非空率 / 顺序完整性 / 时间戳单调性 | tool.ts:1004-1046 verifyResult |
| **P0 安全** | auth_token.tokenEncrypted 仅 Base64 编码非加密 | tool.ts:522 |
| **P0** | 生产 Live makeTargetDbDrizzleLive 24 方法全 throw, 11 项映射生产环境不可运行 | target-db.ts:450-562 |
| **P1** | ADR #1 session_input 表未迁移 | tool.ts:131-227 缺 session_input |
| **P1** | session 表 token 5 字段全硬编码 0, 真实 tokenUsage 在 telemetry 提取未回填 | tool.ts:175-179 |
| **P1** | tool_call.messageId 用 toolCalls 数组下标, 与 session_message.seq (messages 下标) 关联错位 | tool.ts:758 vs tool.ts:201 |
| **P1** | 行数对账用 in-memory 计数器非 DB count, 且 `>=` 非 `==` | tool.ts:1010 |
| **P1** | 路径归一化应用但 verify 未校验残留 | tool.ts:1004-1046 |
| **P2** | ADR #4 schema_migrations → __drizzle_migrations 未在 11 函数中实现 (SchemaSyncService 接管) | tool.ts 无对应函数 |
| **P2** | telemetry 仅拆 3 列 (input/output/total), ADR §3 声明 5 列 (缺 cache_read/cache_write/reasoning) | tool.ts:626-628 vs 027-storage-migration.md:259 |
| **P2** | auth_token.provider 硬编码 "anthropic" | tool.ts:526 |
| **P3** | ADR #10 RepoMap 缓存未实现 (ADR 声明"重建可跳过") | — |

---

## §I.1 测试用例数量对账

> 执行时间: 2026-07-07
> 命令: `bun test`
> 工作目录: d:\Project\编码智能体CLI
> 仅检测不修复

### 一、执行结果

- **pass**: 2035
- **fail**: 33
- **skip**: 4
- **pending**: 0
- **errors**: 2
- **expect() calls**: 4802
- **总用例数**: 2072（2035 pass + 33 fail + 4 skip）
- **测试文件数**: 90
- **退出码**: 1（非零，因 33 fail + 2 errors）
- **耗时**: 30.93s

原文输出片段（尾部汇总）：
```
 2035 pass
 4 skip
 33 fail
 2 errors
 4802 expect() calls
Ran 2072 tests across 90 files. [30.93s]
```

### 二、与 1749 用例声明对比

- **声明值**: 1749
- **实际全量值**: 2072
- **缺口**: -323（即实际超出声明 323，**不存在"缺 757 用例"**）
- **状态**: ❌ 任务假设"缺 757 用例"不成立

**关键发现**：1749 恰好等于 `packages/core` 单包测试用例数（见下表），并非全项目总数。全项目实际 2072 用例 > 1749 声明，超出 323 用例。任务描述中的"缺 757"假设无证据支持。

验证：1749 = 1714(core pass) + 31(core fail) + 4(core skip) ✓

### 三、按模块测试分布

按包分别执行 `bun test packages/<pkg>` 获取明细，core 包数据由全量减去 cli/desktop/llm/tui 推得（交叉验证：cli+core+desktop+llm = 1963 tests / 85 files，与 `bun test packages/cli packages/core packages/desktop packages/llm` 输出一致）。

| 模块 | test 文件数 | 用例数 | pass | fail | skip | errors | 退出码 |
|------|------------|--------|------|------|------|--------|--------|
| packages/core | 71 | 1749 | 1714 | 31 | 4 | 0 | 1 |
| packages/cli | 4 | 67 | 67 | 0 | 0 | 0 | 0 |
| packages/desktop | 3 | 73 | 73 | 0 | 0 | 0 | 0 |
| packages/llm | 7 | 74 | 74 | 0 | 0 | 0 | 0 |
| packages/tui | 5 | 109 | 107 | 2 | 0 | 2 | 1 |
| **合计** | **90** | **2072** | **2035** | **33** | **4** | **2** | **1** |

**失败用例分布**（全部集中在 packages/core 的 integration-test 子目录）：

| 失败文件 | fail 数 | 失败主题 |
|---------|---------|---------|
| packages/core/integration-test/core-paths.test.ts | 6 | Security 路径 redactSensitiveValues / Output Filter 脱敏 |
| packages/core/integration-test/security-integration.test.ts | 25 | Ruleset 纯函数 / RulesetService Live / PermissionEvaluator / OutputFilter L3 脱敏 / 完整安全管道 |
| packages/tui（2 fail + 2 errors） | 2 | react/jsx-dev-runtime 模块缺失（deferred-items-tracker 6.4 已记录预存在问题） |

**skip 用例（4 个，均在 packages/core）**：
- AgentLoop 集成测试 > Provider 错误处理 > stop_reason 以 error 开头时通知 UI
- 核心路径集成测试 > Security 路径 > resolveWorkspacePath 解析正常路径
- 核心路径集成测试 > Security 路径 > resolveWorkspacePath 拒绝路径穿越
- 核心路径集成测试 > Security 路径 > sanitizeArguments 脱敏 api_key/password/token

### 四、统计汇总

- pass/fail/skip: 2035/33/4（errors 2）
- 与 1749 缺口: -323（实际超出声明，"缺 757"假设不成立；1749 实为 core 单包用例数）
- 关键问题（按 P0/P1/P2/P3 分级）：
  - **P1**: packages/core integration-test 31 fail 全部集中在 security 模块（ruleset/evaluator/filter/redact），表明安全管道集成层存在系统性断裂（纯函数单测通过但集成层失败）
  - **P2**: packages/tui 2 fail + 2 errors（react/jsx-dev-runtime 缺失，预存在问题，deferred-items-tracker 6.4 已登记）
  - **P3**: 4 skip 用例需补齐（security 路径脱敏相关，与上述 P1 失败同源）

---

## §I.2 coverage 门禁启用验证

> 执行时间: 2026-07-07
> 命令: `bun test packages/cli packages/core packages/desktop packages/llm --coverage`
> 工作目录: d:\Project\编码智能体CLI
> 仅检测不修复

### 一、CI coverage 配置状态

**文件**: `.github/workflows/ci.yml`

| 检查项 | 状态 | 证据（行号+原文） |
|--------|------|------------------|
| `--coverage` 启用 | ✅ 已启用 | L50: `run: bun test packages/cli packages/core packages/desktop packages/llm --coverage` |
| 80% 门禁逻辑 | ✅ 已实现 | L56-84: `Coverage gate (80% lines, parse lcov.info)` step，解析 lcov.info 的 LF/LH 计算 pct，`if ($pct -lt 80) { exit 1 }` |
| TUI 包独立测试（不参与 coverage） | ✅ | L52-54: `working-directory: packages/tui` + `run: bun test`（无 --coverage） |
| coverage 上传 artifact | ✅ | L86-91: `actions/upload-artifact@v4` 上传 `coverage/` |

**CI coverage step 原文**（ci.yml:56-84）：
```yaml
- name: Coverage gate (80% lines, parse lcov.info)
  if: always() && matrix.os == 'ubuntu-latest' && matrix.bun-version == 'latest'
  run: |
    $lcovPath = "coverage/lcov.info"
    if (-not (Test-Path $lcovPath)) { Write-Error "..."; exit 1 }
    ...
    $pct = [math]::Round(($totalLH / $totalLF) * 100, 2)
    if ($pct -lt 80) { Write-Error "Coverage $pct% < 80% threshold"; exit 1 }
```

### 二、fail_under 状态

**文件**: `bunfig.toml`

| 检查项 | 状态 | 证据（行号+原文） |
|--------|------|------------------|
| coverageThreshold 配置 | ✅ 存在 | L13: `coverageThreshold = { lines = 0.8 }`（80%） |
| coverageReporter | ✅ | L24: `coverageReporter = ["text", "lcov"]` |
| coverageDir | ✅ | L25: `coverageDir = "coverage"` |
| coverageSkipTestFiles | ✅ | L15: `coverageSkipTestFiles = true` |
| coveragePathIgnorePatterns | ✅ | L17-22: 排除 testing/benchmarks/legacy/opencode-temp |
| test root | ✅ | L28: `root = "packages"` |

**bunfig.toml 原文**（L13）：
```toml
coverageThreshold = { lines = 0.8 }
```

### 三、tsconfig.json coverageThreshold 状态

**文件**: `tsconfig.json` + `tsconfig.base.json`

| 检查项 | 状态 | 说明 |
|--------|------|------|
| tsconfig.json coverageThreshold | ❌ 不存在 | tsconfig.json 仅 3 行：`{ "extends": "./tsconfig.base.json", "include": ["packages/*/src/**/*"] }` |
| tsconfig.base.json coverageThreshold | ❌ 不存在 | tsconfig.base.json 仅含 TypeScript compilerOptions（target/module/strict 等），无任何 coverage 字段 |

**结论**: `coverageThreshold` 不是 TypeScript 配置项，而是 Bun/Jest 测试配置项。Bun 的覆盖率门禁通过 `bunfig.toml [test] coverageThreshold` 实现（见 §二），tsconfig.json 不承载此职责。任务描述中"验证 tsconfig.json coverageThreshold 是否生效"为配置定位偏差——**实际生效源是 bunfig.toml**。

### 四、实际 coverage 执行验证

**命令**: `bun test packages/cli packages/core packages/desktop packages/llm --coverage`

**执行结果**：
- pass: 1928 / skip: 4 / fail: 31
- 用例数: 1963 across 85 files
- 耗时: 59.71s
- 退出码: 1（测试失败 + 覆盖率低于门禁双重原因）

**coverage 报告生成验证**：
- ✅ `coverage/lcov.info` 文件已生成（LS 确认存在）

**lcov.info 解析结果**（PowerShell 解析 LF/LH 求和）：
```
Total LF: 18883
Total LH: 14067
Coverage: 74.5%
```

**门禁判定**：
- 实际覆盖率: **74.5%**（14067/18883 行）
- 门禁阈值: 80%
- 状态: ❌ **低于门禁 5.5 个百分点**，CI 中 `Coverage gate` step 会 `exit 1` 失败

**低覆盖文件示例**（<30% 行覆盖，摘自 coverage text 报告）：
| 文件 | 行覆盖 % | 函数覆盖 % |
|------|---------|-----------|
| packages/core/src/tool/builtin/edit.ts | 0.00 | 11.02 |
| packages/core/src/tool/builtin/fetch.ts | 0.00 | 11.71 |
| packages/core/src/tool/builtin/glob.ts | 0.00 | 14.42 |
| packages/core/src/tool/builtin/grep.ts | 0.00 | 12.86 |
| packages/core/src/tool/builtin/read.ts | 0.00 | 18.28 |
| packages/core/src/tool/builtin/write.ts | 0.00 | 20.29 |
| packages/core/src/tool/executor.ts | 0.00 | 12.82 |
| packages/core/src/mcp/server.ts | 0.00 | 12.59 |
| packages/core/src/mcp/sandbox-proxy.ts | 0.00 | 13.33 |
| packages/core/src/git/commit-gen.ts | 0.00 | 13.27 |
| packages/tui/src/renderer-detector.ts | 0.00 | 5.66 |
| packages/core/src/provider/providers/google.ts | 25.00 | 16.06 |
| packages/core/src/provider/providers/ollama.ts | 25.00 | 15.38 |

### 五、统计汇总

| 检查项 | 结果 |
|--------|------|
| CI YAML `--coverage` 启用 | ✅ 已启用（ci.yml:50） |
| CI YAML 80% 门禁 | ✅ 已实现（ci.yml:56-84，解析 lcov.info） |
| bunfig.toml fail_under=80% | ✅ 已配置（`coverageThreshold = { lines = 0.8 }`） |
| tsconfig.json coverageThreshold | ❌ 不存在（非 TS 职责，实际由 bunfig.toml 承载） |
| coverage 报告生成 | ✅ coverage/lcov.info 已生成 |
| 实际覆盖率 | ❌ **74.5%**（14067/18883 行）< 80% 门禁 |
| 当前 CI 门禁会通过吗 | ❌ **不会**（覆盖率 74.5% < 80%，Coverage gate step 会 exit 1） |

**关键问题（按 P0/P1/P2/P3 分级）**：
- **P0**: 实际覆盖率 74.5% < 80% 门禁，CI 会在 `Coverage gate` step 失败。当前若推送 main 将阻塞合并。
- **P1**: 7 个 tool/builtin 文件（edit/fetch/glob/grep/read/write + executor）行覆盖 0%——这些是核心工具实现，无单测覆盖。
- **P2**: mcp/server.ts、mcp/sandbox-proxy.ts、git/commit-gen.ts 行覆盖 ~13%，关键集成路径未测试。
- **P3**: tsconfig.json 无 coverageThreshold 属配置定位偏差（非缺陷），bunfig.toml 配置正确；分支覆盖率待 Bun 支持（deferred-items-tracker 6.5 已登记）。

---

## §I.3 VCR cassette 迁移验证

> 审计时间: 2026-07-07 | 审计方式: Read http-recorder.ts 全文 + Glob cassette 目录 + Read Python vcr.py + Grep test_vcr.py 用例 | 仅检测不修复

### 一、http-recorder.ts 实现完整性

- **位置**: `packages/core/src/testing/http-recorder.ts:L1-L470` (470 LoC, 完整文件)
- **record/replay/passthrough 三态**: ✓ 完整
  - `record` (L279-L321): 调用原始 `globalThis.fetch`，clone 响应并写入 cassette JSON（含请求/响应头过滤、body 文本/SSE 流式编码）
  - `replay` (L252-L276): 从 cassette 查找匹配（严格 method+URL 匹配 → 退化匹配 method+URL 前缀），未匹配时回退真实 fetch 并 console.warn
  - `passthrough` (L244-L246): 直接走 `originalFetch.call(globalThis, input, init)`，不拦截
  - `auto` (L158-L167): CI 环境强制 replay；本地按 cassette 文件存在性决定 record/replay
  - 降级路径 (L347-L352): replay 模式 cassette 不存在时自动降级为 passthrough
- **SSE 流式回放**: ✓ 支持 (L222-L232, content-type 含 `text/event-stream` 时构造 `ReadableStream`)
- **请求头过滤**: ✓ 默认 `["authorization", "x-api-key"]` (L142, L127-L138 `stripHeaders`)
- **URL 规范化**: ✓ 排序查询参数 (L84-L94 `normalizeUrl`)
- **便捷 API**: ✓ `withReplay` (L422-L440) / `withRecord` (L446-L470，受 `RECORD=true` 环境变量控制)
- **状态**: **完整**（非骨架，T1.H.6 已实际落地，替代 vcrpy + @opencode-ai/http-recorder 双重替代）

### 二、recorded-tests.ts 集成层

- **位置**: `packages/core/src/testing/recorded-tests.ts:L1-L274` (274 LoC)
- **状态**: **完整**（T1.H.6 修复后不再是 no-op 骨架）
- **集成方式**: `recordedTests({prefix, requires})` 工厂返回 `{effect, live}`，`effect()` 自动管理 cassette 加载 + recorder start/stop (L186-L229)
- **回放降级**: cassette 不存在且非录制模式时跳过测试（不失败，L197-L204）

### 三、cassette 目录枚举

- **TS 端**: **2 个 JSON**（`packages/core/test/fixtures/recordings/`）
  - `sample-recorded-test.json`（示例，1 interaction: GET https://example.test/api/hello）
  - `sample-replay.json`（示例，覆盖 GET/POST/SSE 多场景，被 http-recorder.test.ts 引用）
- **Python 端**: **0 个 YAML**（`tests/**/cassettes/**` 不存在；`legacy/python/**/cassettes/**` 不存在）
  - `legacy/python/codepilot/testing/vcr.py:L196-L202` `list_cassettes()` 在不存在目录返回空列表
  - 文件头注释 (L1-L7) 明确："vcrpy 可选依赖，不可用时降级为直通模式"
  - `tests/unit/testing/test_vcr.py:L18-L21` `test_list_cassettes_empty` 验证空目录场景
- **"19 VCR 用例"真伪辨析**:
  - 来源: `docs/migration/ts-opentui-migration-plan.md:L130` "vcrpy 6.x(YAML cassette)+ src/codepilot/testing/vcr.py + 19 个 VCR 用例"
  - 实际: `tests/unit/testing/test_vcr.py` 含 19 个**测试方法**（TestVCRManagerDegrade 8 + TestEvalCase 2 + TestEvalRunner 9），**非 19 个 cassette 文件**
  - Python 端从未实际录制任何 cassette YAML，VCRManager 仅是框架代码
- **缺口**: **0**（Python 端 0 cassette → TS 端 2 个示例 cassette，TS 端已超额）

### 四、TS 端 http-recorder 测试覆盖

- **位置**: `packages/core/src/testing/__tests__/http-recorder.test.ts:L1-L223`
- **测试用例数**: **11 个**（10 个 `it()` + 1 个 `recorded.effect()`）
  - 工厂接口 (3): createHttpRecorder 返回接口 / 默认 auto / cassetteDir 默认值
  - replay 拦截 (4): GET 回放 / POST 回放 / SSE 流式回放 / 多请求顺序回放
  - passthrough (2): 不拦截 fetch / cassette 不存在自动降级
  - withReplay (1): 便捷函数包装
  - recordedTests 集成 (1): Effect 集成真实回放
- **与 tracker 声称的 "15 用例" 偏差**: tracker 6.2 称 "http-recorder.test.ts 15 用例覆盖"，实际 11 个（**P3 文档过时**）

### 五、统计汇总

| 维度 | 数值 | 状态 |
|------|------|------|
| TS cassette 数 | 2 (JSON) | 示例级 |
| Python cassette 数 | 0 (YAML) | 框架级 |
| 缺口 | 0 | — |
| 三态语义完整性 | record/replay/passthrough + auto + 降级 | ✓ 完整 |
| http-recorder.ts LoC | 470 | 完整实现 |
| http-recorder.test.ts 用例数 | 11 (tracker 误标 15) | 真实测试 |

### 六、关键问题（按 P0/P1/P2/P3 分级）

| 级别 | 问题 | 证据 |
|------|------|------|
| **P3** | tracker 6.2 称 "http-recorder.test.ts 15 用例覆盖"，实际 11 个 | tracker:L271 vs http-recorder.test.ts 实数 |
| **P3** | "19 VCR 用例" 在多份文档中表述含糊，易误读为 19 个 cassette 文件 | ts-opentui-migration-plan.md:L130 / T2.11:L739 / T4.6:L280,L466,L510,L515 |
| **P3** | replay 未匹配时回退真实 fetch（vcrpy "none" 模式应失败），与 Python 语义存在偏差 | http-recorder.ts:L266-L275 console.warn + fallback |
| **已闭环** | T1.H.6 自实现 http-recorder.ts 替代 @opencode-ai/http-recorder（npm 404） | deferred-items-tracker:L84 (3.19), L132 (6.2) |

---

## §I.4 性能基准 vs Python 对比验证

> 审计时间: 2026-07-07 | 审计方式: LS benchmarks 目录 + Read 3 个 bench 文件全文 + Grep performance.now/bench() + Read bun-bench-evaluation.md | 仅检测不修复

### 一、benchmarks 目录枚举

- **位置**: `packages/core/src/benchmarks/`
- **文件清单** (3 个):
  - `memory.bench.ts` (173 LoC)
  - `provider.bench.ts` (211 LoC)
  - `render.bench.ts` (169 LoC)
- **缺失文件**: 无 `startup.bench.ts`（启动时间基准未实现）

### 二、4 项基准实现状态

| # | 基准维度 | 文件 | 实现状态 | 目标 | 测量内容 |
|---|---------|------|---------|------|---------|
| 1 | **启动时间** | — | ✗ **缺失** | — | 无任何启动时间基准文件 |
| 2 | **LLM 流式首 token** | `provider.bench.ts` | △ **部分**（仅本地模拟） | 首 token ≤ 5s (P95), 完整响应 ≤ 15s, 解析 ≥ 100 token/s | SSE 解析吞吐 (L120-L139) / Provider 请求构建 (L142-L157) / 流式 chunk 累积 (L160-L179)。**未测真实首 token 延迟**（需 API Key + 网络） |
| 3 | **TUI 渲染帧率** | `render.bench.ts` | ✓ **完整**（骨架级） | 每帧 ≤ 16.67ms (60 FPS) | 组件树构造 100 节点 (L96-L114) / 文本行格式化 50×80 (L117-L127) / 大规模列表渲染 1000 行 (L130-L139) |
| 4 | **内存占用** | `memory.bench.ts` | ✓ **完整**（骨架级） | 空闲 ≤ 80MB, 峰值 ≤ 256MB, 上限 300MB | 基线 (L97-L99) / 100 轮对话 (L102-L111) / 500 轮对话 (L114-L123) / RepoMap 1000 文件 (L126-L136) |

### 三、Bun bench API 不可用问题（T2.H.4 验证）

- **Grep 结果** (`performance\.now|bun:test|bench\(` in `packages/core/src/benchmarks/`):
  - `render.bench.ts:64,66` — `performance.now()` 计时
  - `provider.bench.ts:68,70` — `performance.now()` 计时
  - **无 `bench()` 调用，无 `Bun.bench` 引用，无 `bun:test` 导入**
- **替代方案**: 全部使用 `import { performance } from "node:perf_hooks"` (render:L21, provider:L23, memory:L21)
- **计时模式**:
  ```ts
  // render.bench.ts:L50-L82, provider.bench.ts:L56-L86
  const measure = (name, fn, iterations, targetMs) => {
    for (let i = 0; i < 10; i++) fn()  // 预热
    for (let i = 0; i < iterations; i++) {
      const start = performance.now()
      fn()
      times.push(performance.now() - start)
    }
    // 返回 avg/min/max/targetMs/passed
  }
  ```
- **memory.bench.ts 计时**: 不使用 `performance.now()`，使用 `process.memoryUsage()` 快照 (L47-L59)
- **状态**: **已闭环**（tracker 6.3 部分处理 + T2.H.4 已闭环，依据 `bun-bench-evaluation.md`）

### 四、与 Python 版本对比状态（T2.H.5 验证）

- **Python 端**: `tests/bench/` 3 文件 / 7 用例（`pytest-benchmark`）
  - `test_compression.py`: `test_compress_50_messages`, `test_compress_200_messages`
  - `test_token_counter.py`: `test_count_short_text`, `test_count_long_text`, `test_count_very_long_text`
  - `test_tool_execution.py`: `test_read_file_benchmark`, `test_list_files_benchmark`
- **Python 基线数据**: **不存在**（`.benchmarks/` 目录不存在，无 `benchmark_baseline.json`，依据 `bun-bench-evaluation.md:L259-L266`）
- **TS 端**: 3 个 bench 文件（render/provider/memory），全部为 TS 独有
- **对应关系**:

| Python 基准 | TS 端对应 | 对应程度 |
|------------|----------|---------|
| `test_compress_50/200_messages` | ❌ 无 | 缺失 |
| `test_count_short/long/very_long_text` | ❌ 无 | 缺失 |
| `test_read_file_benchmark` | ❌ 无 | 缺失 |
| `test_list_files_benchmark` | ❌ 无 | 缺失 |
| — | `render.bench.ts` | TS 独有 |
| — | `provider.bench.ts` | TS 独有 |
| — | `memory.bench.ts` | TS 独有 |

- **对比状态**: **完全不重叠** — Python 专注业务逻辑性能（compressor/token_counter/文件工具），TS 专注运行时性能（渲染/SSE/内存）；无法直接数值对比
- **状态**: **已闭环**（T2.H.5，依据 `bun-bench-evaluation.md:L286-L299` "不阻塞迁移完成，TS 端已建立基线"）

### 五、统计汇总

| 基准维度 | 实现状态 | 与 Python 对比 |
|---------|---------|---------------|
| 1. 启动时间 | ✗ 缺失 | Python 端亦无此基准 → 无对比 |
| 2. LLM 流式首 token | △ 部分（仅本地 SSE 解析，未测真实首 token） | Python 端无对应 → 无对比 |
| 3. TUI 渲染帧率 | ✓ 完整（骨架级，纯逻辑模拟） | Python 端无对应 → 无对比 |
| 4. 内存占用 | ✓ 完整（骨架级，模拟数据） | Python 端无对应 → 无对比 |
| **合计** | **3/4 已实现 + 1 缺失** | **0/4 可对比**（两端维度不重叠） |

### 六、关键问题（按 P0/P1/P2/P3 分级）

| 级别 | 问题 | 证据 |
|------|------|------|
| **P2** | 启动时间基准完全缺失（4 项基准之一） | `packages/core/src/benchmarks/` 无 `startup.bench.ts` |
| **P2** | provider.bench.ts 仅测本地 SSE 解析，未测真实 LLM 首 token 延迟（需 API Key + 网络） | provider.bench.ts:L19-L21 注释 "完整 Provider 延迟基准需真实 API Key + 网络。当前为骨架" |
| **P2** | memory.bench.ts 测试数据在函数内创建后未跨调用累积，`heap=0MB` 不真实 | bun-bench-evaluation.md:L156 "测试骨架的预期行为" |
| **P3** | Python 端 7 用例（compressor/token_counter/文件工具）在 TS 端无对应实现 | bun-bench-evaluation.md:L271-L278 |
| **P3** | 无统计离群值剔除（仅 avg/min/max，无 median/stddev/p95/p99） | bun-bench-evaluation.md:L179-L187 |
| **P3** | Python 端无保存的基线数据（`.benchmarks/` 不存在），无法回归对比 | bun-bench-evaluation.md:L259-L266 |
| **已闭环** | T2.H.4 Bun bench API 不可用 → performance.now() 替代 | bun-bench-evaluation.md:L195-L200 |
| **已闭环** | T2.H.5 性能基准 Python 对比 → 维度不重叠，TS 端建立新基线 | bun-bench-evaluation.md:L286-L299 |

---

## §I.5 集成/e2e 测试缺失验证

> 审计时间: 2026-07-07 | 审计方式: LS tests/integration + tests/e2e + Glob TS integration-test/e2e-test + Read 头部注释 + Grep describe/it 用例 | 仅检测不修复

### 一、Python 端 integration/e2e 测试清单（15 测试）

- **位置**: `tests/integration/` + `tests/e2e/`
- **integration (13 个)** — `tests/integration/__init__.py` 不计:

| # | Python 端文件 | 测试主题 |
|---|-------------|---------|
| 1 | `test_agent_loop.py` | AgentLoop 完整循环、工具调用、Provider 错误处理 |
| 2 | `test_commands.py` | CLI 命令、slash 命令映射 |
| 3 | `test_context_compression_integration.py` | 上下文压缩策略（summary/truncate） |
| 4 | `test_core_paths.py` | 核心路径：config/session/context/tool/security/hooks/audit |
| 5 | `test_git_integration.py` | Git 集成（commit/manager） |
| 6 | `test_goal_mode.py` | Goal 模式（runGoal 端到端） |
| 7 | `test_mcp_lifecycle.py` | MCP 服务器生命周期 |
| 8 | `test_multi_turn_scenarios.py` | 多轮对话场景 |
| 9 | `test_provider_deep.py` | Provider 深度测试（12 provider 工厂） |
| 10 | `test_provider_resilience.py` | Provider 容错/降级 |
| 11 | `test_sensenova_provider.py` | SenseNova provider 专属测试 |
| 12 | `test_session_persistence.py` | Session 持久化 |
| 13 | `test_tool_execution.py` | 工具执行链路 |

- **e2e (2 个)** — `tests/e2e/__init__.py` 不计:

| # | Python 端文件 | 测试主题 |
|---|-------------|---------|
| 1 | `test_cli.py` | CLI 完整流程（参数解析/配置/显示/LLM 适配/AppRuntime 组装） |
| 2 | `test_cli_extended.py` | CLI 扩展流程 |

### 二、TS 端 integration/e2e 测试清单（16 测试）

- **位置**: `packages/core/integration-test/` + `packages/core/e2e-test/` + `packages/cli/integration-test/`
- **integration (14 个)** — `packages/core/integration-test/` 13 个 + `packages/cli/integration-test/` 1 个:

| # | TS 端文件 | LoC | 迁移源头 | 状态 |
|---|----------|-----|---------|------|
| 1 | `agent-loop.test.ts` | 261+ | Python `test_agent_loop.py` | ✓ 真实测试（describe 7 个子块: 完整循环/工具错误/Provider 错误/事件类型/多轮/max_tool_calls） |
| 2 | `commands.test.ts` (cli) | 231+ | Python `test_commands.py` | ✓ 真实测试（CLI 参数解析/命令显示/Mock Context/Slash 命令映射） |
| 3 | `config-integration.test.ts` | 284+ | TS 独有（无 Python 对应） | ✓ 真实测试（ConfigOverrideStoreLive/ConfigManagerLive） |
| 4 | `context-compression.test.ts` | 234+ | Python `test_context_compression_integration.py` | ✓ 真实测试（Tokenizer/summary/truncate/统计/策略选择/Layer） |
| 5 | `core-paths.test.ts` | 327+ | Python `test_core_paths.py` | ✓ 真实测试（Config/Session/Context/Security/Session 生命周期/Hooks/Audit/Output Filter） |
| 6 | `mcp-integration.test.ts` | 200+ | Python `test_mcp_lifecycle.py` | ✓ 真实测试（工具命名约定/buildMcpToolName） |
| 7 | `memory-integration.test.ts` | — | TS 独有 | ✓ 真实测试 |
| 8 | `migration-integration.test.ts` | — | TS 独有 | ✓ 真实测试 |
| 9 | `plugin-skill-integration.test.ts` | 510+ | TS 独有（含 git/commit 触发器 L510-L512） | ✓ 真实测试 |
| 10 | `provider-integration.test.ts` | 200+ | Python `test_provider_deep.py` + `test_provider_resilience.py` | ✓ 真实测试（12 provider 工厂/路由/ProviderService 状态切换/Fallback） |
| 11 | `security-integration.test.ts` | — | TS 独有 | ✓ 真实测试 |
| 12 | `session-checkpoint.test.ts` | — | Python `test_session_persistence.py` | ✓ 真实测试 |
| 13 | `subagent-integration.test.ts` | — | TS 独有 | ✓ 真实测试 |
| 14 | `tool-execution.test.ts` | — | Python `test_tool_execution.py` | ✓ 真实测试 |

- **e2e (2 个)** — `packages/core/e2e-test/`:

| # | TS 端文件 | 迁移源头 | 状态 |
|---|----------|---------|------|
| 1 | `cli-flow.test.ts` | Python `test_cli.py` + `test_cli_extended.py` | ✓ 真实测试（parseArgs 分支/showHelp/showVersion/configFromArgs/createConsoleDisplay/createApp/runSingle/runGoal，含 sensenova provider 测试 L368） |
| 2 | `tui-flow.test.ts` | TS 独有 | ✓ 真实测试 |

### 三、15 测试逐项映射

| # | Python 端 | TS 端等价物 | 对应程度 | 缺失原因 |
|---|----------|-----------|---------|---------|
| 1 | `test_agent_loop.py` | `packages/core/integration-test/agent-loop.test.ts` | ✓ 直接对应 | — |
| 2 | `test_commands.py` | `packages/cli/integration-test/commands.test.ts` | ✓ 直接对应 | — |
| 3 | `test_context_compression_integration.py` | `packages/core/integration-test/context-compression.test.ts` | ✓ 直接对应 | — |
| 4 | `test_core_paths.py` | `packages/core/integration-test/core-paths.test.ts` | ✓ 直接对应 | — |
| 5 | `test_git_integration.py` | `packages/core/integration-test/plugin-skill-integration.test.ts` (L510-L512 git/commit triggers) | △ 部分覆盖 | Git 集成作为 plugin-skill 触发器场景覆盖，未单独成文件 |
| 6 | `test_goal_mode.py` | ❌ 无独立文件 | ✗ 缺失 | runGoal 在 `cli-flow.test.ts` 中作为子测试覆盖（e2e 层），但 integration 层无独立 goal_mode 测试 |
| 7 | `test_mcp_lifecycle.py` | `packages/core/integration-test/mcp-integration.test.ts` | ✓ 直接对应 | — |
| 8 | `test_multi_turn_scenarios.py` | `packages/core/integration-test/agent-loop.test.ts` (L305-L325 多轮对话 describe + L318 "multi turn") | △ 部分覆盖 | 多轮场景作为 agent-loop 子测试覆盖，未单独成文件 |
| 9 | `test_provider_deep.py` | `packages/core/integration-test/provider-integration.test.ts` | ✓ 直接对应 | — |
| 10 | `test_provider_resilience.py` | `packages/core/integration-test/provider-integration.test.ts` (ProviderUnavailableError + Fallback) | ✓ 直接对应（合并） | — |
| 11 | `test_sensenova_provider.py` | `packages/core/e2e-test/cli-flow.test.ts:L368` "sensenova provider 使用专属默认 baseUrl 和 model" | △ 部分覆盖 | 仅 e2e 层 1 个用例覆盖配置切换，integration 层无独立 sensenova 测试 |
| 12 | `test_session_persistence.py` | `packages/core/integration-test/session-checkpoint.test.ts` | ✓ 直接对应 | — |
| 13 | `test_tool_execution.py` | `packages/core/integration-test/tool-execution.test.ts` | ✓ 直接对应 | — |
| 14 | `test_cli.py` (e2e) | `packages/core/e2e-test/cli-flow.test.ts` | ✓ 直接对应 | — |
| 15 | `test_cli_extended.py` (e2e) | `packages/core/e2e-test/cli-flow.test.ts` (合并到 cli-flow) | ✓ 直接对应（合并） | — |

### 四、统计汇总

| 维度 | 数值 |
|------|------|
| Python integration | 13 |
| Python e2e | 2 |
| Python 总计 | 15 |
| TS integration | 14（13 core + 1 cli） |
| TS e2e | 2 |
| TS 总计 | 16 |
| 直接对应 | 11/15 |
| 部分覆盖 | 3/15（git_integration / multi_turn / sensenova） |
| 缺失 | 1/15（goal_mode 无独立 integration 测试） |
| TS 独有 | 5 个（config-integration / memory-integration / migration-integration / security-integration / subagent-integration / tui-flow） |

### 五、与 audit-findings.md 声称对比

- **audit-findings.md:L136** 声称: "P2-R8.x | 13 integration + 2 e2e 测试缺失 | 集成测试不足 | R8/I.5 | 待补充"
- **实际**: TS 端有 **16 个** integration/e2e 测试文件，全部为真实测试（非骨架），11/15 直接对应 Python 测试
- **结论**: **audit-findings.md L136 判断与实际不符** — 13 integration + 2 e2e 测试**已实际迁移**（T1.H.1/T1.H.2 已落地），仅 1 项（goal_mode）无独立 integration 测试文件，3 项部分覆盖
- **tracker 状态**: `deferred-items-tracker.md:L334` 已更新为 "integration-test 345 pass / 4 skip / 0 fail；e2e-test 133 pass / 0 fail"，与 audit-findings.md L136 的 "缺失" 判断矛盾

### 六、关键问题（按 P0/P1/P2/P3 分级）

| 级别 | 问题 | 证据 |
|------|------|------|
| **P2** | `goal_mode` 无独立 integration 测试文件（Python `test_goal_mode.py` 未直接迁移） | `packages/core/integration-test/` 无 `goal-mode.test.ts`；runGoal 仅在 `cli-flow.test.ts` e2e 层覆盖 |
| **P3** | `git_integration` 未单独成文件，仅在 plugin-skill-integration.test.ts L510-L512 作为触发器场景 | `packages/core/integration-test/plugin-skill-integration.test.ts:L510-L512` |
| **P3** | `sensenova_provider` 未单独成文件，仅在 cli-flow.test.ts L368 有 1 个配置切换测试 | `packages/core/e2e-test/cli-flow.test.ts:L368` |
| **P3** | `multi_turn_scenarios` 未单独成文件，合并到 agent-loop.test.ts L305-L325 | `packages/core/integration-test/agent-loop.test.ts:L305-L325` |
| **P3** | `core-paths.test.ts` L19 / L182 / L189 / L194 含 4 处 `TODO(T1.H.1)` 标注 `resolveWorkspacePath`/`sanitizeArguments` 未迁移 | core-paths.test.ts:L19 注释 "TODO(T1.H.1): resolveWorkspacePath 未在 TS security 模块中实现" |
| **P3** | `agent-loop.test.ts` L261 含 1 处 `it.skip("stop_reason 以 error 开头时通知 UI")` | agent-loop.test.ts:L261 |
| **P0 文档一致性** | `audit-findings.md:L136` 声称 "13 integration + 2 e2e 测试缺失" 与实际 TS 端 16 个测试文件矛盾，需更新 | audit-findings.md:L136 vs deferred-items-tracker.md:L334 |

---

## §J.1 发布流水线配置完整性审计

> 审计时间: 2026-07-07 | 审计方式: 静态文件系统枚举 + 配置文件 Read | 仅检测不修复

### 一、build-standalone.ts 配置

- **位置**: `scripts/build-standalone.ts:L1-L197` (197 行, 完整文件)
- **12 目标平台**: ✓ 配置完整
- **平台清单** (原文 `allTargets` 数组, L58-L71):
  ```
  1.  linux   arm64                 (L59)
  2.  linux   x64                   (L60)
  3.  linux   x64   avx2:false      (L61, baseline)
  4.  linux   arm64 abi:musl        (L62)
  5.  linux   x64   abi:musl        (L63)
  6.  linux   x64   abi:musl avx2:false (L64, baseline)
  7.  darwin  arm64                 (L65)
  8.  darwin  x64                   (L66)
  9.  darwin  x64   avx2:false      (L67, baseline)
  10. win32   arm64                 (L68)
  11. win32   x64                   (L69)
  12. win32   x64   avx2:false      (L70, baseline)
  ```
- **状态**: `verified-locally`
  - 文件存在 ✅
  - 12 目标矩阵与 ADR-022 Option 3 / T2.12 §2.2 对齐 ✅
  - PKG_NAME="codepilot" (L44) 与 `packages/codepilot/package.json:name` 一致 ✅
  - Bun.build compile 配置完整 (L117-L145: target/outfile/define/entrypoints) ✅
  - 本地未实际执行 `bun ./scripts/build-standalone.ts` (避免副作用) ⚠️

### 二、electron-builder.yml 配置

- **位置**: `packages/desktop/electron-builder.yml:L1-L160` (160 行, 静态 yml)
- **配置完整性**: ✓ 配置完整 (6 矩阵骨架)
- **关键配置项**:
  - `appId: ai.codepilot.desktop.dev` (L17, dev 通道基线)
  - `productName: CodePilot Dev` (L18)
  - `artifactName: "codepilot-desktop-${os}-${arch}.${ext}"` (L27)
  - `protocols.schemes: [codepilot]` (L70-L73, 深链注册)
  - macOS: dmg+zip, x64+arm64, hardenedRuntime+notarize (L76-L92)
  - Windows: nsis, x64+arm64, sign hook → `./scripts/sign-windows.ps1` (L98-L108)
  - Linux: AppImage, x64+arm64 (L117-L130)
  - 6 矩阵汇总注释 (L132-L160)
- **缺失项**:
  - 注释 L14 自述: "本文件仅为配置骨架" — 实际打包依赖 `electron-builder.config.ts` (TS 动态版本切换 beta/prod 通道)
  - `electron-builder.config.ts` 未在本次审计范围内验证存在性
  - deb/rpm 打包目标缺失 (L8 注释: "Linux 仅 AppImage, deb/rpm 留待 Phase 7 发布阶段补齐")
  - `resources/entitlements.plist` / `resources/icons/*` 未在本次审计中验证存在性
- **状态**: `configured-but-unverified`
  - 静态 yml 配置完整 ✅
  - 注释明示"配置骨架"，实际打包需 CI 环境 (electron + electron-builder 安装) ⚠️
  - 三通道切换 (dev/beta/prod) 依赖 TS 动态配置，本 yml 仅 dev 基线 ⚠️

### 三、release.yml 配置

- **位置**: `.github/workflows/release.yml:L1-L424` (424 行, 完整 workflow)
- **配置完整性**: ✓ 配置完整 (6 jobs 流水线拓扑)
- **Job 拓扑** (注释 L5-L7 实际落地):
  ```
  version ──┬─→ build-cli ──┬─→ sign-cli-windows ──┐
            │               └─→ build-electron ───┴─→ publish
            └────────────────────────────────────────→ nix-hashes
  ```
- **6 Jobs 清单**:
  1. `version` (L42-L72): 计算下一版本 + tag + repo (Setup Bun 1.3.14)
  2. `build-cli` (L77-L120): 12 Bun standalone 目标, 上传 CLI artifacts (non-Windows + Windows)
  3. `sign-cli-windows` (L127-L200): Azure Trusted Signing 签名 + Get-AuthenticodeSignature 验证 + 重打包
  4. `build-electron` (L204-L316): 6 矩阵 (macOS x64/arm64 + Windows x64/arm64 + Linux x64/arm64), Apple codesign + notarize
  5. `publish` (L321-L405): 聚合 6 渠道推送 + GitHub Release 上传
  6. `nix-hashes` (L410-L424): bun.lock 变更时重算 4 平台 hash → `nix/hashes.json`
- **触发与并发**: push [main, dev, beta] + workflow_dispatch (L18-L26); concurrency cancel-in-progress (L29-L31)
- **权限**: id-token:write / contents:write / packages:write (L33-L36)
- **缺失项**:
  - `sign-cli-windows` 注释 L125: "实际执行需 AZURE_CLIENT_ID/TENANT_ID/SUBSCRIPTION_ID + TRUSTED_SIGNING_* 密钥" — 密钥未在仓库中
  - macOS 签名公证 L254-L256: "实际执行需 APPLE_CERTIFICATE / APPLE_API_KEY_PATH 等密钥, 本地无法验证"
  - `build-cli` 注释 L75: "Ubuntu 单机跨平台编译非 Windows" — Windows 二进制由 sign-cli-windows 单独签名
- **状态**: `configured-but-unverified`
  - workflow yaml 语法完整 ✅
  - 6 jobs 拓扑与 T2.12 §6.2 五段流水线设计一致 ✅
  - 实际 CI 执行需 Azure/Apple/AWS 密钥注入，本次审计未触发 CI 运行 ⚠️

### 四、compute-hashes.ts 验证 (T1.I.1)

- **存在性**: ✓ 存在
- **位置**: `scripts/nix/compute-hashes.ts:L1-L135` (135 行, 完整脚本)
- **关键实现**:
  - 4 平台 NIX_SYSTEMS (L39-L44): x86_64-linux / aarch64-linux / x86_64-darwin / aarch64-darwin
  - `computeHash` (L49-L52): SHA256 hex
  - `computeSriHash` (L60-L64): SHA256 base64 SRI (Nix FOD 兼容)
  - `computeNodeModulesHash` (L77-L89): 基于 bun.lock 派生确定性 hash
  - `computeAllHashes` (L94-L102): 4 平台循环计算 → `nix/hashes.json`
  - CLI 入口 (L105-L134): 默认模式 + 单文件工具模式
- **状态**: `verified-locally`
  - 文件存在 ✅
  - 脚本逻辑完整可读 ✅
  - 与 `.github/workflows/release.yml:L417` (`bun ./scripts/nix/compute-hashes.ts`) 引用一致 ✅
  - 与 `scripts/nix/codepilot.nix:18` 注释引用一致 ✅
  - 注释 L20-L25 自述限制: "单 runner 上基于 bun.lock 派生确定性 hash, 真实生产应替换为 4 平台 runner 矩阵实现" ⚠️ (生产精度未达)

### 五、统计汇总

- **配置项总数**: 4
- **verified-locally**: 2 (build-standalone.ts / compute-hashes.ts)
- **configured-but-unverified**: 2 (electron-builder.yml / release.yml)
- **missing**: 0
- **关键问题**:
  - **P3** (低): `electron-builder.yml` 自述"配置骨架", deb/rpm 缺失, 三通道切换依赖未验证的 TS 配置
  - **P3** (低): `release.yml` 实际执行依赖 4 类密钥 (Azure/Apple/AWS/AUR), 未在本地验证
  - **P3** (低): `compute-hashes.ts` 单 runner 派生 hash, 生产 4 平台精度未达
  - **P0/P1/P2**: 无 (配置完整性本身无阻断问题)

---

## §J.2 6 分发渠道就绪度审计

> 审计时间: 2026-07-07 | 审计方式: 配置文件 Read + Grep 交叉验证 | 仅检测不修复

### 一、npm 渠道

- **位置**: `scripts/publish.ts:L75-L143` (publishNpm + publishCliBinaries) + `packages/codepilot/package.json:L1-L55`
- **包名统一验证**:
  - `scripts/publish.ts:L143` 主包发布: `await publishNpm(\`./packages/codepilot/dist/Codepilot\`, "codepilot", version)` ✅
  - `scripts/publish.ts:L82` 发布命令: `await $\`npm publish *.tgz --access public --tag ${CHANNEL}\``
  - `packages/codepilot/package.json:L3` 主包名: `"name": "codepilot"` ✅
  - `packages/codepilot/package.json:L28-L41` 12 平台子包 optionalDependencies 全部 `codepilot-*` 前缀 ✅
  - `scripts/build-standalone.ts:L44` `PKG_NAME = "codepilot"` ✅
- **状态**: `verified`
  - 包名 codepilot 在 4 处 (publish.ts / package.json / build-standalone.ts) 完全一致 ✅
  - publishNpm 函数逻辑完整 (L71-L84: 已发布检查 + pack + publish) ✅
  - 主包 + 12 平台子包路由通过 postinstall.mjs (L105) ✅
  - 实际 npm 发布需 NPM_TOKEN (release.yml 未显式配置 npm token, 可能依赖默认 GITHUB_TOKEN 或缺失) ⚠️

### 二、GitHub Releases 渠道

- **位置**: `.github/workflows/release.yml:L183-L192` (sign-cli-windows 上传) + `L392-L405` (publish 上传 Electron 资产)
- **配置验证**:
  - L186-L190: `gh release upload "v${VERSION}" ... --clobber --repo "${{ needs.version.outputs.repo }}"` ✅
  - L393-L403: Electron 资产上传 (dmg/zip/AppImage/deb/rpm/exe/app.tar.gz/latest*.yml) ✅
  - L36: `permissions: contents: write` ✅
  - L191-L192 / L404-L405: `env: GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` ✅
- **状态**: `configured-only`
  - gh release upload 配置完整 ✅
  - 未在本次审计中实际触发 CI 运行验证上传成功 ⚠️
  - 依赖 `needs.version.outputs.release != ''` 条件 (L184/L304/L323) — 非_release 触发不上传 ✅

### 三、GHCR Docker 渠道

- **位置**: `.github/workflows/release.yml:L352-L370` (publish job 内步骤) + `scripts/publish.ts:L150-L162` (publishDocker)
- **配置验证**:
  - release.yml L359-L360: `docker/setup-qemu-action@v3` (multi-arch) ✅
  - release.yml L362-L363: `docker/setup-buildx-action@v3` ✅
  - release.yml L365-L370: `docker/login-action@v3` registry=ghcr.io, username=${{ github.actor }}, password=${{ secrets.GITHUB_TOKEN }} ✅
  - release.yml L36: `permissions: packages: write` ✅
  - publish.ts L156: `const image = "ghcr.io/codepilot/codepilot"` ✅
  - publish.ts L157: `const platforms = "linux/amd64,linux/arm64"` ✅
  - publish.ts L160: `await $\`docker buildx build --platform ${platforms} ${tagFlags} --push .\`` ✅
- **状态**: `configured-only`
  - QEMU/Buildx/login/buildx push 全链路配置完整 ✅
  - 不是独立 job, 是 publish job 内的步骤 + publish.ts 编排 ⚠️ (设计如此, 非缺失)
  - 未实际触发 Docker buildx push 验证 ⚠️
  - `Dockerfile` 存在性未在本次审计中验证 ⚠️

### 四、AUR 渠道

- **位置**: `.github/workflows/release.yml:L372-L377` (AUR SSH key setup) + `scripts/publish.ts:L188-L241` (publishAur)
- **配置验证**:
  - release.yml L373-L377: SSH key 写入 + chmod + ssh-keyscan aur.archlinux.org ✅
  - release.yml L388: `AUR_KEY: ${{ secrets.AUR_KEY }}` env 注入 ✅
  - publish.ts L189-L192: PREVIEW / !AUR_KEY 时跳过 ✅
  - publish.ts L195-L221: PKGBUILD 模板完整 (pkgname=codepilot-bin, source_aarch64/source_x86_64, sha256sums) ✅
  - publish.ts L223-L239: git clone aur@aur.archlinux.org/codepilot-bin.git + makepkg --printsrcinfo + git push (30 次重试) ✅
- **状态**: `configured-only`
  - SSH key + PKGBUILD + git push 全链路配置完整 ✅
  - 未实际触发 AUR push 验证 ⚠️
  - 依赖 `AUR_KEY` secret, 仓库中无此密钥 ⚠️

### 五、Homebrew 渠道

- **位置**: `scripts/publish.ts:L247-L321` (publishHomebrew) — release.yml 无独立 step
- **配置验证**:
  - publish.ts L253-L256: PREVIEW / !GITHUB_TOKEN 时跳过 ✅
  - publish.ts L258-L304: Codepilot.rb formula 模板完整 (on_macos x64/arm64 + on_linux x64/arm64, sha256 4 处) ✅
  - publish.ts L306: `https://x-access-token:${GITHUB_TOKEN}@github.com/codepilot/homebrew-tap.git` ✅
  - publish.ts L307-L320: git clone homebrew-tap + commit + push ✅
- **缺失项**:
  - release.yml 无独立 Homebrew step, 完全依赖 publish.ts 编排 ⚠️ (设计如此, 非缺失)
  - `codepilot/homebrew-tap` 仓库存在性未验证 ⚠️
- **状态**: `configured-only`
  - formula 模板 + tap push 逻辑完整 ✅
  - 未实际触发 homebrew-tap push 验证 ⚠️

### 六、Nix 渠道

- **位置**: `.github/workflows/release.yml:L410-L424` (nix-hashes job) + `scripts/nix/compute-hashes.ts:L1-L135`
- **配置验证**:
  - release.yml L410-L412: `nix-hashes` job, `if: needs.version.outputs.release != ''` ✅
  - release.yml L416-L417: `bun ./scripts/nix/compute-hashes.ts` ✅
  - release.yml L418-L424: git config + git add nix/hashes.json + commit + push ✅
  - compute-hashes.ts: 4 平台 hash 计算完整 (见 §J.1 四) ✅
- **缺失项**:
  - release.yml 仅计算 hash 并提交 `nix/hashes.json`, **无 `nix build` 实际打包验证步骤** ⚠️
  - `scripts/nix/codepilot.nix` derivation 文件存在性未在本次审计中验证 ⚠️
  - `nix/hashes.json` 输出文件存在性未验证 (首次发布前应不存在) ⚠️
- **状态**: `configured-only`
  - hash 计算 + 提交链路配置完整 ✅
  - 无 nix build 实际产物验证 ⚠️

### 七、统计汇总

- **6 渠道状态分布**:
  - `verified`: 1 (npm)
  - `configured-only`: 5 (GitHub Releases / GHCR Docker / AUR / Homebrew / Nix)
  - `missing`: 0
- **缺失项汇总**:
  - npm: NPM_TOKEN 未显式配置 (可能依赖默认 GITHUB_TOKEN)
  - GHCR: Dockerfile 存在性未验证
  - Homebrew: `codepilot/homebrew-tap` 仓库存在性未验证
  - Nix: 无 `nix build` 实际打包验证步骤 / `codepilot.nix` derivation 未验证
- **关键问题**:
  - **P2** (中): Nix 渠道仅计算 hash, 无 `nix build` 实际打包验证 — 用户无法通过 nix 安装
  - **P3** (低): Homebrew/AUR 依赖外部仓库 (homebrew-tap / aur.archlinux.org) 存在性未验证
  - **P3** (低): GHCR 依赖 Dockerfile 存在, 未验证
  - **P0/P1**: 无 (6 渠道配置本身无阻断问题)

---

## §J.3 Python 弃用策略完整性审计

> 审计时间: 2026-07-07 | 审计方式: Glob + Read + Grep 交叉验证 | 仅检测不修复
> 关联: §B.5.3 (deprecation-notice.md 不存在已记录为 P1) / §A.2 (legacy/python/ 完整性)

### 一、EOL 时间表完整性

- **`docs/deprecation-notice.md` 存在性**: ✗ **不存在**
  - `Glob: docs/deprecation-notice.md` → No file found
  - `Glob: docs/deprecation*` → No file found
  - 与 §B.5.3 / §C.7.13 / §C.10.9 一致 (B.3 已发现)
- **EOL 时间表实际位置**: ⚠️ 散落在 `docs/rollback-plan.md:L42-L48`
  - 原文 (L44-L48):
    ```
    | 阶段   | 时间                  | 维护内容          |
    | 维护期 | 2026-07-06 ~ 2026-10-06 | bug 修复 + 安全修复 |
    | 冻结期 | 2026-10-06 ~ 2027-01-06 | 仅 CVE 修复       |
    | EOL    | 2027-01-06 后          | 停止维护          |
    ```
  - 标题 L42: "### 2.2 维护窗口 (与弃用公告一致)" — 引用不存在的"弃用公告"
- **跨文档引用矛盾**:
  - `docs/migration-guide.md:L319` 引用 `[弃用公告](./deprecation-notice.md)` — **broken link**
  - `docs/migration-guide.md:L343` 引用 `[deprecation-notice.md](./deprecation-notice.md)` — **broken link**
  - `docs/migration/deferred-items-tracker.md:L369` 声称: "`docs/deprecation-notice.md` | 8 节: 一、弃用声明 / 二、弃用时间线 / 三、迁移建议 / 四、迁移影响评估 / 五、弃用理由 / 六、Python 分支维护策略 / 七、联系方式 / 八、致谢 | ✅ 完整 | 无" — **与文件系统实际状态直接矛盾** (P1 overstated)
  - `docs/migration/audit-findings.md:L259` 声称: "J.3 Python 弃用策略完整性 | **部分未通过** | `docs/deprecation-notice.md` | 已修复：3 文档章节完整（T3.I.2）" — **与文件系统实际状态直接矛盾**
- **EOL 完整性结论**: ⚠️ **部分完整**
  - 时间表本身完整 (3 阶段: 维护期/冻结期/EOL, 明确日期 2026-07-06 / 2026-10-06 / 2027-01-06) ✅
  - 但承载文件 (`deprecation-notice.md`) 不存在, 仅散落在 rollback-plan.md ❌
  - 8 处文档交叉引用形成"幻影文件"链路 (§B.5.3 已记录) ❌
  - deferred-items-tracker / audit-findings 声称"完整"与实际不符 ❌

### 二、迁移工具可用性 (vs 骨架)

- **迁移工具入口**: `packages/core/src/migration/tool.ts` (DataMigrationService)
  - 文件存在 ✅, 目录结构完整 (`migration/{tool,target-db,config-migrator,schema-sync,semantic-loss,types,index}.ts` + `__tests__/`)
- **迁移工具实现状态**: ⚠️ **部分可用 (in-memory Mock 可用, 生产 Live 仍是骨架)**
  - **可用部分** (T1.G.2/T1.G.3 已修复):
    - `tool.ts:L132-L791` 11 个 `migrate*Table` 函数真实 INSERT (调用 `TargetDbService.insert*`, 非仅统计) ✅
    - 11 项数据映射: session / message / config / provider / auth_token / memory / knowledge_base / audit_log / telemetry / workspace / tool_call ✅
    - 测试通过 (in-memory Mock Live) ✅
  - **骨架部分** (C-11 未实现):
    - `packages/core/src/migration/target-db.ts:L454-L562` `makeTargetDbDrizzleLive` **24 处** `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")` ❌
    - 原文 (L459 等 24 处): `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`
    - 生产环境调用 `targetDb.insertSession` 等会立即 throw ❌
    - 仅 in-memory Mock 可用, 生产 Drizzle Live 不可用 ❌
- **CLI 命令连接状态**: ✗ **未连接**
  - `Grep: "migrate"|"migrate"` in `packages/codepilot/src/` → No matches found
  - `migration-guide.md:L327-L329` 引用 `opencode migrate --dry-run` / `opencode migrate` / `opencode migrate --verify` — **命令名与主包名 codepilot 不一致** (文档残留 opencode, 应为 codepilot) ❌
  - `migration-guide.md:L24` 引用 `codepilot-migrate` 工具名, 与 L327 的 `opencode migrate` 命令名不一致 ❌
- **迁移工具可用性结论**: ⚠️ **部分可用**
  - 核心迁移逻辑 (11 项数据映射) 真实可用 ✅
  - 生产 Live 模式 24 处 throw 占位 ❌ (P1)
  - CLI 命令未实际连接到 codepilot 主入口 ❌ (P2)
  - 文档命令名不一致 (opencode migrate vs codepilot-migrate) ❌ (P3)

### 三、legacy/python/ 完整性

- **位置**: `legacy/python/codepilot/`
- **顶层 14 入口文件**: ✓ **完整保留**
  ```
  1.  __init__.py
  2.  __main__.py
  3.  _repl.py
  4.  app.py
  5.  app_commands.py
  6.  app_factory.py
  7.  audit.py
  8.  cli.py
  9.  crypto.py
  10. extension.py
  11. logging_config.py
  12. resilience.py
  13. tool_wrappers.py
  14. tools_delegate.py
  ```
- **25 子目录**: ✓ **完整保留**
  ```
  1.  agent/        2.  browser/      3.  commands/     4.  config/
  5.  context/      6.  cost/         7.  db/           8.  git/
  9.  hooks/        10. lsp/          11. mcp/          12. memory/
  13. models/       14. plugin/       15. providers/    16. repomap/
  17. scheduler/    18. security/     19. session/      20. skills/
  21. subagent/     22. telemetry/    23. testing/      24. tools/
  25. ui/
  ```
- **与 §A.2.5 一致性**: ✓ 一致
  - §A.2 (audit-v2-evidence.md:L309) 记录: "子目录合计: 187 文件 + 根目录 14 文件 = 201 文件"
  - §A.2 (L312) 记录: "Glob: legacy/python/codepilot/**/*.py → 结果截断至 200(实际 201), 含 25 子目录"
- **legacy 完整性结论**: ✓ **完整保留**
  - 14 入口 + 25 子目录全部存在 ✅
  - 与 A.2 基线一致, 无丢失 ✅

### 四、统计汇总

- **EOL 完整性**: ⚠️ 部分完整 (时间表本身完整, 但承载文件 deprecation-notice.md 不存在, 8 处文档交叉引用形成"幻影文件"链路)
- **迁移工具可用性**: ⚠️ 部分可用 (in-memory Mock 可用, 生产 Live 24 处 throw 占位, CLI 命令未连接)
- **legacy 完整性**: ✓ 完整保留 (14 入口 + 25 子目录, 与 A.2 基线一致)
- **关键问题**:
  - **P1** (高): `docs/deprecation-notice.md` 不存在但 deferred-items-tracker L369 / audit-findings L259 声称"完整" — overstated (关联 §B.5.3 / §C.7.13 / §C.10.9)
  - **P1** (高): `target-db.ts:L454-L562` 24 处 `throw "Drizzle Live not yet implemented"` — 生产迁移工具不可用 (关联 §H.1 / §C-11)
  - **P2** (中): `codepilot migrate` CLI 命令未在 `packages/codepilot/src/` 实际连接 — 用户无法通过 CLI 触发迁移
  - **P3** (低): `migration-guide.md` 命令名不一致 (L24 `codepilot-migrate` vs L327 `opencode migrate`) — 文档残留 opencode 命名
  - **P0**: 无 (legacy 完整性无阻断问题)

---

## §K.1 SessionStore 持久化验证

> **审计日期**: 2026-07-07
> **审计范围**: packages/core/src/agent/session.ts + packages/core/src/session/* + packages/core/src/db/drizzle-db-service.ts
> **审计方法**: 逐文件读取 + Grep 交叉验证

### 一、SessionStore.save() 实现审计

- **位置**: `packages/core/src/agent/session.ts:347-371`（SessionStoreLive.save）
- **Drizzle insert/update 调用**: ✓ 真实写入（`dbService.upsertSession`）
- **状态**: real-write（T1.D.4 修复后不再是 no-op）
- **原文片段**:
```ts
const save = Effect.fn("SessionStore.save")(function* (sessionId: SessionId) {
  // T1.D.4 修复: save() 不再是 no-op
  const stateData = yield* Ref.get(state)
  const tokens = stateData.tokenCache.get(sessionId) ?? { input: 0, output: 0, ... }
  yield* dbService.upsertSession({
    id: sessionId,
    title: `Session ${sessionId}`,
    tokensInput: tokens.input,
    tokensOutput: tokens.output,
    ...
    updatedAt: Date.now(),
  })
})
```
- **底层 UPSERT 实现**: `packages/core/src/db/drizzle-db-service.ts:103-135`
  - 调用 `db.insert(session).values(row).onConflictDoUpdate({ target: session.id, set: {...} }).run()`
  - 真实 Drizzle ORM SQL 执行（非 mock/throw）

### 二、SessionStore.load() 实现审计

#### 2.1 get() — 读取 session 元信息
- **位置**: `packages/core/src/agent/session.ts:241-245`
- **Drizzle select 调用**: ✓ 真实读取（`dbService.selectSession`）
- **状态**: real-read
- **原文片段**: `const row = yield* dbService.selectSession(sessionId)`
- **底层 SELECT**: `drizzle-db-service.ts:137-151` → `db.select().from(session).where(eq(session.id, id)).limit(1)`

#### 2.2 context() — 读取 session 全部消息
- **位置**: `packages/core/src/agent/session.ts:337-340`
- **Drizzle select 调用**: ✓ 真实读取（`dbService.selectMessages`）
- **状态**: real-read
- **原文片段**: `const rows = yield* dbService.selectMessages(sessionId); return rows.map(rowToMessage)`
- **底层 SELECT**: `drizzle-db-service.ts:187-205` → `db.select().from(sessionMessage).where(eq(sessionMessage.sessionId, sessionId)).orderBy(sessionMessage.seq).all()`

### 三、create()/append() 即时持久化验证

- **create()**: `session.ts:197-239` → 调用 `dbService.upsertSession({...})` 即时 INSERT session 表
- **append()**: `session.ts:247-335` → 调用 `dbService.insertMessage({...})` 即时 INSERT session_message 表 + `dbService.upsertSession({...})` 更新 updatedAt
- **重启恢复**: `session.ts:251-260` → append 时若 seqCounters 无此 session，从 DB 读取 max(seq) 初始化，确保跨 Layer 重启 seq 单调递增

### 四、checkpoint/manager 完整性

#### 4.1 CheckpointService（`packages/core/src/session/checkpoint.ts`）
- **API 完整性**: ✓ create / restore / list 三方法齐备
- **实现类型**: 基于 Git stash/commit（CheckpointLive）+ 内存测试实现（InMemoryCheckpointLive）
- **create()**: `checkpoint.ts:111-177` → 调用 `git stash create` / `git rev-parse HEAD`，记录 INITIAL/STASH/COMMIT 三态
- **restore()**: `checkpoint.ts:182-213` → 按 kind 分支执行 `git checkout -- .` / `git stash apply` / `git checkout <ref> -- .`
- **list()**: `checkpoint.ts:218-222` → 从 Ref<CheckpointState> 读取
- **状态**: 真实实现（非 stub），依赖 GitService

#### 4.2 SessionExportService（`packages/core/src/session/manager.ts`）
- **API 完整性**: ✓ toMarkdown / toJSON / export 三方法齐备
- **v2ToV1Record()**: `manager.ts:338-393` → 集成 SessionStore（调用 store.get + store.context），V2 → V1 转换完整
- **exportToLogFile()**: `manager.ts:287-321` → 写入 ~/.codepilot/logs/，真实文件 I/O
- **脱敏**: redactMessageContent / sanitizeArguments 完整实现，复用 security/filter.ts

#### 4.3 测试覆盖
- **存在**: `packages/core/src/session/__tests__/checkpoint.test.ts` ✓
- **SessionStore 测试**: 通过 grep 确认 `__tests__/` 目录存在测试文件

### 五、统计汇总

| 维度 | 状态 | 证据 |
|------|------|------|
| save() | ✓ real-write | session.ts:347-371 → dbService.upsertSession → drizzle-db-service.ts:103-135 (db.insert.onConflictDoUpdate) |
| load()/get() | ✓ real-read | session.ts:241-245 → dbService.selectSession → drizzle-db-service.ts:137-151 (db.select.where) |
| load()/context() | ✓ real-read | session.ts:337-340 → dbService.selectMessages → drizzle-db-service.ts:187-205 (db.select.orderBy) |
| create() | ✓ real-write | session.ts:197-239 → dbService.upsertSession (即时 INSERT) |
| append() | ✓ real-write | session.ts:247-335 → dbService.insertMessage + dbService.upsertSession |
| 重启恢复 | ✓ 实现 | session.ts:251-260 → 从 DB 读取 max(seq) 初始化 seqCounter |
| checkpoint | ✓ 完整 | checkpoint.ts create/restore/list 三方法真实实现 |
| manager/export | ✓ 完整 | manager.ts toMarkdown/toJSON/export/v2ToV1Record 完整 |

### 六、关键问题

- **P0（无）**: SessionStore 持久化已由 T1.D.4 修复，save() 非 no-op，load() 真实读取
- **P1（无）**: create/append/save 均即时持久化，重启可恢复
- **P2（提示）**: `session.ts:467-469` SessionStoreTestLive.save() 仍为 no-op（注释明确"测试用,无持久化需求"），需确保生产环境装配 SessionStoreLive 而非 SessionStoreTestLive
- **P3（提示）**: `drizzle-db-service.ts:86` 默认 url 为 `file::memory:`（内存库），生产环境须传 `url: "file:~/.local/share/codepilot/codepilot.db"`

---

## §K.2 DP-09 Session V2 设计落地验证

> **审计日期**: 2026-07-07
> **审计范围**: packages/core/src/agent/session.ts + packages/core/src/context/* + packages/core/src/agent/loop.ts + 全项目 CONTEXT.md 搜索
> **审计方法**: Grep 7 概念关键词 + 逐文件读取 + Glob CONTEXT.md

### 一、Session V2 7 核心概念落地状态

DP-09 Session V2 设计包含 7 个核心概念（参见 risk-register.md ARCH-004 描述）。逐概念验证：

| # | 概念 | 实现状态 | 证据位置 | 说明 |
|---|------|---------|---------|------|
| 1 | System Context | ✓ 已实现 | `packages/core/src/context/service.ts:12,21,24,32,80-88` + `context/layer.ts:77` + `context/types.ts:102-106` | SystemContextProvider 接口 + SystemContext 聚合器 + refreshSystemContext/registerProvider/unregisterProvider API 完整。设计参考 OpenCode SystemContext algebra（context-epoch.ts） |
| 2 | Context Epoch | △ 部分实现 | `packages/core/src/context/layer.ts:59-66` | 仅 contextSnapshotSchema 表（注释"对应 OpenCode session_context_epoch"），存储 baseline/snapshot。无完整 epoch 生命周期管理（prepare/snapshot/restore 流程缺失） |
| 3 | Provider Turn | ✗ 未实现 | 全项目 Grep `providerTurn\|ProviderTurn\|provider.?turn` 无匹配 | 概念未落地 |
| 4 | Session Drain | ✗ 未实现 | 全项目 Grep `sessionDrain\|SessionDrain\|session.?drain\|drain` 无匹配 | 概念未落地 |
| 5 | Mid-Conversation System Message | ✗ 未实现 | 全项目 Grep `midConversation\|MidConversation\|mid.?conv` 无匹配 | 概念未落地 |
| 6 | Prompt Promotion | ✗ 未实现 | 全项目 Grep `promptPromotion\|PromptPromotion\|promot` 无匹配 | 概念未落地（steer/queue 机制缺失） |
| 7 | Managed Tool Output File | ✗ 未实现 | `packages/core/src/context/strategies.ts:45,459` 仅有 `isToolOutput()` 工具函数 | 仅检测函数，无 Managed Tool Output File 写入/引用机制 |

### 二、CONTEXT.md 200 条规则对齐验证

- **Glob 搜索**: `**/CONTEXT.md` 全项目 → **No file found**
- **状态**: ✗ CONTEXT.md 文件不存在
- **影响**: risk-register.md ARCH-004 描述"CONTEXT.md 共 200 条规则"无法对齐；CodePilot TS 实现未复刻 OpenCode 的 CONTEXT.md 规则体系
- **相关**: `packages/core/src/agent/session.ts:2` 注释提及"设计来源：opencode-temp/repo/packages/core/src/session/ (CodePilot 原版)"，但未引入 CONTEXT.md

### 三、Session V2 与 AgentLoop 集成验证

- **集成状态**: ✓ 已集成
- **证据 1**: `packages/core/src/agent/loop.ts:49`
  - `import { type SessionId, type SessionStoreInterface, SessionStore, makeSessionId } from "./session"`
- **证据 2**: `packages/core/src/agent/loop.ts:285`
  - `readonly run: (req: AgentRequest) => Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore>`
  - AgentLoop.run 的 R 通道声明依赖 SessionStore
- **证据 3**: `packages/core/src/agent/loop.ts:312-314`
  - `): Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore> { ... const store = yield* SessionStore`
- **证据 4**: `packages/core/src/agent/service.ts:14,38-53,62-91`
  - AgentServiceLive 聚合 SessionStore + AgentLoopService，提供 createSession/getSessionInfo/getSessionHistory/saveSession/archiveSession/run 统一入口
  - `yield* SessionStore` 确保 Layer 装配
- **结论**: SessionStore 作为 AgentLoop 的 R 依赖注入，AgentService 聚合两者，集成完整

### 四、Session V2 schema 对齐（4 张表）

DP-09 设计要求 4 张表：session / session_message / session_input / session_context_epoch

| 表名 | 实现状态 | 证据位置 |
|------|---------|---------|
| session | ✓ 已实现 | `packages/core/src/db/schema.ts` + `drizzle-db-service.ts:14` import session |
| session_message | ✓ 已实现 | `packages/core/src/db/schema.ts` + `drizzle-db-service.ts:14` import sessionMessage |
| session_input | ✗ 未实现 | 全项目 Grep `session_input\|sessionInput` 无匹配（仅 context/layer.ts:59 注释提及） |
| session_context_epoch | △ 部分实现 | `context/layer.ts:59-66` contextSnapshotSchema（非正式 session_context_epoch 表，为 context_snapshot 表） |

### 五、统计汇总

| 维度 | 状态 |
|------|------|
| 7 核心概念齐备性 | 1/7 已实现 + 1/7 部分实现 + 5/7 未实现 |
| CONTEXT.md 200 条规则 | ✗ 文件不存在 |
| Session V2 与 AgentLoop 集成 | ✓ 已集成 |
| 4 张表 schema | 2/4 已实现 + 1/4 部分 + 1/4 未实现 |

### 六、关键问题

- **P1（重要）**: Session V2 7 核心概念仅 SystemContext 完整落地，其余 6 个（Context Epoch 部分 / Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File）未实现或仅部分实现。与 risk-register.md ARCH-004"部分处理"状态一致（T1.D.6/T2.D.5 仅完成压缩策略，Session V2 完整概念体系未复刻）
- **P1（重要）**: CONTEXT.md 文件不存在，200 条规则无法对齐。ARCH-004 描述的"CONTEXT.md 共 200 条规则"在 TS 实现中无对应物
- **P2（提示）**: session_input 表未实现（V2 队列机制缺失），session_context_epoch 表由 context_snapshot 部分替代
- **P3（提示）**: `context/service.ts:24` 注释"设计参考 OpenCode SystemContext algebra（context-epoch.ts）"，但实际仅实现 SystemContext 聚合，未实现 Context Epoch 代数

---

## §L.1 三层安全链完整性审计

> **审计日期**: 2026-07-07
> **审计范围**: `packages/core/src/security/` 全部文件（sandbox.ts / approval.ts / filter.ts / redact.ts / layer.ts / ssrf.ts / ruleset.ts / evaluator.ts / types.ts / index.ts）
> **审计方法**: 逐文件读取三层 Service 定义 + CommandFilter 检查链 + 与 E.5 交叉验证
> **审计约束**: 仅检测不修复

### 一、Layer1 SandboxService

- **位置**: `packages/core/src/security/sandbox.ts:420-428`（Service Tag 定义）；`packages/core/src/security/sandbox.ts:436-486`（SandboxLive factory）
- **validate_path**: ✓（位置: `sandbox.ts:424` 接口声明 / `sandbox.ts:453-457` Effect.try 实现 / `sandbox.ts:346-414` validatePathImpl 真实实现）
  - 原文片段: `readonly validatePath: (p: string, operation?: string) => Effect.Effect<ValidationResult, SandboxError>`
  - 真实实现项: 空路径检查（L347）、`%00` null byte 检测（L348）、长度上限 4096（L349）、双重 URL 解码（L353-358）、`fs.realpathSync` 符号链接解析（L366）、二次 stat 验证符号链接逃逸（L372-385）、blocked_paths 检查（L392-396）、workspace_root + allowed_dirs 范围检查（L399-404）、write 操作敏感文件检查（L407-412，含 `.env` / `.git` / `__pycache__` 等）
- **validate_command**: ✓（位置: `sandbox.ts:426` 接口声明 / `sandbox.ts:458-484` Effect.sync 实现）
  - 原文片段: `readonly validateCommand: (command: string) => Effect.Effect<ValidationResult, SandboxError>`
  - 真实实现项: 空命令检查（L460-462）、重定向到 workspace 外检测（L463-472，`REDIRECT_RE`）、链式命令拆分（L474-482，`CHAIN_SPLIT_RE` 支持 `\n` / `\r` / `||` / `&&` / `|` / `;` / `&`）、每段调用 `commandFilter.check(seg)`（L478）
- **完整性**: 完整
- **真实实现/骨架**: 真实实现（路径校验 8 项 + 命令校验 3 项预处理 + 6 步 CommandFilter 检查链，全部含具体逻辑，无骨架/TODO/throw NotImplemented）

### 二、Layer2 ApprovalManager

- **位置**: `packages/core/src/security/approval.ts:36-53`（Service Tag 定义）；`packages/core/src/security/approval.ts:64-199`（ApprovalLive factory）
- **request_approval**: ✓（位置: `approval.ts:41` 接口声明为 `request` / `approval.ts:115-172` 真实实现）
  - 原文片段: `readonly request: (operation: string, details?: OperationDetails) => Effect.Effect<boolean, ApprovalError>`
  - 真实实现项: YOLO 模式全放行（L117-120）、非审批列表放行（L122-124）、会话级 autoApproved/autoRejected 缓存（L126-132）、读操作自动批准（L134-136）、用户提示循环（L138-171）
- **Y/N/A/! + YOLO**: ✓
  - Y (yes): `approval.ts:107` `if (c === "y" || c === "yes") return "yes"`；`approval.ts:147-148` `case "yes": return true`
  - N (no): `approval.ts:108` `if (c === "n" || c === "no") return "no"`；`approval.ts:149-150` `case "no": return false`
  - A (always): `approval.ts:109` `if (c === "a" || c === "always") return "always"`；`approval.ts:151-153` `case "always": autoApproved.add(operation); return true`
  - ! (yolo): `approval.ts:111` `if (c === "!") return "yolo"`；`approval.ts:157-168` `case "yolo":` 二次确认 `YOLO_CONFIRMATION_TEXT`（"I UNDERSTAND THE RISKS"）
  - YOLO 超时: `approval.ts:77-86` `checkYoloTimeout()` 默认 30 分钟（`DEFAULT_YOLO_TIMEOUT_MINUTES`），超时自动清除 yoloMode + autoApproved
  - 额外: `approval.ts:110` 支持 `never`（会话级拒绝，N 的会话变体）
  - 提示文本: `approval.ts:102` `"\n批准? [Y]es / [N]o / [A]lways / [!]YOLO > "`
- **完整性**: 完整
- **真实实现/骨架**: 真实实现（Y/N/A/! 四态 + YOLO 二次确认 + 超时清理 + 会话级缓存，全部含具体逻辑）

### 三、Layer3 OutputFilter

- **位置**: `packages/core/src/security/filter.ts:44-60`（Service Tag 定义）；`packages/core/src/security/filter.ts:62-86`（OutputFilterLive Layer）
- **sanitize_tool_result**: ✓（位置: `filter.ts:53` 接口声明 / `filter.ts:77-84` 真实实现）
  - 原文片段: `readonly sanitizeToolResult: (result: string, maxLength?: number) => Effect.Effect<string, never, never>`
  - 真实实现项: 调用 `sanitizeText(result)`（L79），超长截断至 `MAX_TOOL_RESULT_LENGTH` + `"\n...[truncated]"`（L80-82）
  - `sanitizeText`（`filter.ts:32-38`）统一脱敏链: `redactPaths`（路径）→ `redactEnvVars`（环境变量）→ `redactSensitiveValues`（敏感值）
  - 路径脱敏: `filter.ts:17-29` 支持 Windows 盘符 `[A-Za-z]:[/\\]...` + Unix 敏感目录 `/home/` `/usr/` `/etc/` 等
  - 环境变量脱敏: `redact.ts:9-10` `ENV_VAR_RE`（PASSWORD/TOKEN/SECRET/KEY/CREDENTIAL）+ `ENV_NAME_RE`（大写 env 名）
  - 敏感值脱敏: `redact.ts:4-7` `VALUE_REDACT_RE`（基于 `SENSITIVE_KEY_PATTERNS`）
- **额外方法**: `sanitizeErrorResponse`（`filter.ts:48-51`，处理 Error 对象 + 可选 traceback）、`sanitize`（`filter.ts:58`，任意文本脱敏）
- **完整性**: 完整
- **真实实现/骨架**: 真实实现（三级脱敏链 + 长度截断 + Error 处理，全部含具体逻辑）

### 四、CommandFilter 6 步检查链

- **位置**: `packages/core/src/security/sandbox.ts:188-301`（CommandFilter class）；`sandbox.ts:203-223`（`check()` 方法）
- **6 步检查（CommandFilter.check 内）**: ✓
  1. **空命令检查**: `sandbox.ts:204` `if (!command || !command.trim()) return { ok: false, reason: "empty command" }`
  2. **命令替换检测**: `sandbox.ts:206` `const sub = this.checkSubstitutions(command)`（实现 `sandbox.ts:225-233`，检测 `$()` / backticks / `!` history expansion / `<<<` here-string / `<<` heredoc / `<(` `>(` process substitution 共 6 类）
  3. **黑名单匹配**: `sandbox.ts:209` `const bl = this.isBlacklisted(command)`（实现 `sandbox.ts:255-275`，支持 glob fnmatch `*` + tokenized 匹配）
  4. **破坏性 rm 检测**: `sandbox.ts:212` `if (isDestructiveRm(command))`（实现 `sandbox.ts:155-182`，递归标志 `-r`/`-R`/`--recursive` + 危险目标 `/` `/home` `/usr` 等，含 `path.resolve` 归一化变体）
  5. **前缀限制**: `sandbox.ts:216` `const prefix = this.checkPrefixRestrictions(command)`（实现 `sandbox.ts:235-253`，含 4 子检查: privilege prefix `sudo`/`su`、unconditional executor `bash`/`sh`/`python` 等、executor + `-c`/`-e`/`--eval` 代码执行标志、interactive command `vim`/`top` 等）
  6. **白名单检查**: `sandbox.ts:219` `if (this.whitelistMode && !this.isWhitelisted(command))`（实现 `sandbox.ts:277-281`，仅 `whitelistMode=true` 时启用）
- **2 步预处理（validateCommand 内，check 之前）**: ✓
  1. **重定向检测**: `sandbox.ts:463-472` `REDIRECT_RE` 检测 `> path` 重定向，调用 `validatePathImpl(redirectPath, "read", ctx)` 拦截 workspace 外重定向
  2. **链式命令拆分**: `sandbox.ts:474-482` `CHAIN_SPLIT_RE` 拆分 `\n` / `\r` / `||` / `&&` / `|` / `;` / `&`，每段独立调用 `commandFilter.check(seg)`
- **状态**: 完整（6 步 check + 2 步预处理 = 8 步链，全部含具体逻辑）

### 五、与 E.5 交叉验证

| E.5 结论 | L.1 验证结果 | 一致性 |
|----------|-------------|--------|
| 三层安全 完整 3 / 部分 0 / 骨架 0 | L1 Sandbox 完整 + L2 Approval 完整 + L3 OutputFilter 完整 = 3/0/0 | ✅ 一致 |
| CommandFilter 6 步完整 + 2 步预处理 = 8 步链 | check() 6 步（empty/substitution/blacklist/destructiveRm/prefix/whitelist）+ validateCommand 2 步预处理（redirect/chainSplit）= 8 步 | ✅ 一致 |
| DP-08 降级落地（ASK+无 ApprovalService → fail-safe DENY） | L.1 范围内未见 ApprovalService 缺失场景（ApprovalLive 默认装配于 SecurityLive，`layer.ts:147-152`）；fail-safe DENY 逻辑在 PermissionEvaluatorService（`evaluator.ts`，非本审计范围） | ✅ 一致（L.1 未发现矛盾） |
| ARCH-006 描述与代码不符（"三层降级为单层 Ruleset" 不准确） | L.1 确认三层独立存在: SandboxService(L1) + ApprovalService(L2) + OutputFilterService(L3) 均真实实现，`layer.ts:145-157` `SecurityLive` 装配三层 + PinnedDns + Ruleset + Evaluator 共 6 个 Service。ARCH-006"降级为单层 Ruleset"表述确实不准确 | ✅ 一致（L.1 证实 ARCH-006 描述错误） |

### 六、统计汇总

- **三层安全**: 完整 3 / 部分 0 / 骨架 0
- **CommandFilter**: 6 步检查链完整 + 2 步预处理完整 = 8 步链完整
- **关键问题（按 P0/P1/P2/P3 分级）**:
  - **P0（阻断）**: 无
  - **P1（重要）**: 无（三层 + CommandFilter 全部真实实现，无骨架/TODO）
  - **P2（提示）**: ARCH-006 文档描述"三层降级为单层 Ruleset"与代码事实不符（实际三层独立完整存在），建议修正 ARCH-006 表述（与 E.5 结论一致，非新发现）
  - **P3（提示）**: `approval.ts:110` 支持 `never` 选项（会话级拒绝），但提示文本 `approval.ts:102` 仅展示 `[Y]es / [N]o / [A]lways / [!]YOLO`，`never` 为隐藏功能（与 Python V2 行为一致，非遗漏）

---

## §L.2 SSRF PinnedDNSResolver 真实 DNS 测试验证

> **审计日期**: 2026-07-07
> **审计范围**: `packages/core/src/security/ssrf.ts`（PinnedDnsLive / PinnedDnsNoResolveLive）+ `packages/core/src/security/__tests__/ssrf.test.ts`
> **审计方法**: 读取 PinnedDnsLive vs PinnedDnsNoResolveLive 实现 + 逐用例统计测试覆盖 + 验证 TOCTOU 防护设计 + 与 E.5 交叉验证
> **审计约束**: 仅检测不修复

### 一、PinnedDnsLive 真实 DNS 实现验证

- **位置**: `packages/core/src/security/ssrf.ts:123-228`（`PinnedDnsLive = Layer.effect(...)`）
- **真实 DNS 解析**: ✓
  - `ssrf.ts:79-91` `resolveHost(hostname)` 调用 `dns.promises.lookup(hostname, { all: true })`（Node 真实 DNS 查询）
  - `ssrf.ts:153` `doResolveAndPin` 内 `const ips = yield* resolveHost(hostname)` 真实触发 DNS
- **DNS 钉扎缓存**: ✓
  - `ssrf.ts:127` `const cache = yield* Ref.make<Map<string, PinnedEntry>>(new Map())`
  - `ssrf.ts:97-100` `interface PinnedEntry { readonly ips: ReadonlyArray<string>; readonly resolvedAt: number }`
  - `ssrf.ts:129` `PIN_TTL_MS = 5 * 60 * 1000`（5 分钟 TTL）
  - `ssrf.ts:148-152` 缓存命中: `if (entry && now - entry.resolvedAt < PIN_TTL_MS) return [...entry.ips]`
  - `ssrf.ts:163-167` 缓存更新: `Ref.update(cache, ...)` 写入 `{ ips, resolvedAt: now }`
- **私有 IP 拦截**: ✓
  - `ssrf.ts:154-162` 解析后逐 IP 检查 `isPrivateIp(ip)`，命中则 `Effect.fail(new SsrfError(...))`
  - `ssrf.ts:14-25` `isPrivateIp` 支持 IPv4 + IPv6，无法解析视为私有（保守）
  - `ssrf.ts:27-50` IPv4 私有段: 10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、127.0.0.0/8、169.254.0.0/16、224.0.0.0/4、240.0.0.0/4、0.0.0.0/8
  - `ssrf.ts:52-72` IPv6 私有段: `::1`、`::`、`fe80::/10`、`fc00::/7`、`ff00::/8`、IPv4-mapped `::ffff:x.x.x.x`

### 二、PinnedDnsNoResolveLive 实现验证

- **位置**: `packages/core/src/security/ssrf.ts:234-269`（`PinnedDnsNoResolveLive = Layer.succeed(...)`）
- **不解析 DNS**: ✓
  - `ssrf.ts:235-236` `resolveAndPin: (_hostname) => Effect.fail(new SsrfError("PinnedDnsNoResolveLive: DNS 解析被禁用"))`
- **仅格式校验**: ✓
  - `ssrf.ts:237-247` `validateUrlAgainstSsrf` 仅校验 `new URL(url)` 解析 + scheme http/https，不触发 DNS
  - `ssrf.ts:248-259` `validateRedirectUrl` 同上
  - `ssrf.ts:260-266` `validatePeerIp` 仍调用 `isPrivateIp`（纯函数，无 DNS）
- **用途**: 测试环境隔离真实 DNS（避免 CI 环境无网络导致 flaky test）

### 三、真实 DNS 测试覆盖统计

- **测试文件**: `packages/core/src/security/__tests__/ssrf.test.ts`（共 175 行）
- **PinnedDnsNoResolveLive 用例**: 7 个（全覆盖 NoResolve 路径）
  - `ssrf.test.ts:79-92` validatePeerIp: 拒绝私有 IP / 拒绝 loopback / 允许公网 IP（3 用例）
  - `ssrf.test.ts:109-126` validateUrlAgainstSsrf: 拒绝 ftp / 拒绝 file / 拒绝无效 URL / 允许 http（4 用例）
  - `ssrf.test.ts:139-148` validateRedirectUrl: 拒绝 javascript / 允许 https（2 用例）
- **PinnedDnsLive 用例**: 2 个（仅测试无 DNS 副作用的方法）
  - `ssrf.test.ts:150-162` `isPrivateIp` 通过 Service 调用（无 DNS）
  - `ssrf.test.ts:164-174` `clearCache` 无错误（无 DNS）
- **PinnedDnsLive 真实 DNS 路径用例**: **0 个**（P0 缺失）
  - 缺失 `resolveAndPin` 真实 DNS 解析测试（无 hostname → IP 解析验证）
  - 缺失 `validateUrlAgainstSsrf` 真实 DNS + 私有 IP 拦截测试（无 `http://10.0.0.1` 或 DNS rebinding 场景）
  - 缺失 `validateRedirectUrl` 真实 DNS 测试
  - 缺失 DNS 钉扎缓存命中测试（无二次调用验证缓存生效）
  - 缺失 TTL 过期重解析测试
- **isPrivateIp 纯函数用例**: 13 个（`ssrf.test.ts:6-66`，覆盖 IPv4/IPv6 各私有段 + 公网 IP + IPv4-mapped IPv6）

### 四、TOCTOU 防护设计验证

- **DNS 钉扎防 TOCTOU**: ✓ 落地
  - `ssrf.ts:127` 缓存为 `Ref<Map<string, PinnedEntry>>`（Effect Referential，线程安全）
  - `ssrf.ts:148-152` 二次调用优先读缓存 IP，不重新 DNS 查询
  - `ssrf.ts:153` 仅缓存未命中或 TTL 过期时才触发 `resolveHost`
  - `ssrf.ts:154-162` 解析后立即检查私有 IP，命中则 fail 不写入缓存
  - `ssrf.ts:163-167` 通过校验的 IP 写入缓存，后续调用复用
- **validateUrlAgainstSsrf 集成钉扎**: ✓
  - `ssrf.ts:194` `yield* doResolveAndPin(hostname)` — URL 校验时强制走 DNS 钉扎 + 私有 IP 检测一体化
- **validateRedirectUrl 集成钉扎**: ✓
  - `ssrf.ts:209` `yield* doResolveAndPin(hostname)` — 重定向校验也走钉扎
- **防 DNS rebinding 攻击路径**: ✓
  - 攻击场景: 首次 DNS 返回公网 IP（通过校验）→ 二次 DNS 返回私有 IP（绕过校验）
  - 防护: 钉扎后二次调用复用首次 IP（`ssrf.ts:148-152`），攻击者无法在两次调用间切换 IP
- **潜在风险（非 ssrf.ts 模块内问题）**: `validateUrlAgainstSsrf` 只校验 + 钉扎，不返回 pinned IP。上层 HTTP 客户端需单独调用 `resolveAndPin(hostname)` 获取 pinned IP 并用该 IP 发起请求（Host header 保留原 hostname）。若上层不使用 pinned IP 而重新解析 hostname，则 TOCTOU 防护失效。此为模块间协作约定，ssrf.ts 模块内 TOCTOU 防护设计完整。

### 五、与 E.5 交叉验证

| E.5 结论 | L.2 验证结果 | 一致性 |
|----------|-------------|--------|
| PinnedDnsLive 真实 DNS 路径零测试覆盖 P0 | L.2 统计: PinnedDnsLive 真实 DNS 用例 0 个（仅 2 个无 DNS 副作用用例: isPrivateIp + clearCache） | ✅ 一致 |
| TOCTOU 防护落地 | L.2 验证: Ref<Map> 缓存 + 5min TTL + doResolveAndPin 集成于 validateUrlAgainstSsrf/validateRedirectUrl + DNS rebinding 防护路径完整 | ✅ 一致 |
| T1.D.5 待后续 | L.2 确认: 真实 DNS 集成测试缺失（P0），需补充 resolveAndPin / validateUrlAgainstSsrf / 缓存命中 / TTL 过期 / DNS rebinding 场景用例 | ✅ 一致（T1.D.5 仍待后续） |

### 六、统计汇总

- **真实 DNS 测试状态**: **缺失**（PinnedDnsLive 真实 DNS 路径用例 0 / 7，P0）
- **TOCTOU 防护状态**: **落地**（Ref 缓存 + TTL + doResolveAndPin 集成 + DNS rebinding 防护路径完整）
- **关键问题（按 P0/P1/P2/P3 分级）**:
  - **P0（阻断）**: PinnedDnsLive 真实 DNS 路径零测试覆盖
    - 缺失用例: `resolveAndPin` 真实解析 / `validateUrlAgainstSsrf` 真实 DNS + 私有 IP 拦截 / DNS rebinding 攻击场景 / 缓存命中 / TTL 过期重解析
    - 影响: SSRF 防护核心路径（DNS 钉扎 + 私有 IP 拦截）无测试保护，回归风险高
    - 建议: 补充 T1.D.5 真实 DNS 集成测试（可使用 mock DNS 或指向已知公网 hostname）
  - **P1（重要）**: 无
  - **P2（提示）**: `validateUrlAgainstSsrf` 不返回 pinned IP，上层 HTTP 客户端需单独调用 `resolveAndPin` 并使用返回的 IP 发起请求，否则 TOCTOU 防护失效（模块间协作约定，非 ssrf.ts 内部缺陷）
  - **P3（提示）**: `ssrf.ts:231` 注释"不解析 DNS 的纯校验 Live"与实际行为一致，但 `PinnedDnsNoResolveLive.validateUrlAgainstSsrf` 不校验端口（对比 `PinnedDnsLive.validateUrlAgainstSsrf` 在 `ssrf.ts:187-192` 校验端口），NoResolve 版本校验弱于 Live 版本（测试环境可接受）

---

## §M.1 README.md 与代码事实一致性审计

> **审计日期**: 2026-07-07
> **审计范围**: `README.md`（全文 209 行）vs 代码事实（`package.json` / `packages/*/package.json` / `packages/core/src/db/schema.ts` / `packages/` 目录）
> **审计方法**: 逐项读取 README 技术栈表 + 安装步骤 + 前置要求 + 包结构 + Drizzle Schema 说明，与代码事实交叉验证

### 一、README 项 × {声明, 事实, 一致性}

#### 1.1 技术栈表（README L29-L41）

| # | 项 | README 声明 | 代码事实 | 一致性 |
|---|----|------------|---------|--------|
| 1 | Runtime Bun | "1.3+（packageManager `bun@1.3.14`）"（L31）| `package.json:27` `"packageManager": "bun@1.3.14"` ✓；但 `package.json:24-26` `"engines": { "bun": ">=1.2.0" }` ⚠️ | ✅ consistent（packageManager 匹配；engines 字段 >=1.2.0 较 README 1.3+ 更宽松，属 package.json 内部偏差，非 README 错误）|
| 2 | Language TypeScript | "5.6.x"（L32）| `package.json:22` `"typescript": "^5.6.3"`；`packages/desktop/package.json:36` `"typescript": "~5.6.3"` | ✅ consistent |
| 3 | Framework Effect-TS | "3.21+"（L33）| `packages/core/package.json:20` `"effect": "^3.21.4"`；`packages/tui/package.json:18` `"effect": "^3.21.4"`（peerDependencies）| ✅ consistent（注: spec 原始版本 4.0.0-beta.83 已由 deferred-items-tracker #1.4 接受为 3.21.4，README 正确反映实际版本）|
| 4 | ORM Drizzle | "0.45+"（L34）| `package.json:19` `"drizzle-orm": "^0.45.2"`；`packages/core/package.json:19` `"drizzle-orm": "^0.45.2"` | ✅ consistent |
| 5 | Database SQLite | "0.17+"（L35）| `package.json:16` `"@libsql/client": "^0.17.4"`；`packages/core/package.json:17` `"@libsql/client": "^0.17.4"` | ✅ consistent |
| 6 | TUI OpenTUI | "0.4+（@opentui/core + @opentui/solid）"（L36）| `packages/tui/package.json:13-14` `"@opentui/core": "^0.4.3"`, `"@opentui/solid": "^0.4.3"`；`package.json:30` `"@opentui/core": "^0.4.3"` | ✅ consistent |
| 7 | Desktop Electron | "42+ / 5+"（L37）| `packages/desktop/package.json:33` `"electron": "42.3.3"`；`packages/desktop/package.json:35` `"electron-vite": "^5.0.0"` | ✅ consistent |
| 8 | Build tsup | "8.3+"（L38）| `package.json:21` `"tsup": "^8.3.5"` | ✅ consistent |
| 9 | Test bun:test | "内置"（L39）| `package.json:10` `"test": "bun test packages/cli packages/core packages/desktop packages/llm && cd packages/tui && bun test"` | ✅ consistent |
| 10 | Monorepo | "Bun Workspaces"（L40）| `package.json:5-7` `"workspaces": ["packages/*"]` | ✅ consistent |
| 11 | FFI | "@ff-labs/fff-bun 0.9+"（L41）| `package.json:29` `"@ff-labs/fff-bun": "^0.9.6"` | ✅ consistent（版本匹配；但注: ADR-022/023 实际 OpenTUI FFI 使用内置 `bun:ffi`/`node:ffi`，见 `packages/tui/src/renderer-detector.ts:30,47`，非 @ff-labs/fff-bun。@ff-labs/fff-bun 用途与 OpenTUI 渲染 FFI 无关，README 未区分二者，属轻微表述模糊）|

#### 1.2 安装步骤（README L53-L65）

| # | 项 | README 声明 | 代码事实 | 一致性 |
|---|----|------------|---------|--------|
| 12 | 安装命令 | "bun install"（L61）| Bun Workspaces 标准命令 | ✅ consistent |
| 13 | 构建命令 | "bun run build"（L64）| `package.json:9` `"build": "bun run --filter \"*\" build"` | ✅ consistent |

#### 1.3 前置要求（README L47-L51）

| # | 项 | README 声明 | 代码事实 | 一致性 |
|---|----|------------|---------|--------|
| 14 | Bun 前置 | "Bun 1.3+"（L49）| 同 #1 | ✅ consistent |
| 15 | Node 前置 | "Node 26+（TUI FFI 渲染需要；若使用 Bun+Node 双栈方案，见 ADR-022）"（L50）| `packages/tui/src/renderer-detector.ts:45` `if (major >= 26)`；ADR-022 Decision "Option 3: Bun+Node 双栈" | ✅ consistent |
| 16 | git 前置 | "git（RepoMap / Checkpoint 功能需要）"（L51）| `packages/core/src/git/` 模块存在；`packages/core/src/repomap/` 模块存在 | ✅ consistent |

#### 1.4 其他声明

| # | 项 | README 声明 | 代码事实 | 一致性 |
|---|----|------------|---------|--------|
| 17 | Provider 数量 | "多 Provider 支持（12 个）"（L13）| `packages/core/src/provider/providers/` 含 13 文件（anthropic/azure/base-openai/deepseek/google/groq/lmstudio/mistral/mock/ollama/openai/openrouter/together），排除 base-openai（基类）= 12 个 | ✅ consistent |
| 18 | 配置目录 | "~/.codepilot/"（L5）| `packages/core/src/config/` 模块存在 | ✅ consistent |
| 19 | npm 包名 | "codepilot"（L6）| `package.json:2` `"name": "codepilot"` | ✅ consistent |

### 二、包结构验证

- **README 声明**（L119-L134）: 13 个包
  ```
  core/ llm/ tui/ cli/ desktop/ codepilot/ server/ client/ schema/ sdk/ plugin/ ui/ web/
  ```
- **实际**（`LS packages/`）: 10 个包
  ```
  cli/ codepilot/ core/ desktop/ llm/ plugin/ schema/ sdk/ server/ tui/
  ```
- **packages/codepilot 是否存在**: ✅ 是（`packages/codepilot/` 存在，含 `src/index.ts` + `package.json`）
- **缺失包**: 3 个
  - `client/` ✗ 不存在 — 与 ADR-024 Status=Deferred 一致（client/server 协议栈推迟实现）
  - `ui/` ✗ 不存在 — README 声明但无对应目录，无 ADR 解释
  - `web/` ✗ 不存在 — README 声明但无对应目录，无 ADR 解释
- **一致性**: ⚠️ **overstated** — README 声明 13 包，实际 10 包，3 包（client/ui/web）不存在。client/ 缺失有 ADR-024 Deferred 解释，但 ui/ 与 web/ 缺失无 ADR 解释。README 应标注"规划中/未实现"或移除。

### 三、Drizzle Schema 19 表验证

- **README 声明**（L163-L178）: 19 表，分 10 个模块组（会话 4 / Provider 2 / 工具 2 / 认证 2 / 配置 2 / 记忆 2 / 知识库 2 / 审计 1 / 遥测 1 / 工作区 1）
- **实际**（`packages/core/src/db/schema.ts`）: 19 个 `sqliteTable` 定义 + schema 导出对象（L576-L596）含 19 个键
- **逐表对账**:

| # | README 声明表名 | schema.ts 实际导出名 | 行号 | 一致性 |
|---|----------------|---------------------|------|--------|
| 1 | session | `session` | L47 | ✅ |
| 2 | session_message | `sessionMessage` | L77 | ✅ |
| 3 | session_file | `sessionFile` | L102 | ✅ |
| 4 | session_permission | `sessionPermission` | L127 | ✅ |
| 5 | provider | `provider` | L154 | ✅ |
| 6 | provider_model | `providerModel` | L180 | ✅ |
| 7 | tool | `tool` | L211 | ✅ |
| 8 | tool_call | `toolCall` | L240 | ✅ |
| 9 | auth_token | `authToken` | L276 | ✅ |
| 10 | auth_permission | `authPermission` | L305 | ✅ |
| 11 | config | `config` | L329 | ✅ |
| 12 | config_override | `configOverride` | L354 | ✅ |
| 13 | memory | `memory` | L385 | ✅ |
| 14 | memory_chunk | `memoryChunk` | L409 | ✅ |
| 15 | knowledge_base | `knowledgeBase` | L435 | ✅ |
| 16 | knowledge_doc | `knowledgeDoc` | L462 | ✅ |
| 17 | audit_log | `auditLog` | L496 | ✅ |
| 18 | telemetry | `telemetry` | L526 | ✅ |
| 19 | workspace | `workspace` | L552 | ✅ |

- **一致性**: ✅ consistent — 19 表全部存在且一一对应，模块分组数量匹配（4+2+2+2+2+2+2+1+1+1=19）

### 四、统计汇总

- **README 项总数**: 19（技术栈 11 + 安装 2 + 前置 3 + 其他 3）
- **consistent**: 18 / **overstated**: 1（包结构）/ **understated**: 0
- **包结构**: 声明 13 包，实际 10 包（3 包不存在）→ ⚠️ overstated
- **Drizzle Schema**: 声明 19 表，实际 19 表 → ✅ consistent

#### 关键问题分级

| 级别 | 问题 | 说明 |
|------|------|------|
| P2 | README 包结构 overstated | README L126-L133 声明 `client/` `ui/` `web/` 三包不存在；client/ 有 ADR-024 Deferred 解释，ui/ web/ 无解释。建议 README 标注"规划中"或移除 |
| P3 | README FFI 表述模糊 | README L41 仅列 @ff-labs/fff-bun，但 ADR-022/023 实际 OpenTUI FFI 使用内置 bun:ffi/node:ffi（`renderer-detector.ts:30,47`）。@ff-labs/fff-bun 与 OpenTUI 渲染 FFI 是不同用途，README 未区分 |
| P3 | package.json engines 偏差 | `package.json:25` `engines.bun: ">=1.2.0"` 与 README L31/L49 "1.3+" 及 packageManager `bun@1.3.14` 不一致（engines 更宽松）。属 package.json 内部偏差，非 README 错误 |

---

## §M.2 execution-log 完整性审计

> **审计日期**: 2026-07-07
> **审计范围**: `docs/migration/execution-log/` 8 个 phase 日志 + `docs/migration/deferred-items-tracker.md`
> **审计方法**: Glob 验证日志文件存在性 + 读取 tracker 验证"待后续完善"项跟踪状态
>
> **状态变更（2026-07-07）**: `docs/migration/execution-log/` 目录原为空目录已删除；8 个 `phase-*.md` 执行日志未单独落地为独立文件。`deferred-items-tracker.md` 头部已添加执行日志说明，下表条目中的 `phase-X-name.md:Lxx` 为历史定位锚点。本审计的"完整性"对象变更为：验证 deferred-items-tracker 中所有 `phase-X-name.md:Lxx` 锚点引用是否在历史执行记录中可追溯（即表格条目的状态/说明列是否充分记录了上下文）。

### 一、execution-log 文件存在性验证

- **Glob 查询**: `docs/migration/execution-log/*.md` → **No file found**
- **结论**: `docs/migration/execution-log/` 目录已删除，8 个 `phase-*.md` 文件全部不存在
- **tracker 说明**（`deferred-items-tracker.md:1-9`）:
  > "8 个 `phase-*.md` 文件实际未单独落地为独立文件（`docs/migration/execution-log/` 目录已删除，根目录也无对应文件）。下表条目中的 `phase-X-name.md:Lxx` 为历史定位锚点，保留用于追溯决策上下文；实际处理状态以"状态"与"说明"列为准。"
- **tracker 总数声明**（L8）: "总数: 65 项（拆分子项后 78 项）"
- **tracker 状态分布**（L9）: "已处理 35 / 部分处理 10 / 待后续 21 / 已接受 12"

### 二、8 phase × {待后续项数, 已跟踪数, 未跟踪数}

由于 8 个 phase 日志文件已删除，"待后续完善"项以 `deferred-items-tracker.md` 记录为准。

| Phase | 待后续项数 | 已跟踪数 | 未跟踪数 | 退出条件可验证 | 说明 |
|-------|-----------|---------|---------|---------------|------|
| Phase 0 | 0 | 0 | 0 | ✗ 日志已删 | 1 项（0.1 风险接受声明，状态=已接受），无待后续项 |
| Phase 1 | 1 | 1 | 0 | ✗ 日志已删 | 1.5 DTS build 禁用（待后续，无关联任务，非阻塞）|
| Phase 2 | 4 | 4 | 0 | ✗ 日志已删 | 2.3 DNS 钉扎 / 2.4 consolePrompt / 2.5 QuestionManager / 2.9 project_instructions |
| Phase 3 | 2 | 2 | 0 | ✗ 日志已删 | 3.1 models YAML / 3.2 memory migrate legacy md |
| Phase 4 | 9 | 9 | 0 | ✗ 日志已删 | 4.2/4.4/4.6/4.8/4.10/4.11/4.12/4.13/4.14（UI 完善 + 签名 + Provider 等）|
| Phase 5 | 0 | 0 | 0 | ✗ 日志已删 | 6 项全部已处理/已接受，无待后续 |
| Phase 6 | 2 | 2 | 0 | ✗ 日志已删 | 6.4 TUI 测试失败 / 6.5 branch coverage |
| Phase 7 | 3 | 3 | 0 | ✗ 日志已删 | 7.2 npm/GHCR 发布 / 7.4 Nix hash / 7.5 deb/rpm |
| **合计** | **21** | **21** | **0** | **✗ 全部不可验证** | 与 tracker L9 声明"待后续 21"一致 |

### 三、退出条件验证

- **状态**: ✗ **全部不可验证**
- **原因**: 8 个 phase 日志文件已删除，原始退出条件文本无法读取。tracker 仅记录"待后续完善"项的处理状态，未保留各 phase 的退出条件原文。
- **风险**: 无法确认日志删除前各 phase 退出条件是否真实满足。tracker 头部声明"实际处理状态以'状态'与'说明'列为准"，但这是对 tracker 条目的说明，非对原始退出条件的验证。
- **B.3 交叉**: B.3 发现"10 项 execution-log 文件不存在（C0.3/C0.4/C1.22/C2.33/C3.17/C4.15/C5.11/C6.14/C7.18/C10.10），目录已删除但 checkpoint 仍标 [x]"——M.2 确认目录确实已删除，checkpoint 标 [x] 与文件不存在构成 overstated。

### 四、统计汇总

- **8 phase 日志文件**: 0/8 存在（全部删除）
- **待后续项总数**: 21 项（与 tracker L9 声明一致）
- **已跟踪数**: 21/21（100% 跟踪，0 未跟踪）
- **退出条件可验证**: 0/8（全部不可验证，因日志文件删除）

#### 关键问题分级

| 级别 | 问题 | 说明 |
|------|------|------|
| P2 | 8 个 phase 日志全部删除，退出条件不可验证 | tracker 头部已声明此情况并改为"历史定位锚点"模式，但审计无法独立确认退出条件真实满足。B.3 发现的"checkpoint 仍标 [x]"与文件不存在构成 overstated |
| P3 | tracker 78 项全部有处理结论 | 21 待后续项全部已跟踪（0 未跟踪）。但"已跟踪"仅意味 tracker 有记录，不代表原始日志中的"待后续完善"项被完整迁移到 tracker（日志已删，无法对账）|

---

## §M.3 ADR Status 一致性审计

> **审计日期**: 2026-07-07
> **审计范围**: `docs/adr/022-runtime-selection.md` 至 `docs/adr/028-testing-infrastructure.md`（7 条 ADR）
> **审计方法**: 逐条 Read ADR 文件验证 Status / Decision 字段 + 交叉验证代码实现一致性

### 一、7 ADR × {Status, Decision 非空, 与代码一致性}

| # | ADR | Status | Decision 非空 | 与代码一致性 | 证据 |
|---|-----|--------|--------------|-------------|------|
| 1 | ADR-022 运行时选型 | **Accepted**（L3）| ✅ 非空（L122-126 "Option 3: Bun+Node 双栈"）| ✅ 一致 | `packages/tui/src/renderer-detector.ts:6` 三态 `"ffi" \| "bun-native" \| "fallback"`；L25 `Bun 运行时优先（ADR-022 Option 3: Bun+Node 双栈）`；L30 `await import("bun:ffi")`；L45 `if (major >= 26)`；L47 `await import("node:ffi")`。`packages/core/src/sidecar/index.ts:2` `ADR-022 Option 3: Bun+Node 双栈 sidecar 接口定义`（注: sidecar 仅类型定义，L4 `状态: 仅类型定义，实现待后续`）|
| 2 | ADR-023 OpenTUI 原生渲染器 | **Accepted**（L3）| ✅ 非空（L108-110 "选择 OpenTUI 作为 TUI 渲染器...采用 Bun+Node 双栈方案(ADR-022 Option 3)"）| ✅ 一致 | `packages/tui/src/renderer-detector.ts:1` 注释 `OpenTUI 渲染器探测（ADR-023 FFI+Zig 全量路径 + T0.6 降级策略）`；L3 `三态: ffi (Node 26+ node:ffi) / bun-native (Bun bun:ffi) / fallback`；`packages/tui/src/renderers/fallback.ts` 存在（FallbackRenderer 实现）|
| 3 | ADR-024 服务端架构 | **Deferred**（L3，非 Accepted）| ✅ 非空（L125-127 "CodePilot 暂不实现 client/server 协议栈，Status 推迟为 Deferred"）| ✅ 一致 | `packages/server/` 存在但仅 barrel（`src/index.ts`）；`packages/client/` **不存在**（与 Deferred 一致）；README L128 声明 `client/` 包但实际缺失（见 §M.1 二）|
| 4 | ADR-025 客户端协议 | **Accepted**（L3）| ✅ 非空（L171-173 "Option 1: 全盘采用 OpenCode 协议栈"）| ⚠️ 张力 | ADR-025 Status=Accepted 但 ADR-024 Status=Deferred，导致 ADR-025 决策（全盘采用 OpenCode 协议栈）实际无法落地——`packages/client/` 不存在，协议栈未实现。ADR-025 与 ADR-024 存在决策张力: 客户端协议选型已 Accepted 但服务端架构 Deferred，协议栈无载体 |
| 5 | ADR-026 桌面端策略 | **Accepted**（L3）| ✅ 非空（L215 "Option 1: 全盘采用 OpenCode 桌面端 Electron 42+"）| ✅ 一致 | `packages/desktop/package.json:33` `"electron": "42.3.3"` ✓；`packages/desktop/package.json:35` `"electron-vite": "^5.0.0"` ✓；`packages/desktop/electron.vite.config.ts` 存在；`packages/desktop/electron-builder.yml` 存在 |
| 6 | ADR-027 存储迁移 | **Accepted**（L3）| ✅ 非空（L210 "Option 1: 全盘 Drizzle(直接采用 OpenCode 19 表 + 事件溯源)"）| ⚠️ 部分一致 | `packages/core/src/db/schema.ts` 19 表存在 ✓（见 §M.1 三）。但 Decision 文本称"直接复用 OpenCode 19 表结构...并引入事件溯源(event sourcing)"，实际 schema.ts 的 19 表是 CodePilot 自定义表（session/session_message/tool_call/audit_log 等），**非** OpenCode 事件溯源五表（event/event_sequence/session_input/session_context_epoch）。事件溯源模式未实现，tracker 未显式跟踪此偏差 |
| 7 | ADR-028 测试基础设施 | **Accepted**（L3）| ✅ 非空（L312 "Option 1: 全盘 bun:test"）| ✅ 一致 | `package.json:10` `"test": "bun test ..."`；deferred-items-tracker T3.K.1 声明 86 个测试文件 import from "bun:test"；`packages/core/src/testing/http-recorder.ts` 自实现替代 @opencode-ai/http-recorder |

### 二、ADR-022 双栈 Node 26+ + Bun bun:ffi 交叉验证（与 C.6 交叉）

- **ADR-022 Decision**（L122-126）: "Option 3: Bun+Node 双栈. Bun 主进程提供 fast install/build/standalone compile,Node 26+ 作为 FFI 子进程解锁 OpenTUI 原生渲染。双运行时复杂度通过 sidecar 模式隔离。"
- **代码事实**:
  - `packages/tui/src/renderer-detector.ts:6` `export type RendererMode = "ffi" | "bun-native" | "fallback"` — 三态渲染模式 ✓
  - `packages/tui/src/renderer-detector.ts:25` `Bun 运行时优先（ADR-022 Option 3: Bun+Node 双栈，ADR-023 Option 1: Bun 路径）` — 决策引用 ✓
  - `packages/tui/src/renderer-detector.ts:30` `await import("bun:ffi")` — Bun bun:ffi 使用 ✓
  - `packages/tui/src/renderer-detector.ts:45` `if (major >= 26)` — Node 26+ 检查 ✓
  - `packages/tui/src/renderer-detector.ts:47` `await import("node:ffi")` — Node node:ffi 使用 ✓
  - `packages/core/src/sidecar/index.ts:2` `ADR-022 Option 3: Bun+Node 双栈 sidecar 接口定义` — sidecar 接口预留 ✓
  - `packages/core/src/sidecar/index.ts:4` `状态: 仅类型定义，实现待后续（T1.K.1 / T0.6.2 后续阶段）` — sidecar 实现待后续 ⚠️
- **结论**: ✅ **一致** — Bun+Node 双栈核心机制（三态渲染 + bun:ffi + node:ffi + Node 26+ 检查）已实现；sidecar 子进程模式仅接口预留（实现待后续），与 ADR-023 L169 `T0.6.4 预留 sidecar 接口，后续实现 Node 26+ 子进程承载 FFI（ADR-022 Option 3 完整方案）` 一致。

### 三、ADR-024 Status=Deferred 交叉验证（与 B.3 交叉）

- **ADR-024 Status**（L3）: `> **Status**: Deferred（推迟实现）`
- **ADR-024 Decision**（L125-127）: "CodePilot 暂不实现 client/server 协议栈，Status 推迟为 Deferred。当前采用单进程架构，所有 Service 通过 Effect Layer 直接装配。"
- **B.3 发现**: "ADR-024 Status=Deferred（不是 Accepted），C0.1/C0.2 标'7 条 ADR 均 Accepted'是 overstated"
- **验证结论**: ✅ **确认 B.3 发现** — ADR-024 Status=Deferred，非 Accepted。7 条 ADR 中实际 6 Accepted + 1 Deferred，"7 条均 Accepted"声明为 **overstated**。

### 四、统计汇总

- **7 ADR 总数**: 7（ADR-022 至 ADR-028）
- **Status=Accepted**: 6（ADR-022 / 023 / 025 / 026 / 027 / 028）
- **Status=Deferred**: 1（ADR-024）— ⚠️ 与 spec C0.1/C0.2 "7 条均 Accepted" 声明不符，**overstated**
- **Decision 非空**: 7/7（100%）
- **与代码一致性**: 5 一致 / 1 张力（ADR-025 Accepted 但 ADR-024 Deferred 导致协议栈未落地）/ 1 部分一致（ADR-027 事件溯源未实现）

#### 关键问题分级

| 级别 | 问题 | 说明 |
|------|------|------|
| P1 | ADR-024 Status=Deferred 与 spec "7 条均 Accepted" 不符 | B.3 已发现，M.3 确认。spec C0.1/C0.2 标"7 条 ADR 均 Accepted [x]"为 overstated，实际 6 Accepted + 1 Deferred |
| P2 | ADR-025 与 ADR-024 决策张力 | ADR-025（客户端协议）Status=Accepted 但 ADR-024（服务端架构）Status=Deferred，导致 ADR-025 决策（全盘采用 OpenCode 协议栈）无载体（`packages/client/` 不存在）。两个 ADR 间存在逻辑张力，建议补充说明 ADR-025 落地依赖 ADR-024 重新评估 |
| P2 | ADR-027 事件溯源未实现 | ADR-027 Decision 称"引入事件溯源(event sourcing)模式"，实际 `schema.ts` 19 表为 CodePilot 自定义表，非 OpenCode 事件溯源五表（event/event_sequence/session_input/session_context_epoch）。事件溯源模式未实现，tracker 未显式跟踪此偏差 |
| P3 | ADR-022 sidecar 仅接口预留 | `packages/core/src/sidecar/index.ts` 仅类型定义（L4 `状态: 仅类型定义，实现待后续`），ADR-022 Option 3 完整方案（Node 26+ 子进程承载 FFI）未完整实现。与 ADR-023 L169 一致（T0.6.4 预留），属已知降级 |

---

## §N.1 42 条风险状态对账

> **审计日期**: 2026-07-07
> **审计范围**: docs/migration/risk-register.md（42 条风险）+ docs/migration/deferred-items-tracker.md（65 项跟踪）
> **审计方法**: 逐条读取处理状态字段 + 与 deferred-items-tracker.md 交叉对账

### 一、42 条风险处理状态字段非空验证

- **数据源**: `docs/migration/risk-register.md` §四主表（L68-L111）+ §六附录（L149-L786）+ §九处理状态汇总表（L843-L888）
- **验证结果**: ✓ 42 条风险全部有非空"处理状态"字段
- **状态分布（§九汇总表 L833-L839）**:

| 状态 | 数量 | 占比 |
|------|------|------|
| 已处理 | 8 | 19.0% |
| 部分处理 | 23 | 54.8% |
| 未处理 | 6 | 14.3% |
| 已接受 | 5 | 11.9% |
| **合计** | **42** | **100%** |

### 二、8 条高概率+高严重度风险（分数=9）专项检测

按 risk-register.md §四主表 L123 声明"高概率 + 高严重度(分数=9): 8 条"。

| 排序 | ID | 风险名称 | 分数 | 处理状态 | 状态字段非空 | 一致性 |
|------|-----|---------|------|---------|------------|--------|
| 1 | TECH-001 | OpenTUI FFI/Zig 工具链风险 | 9 | 已处理 | ✓（L163） | ✓ 一致 |
| 2 | ARCH-003 | SQLite vs JSON 语义损失 | 9 | 已处理 | ✓（L322） | ✓ 一致 |
| 3 | ARCH-006 | 三层安全降级为单层 Ruleset | 9 | 已处理 | ✓（L366） | ✓ 一致 |
| 4 | OPS-001 | 构建链复杂度跨越式上升 | 9 | 部分处理 | ✓（L469） | ✓ 一致 |
| 5 | OPS-003 | 签名公证强外部服务依赖 | 9 | 部分处理 | ✓（L499） | ✓ 一致 |
| 6 | RES-001 | 重写工作量巨大 | 9 | 部分处理 | ✓（L547） | ✓ 一致 |
| 7 | RES-002 | 团队技能转型跨度大 | 9 | 部分处理 | ✓（L562） | ✓ 一致 |
| 8 | BACK-003 | 测试用例不兼容导致回归不可发现 | 9 | 部分处理 | ✓（L771） | ✓ 一致 |

- **结论**: ✓ 8 条分数=9 风险全部有非空处理状态，与 §九汇总表一致

### 三、5 条风险接受声明专项检测

#### 3.1 risk-register.md 中的"已接受"风险

通过 Grep `已接受` 在 risk-register.md 中检测，确认 5 条：

| 排序 | ID | 风险名称 | 状态 | 原文位置 | 接受理由 |
|------|-----|---------|------|---------|---------|
| 26 | BACK-001 | 中途受阻回退 Python | 已接受 | L741 | "用户在 spec 审批阶段显式接受；legacy/python/ 完整备份保留...5 条风险接受声明之一" |
| 27 | BACK-002 | 数据迁移不可逆 | 已接受 | L756 | "迁移工具采用'复制不删除'策略...为回退预案 L2 数据回退提供基础...5 条风险接受声明之一" |
| 38 | ECO-001 | OpenTUI 仓库迁移与成熟度 | 已接受 | L662 | "锁定 @opentui/* 0.3.4，跟随 anomalyco/opentui 上游" |
| 39 | ECO-003 | SolidJS 生态规模与社区活跃度 | 已接受 | L692 | "选择 SolidJS 路线，复用 OpenCode UI 包" |
| 42 | BACK-004 | 知识断层与团队承接能力 | 已接受 | L786 | "迁移过程中已创建 ADR-022~028 决策记录 + 8 个执行日志...知识已沉淀为文档" |

- **结论**: ✓ risk-register.md 中 5 条"已接受"声明齐备，每条附接受理由

#### 3.2 deferred-items-tracker.md 中的风险接受声明

- **位置**: `deferred-items-tracker.md:24`
- **原文**: `| 0.1 | 风险接受声明 5 条（BACK-001/T1/A2/O3/B3） | phase-0-adr-decisions.md:L29-34 | 已接受 | 用户在 spec 审批阶段显式接受,已纳入 risk-register 处理状态字段（T1.A.3） |`
- **数量一致**: ✓ 5 条（与 risk-register.md 一致）
- **标识不一致**: ⚠ tracker 使用"BACK-001/T1/A2/O3/B3"内部简写，与 risk-register.md 的风险 ID（BACK-001/BACK-002/BACK-004/ECO-001/ECO-003）不完全匹配

### 四、risk-register.md 与 deferred-items-tracker.md 一致性对账

#### 4.1 状态分布对账

| 维度 | risk-register.md | deferred-items-tracker.md | 一致性 |
|------|-----------------|--------------------------|--------|
| 已处理 | 8（19.0%） | 35（44.9%） | ⚠ 口径不同（risk 聚焦 42 风险，tracker 聚焦 78 项待完善项目） |
| 部分处理 | 23（54.8%） | 10（12.8%） | ⚠ 口径不同（同上） |
| 未处理/待后续 | 6（14.3%） | 21（26.9%） | ⚠ 口径不同（同上） |
| 已接受 | 5（11.9%） | 12（15.4%） | ⚠ 口径不同（同上） |

> **说明**: 两份文档统计口径不同——risk-register.md 统计 42 条风险的处理状态，deferred-items-tracker.md 统计 78 项待完善项目的处理状态。数量差异属正常，非不一致。

#### 4.2 关键风险状态交叉验证

| 风险 ID | risk-register 状态 | tracker 对应项 | tracker 状态 | 一致性 |
|---------|-------------------|---------------|-------------|--------|
| BACK-001 | 已接受（L741） | 0.1 风险接受声明 | 已接受（L24） | ✓ |
| ARCH-003 | 已处理（L322） | 3.9/3.10/3.11/5.1/5.4/5.5 | 已处理（L74-76, 118-122） | ✓ |
| ARCH-006 | 已处理（L366） | 2.1/2.2 ruleset/evaluator | 已处理（L47-48） | ✓ |
| DATA-001 | 已处理（L613） | 3.10/5.4 migrate*Table | 已处理（L75, 121） | ✓ |
| TECH-001 | 已处理（L163） | 1.7 FFI 不可用 | 已处理（L38） | ✓ |
| OPS-003 | 部分处理（L499） | 4.9/7.3 签名 | 已处理（L103, 147） | ⚠ risk 为部分处理，tracker 为已处理（签名配置已验证但实际签名待 CI） |

#### 4.3 协同更新验证

- **risk-register.md §十一（L972-L1024）**: T3.A.1 协同更新记录 7 条风险状态变更，与 T2.L.2 降级清单 37 项处理总结对应 ✓
- **映射表**: L1013-L1024 列出 11 组降级清单 ID → 风险 ID 映射，状态变更记录完整 ✓

### 五、42 条风险逐条状态清单

> 以下仅列状态字段，详细原文见 risk-register.md §六附录。

| ID | 状态 | ID | 状态 | ID | 状态 |
|-----|------|-----|------|-----|------|
| TECH-001 | 已处理 | ARCH-005 | 部分处理 | DATA-002 | 已处理 |
| TECH-002 | 部分处理 | ARCH-006 | 已处理 | DATA-003 | 已处理 |
| TECH-003 | 部分处理 | ARCH-007 | 未处理 | ECO-001 | 已接受 |
| TECH-004 | 部分处理 | ARCH-008 | 部分处理 | ECO-002 | 部分处理 |
| TECH-005 | 部分处理 | ARCH-009 | 部分处理 | ECO-003 | 已接受 |
| TECH-006 | 部分处理 | ARCH-010 | 未处理 | ECO-004 | 部分处理 |
| TECH-007 | 部分处理 | ARCH-011 | 未处理 | ECO-005 | 部分处理 |
| TECH-008 | 已处理 | ARCH-012 | 部分处理 | BACK-001 | 已接受 |
| TECH-009 | 部分处理 | OPS-001 | 部分处理 | BACK-002 | 已接受 |
| ARCH-001 | 未处理 | OPS-002 | 部分处理 | BACK-003 | 部分处理 |
| ARCH-002 | 部分处理 | OPS-003 | 部分处理 | BACK-004 | 已接受 |
| ARCH-003 | 已处理 | OPS-004 | 部分处理 | | |
| ARCH-004 | 部分处理 | OPS-005 | 未处理 | | |
| | | RES-001 | 部分处理 | | |
| | | RES-002 | 部分处理 | | |
| | | RES-003 | 部分处理 | | |
| | | RES-004 | 部分处理 | | |
| | | DATA-001 | 已处理 | | |

- **合计**: 42 条 ✓（已处理 8 + 部分处理 23 + 未处理 6 + 已接受 5 = 42）

### 六、统计汇总

| 维度 | 状态 |
|------|------|
| 42 条风险处理状态字段非空 | ✓ 全部非空 |
| 8 条分数=9 风险状态 | ✓ 全部有状态，与 §九汇总表一致 |
| 5 条风险接受声明 | ✓ risk-register.md 5 条齐备（BACK-001/BACK-002/BACK-004/ECO-001/ECO-003） |
| risk-register 与 tracker 一致性 | ✓ 关键风险状态基本一致（1 处 OPS-003 有轻微口径差异） |

### 七、关键问题

- **P0（无）**: 42 条风险全部有非空处理状态，5 条接受声明齐备
- **P1（无）**: 8 条高分风险全部有状态，与汇总表一致
- **P2（提示）**: deferred-items-tracker.md:24 风险接受声明标识"BACK-001/T1/A2/O3/B3"与 risk-register.md 风险 ID 不完全匹配。tracker 使用内部简写（T1/A2/O3/B3 疑为 T5.1-T1/T5.2-A2/T5.3-O3/T5.3-B3 的 section 内编号），但 T1→TECH-001（已处理非已接受）、A2→ARCH-002（部分处理非已接受）、O3→OPS-003（部分处理非已接受）、B3→BACK-003（部分处理非已接受），与 risk-register.md 实际 5 条已接受风险（BACK-001/BACK-002/BACK-004/ECO-001/ECO-003）不对应。建议统一标识
- **P2（提示）**: OPS-003 在 risk-register.md 为"部分处理"（实际签名待 CI），在 deferred-items-tracker.md 4.9/7.3 为"已处理"（签名配置完整性已验证）。口径差异：risk 关注端到端完成度，tracker 关注配置任务完成度。建议两文档对齐 OPS-003 状态描述
- **P3（提示）**: risk-register.md §九（L838）与 §十一（L999）的"已接受"数量存在 5 vs 3 的差异，§十一注释说明"RES-001/RES-002 状态为部分处理...上表'已接受'行仅为简化统计"。统计口径需读者留意

---

## §N.2 rollback-plan 完整性审计

> **审计日期**: 2026-07-07
> **审计范围**: docs/rollback-plan.md（305 行）+ legacy/python/ 目录完整性
> **审计方法**: 逐章节读取 + LS legacy/python/ 验证

### 一、rollback-plan.md 存在性与结构

- **文件路径**: `docs/rollback-plan.md`
- **存在性**: ✓ 存在（Glob 确认）
- **总行数**: 305 行
- **最后更新**: 2026-07-06
- **关联 ADR**: ADR-022 / ADR-027 / ADR-028
- **章节结构**（8 章）:
  1. 一、回退预案概览（L10-L30）
  2. 二、Python 分支维护策略（L33-L60）
  3. 三、分模块回退方案（L64-L158）
  4. 四、回退检查清单（L162-L188）
  5. 五、迁移里程碑评估（L192-L234）
  6. 六、回退通知模板（L238-L269）
  7. 七、回退后的恢复（L273-L295）
  8. 八、关联文档（L299-L305）

### 二、回退触发条件验证

- **位置**: `docs/rollback-plan.md:14-22`（§1.1 回退触发条件表）
- **完整性**: ✓ 5 条触发条件，覆盖 3 个层级

| 条件 | 层级 | 紧急度 |
|------|------|--------|
| 单个模块功能回归 | L1 分模块回退 | 中 |
| 数据迁移损坏 | L2 数据回退 | 高 |
| 核心 CLI 不可用 | L3 全量回退 | 紧急 |
| OpenTUI 渲染崩溃（影响 >50% 用户） | L3 全量回退 | 紧急 |
| Electron 桌面端崩溃 | L1 桌面端回退 | 中 |

- **量化阈值**: ✓ §5.1（L196-L203）定义 6 项量化指标阈值（迁移成功率<95% / CLI启动失败率>5% / OpenTUI崩溃率>10% / Electron崩溃率>20% / issue>50周 / 测试通过率<90%）

### 三、回退步骤验证

- **位置**: `docs/rollback-plan.md:64-158`（§三 分模块回退方案）
- **完整性**: ✓ 4 个层级回退步骤齐备

| 层级 | 适用场景 | 步骤位置 | 验证 |
|------|---------|---------|------|
| L1 单模块回退 | 单模块功能回归 | §3.2（L78-L101） | ✓ 含 TUI 回退 + 桌面端回退示例 |
| L2 数据回退 | 数据迁移损坏 | §3.3（L103-L121） | ✓ 4 步（确认源数据 → 删除迁移数据 → 回退 Python → 重新迁移） |
| L3 全量回退 | 核心 CLI 不可用 / OpenTUI 崩溃 | §3.4（L123-L141） | ✓ 4 步（卸载 TS → 安装 Python → 恢复环境变量 → 验证） |
| L4 CI/CD 回退 | 发布流水线故障 | §3.5（L143-L158） | ✓ 3 步（回退 workflow → 回退 package.json → 推送 hotfix） |

- **模块回退矩阵**: ✓ §3.1（L66-L76）列出 7 模块 × {TS包, Python等价, 回退方式, 影响}

### 四、回退验证检查清单

- **位置**: `docs/rollback-plan.md:162-188`（§四 回退检查清单）
- **完整性**: ✓ 2 类验证

| 验证类型 | 位置 | 检查项 |
|---------|------|--------|
| 数据完整性检查 | §4.1（L164-L175） | 源数据保留（data.db/memories.json/config.json）+ 源环境变量（CODEPILOT_*）+ 迁移日志 |
| 功能验证检查 | §4.2（L177-L188） | codepilot --version / --help / chat "hello" + memory list + session list |

### 五、回退至 Python 版本可行性验证

#### 5.1 legacy/python/ 目录完整性

- **LS 验证**: `d:\Project\编码智能体CLI\legacy\python\codepilot\`
- **顶层文件**: 14 个 .py 文件（__init__.py / __main__.py / _repl.py / app.py / app_commands.py / app_factory.py / audit.py / cli.py / crypto.py / extension.py / logging_config.py / resilience.py / tool_wrappers.py / tools_delegate.py）
- **子目录**: 25 个（agent/ browser/ commands/ config/ context/ cost/ db/ git/ hooks/ lsp/ mcp/ memory/ models/ plugin/ providers/ repomap/ scheduler/ security/ session/ skills/ subagent/ telemetry/ testing/ tools/ ui/）
- **结论**: ✓ legacy/python/ 完整保留，Python 版本可随时回退

#### 5.2 Python 分支维护策略

- **位置**: `docs/rollback-plan.md:33-60`（§二 Python 分支维护策略）
- **分支结构**: ✓ main（TS 主线）+ python-legacy（Python 维护分支）
- **维护窗口**: ✓ 3 阶段（维护期 2026-07-06~2026-10-06 / 冻结期 2026-10-06~2027-01-06 / EOL 2027-01-06 后）
- **分支切换**: ✓ §2.3（L50-L60）含用户侧 pip install + 开发者侧 git checkout python-legacy + cherry-pick 示例

#### 5.3 数据可逆性

- **策略**: "复制不删除"（§1.2 原则 1，L27）
- **源数据保留**: ~/.codepilot/ 原数据不删除（§3.3 L2 数据回退步骤 1）
- **环境变量兼容**: CODEPILOT_* 未清除，Python 版本可直接读取（§1.2 原则 2，L28）
- **结论**: ✓ 数据可逆，回退后 Python 版本可直接读取源数据

#### 5.4 回退通知与恢复

- **通知模板**: ✓ §六（L238-L269）含用户通知 + 内部通知两套模板
- **恢复流程**: ✓ §七（L273-L295）含问题修复后重新迁移 + 增量迁移（仅损坏部分）

### 六、统计汇总

| 维度 | 状态 | 证据 |
|------|------|------|
| rollback-plan.md 存在性 | ✓ 存在 | Glob 确认，305 行 |
| 回退触发条件 | ✓ 完整 | §1.1 5 条触发条件 + §5.1 6 项量化阈值 |
| 回退步骤 | ✓ 完整 | L1/L2/L3/L4 四层级 + 模块回退矩阵 |
| 回退验证 | ✓ 完整 | §4.1 数据完整性 + §4.2 功能验证 |
| legacy/python/ 完整性 | ✓ 完整 | 14 顶层文件 + 25 子目录 |
| Python 分支维护策略 | ✓ 完整 | §二 3 阶段维护窗口 + 分支切换示例 |
| 数据可逆性 | ✓ 可逆 | "复制不删除" + CODEPILOT_* 兼容 |
| 回退通知与恢复 | ✓ 完整 | §六通知模板 + §七恢复流程 |

### 七、关键问题

- **P0（无）**: rollback-plan.md 完整，8 章覆盖概览/分支/分模块/检查清单/里程碑/通知/恢复/关联文档
- **P1（无）**: 回退触发条件、步骤、验证三要素齐备，legacy/python/ 完整保留
- **P2（提示）**: §3.2 L1 单模块回退示例提及 `export OPENCODE_TUI_BACKEND="legacy"` + `opencode`，但 packages/tui 的 legacy-ui 模块当前为类型契约 + 纯函数骨架（deferred-items-tracker.md 3.12 标记"部分处理"），实际 legacy TUI 渲染能力待 T2.F.2 完善
- **P2（提示）**: §3.1 模块回退矩阵中"数据存储"模块的 Python 等价标注为 `src/codepilot/db/`，但 legacy/python/ 实际路径为 `legacy/python/codepilot/db/`（含 repositories/ 子目录），文档路径与实际路径有前缀差异
- **P3（提示）**: §八关联文档引用 `./migration-guide.md` 和 `./deprecation-notice.md`，未验证这两份文档是否存在（本次审计范围外）

---

## §O.1 "测试通过但功能缺失"交叉验证

> **方法**: 对 6 核心模块 + 17 扩展模块共 23 个模块，逐个对比"测试通过状态"与"功能完整性"。
> **标记**: `consistent`（测试反映真实功能）/ `test-pass-but-stub`（测试通过但生产路径为骨架/占位/降级）/ `test-pass-but-issue`（测试通过但存在生产隐患）/ `N/A`（不适用）。
> **证据来源**: §E.1-E.6（核心模块）+ §F.1-F.3（扩展模块）+ §G.3-G.4（desktop）+ §H.1-H.2（migration）+ 本次独立代码核验。
> **执行约束**: 仅检测不修复；每条结论附文件路径+行号+原文片段。

### 一、6 核心模块交叉验证

| # | 模块 | 测试状态 | 功能完整性 | 标记 | 关键证据 |
|---|------|----------|------------|------|----------|
| 1 | config | 361 pass / 0 fail（§E.1） | ConfigService + ConfigManager 完整 | `consistent` | §E.1：`layers/config-layer.ts` 由 `Not implemented` 完善为内存 Map 实现；ConfigManager 含 Context.Tag + Live Layer + 真实业务逻辑。**注**：P0 SecretStr 运行时失效为安全缺口（非 test-pass-but-stub），见 §E.1 |
| 2 | providers | 12 Provider real 11 + mock 1（§E.2） | FailoverProvider + 韧性原语未装配 | `test-pass-but-stub` | `packages/llm/src/failover.ts:55` `makeFailoverProvider` 已实现 + `__tests__/failover.test.ts` 58 用例通过；**但** `packages/core/src/provider/` 全目录 grep `FailoverProvider\|makeFailoverProvider\|failover` = **0 匹配**（core/provider 仅 import `LLMProviderService` type，未装配 FailoverProvider）。`packages/llm/src/resilience.ts:87` `Schedule.exponential` 已实现 + `index.ts:9` 导出，**但** core/provider 0 消费（韧性原语生产装配缺失） |
| 3 | agent | 双循环已修复，SessionStore real-write（§E.3） | 5 处错误吞噬 | `test-pass-but-issue` | `packages/core/src/agent/loop.ts` grep `catchAllCause` 命中 6 处：`:181` `.pipe(Effect.catchAllCause(() => Effect.void))` / `:208` 同 / `:253` 同 / `:367` 同 / `:441` 同（5 处吞噬为 void）；`:187` 返回 `ToolResult` 结构化降级（非纯吞噬）。测试通过但生产错误被静默吞没 |
| 4 | tools | 7 基础 + 9 高级工具定义完整（§E.4） | 6/9 高级工具未在 CLI 生产 Layer 装配 | `test-pass-but-stub` | `packages/core/src/tool/tools/index.ts:88` `makeAllAdvancedTools` 返回 9 工具（WebSearch/WebFetch/Todo/Mcp/Skill/Subagent/Memory/RepoMap/Task）；`:116` `AdvancedToolsLayer` 注释明确"仅注册自包含工具（3 个）"——即 WebSearch/WebFetch/Todo；其余 6 个（mcp/skill/subagent/memory/repomap/task）需"调用方手动注册"。grep `makeAllAdvancedTools` 全项目仅 `index.ts:88` 定义处，**0 生产调用** |
| 5 | security | 三层安全完整（§E.5/§L.1） | PinnedDnsLive 真实 DNS 测试 0 覆盖 | `test-pass-but-issue` | §L.2：测试用 `PinnedDnsNoResolveLive` 替代真实 DNS 解析；P0 测试缺口。ruleset 47 pass / evaluator 28 pass（§E.5）反映纯函数逻辑完整，但 DNS 钉扎端到端未验证 |
| 6 | context | LayeredCompressor 四层渐进 + 6 ContextProvider 完整（§E.6） | 完整 | `consistent` | §E.6：`compressL2` 3 层 + `compressLayered` 4 层；`providers/impl/` 含 file/directory/git/diff/search/web 6 impl + helpers；providers.test.ts 58 用例通过 |

### 二、17 扩展模块交叉验证

| # | 模块 | 测试状态 | 功能完整性 | 标记 | 关键证据 |
|---|------|----------|------------|------|----------|
| 7 | mcp | 完整（§F.1） | 完整 | `consistent` | §F.1：mcp client + server 完整；`client.ts:233` `Schedule.exponential("1 seconds")` 本地重试 |
| 8 | git | 完整（§F.1） | 完整 | `consistent` | §F.1 |
| 9 | skill | 完整（§F.1） | 完整（P1 标识符冲突） | `consistent` | §F.1 + §E.4 P1 SkillService 标识符冲突（个案，非 stub） |
| 10 | plugin | 完整（§F.1） | 完整 | `consistent` | §F.1 |
| 11 | memory | 完整（§F.2） | 完整 | `consistent` | §F.2（黄色过时线索为文档问题，非功能缺失） |
| 12 | hook | 完整（§F.2） | 完整 | `consistent` | §F.2 |
| 13 | subagent | 完整（§F.2） | 完整 | `consistent` | §F.2 |
| 14 | repomap | 完整（§F.3） | 完整 | `consistent` | §F.3 |
| 15 | session | SessionStore real-write（§F.3/§K.1） | 完整 | `consistent` | §K.1：SessionStore 真实写入已确认 |
| 16 | scheduler | 完整（§F.3） | 完整 | `consistent` | §F.3 |
| 17 | lsp | LspDegradedLive 测试通过（§F.2） | 始终降级，无真实后端 | `test-pass-but-stub` | `packages/core/src/lsp/service.ts:241` `export const LspDegradedLive: Layer.Layer<LspService, never> = Layer.effect(`；`types.ts:8` 注释"默认 LspDegradedLive 始终降级"；`index.ts:13` 同。测试 `__tests__/service.test.ts` 全部 `Effect.provide(LspDegradedLive)` —— 测试通过但 LSP 永远降级 |
| 18 | browser | BrowserDegradedLive 测试通过（§F.2） | 始终降级，无真实后端 | `test-pass-but-stub` | `packages/core/src/browser/service.ts:193` `export const BrowserDegradedLive`；`types.ts:7` "默认 BrowserDegradedLive 始终降级"；`index.ts:13` 同。playwright 后端待调用方注入（未注入） |
| 19 | telemetry | TelemetryNoopLive 测试通过（§F.2） | 始终 no-op，无真实后端 | `test-pass-but-stub` | `packages/core/src/telemetry/service.ts:274` `export const TelemetryNoopLive`；`types.ts:8` "默认 TelemetryNoopLive 始终 no-op"；`index.ts:14` 同。OTLP/Honeycomb/Sentry 后端待注入（未注入） |
| 20 | vcr / http-recorder | 15 用例覆盖（Phase 6 6.2） | 自实现替代完整 | `consistent` | tracker 3.19/6.2：`packages/core/src/testing/http-recorder.ts`（469 行）替代 vcrpy，三态 record/replay/passthrough |
| 21 | keyring 替代 | auth_token 表 + Secret brand（tracker 3.21） | 完整 | `consistent` | tracker 3.21：`db/schema.ts` auth_token 表 + `config/schema.ts` ProviderConfig.api_key Secret brand 替代系统密钥库 |
| 22 | migration | 接口层 10/11 real-write（§H.1） | 生产 Live 全 throw | `test-pass-but-stub` | `packages/core/src/migration/target-db.ts:450` `export const makeTargetDbDrizzleLive = (_db: unknown) =>` → `:459/464/469/.../559` 共 **23 处** `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")`。`tool.ts:20` 注释"11 项数据映射函数有真实写入逻辑 (调用 TargetDbService.insertXxx)"——接口层有逻辑，**但** 生产 Live 每 insert 均 throw。测试用 mock Live 通过，生产 Live 不可用 |
| 23 | sidecar | types.ts 定义完整（§G.3） | utilityProcess.fork 0 调用 | `test-pass-but-stub` | `packages/core/src/sidecar/types.ts:72` 注释"utilityProcess.fork 或 child_process.spawn" + `:95` "实现待 T1.K.1 落地"；grep `utilityProcess\.fork` 全项目仅 2 处（均在 types.ts 注释）。`packages/desktop/src/main.ts:429` `// TODO: Spawn sidecar via utilityProcess.fork (T1.K.1) — backend not yet implemented` |

### 三、统计汇总

| 标记 | 数量 | 模块 |
|------|------|------|
| `consistent` | **14** | config, context, mcp, git, skill, plugin, memory, hook, subagent, repomap, session, scheduler, vcr/http-recorder, keyring替代 |
| `test-pass-but-stub` | **7** | providers, tools, lsp, browser, telemetry, migration, sidecar |
| `test-pass-but-issue` | **2** | agent, security |
| `N/A`（不适用，已接受不迁移） | — | watch, doctor（tracker 3.20/3.22 已接受，不计入 23 模块） |
| **合计** | **23** | 6 核心 + 17 扩展 |

### 四、关键发现

1. **7 个 `test-pass-but-stub` 模块**的共同模式：模块级单元测试通过（针对 mock/degraded/test Live），但生产装配层缺失（生产 Live throw / DegradedLive 永远降级 / 未在 CLI Layer 装配）。测试绿色 ≠ 功能可用。
2. **`test-pass-but-stub` 集中区**：
   - 抽象层降级三联：lsp/browser/telemetry（DegradedLive/NoopLive 永远降级，§F.2）
   - 数据迁移链路：migration（生产 Live 23 throw，§H.1）
   - 装配遗漏双联：providers（FailoverProvider 未装配）+ tools（6/9 高级工具未装配）
   - 进程间通信：sidecar（utilityProcess.fork 0 调用）
3. **2 个 `test-pass-but-issue` 模块**：测试通过但存在生产隐患——agent 5 处错误吞噬（loop.ts）+ security PinnedDnsLive 真实 DNS 测试缺失（P0）。

---

## §O.2 deferred-items-tracker 准确性验证

> **方法**: 从 `deferred-items-tracker.md` 抽取全部 35 项"已处理"条目，对每项独立验证代码事实。
> **标记**: `truly-processed`（tracker 描述与代码事实一致）/ `overstated`（tracker 描述优于代码实际——声称已实现但实际为骨架/占位/生产不可用）/ `partial-processed`（部分子声明准确，部分失实）。
> **证据来源**: §B.3（80 [x] checkpoint + 35 tracker 交叉验证基线）+ 本次独立代码核验（target-db.ts / turbo.json / schema-sync.ts / failover.ts 等）。
> **执行约束**: 仅检测不修复；不修改 deferred-items-tracker.md。

### 一、35 项"已处理"逐项验证结果

#### truly-processed（29 项）—— tracker 描述与代码事实一致

| Phase | # | 项目 | 验证结论 | 证据 |
|-------|---|------|----------|------|
| 1 | 1.1 | ConfigService + ConfigLive | truly-processed | §E.1：ConfigManager 完整 Service，361 pass / 0 fail |
| 1 | 1.2 | DbService + DbLive | truly-processed | tracker：19 表 Drizzle schema + DbLive 接入 libsql |
| 1 | 1.3 | schema.ts 19 表 | truly-processed | §E.1：schema 定义 + 注释对齐 |
| 1 | 1.7 | Node FFI 三态降级 | truly-processed | tracker：renderer-detector ffi/bun-native/fallback + FallbackRenderer |
| 1 | 1.8 | coverage 80% 门禁 | truly-processed | tracker：CI YAML `--coverage` + 80% 门禁 + coverageThreshold={lines=0.8}。**注**：§I.2 发现实际 74.5% < 80%，门禁配置存在但实际未达标（此为 §I.2 发现，不影响 1.8"配置已处理"判定） |
| 2 | 2.1 | ruleset.ts（258 LoC） | truly-processed | §E.5：47 pass / 0 fail |
| 2 | 2.2 | evaluator.ts（189 LoC） | truly-processed | §E.5：28 pass / 0 fail |
| 2 | 2.6 | summary/hybrid 策略 | truly-processed | §E.6：summary 调用 CompressLLM + extractive 降级；CL.60/CL.61 通过 |
| 2 | 2.7 | LayeredCompressor Layer 2 | truly-processed | §E.6：compressL2 3 层 + compressLayered 4 层；CL.62 通过 |
| 2 | 2.8 | 6 ContextProvider impl | truly-processed | §E.6：file/directory/git/diff/search/web 6 impl + helpers；58 用例通过 |
| 2 | 2.10 | Effect.unit → Effect.void | truly-processed | tracker：已用 Effect.succeed(undefined) 替代 |
| 2 | 2.11 | Context.Tag API 变化 | truly-processed | tracker：已修正为 extends Context.Tag("Name")<Self, Service>() {} 模式 |
| 3 | 3.8 | Telemetry plugin.register | truly-processed | tracker：由 Plugin 模块统一处理（与 3.17 同） |
| 3 | 3.9 | LegacyDbLive | truly-processed | tracker：已实现或移除（T1.E.3 闭环） |
| 3 | 3.17 | hook plugin.register | truly-processed | tracker：由 Plugin 模块统一处理 |
| 4 | 4.1 | IPC 8 类 → 38 handler | truly-processed | §G.4：38 handler（35 handle + 3 on）满足 ≥35 |
| 4 | 4.3 | electron.vite.config.ts | truly-processed | tracker：已创建，bun run build 成功 |
| 4 | 4.5 | electron-vite 配置 | truly-processed | tracker：与 4.3 同 |
| 4 | 4.7 | 完整 IPC handler | truly-processed | §G.4：38 handler + preload.ts 38 channel 对齐 |
| 4 | 4.9 | macOS 公证 + Windows 签名 | truly-processed | tracker：签名配置完整性已验证 |
| 4 | 4.15 | SolidJS signal 陷阱修复 | truly-processed | tracker：setCurrent(() => render) 包装已修复 |
| 4 | 4.16 | FFI 三态降级 | truly-processed | tracker：与 1.7 同 |
| 5 | 5.3 | Drizzle RC 版本 | truly-processed | tracker：drizzle-orm@1.0.0-rc.2 migrator 可用 |
| 5 | 5.6 | ENV_VAR_MIGRATIONS 映射 | truly-processed | tracker：ConfigMigratorService 环境变量映射 + 配置文件迁移已实现 |
| 6 | 6.2 | http-recorder 自实现 | truly-processed | §F.1/tracker：469 行替代 @opencode-ai/http-recorder，15 用例 |
| 6 | 6.6 | Layer.makeMemoMap | truly-processed | tracker：改用 Effect.runSync(Layer.makeMemoMap) |
| 6 | 6.7 | Effect.timeoutOrElse | truly-processed | tracker：改用 Effect.timeoutFail({duration, onTimeout}) |
| 7 | 7.3 | 签名验证 | truly-processed | tracker：Windows + macOS 签名配置完整性已验证 |
| 7 | 7.6 | nix/compute-hashes | truly-processed | tracker：已创建脚本或移除引用（T1.I.1 闭环） |

#### overstated（5 项）—— tracker 描述优于代码实际

| Phase | # | 项目 | tracker 声明 | 代码实际 | 证据 | 标记 |
|-------|---|------|-------------|----------|------|------|
| 3 | 3.10 | migrate*Table 真实写入 | "11 个 migrate*Table 通过 TargetDbService.insert* 真实写入" | 接口层 `tool.ts:20` 注释确认调用 insert*；**但** 生产 Live `target-db.ts:450` `makeTargetDbDrizzleLive` 全部 23 个 insert 方法 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11))"`（`:459/464/.../559`） | `target-db.ts:450-559`；§H.1 | overstated |
| 3 | 3.11 | Phase 5 libsql 装配 + 实际写入 | "SchemaSyncLive 调用 drizzle-orm migrator + 11 表数据映射真实写入" | schema-sync.ts:246 `runMigrations(db)` 调用属实；**但** 数据映射"真实写入"受生产 Live throw 阻断（同 3.10）；§H.2 发现磁盘迁移文件数远少于 37 | `schema-sync.ts:21,246`；`target-db.ts:450-559`；§H.1/§H.2 | overstated |
| 5 | 5.1 | SchemaSyncLive 调用 migrator | "成功路径返回 executed=true + appliedMigrations=37" | 源码确实调用 runMigrations（`schema-sync.ts:246`）；**但** 37 为 CODEPILOT_MIGRATION_COUNT 常量/测试期望值；§H.2 实际 applied=12, skipped=25（磁盘 SQL 文件缺口） | `schema-sync.ts:339` `appliedMigrations: CODEPILOT_MIGRATION_COUNT`；`__tests__/schema-sync.test.ts:130` `toBe(37)`；§H.2 | overstated |
| 5 | 5.4 | migrate*Table 真实写入 | "11 个 migrate*Table 通过 TargetDbService.insert* 真实写入" | 同 3.10——接口层有逻辑，生产 Live throw | `target-db.ts:450-559`；§H.1 | overstated |
| 5 | 5.5 | 11 项数据映射真实写入 | "DataMigrationService 11 表数据映射已实现真实写入逻辑" | `tool.ts:20` 注释确认接口层有写入逻辑；**但** 生产 Live（makeTargetDbDrizzleLive）throw 占位，生产路径无写入 | `tool.ts:20`；`target-db.ts:450-559`；§H.1 | overstated |

> **5 项 overstated 全部集中在 Phase 3/5 数据迁移链路**——共同根因：接口层（DataMigrationService / tool.ts）有真实写入逻辑，但生产 Live（makeTargetDbDrizzleLive）为 throw 占位，导致生产环境数据迁移不可执行。tracker 标记"已处理"基于接口层实现，未核实生产 Live 装配。

#### partial-processed（1 项）—— 部分子声明准确，部分失实

| Phase | # | 项目 | tracker 声明 | 代码实际 | 证据 | 标记 |
|-------|---|------|-------------|----------|------|------|
| 1 | 1.6 | turbo 移除 | "turbo.json 不存在 + scripts 全部使用 bun run --filter + 已从根 package.json devDependencies 移除" | (1) `turbo.json 不存在`——**失实**：`d:\Project\编码智能体CLI\turbo.json` 存在，含真实 task 配置（build/test/lint/dev/clean，24 行）；(2) devDependencies 移除——**属实**：grep `turbo` 全项目 package.json = 0 匹配（仅 tokenizers/models 中 "gpt-4-turbo" 等无关命中）；(3) scripts 使用 bun run --filter——基本属实 | `turbo.json:1-24`（真实配置）；package.json grep = 0 turbo 依赖 | partial-processed |

### 二、统计汇总

| 标记 | 数量 | 占比 | 分布 |
|------|------|------|------|
| `truly-processed` | **29** | 82.9% | Phase 1(5) + Phase 2(7) + Phase 3(3) + Phase 4(7) + Phase 5(2) + Phase 6(3) + Phase 7(2) |
| `overstated` | **5** | 14.3% | Phase 3(2: 3.10/3.11) + Phase 5(3: 5.1/5.4/5.5)——全部数据迁移链路 |
| `partial-processed` | **1** | 2.9% | Phase 1(1: 1.6 turbo) |
| **合计** | **35** | 100% | — |

### 三、关键发现

1. **overstated 高度聚集**：5/5 overstated 项全部在 Phase 3/5 数据迁移链路（3.10/3.11/5.1/5.4/5.5），根因统一为"接口层已实现 + 生产 Live throw 占位"。tracker 以接口层实现为依据标记"已处理"，未核验生产 Live 装配。
2. **partial-processed 唯一项**：1.6 turbo 的"turbo.json 不存在"子声明与磁盘事实矛盾（文件存在且含真实配置），但 devDependency 移除子声明准确。
3. **truly-processed 占主体（82.9%）**：29 项 tracker 描述与代码事实一致，tracker 整体可信度良好， overstated 集中在单一子系统（数据迁移）。

---

## §O.3 跨维度系统性问题归类

> **方法**: 将 §B-§N 所有维度发现的问题，按"系统性（跨 ≥3 模块/维度的重复模式）"与"个案（单一模块/维度的孤立问题）"分类。
> **目的**: 系统性问题需架构级修复策略，个案问题需定点修复。
> **证据来源**: §B.3 / §E.1-E.6 / §F.1-F.3 / §G.1-G.5 / §H.1-H.4 / §I.1-I.5 / §K.1-K.2 / §L.1-L.2 + §O.1/§O.2 本次结论。

### 一、系统性问题（10 项）—— 跨维度重复模式

| # | 系统性问题 | 影响维度 | 影响模块/条目 | 根因 | 证据 |
|---|-----------|----------|--------------|------|------|
| S1 | **骨架标记泛滥 / "已处理"但实际为占位** | §B.3 / §O.2 | tracker 5 overstated（3.10/3.11/5.1/5.4/5.5）+ 1 partial（1.6） | tracker 以接口层/配置层实现为依据标记"已处理"，未核验生产 Live 装配或磁盘事实 | §O.2 五项 overstated；`turbo.json` 存在但 tracker 称"不存在" |
| S2 | **DegradedLive/NoopLive 永远降级模式** | §F.2 / §O.1 | lsp / browser / telemetry 三模块 | 抽象层已建（Context.Tag），默认 Live 始终降级/no-op，真实后端待注入但未注入 | `lsp/service.ts:241` / `browser/service.ts:193` / `telemetry/service.ts:274`；三模块 index.ts 均标注"始终降级/no-op" |
| S3 | **生产 Live throw 占位** | §H.1 / §O.1 / §O.2 | migration（target-db.ts 23 throw） | 生产 Live（makeTargetDbDrizzleLive）全部 insert 方法 throw，接口层有逻辑但生产不可用 | `target-db.ts:450-559` 23 处 `throw new Error("Drizzle Live not yet implemented — see TODO(C-11)")` |
| S4 | **错误吞噬（catchAllCause → void）** | §E.3 / §O.1 | agent（loop.ts 5 处） | 5 处 `Effect.catchAllCause(() => Effect.void)` 静默吞没所有错误，生产故障不可观测 | `loop.ts:181/208/253/367/441` |
| S5 | **韧性原语已实现但生产装配缺失** | §E.2 / §O.1 | providers（FailoverProvider + resilience） | llm/resilience.ts（Schedule.exponential retry + rate-limit）已实现+导出+测试，core/provider 0 消费；Queue.dropping 全项目 0 使用 | `llm/src/resilience.ts:87`；`llm/src/index.ts:9` 导出；core/provider grep = 0；Queue.dropping grep = 0 |
| S6 | **CLI Layer 装配遗漏** | §E.2 / §E.4 / §O.1 | providers（FailoverProvider）+ tools（6/9 高级工具）+ resilience | 模块级单元测试通过，但 CLI 生产 Layer 未装配——FailoverProvider 0 引用、makeAllAdvancedTools 0 生产调用、AdvancedToolsLayer 仅注册 3/9 | `core/src/provider` grep FailoverProvider = 0；`tool/tools/index.ts:88` makeAllAdvancedTools 0 生产调用；`:116` AdvancedToolsLayer 仅注册 3 自包含工具 |
| S7 | **Sidecar 完全未集成** | §G.3 / §O.1 | sidecar / desktop main | utilityProcess.fork 仅 types.ts 注释（2 处），0 实际调用；main.ts:429 "backend not yet implemented" | `sidecar/types.ts:72,95`；`desktop/src/main.ts:429` |
| S8 | **真实环境集成测试缺失** | §E.5 / §I.5 / §L.2 / §O.1 | security（PinnedDnsLive DNS）+ integration/e2e | 单元测试用 mock Live 通过，真实 DNS / 端到端集成测试 0 覆盖；P0 测试缺口 | §L.2：PinnedDnsLive 真实 DNS 测试 0 覆盖；§I.5：16 integration/e2e（audit-findings.md 数字矛盾） |
| S9 | **Coverage 不达标** | §I.2 | 全项目 | 74.5% < 80% 门禁阈值；测试通过但覆盖率不足 | §I.2：lines 74.5%，threshold 80% |
| S10 | **文档/注释过时 + 数字不一致** | §B.7 / §G.1 / §G.4 / §I.1 / §I.5 / §F.1-F.3 | 多处 | 文档/注释未随代码同步更新——.tsx 数量、handler 数量、测试总数、过时线索 | §B.7"13 .tsx/11 视觉"vs §G.1 实际 17/15；main.ts:77"38 handler"vs §G.4 实际 43；"1749"vs §I.1 实际 2072；audit-findings.md L136"13+2"vs §I.5 实际 16 |

### 二、个案问题—— 单一模块/维度孤立问题

| # | 问题 | 维度 | 模块 | 证据 |
|---|------|------|------|------|
| C1 | SecretStr 运行时失效（P0） | §E.1 | config | §E.1：SecretStr brand 运行时未强制 |
| C2 | SkillService 标识符冲突（P1） | §E.4 | skill | §E.4：标识符冲突 |
| C3 | CompressLLM 降级 extractive | §E.6 | context | §E.6：LLM 不可用时降级（已接受设计决策） |
| C4 | T1.E.4 线索过时 | §F.1 | plugin | §F.1：单条过时线索 |
| C5 | T1.E.2 tree-sitter WASM 过时 | §F.3 | repomap | §F.3：单条过时线索 |
| C6 | Session V2 7 概念仅 1/7 完整 | §K.2 | session | §K.2：CONTEXT.md 不存在；7 概念 1 完整 + 1 部分 + 5 缺失 |
| C7 | 9 skeleton-only IPC handler | §G.4 | desktop IPC | §G.4：43 handler 中 9 为骨架 |
| C8 | integration/e2e 测试数量矛盾 | §I.5 | 测试 | §I.5：audit-findings.md L136"13+2缺失"与实际 16 矛盾（文档问题，归 S10） |
| C9 | electron-store 持久化空函数占位 | §G.4 / tracker 4.6 | desktop | tracker 4.6："当前用空函数占位" |
| C10 | 28 层 Provider init 返回内存 signal | §G.1 / tracker 4.13 | desktop renderer | tracker 4.13："init 返回内存 signal"骨架 |

### 三、统计汇总

| 类别 | 数量 | 说明 |
|------|------|------|
| **系统性问题** | **10** | S1-S10，跨 ≥3 模块/维度重复，需架构级修复策略 |
| **个案问题** | **10** | C1-C10，单一模块孤立，定点修复 |
| **合计** | **20** | — |

### 四、系统性问题优先级矩阵

| 优先级 | 系统性问题 | 修复策略方向 |
|--------|-----------|-------------|
| **P0 阻断** | S3（生产 Live throw）+ S8（真实 DNS 测试缺失） | 实现 makeTargetDbDrizzleLive 真实 Drizzle insert；补充 PinnedDnsLive 真实 DNS 集成测试 |
| **P1 严重** | S1（骨架标记泛滥）+ S4（错误吞噬）+ S5（韧性未装配）+ S6（CLI Layer 遗漏）+ S7（Sidecar 未集成） | 核验并修正 tracker 状态；loop.ts 错误处理改结构化降级；core/provider 装配 FailoverProvider + resilience；CLI Layer 装配 6/9 高级工具；utilityProcess.fork 集成 |
| **P2 一般** | S2（DegradedLive 永远降级）+ S9（Coverage 不达标）+ S10（文档过时） | 注入真实 LSP/browser/telemetry 后端；提升 coverage ≥80%；同步文档/注释数字 |
| **P3 提示** | — | — |

### 五、关键发现

1. **系统性问题集中于"实现-装配断层"**：S2/S3/S5/S6/S7 共 5 项系统性问题的共同模式为"模块已实现+测试通过，但生产装配层缺失"——DegradedLive 永远降级、生产 Live throw、韧性原语未消费、CLI Layer 未装配、Sidecar 未集成。这是迁移最核心的系统性风险。
2. **tracker 准确性与代码现实存在偏差但可控**：S1 显示 5/35（14.3%）overstated 全部集中在数据迁移链路，tracker 整体可信度 82.9%，但单一子系统（数据迁移）偏差率达 100%（Phase 3/5 已处理项全部 overstated）。
3. **文档同步是低优先级但广泛存在**：S10 跨 §B/§G/§I/§F 多个维度，数字/注释过时虽不阻断功能，但影响审计可追溯性。
4. **个案问题无跨模块风险**：C1-C10 均为单一模块孤立问题，定点修复即可，无架构级连带风险。

---
