# Tasks — TS+OpenTUI+Electron 大迁移完成度与问题检测

> 本 spec 为检测/审计型,任务产出**仅三份审计文档**(audit-report.md / audit-findings.md / audit-progress-sync.md),不修改任何业务代码。
> 任务顺序按 12 个维度(A-L)组织,维度间存在数据依赖(L 依赖 A-K),维度内任务可并行。
> 每个 Task 标注 [D] 表示可委派给 sub-agent 并行检测,[M] 表示必须主 agent 整合。
> 用户允许超出常规 spec 长度与 sub-agent 并发数限制。

---

## 检测前置: 工具与环境就绪 [M]

> 目标: 确认检测环境可用,所有检测命令可执行
> 依赖: 无
> 可并行: 不可并行

- [ ] **T0.1** 检测环境就绪确认 [M]
  - 确认 Bun 已安装 (`bun --version`)
  - 确认 Node 版本 (`node --version`,关注是否 < 26 影响 FFI)
  - 确认 drizzle-kit 可执行 (`bunx drizzle-kit --version`)
  - 确认 tsc 可执行 (`bunx tsc --version`)
  - 确认 git 可执行 (`git --version`)
  - 记录所有工具版本到 audit-report.md "环境信息"章节
  - Verify: 工具版本记录完整

- [ ] **T0.2** 创建审计产出文件骨架 [M]
  - 创建 `docs/migration/audit-report.md` 骨架(含 A-L 12 维度章节)
  - 创建 `docs/migration/audit-findings.md` 骨架(含 P0-P3 分级章节)
  - 创建 `docs/migration/audit-progress-sync.md` 骨架(含 tasks/checklist 同步建议章节)
  - Verify: 三份文件存在且骨架结构完整

---

## 维度 A: 进度同步检测 [D]

> 目标: 检测 tasks.md / checklist.md / 执行日志 / 实际代码四者一致性
> 依赖: T0 完成
> 可并行: A1-A4 可并行

- [ ] **T.A1** tasks.md 勾选状态 vs 执行日志声明一致性 [D]
  - 读取 `.trae/specs/execute-ts-opentui-migration/tasks.md`
  - 统计每个 Phase 的 `[x]` vs `[ ]` 数量
  - 对照 `docs/migration/execution-log/phase-{0..7}-*.md` 的"✓ 完成"标记
  - 列出"日志声称完成但 tasks.md 未勾选"的清单
  - 列出"tasks.md 已勾选但日志无对应记录"的清单(若有)
  - 产出: audit-report.md §A1 + audit-progress-sync.md 应勾选建议
  - Verify: 一致性对照表完整

- [ ] **T.A2** checklist.md 勾选状态 vs 实际代码状态 [D]
  - 读取 `.trae/specs/execute-ts-opentui-migration/checklist.md` 全部 75+ 项
  - 逐项核查实际代码状态(文件存在性 / 模块完整性)
  - 列出"checklist 未勾选但实际已满足"的清单
  - 列出"checklist 未勾选且实际未满足"的清单
  - 列出"checklist 未勾选且实际部分满足(骨架)"的清单
  - 产出: audit-report.md §A2 + audit-progress-sync.md 应勾选/应改写建议
  - Verify: 75+ 项全部判定

- [ ] **T.A3** 执行日志"待后续完善"项目汇总 [D]
  - 扫描 `docs/migration/execution-log/phase-{0..7}-*.md` 全部 8 个文件
  - 提取所有"待后续完善 / TODO / 骨架 / 占位 / 降级 / 未迁移 / 留待 / 后续 / Phase X 后续"关键词段落
  - 按_phase 分类汇总,每条记录: 出处(文件+行号) / 内容摘要 / 关联模块 / 关联 ADR
  - 产出: audit-report.md §A3 "执行日志声明清单"
  - Verify: 关键词扫描无遗漏(grep -c 校验)

- [ ] **T.A4** 执行日志"风险与遗留问题"项目汇总 [D]
  - 扫描 8 个执行日志的"风险与遗留问题 / 风险与遗留 / 已知异常 / 已知问题"章节
  - 与 `docs/migration/risk-register.md` 42 条风险对照
  - 列出"日志已记录但 risk-register 未登记"的风险
  - 列出"risk-register 已登记但日志未提及处理状态"的风险
  - 产出: audit-report.md §A4
  - Verify: 42 条风险全部对照

---

## 维度 B: 代码完整性检测 [D]

> 目标: 检测残留 Python / 未迁移包 / 骨架标记 / 导出完整性
> 依赖: T0 完成
> 可并行: B1-B5 可并行

- [ ] **T.B1** src/codepilot/ 残留 Python 文件清单与归属分析 [D]
  - 列出 `src/codepilot/` 全部文件(已知 14 个: __init__/__main__/_repl/app/app_commands/app_factory/audit/cli/crypto/extension/logging_config/resilience/tool_wrappers/tools_delegate)
  - 对照 execute spec tasks.md,确认每个文件应迁移到哪个 TS 包
  - 对照 legacy/python/codepilot/ 备份,确认是否已备份
  - 列出"应删除但未删除"的清单
  - 列出"应迁移但未迁移"的清单
  - 产出: audit-report.md §B1 + audit-findings.md 对应 P1/P2 条目
  - Verify: 14 个文件全部归类

- [ ] **T.B2** packages/codepilot-foundation/security/tools 三个 Python 包未迁移影响 [D]
  - 扫描 `packages/codepilot-foundation/src/codepilot_foundation/` (protocols/_audit/_core/_crypto/_provider/_resilience/_security/_tool + exceptions/migrations/undo/utils)
  - 扫描 `packages/codepilot-security/src/codepilot_security/` (12 文件)
  - 扫描 `packages/codepilot-tools/src/codepilot_tools/` (_impl/17 工具 + prompts/14 md + _base/_protocols/_resilience/registry)
  - 分析: 这些 Python 包是否被 TS 代码 import? 是否被 src/codepilot/ Python 入口 re-export?
  - 分析: TS 端是否有等价实现? (如 packages/core/src/security 是否覆盖 codepilot-security)
  - 列出"Python 包未迁移且 TS 无等价"的清单
  - 列出"Python 包未迁移但 TS 有等价"的清单(确认 TS 等价完整性)
  - 产出: audit-report.md §B2 + audit-findings.md 对应 P0/P1 条目
  - Verify: 3 个 Python包全部模块对照

- [ ] **T.B3** 13 个核心包 vs 实际 packages/ 目录差异 [D]
  - execute spec T1.1 声明 13 个核心包: core/opencode/cli/client/server/schema/sdk/llm/plugin/tui/ui/desktop/web
  - 列出实际 packages/ 下全部目录(已知 16 个: cli/client/codepilot/codepilot-foundation/codepilot-security/codepilot-tools/core/desktop/llm/plugin/schema/sdk/server/tui/ui/web)
  - 对照差异: 多出的 3 个 Python 包(codepilot-foundation/security/tools)+ 多出的 codepilot 包
  - 分析每个 TS 包的"实质内容": src/index.ts 是否仅占位? 是否有实质业务代码?
  - 列出"声明核心包但仅占位"的清单(如 packages/codepilot/ 仅 index.ts)
  - 产出: audit-report.md §B3
  - Verify: 16 个目录全部归类

- [ ] **T.B4** 各 TS 模块的"骨架/占位/TODO"标记扫描 [D]
  - 全仓库 grep: `TODO|FIXME|XXX|HACK|placeholder|占位|骨架|待后续|待完善|未实现|not implemented|Phase X 后续`
  - 按模块分类汇总,每条记录: 文件路径+行号 / 标记类型 / 内容摘要
  - 重点扫描: packages/core/src/db/schema.ts (placeholder 表)、packages/core/src/legacy-db/compat.ts (LegacyDbLive 占位)、packages/core/src/migration/schema-sync.ts (SchemaSyncLive 骨架)
  - 产出: audit-report.md §B4 + audit-findings.md 对应 P1/P2 条目
  - Verify: grep 命令输出与文件清单一致

- [ ] **T.B5** 各模块导出(packages/core/src/index.ts 等)完整性 [D]
  - 读取 `packages/core/src/index.ts` 全部 export 语句
  - 读取 `packages/tui/src/index.ts`、`packages/llm/src/index.ts`、`packages/cli/src/index.ts`、`packages/desktop/src/main.ts` 入口
  - 对照各子模块 index.ts,确认 re-export 链路完整
  - 列出"子模块存在但顶层未导出"的清单
  - 列出"顶层导出但子模块不存在"的清单(若有)
  - 检测循环导入风险(如 session/manager.ts 动态 import agent/session)
  - 产出: audit-report.md §B5
  - Verify: 4 个核心包入口全部解析

---

## 维度 C: Phase 1 基础设施检测 [D]

> 目标: 检测 bun install/build/test、依赖版本偏差、Node/FFI、turbo/CI
> 依赖: T0 完成
> 可并行: C1-C6 可并行

- [ ] **T.C1** bun install 实际可运行性 [D]
  - 执行 `bun install`(记录退出码 + 关键输出)
  - 检测是否产生 lockfile 更新
  - 检测是否报依赖解析错误
  - 对照 phase-1 日志"412 包安装"声明
  - 产出: audit-report.md §C1 + 命令复现记录
  - Verify: 命令输出已记录

- [ ] **T.C2** bun build 实际可运行性 [D]
  - 执行 `bun run build`(根目录,记录退出码)
  - 若失败,逐包执行 `bun build packages/{core,llm,tui,cli,desktop}/src/index.ts --no-bundle`
  - 检测编译错误,分类: 类型错误 / 模块解析错误 / JSX 配置错误
  - 对照 phase-1 日志"所有包 build 成功"声明
  - 产出: audit-report.md §C2 + audit-findings.md 对应 P0/P1 条目
  - Verify: 每个包的 build 结果已记录

- [ ] **T.C3** bun test 实际可运行性 [D]
  - 执行根目录 `bun test packages/`(记录退出码 + pass/fail 数)
  - 对照 phase-6 日志"927 pass / 1 fail"声明
  - 单独执行 `cd packages/tui && bun test`(因 bunfig.toml preload 限制)
  - 单独执行 `bun test packages/core` / `bun test packages/llm`
  - 列出所有失败测试,分类归因
  - 产出: audit-report.md §C3 + audit-findings.md 对应 P0/P1 条目
  - Verify: 失败测试清单完整

- [ ] **T.C4** 依赖版本偏差检测 [D]
  - 读取根 package.json + 各子包 package.json 的 dependencies/devDependencies
  - 对照 execute spec / prepare spec 中声明的版本号
  - 重点核查: effect (spec 4.0.0-beta.83 vs 实际 3.21.4)、drizzle-kit (spec 0.31.10 vs 实际 0.30.0)、web-tree-sitter (0.26.x vs 0.25.10)、@opentui/core、@opentui/solid
  - 列出全部版本偏差,标注严重度
  - 产出: audit-report.md §C4 + audit-findings.md 对应 P3 条目
  - Verify: 关键依赖版本全部对照

- [ ] **T.C5** Node 版本 vs FFI 要求 [D]
  - 执行 `node --version` 与 `bun --version`
  - 对照 ADR-023 (FFI+Zig 全量,要求 Node 26+) 与 phase-1 日志"Node 24.3.0 < 26,FFI 不可用"
  - 检测 packages/tui/src/renderer-detector.ts 实际返回的 renderer mode
  - 检测 packages/tui/src/render.ts 的 FfiRendererUnavailable 抛错路径
  - 分析: 在当前环境(Windows + Node 24)下,TUI 是否可启动?
  - 产出: audit-report.md §C5 + audit-findings.md 对应 P0/P1 条目(FFI 不可用阻断 TUI)
  - Verify: renderer mode 实际输出已记录

- [ ] **T.C6** turbo.json 实际使用 + CI 矩阵配置 [D]
  - 读取 turbo.json,对照 phase-1 日志"turbo 2.x 循环问题,改用 bun filter"
  - 检测根 package.json scripts 是否实际调用 turbo
  - 读取 .github/workflows/ci.yml,验证 YAML 语法
  - 检测 CI 矩阵: 3 OS × 2 Bun 版本 = 6 矩阵是否完整
  - 检测 CI steps: install → lint → build → test → upload coverage
  - 产出: audit-report.md §C6
  - Verify: CI 配置语法 + 逻辑通过

---

## 维度 D: Phase 2 核心模块检测 [D]

> 目标: 检测 6 模块 Service 稳定性、DP-08/09/10 落地、Context 降级、Agent 双循环
> 依赖: T0 完成
> 可并行: D1-D8 可并行

- [ ] **T.D1** 6 模块 Effect Service 接口稳定性 [D]
  - 检测 packages/core/src/{config,agent,tool,security,context,provider} 的 Context.Tag 定义
  - 验证每个 Service 的方法签名与 Python 源(legacy/python/)对齐
  - 检测 Effect Layer 装配(Layer.effect / Layer.sync / Layer.provideMerge)
  - 抽样运行每个模块的单测,确认 pass
  - 产出: audit-report.md §D1
  - Verify: 6 模块 Service 全部检测

- [ ] **T.D2** DP-08 三层安全: ruleset/evaluator 未迁移影响 [D]
  - 读取 phase-2 日志"ruleset/evaluator 未迁移(170+95 LoC)"声明
  - 检测 legacy/python/codepilot_security/{ruleset.py,evaluator.py} 是否存在
  - 检测 packages/core/src/security/ 是否有对应 TS 实现
  - 分析: ruleset/evaluator 缺失对 Sandbox/ApprovalManager/OutputFilter 三层的影响
  - 分析: DP-08 "全盘自研三层安全"决策是否真的完整落地
  - 产出: audit-report.md §D2 + audit-findings.md 对应 P1/P2 条目
  - Verify: ruleset/evaluator 影响分析完成

- [ ] **T.D3** DP-09 Session V2: 与 OpenCode 19 表对齐 [D]
  - 检测 packages/core/src/agent/session.ts 的 SessionStore 实现
  - 对照 OpenCode 19 表清单(phase-1 日志"19 表注释清单")
  - 检测 packages/core/src/db/schema.ts 实际定义的表数
  - 列出"OpenCode 19 表中未实现"的清单
  - 列出"CodePilot 自定义表(超出 19 表)"的清单
  - 产出: audit-report.md §D3 + audit-findings.md 对应 P0/P1 条目
  - Verify: 19 表对照完整

- [ ] **T.D4** DP-10 韧性原语: retry/circuit breaker 实际等价性 [D]
  - 读取 packages/llm/src/resilience.ts
  - 对照 Python tenacity/aiobreaker/aiolimiter 的能力清单
  - 检测 Effect Schedule 是否真的等价 retry/circuit breaker/rate limiter
  - 列出"Python 有但 TS 无"的韧性能力
  - 产出: audit-report.md §D4 + audit-findings.md 对应 P2 条目
  - Verify: 韧性原语能力对照完成

- [ ] **T.D5** Context: summary/hybrid/L2 降级影响 [D]
  - 读取 phase-2 日志"context 模块 summary/hybrid 降级 truncate / Layered L2 降级 Layer 3"
  - 检测 packages/core/src/context/layer.ts 的 doCompress / compressLayered 实现
  - 分析: 降级后 Python 的 LLM 摘要能力是否完全丢失
  - 分析: 降级对 critical_threshold preserve_recent_turns 的影响
  - 产出: audit-report.md §D5 + audit-findings.md 对应 P1/P2 条目
  - Verify: 4 压缩策略全部检测

- [ ] **T.D6** Context: 6 个 ContextProvider impl 未迁移影响 [D]
  - 读取 phase-2 日志"providers/impl 未迁移: date/environment/git_status/instructions/memory/repo_map"
  - 检测 legacy/python/codepilot/context/providers/impl/ 是否存在
  - 检测 packages/core/src/context/ 是否有 Provider impl
  - 分析: 6 Provider 缺失对 SystemContext 聚合的影响
  - 产出: audit-report.md §D6 + audit-findings.md 对应 P1 条目
  - Verify: 6 Provider 全部检测

- [ ] **T.D7** Agent: 双循环技术债是否真的修复 [D]
  - 读取 phase-2 日志"修复前 AgentLoop._run_loop 与 AgentPipeline.run 两套独立循环 / 修复后统一为 AgentLoopService.run"
  - 检测 packages/core/src/agent/loop.ts 是否真的单一循环
  - 检测 packages/core/src/agent/pipeline.ts 是否"退化为纯配置模块"
  - 对照 legacy/python/codepilot/agent/{loop.py,pipeline.py}
  - 产出: audit-report.md §D7
  - Verify: 双循环修复声明验证

- [ ] **T.D8** Tools: 7 个内置工具 vs Python 完整工具集 [D]
  - 读取 phase-2 日志"内置工具: bash/edit/read/write/glob/grep/fetch (7 个)"
  - 对照 legacy/python/codepilot_tools/_impl/ 17 个工具: apply_patch/browser/diagnose/file_edit/file_read/file_write/list_files/lsp/plan_tool/question/scheduler/search_code/shell_exec/spawn_subagent/use_skill/web_fetch
  - 列出"Python 有但 TS 无"的工具清单
  - 列出"TS 有但 Python 无"的工具(若有)
  - 分析: 工具缺失对 AgentLoop 工具调用的影响
  - 产出: audit-report.md §D8 + audit-findings.md 对应 P1 条目
  - Verify: 17 工具全部对照

---

## 维度 E: Phase 3 扩展模块检测 [D]

> 目标: 检测 T3.1/T3.2/T3.3 模块清单 vs 实际、vcr/watch/keyring/doctor 缺失
> 依赖: T0 完成
> 可并行: E1-E8 可并行

- [ ] **T.E1** execute spec T3.1/T3.2/T3.3 模块清单 vs 实际迁移 [D]
  - execute spec T3.1: mcp/git/skills/plugin (4 模块)
  - execute spec T3.2: memory/hooks/subagent/lsp/browser/vcr/watch/telemetry/keyring/doctor (10 模块)
  - execute spec T3.3: repomap/session/scheduler (3 模块)
  - 实际迁移(phase-3 日志): cost/models/protocol/memory/lsp/browser/telemetry/hook/subagent/scheduler/legacy-db/legacy-ui/repomap/session (14 模块)
  - 列出"spec 要求但未迁移"的清单(vcr/watch/keyring/doctor)
  - 列出"实际迁移但 spec 未要求"的清单(cost/models/protocol/legacy-db/legacy-ui)
  - 产出: audit-report.md §E1 + audit-findings.md 对应 P1/P2 条目
  - Verify: 17+ 模块全部对照

- [ ] **T.E2** 未迁移模块: vcr/watch/keyring/doctor 影响分析 [D]
  - 检测 legacy/python/codepilot/ 下是否有 vcr/watch/keyring/doctor 目录
  - 分析每个模块的功能与依赖方
  - 分析缺失对其他模块的影响(如 vcr 缺失对测试的影响)
  - 产出: audit-report.md §E2 + audit-findings.md 对应 P2 条目
  - Verify: 4 模块影响分析完成

- [ ] **T.E3** skills/plugin 模块完整度 [D]
  - 检测 packages/core/src/skill/ (已知仅 index.ts/service.ts)
  - 检测 packages/core/src/plugin/ (已知 index.ts/manifest.ts/registry.ts/service.ts/types.ts)
  - 检测 packages/plugin/ (已知仅 index.ts 占位)
  - 对照 legacy/python/codepilot/skills/ 与 plugin/
  - 列出"Python 有但 TS 无"的功能
  - 产出: audit-report.md §E3 + audit-findings.md 对应 P2 条目
  - Verify: skill + plugin 完整度评估

- [ ] **T.E4** Scheduler: node-cron 实际可用性 + 租约机制正确性 [D]
  - 检测 packages/core/src/scheduler/cron.ts 的 node-cron 封装
  - 检测 node-cron 是否真的安装 (packages/core/package.json)
  - 检测 packages/core/src/scheduler/layer.ts 的 acquireLease/releaseLease SQL
  - 验证租约机制对 max_instances=1 + coalesce=True 的等价性
  - 检测 IntervalTrigger 秒级 → 分钟级粒度退化的影响
  - 产出: audit-report.md §E4 + audit-findings.md 对应 P2/P3 条目
  - Verify: scheduler 单测复现通过

- [ ] **T.E5** Session: CheckpointService 与 GitService 集成 [D]
  - 检测 packages/core/src/session/checkpoint.ts 的三级 fallback (INITIAL/STASH/COMMIT)
  - 检测 packages/core/src/git/service.ts 的 GitService 实现
  - 检测 packages/core/src/session/manager.ts 的 SessionExportService
  - 验证 v2ToV1Record 动态 import 是否真的避免循环依赖
  - 产出: audit-report.md §E5
  - Verify: session 单测复现通过

- [ ] **T.E6** RepoMap: PageRank 自实现正确性 + tree-sitter WASM 加载 [D]
  - 检测 packages/core/src/repomap/pagerank.ts 的幂迭代实现
  - 检测 packages/core/src/repomap/parser.ts 的 web-tree-sitter 加载
  - 验证 resolvePythonWasmPath 多策略兜底是否在当前环境可解析
  - 检测 tree-sitter-wasms 包是否安装
  - 检测 PageRank 边方向(referencer → definer)的正确性
  - 产出: audit-report.md §E6 + audit-findings.md 对应 P2 条目
  - Verify: repomap 单测复现通过

- [ ] **T.E7** LegacyDbLive 占位实现影响 [D]
  - 读取 phase-3 日志"LegacyDbLive 为占位实现(抛错 'Phase 5 data migration will provide full implementation')"
  - 检测 packages/core/src/legacy-db/compat.ts 的 LegacyDbLive 实现
  - 检测 packages/core/src/legacy-db/migrator.ts 的 migrate* 函数是否"仅统计不写入"
  - 分析: 占位实现对 Phase 5 数据迁移工具的影响
  - 产出: audit-report.md §E7 + audit-findings.md 对应 P0/P1 条目
  - Verify: legacy-db 占位影响分析

- [ ] **T.E8** Legacy-ui 仅类型契约 + 纯函数,实际组件未迁移 [D]
  - 读取 phase-3 日志"Phase 4 待完善: 替换 RichPanel/RichConsole/RichLive 为 @opentui/solid JSX"
  - 检测 packages/tui/src/legacy-ui/ 的 8 文件
  - 分析: legacy-ui 与 packages/tui/src/components/ 的关系(是否冗余?是否过渡?)
  - 产出: audit-report.md §E8 + audit-findings.md 对应 P2 条目
  - Verify: legacy-ui 完整度评估

---

## 维度 F: Phase 4 UI 层检测 [D]

> 目标: 检测 TUI 测试失败、11 骨架 vs 80+ 组件、28 层 Provider、Electron 配置
> 依赖: T0 完成
> 可并行: F1-F8 可并行

- [ ] **T.F1** TUI 测试失败根因(react/jsx-dev-runtime) [D]
  - 读取 phase-6 日志"Cannot find module 'react/jsx-dev-runtime' from 'packages/tui/src/components/helper.tsx'"
  - 检测 packages/tui/package.json 的 dependencies (是否有 react?)
  - 检测 packages/tui/tsconfig.json 的 jsx/jsxImportSource 配置
  - 检测 packages/tui/bunfig.toml 的 preload 配置
  - 实际执行 `cd packages/tui && bun test` 复现失败
  - 分析: 根因是 JSX transform 配置错误还是依赖缺失?
  - 产出: audit-report.md §F1 + audit-findings.md 对应 P0/P1 条目(TUI 测试完全无法运行)
  - Verify: 失败根因已定位

- [ ] **T.F2** 11 个骨架组件 vs 80+ 完整组件差距 [D]
  - 读取 phase-4 日志"当前仅 11 个骨架, 完整 80+ 组件留待后续 sub-agent"
  - 列出 packages/tui/src/components/ 实际组件文件(已知 11 个: App/ChatPanel/CommandPalette/HistoryProvider/InputBar/MessageList/StatusBar/ToolCallView/context/helper/index)
  - 对照 OpenCode packages/tui/src/components/ 的组件清单(opencode-temp/repo/packages/tui/src/components/)
  - 列出"OpenCode 有但 CodePilot 无"的组件清单
  - 估算完整迁移工作量(组件数 × 平均 LoC)
  - 产出: audit-report.md §F2 + audit-findings.md 对应 P1 条目
  - Verify: 80+ 组件差距量化

- [ ] **T.F3** 28 层 Provider 是否真的可装配 [D]
  - 检测 packages/tui/src/components/App.tsx 的 PROVIDER_COUNT=28 声明
  - 检测 packages/tui/src/components/context.tsx 的 28 个 Provider 定义
  - 检测每个 Provider 的 init 函数是否真的返回有效 context value
  - 分析: 28 层 Provider 内存版骨架 vs 生产 Effect Layer + Drizzle 的差距
  - 产出: audit-report.md §F3 + audit-findings.md 对应 P2 条目
  - Verify: 28 层 Provider 全部检测

- [ ] **T.F4** FFI 不降级路径在 Node 24 环境的实际行为 [D]
  - 读取 phase-4 日志"DP-tui-3: FFI 路径不降级(ADR-023 全量, 抛 FfiRendererUnavailable)"
  - 检测 packages/tui/src/render.ts 的 requireFfiRenderer() 实现
  - 在当前环境(Node 24)执行 renderRoot 或 requireFfiRenderer,验证是否真的抛 FfiRendererUnavailable
  - 分析: 这意味着 TUI 在当前环境完全无法渲染
  - 产出: audit-report.md §F4 + audit-findings.md 对应 P0 条目(TUI 完全不可用)
  - Verify: FFI 抛错路径复现

- [ ] **T.F5** Electron desktop: electron devDeps 未安装影响 [D]
  - 读取 phase-4 日志"electron 42.3.3 + electron-builder 26 + electron-vite 5 等 devDependencies 未在本地安装"
  - 检测 packages/desktop/package.json 的 devDependencies
  - 执行 `cd packages/desktop && bun install` 验证是否真的可安装(或仅类型错误)
  - 检测 tsc --noEmit 在 packages/desktop 的错误数
  - 产出: audit-report.md §F5 + audit-findings.md 对应 P2 条目
  - Verify: desktop 类型错误清单

- [ ] **T.F6** electron-vite 配置缺失 [D]
  - 读取 phase-4 日志"electron.vite.config.ts + virtual:codepilot-server 虚拟模块 未迁移"
  - 检测 packages/desktop/ 是否有 electron.vite.config.ts
  - 分析: 缺失对 Electron 渲染进程打包的影响
  - 产出: audit-report.md §F6 + audit-findings.md 对应 P2 条目
  - Verify: electron-vite 缺失影响分析

- [ ] **T.F7** IPC handler 8 类骨架 vs 50 类完整 [D]
  - 读取 phase-4 日志"OpenCode 50 个 ipcMain.handle / CodePilot 仅 8 类骨架"
  - 检测 packages/desktop/src/main.ts 的 registerIpcHandlers 实现
  - 对照 OpenCode packages/desktop/src/main/ipc.ts 的 50 handler 清单
  - 列出"OpenCode 有但 CodePilot 无"的 IPC handler
  - 产出: audit-report.md §F7 + audit-findings.md 对应 P2 条目
  - Verify: 50-8=42 缺失 handler 清单

- [ ] **T.F8** 命令分发系统路径不一致(command vs commands) [D]
  - execute spec C4.11 要求: packages/core/src/command/ + packages/tui/src/commands/
  - 实际: packages/core/src/commands/ (复数, 不是 command 单数)
  - 检测 packages/core/src/commands/ 内容 (registry/service/types)
  - 检测 packages/tui/src/commands/ 是否存在(已知不存在, 命令在 packages/tui/src/keymap.ts)
  - 分析: 路径不一致对 spec 合规性的影响
  - 产出: audit-report.md §F8 + audit-findings.md 对应 P3 条目
  - Verify: 路径不一致已记录

---

## 维度 G: Phase 5 数据迁移检测 [D]

> 目标: 检测 SchemaSync 骨架、migrate* 仅统计、19 表对齐、配置迁移
> 依赖: T0 完成
> 可并行: G1-G6 可并行

- [ ] **T.G1** SchemaSyncLive 骨架 vs 实际 drizzle migrator [D]
  - 读取 phase-5 日志"SchemaSyncLive.applyMigrations 当前为骨架实现(仅校验 migration 文件清单 + 模拟执行), 不实际调用 drizzle-orm migrator"
  - 检测 packages/core/src/migration/schema-sync.ts 实现
  - 分析: 骨架实现对真实数据迁移的阻断影响
  - 产出: audit-report.md §G1 + audit-findings.md 对应 P0 条目
  - Verify: SchemaSync 骨架状态确认

- [ ] **T.G2** migrate* 函数仅统计不写入 [D]
  - 读取 phase-3 日志"LegacyMigratorLive.migrate* 仅统计计数, 不写入新表"
  - 读取 phase-5 日志"DataMigrationLive.migrate 6 阶段流程"
  - 检测 packages/core/src/migration/tool.ts 的 migrate*Table 实现
  - 检测 packages/core/src/legacy-db/migrator.ts 的 migrate* 实现
  - 分析: "仅统计不写入"对真实数据迁移的阻断
  - 产出: audit-report.md §G2 + audit-findings.md 对应 P0 条目
  - Verify: migrate* 写入行为确认

- [ ] **T.G3** Drizzle schema 与 OpenCode 19 表对齐度 [D]
  - 检测 packages/core/src/db/schema.ts (phase-1 日志称"placeholder 表 + 19 表注释清单")
  - 列出实际定义的 Drizzle 表数 vs 19 表清单
  - 对照 OpenCode packages/db/schema.ts (opencode-temp/repo/packages/db/schema.ts)
  - 列出"OpenCode 19 表中未实现"的清单
  - 产出: audit-report.md §G3 + audit-findings.md 对应 P0/P1 条目
  - Verify: 19 表对齐完整

- [ ] **T.G4** 11 项数据映射实际完整性 [D]
  - 读取 ADR-027 §1 (11 项核心映射)
  - 检测 packages/core/src/migration/semantic-loss.ts 的 6 处语义损失点处理
  - 检测 packages/core/src/migration/tool.ts 的 4 闭包迁移函数
  - 列出"ADR-027 11 项中未实现"的清单
  - 产出: audit-report.md §G4
  - Verify: 11 项映射全部对照

- [ ] **T.G5** 配置迁移工具: Windows 路径可行性 [D]
  - 读取 phase-5 日志"~/.codepilot/ → ~/.local/share/opencode/"
  - 检测 packages/core/src/migration/config-migrator.ts 的路径处理
  - 分析: ~/.local/share/ 是 Unix 路径, Windows 应映射到 %LOCALAPPDATA% 或 %APPDATA%
  - 检测 normalizeWindowsPath 是否处理此场景
  - 产出: audit-report.md §G5 + audit-findings.md 对应 P1 条目(Windows 路径不可用)
  - Verify: Windows 路径迁移可行性确认

- [ ] **T.G6** schema.gen.ts 首次启动建表是否存在 [D]
  - execute spec C5.10 要求 "schema.gen.ts 首次启动建表实现"
  - 全仓库 Glob: `**/schema.gen.ts`
  - 检测 packages/core/src/db/ 是否有此文件
  - 检测 drizzle.config.ts 的 out 字段
  - 产出: audit-report.md §G6 + audit-findings.md 对应 P1 条目(若不存在)
  - Verify: schema.gen.ts 存在性确认

---

## 维度 H: Phase 6 测试与质量检测 [D]

> 目标: 检测 927 pass 复现、Python 测试未迁移、1749 用例声明、覆盖率门禁
> 依赖: T0 完成
> 可并行: H1-H11 可并行

- [ ] **T.H1** 测试总数 927 pass / 1 fail 实际复现 [D]
  - 执行 `bun test packages/`(记录 pass/fail/error 数)
  - 对照 phase-6 日志"927 pass / 1 fail / 1949 expect() calls / 928 tests across 40 files"
  - 列出差异(若实际数与声明不一致)
  - 产出: audit-report.md §H1 + audit-findings.md 对应 P0/P1 条目(若差异显著)
  - Verify: 测试总数复现

- [ ] **T.H2** tests/unit/ ~110 个 Python 测试是否迁移 [D]
  - 列出 tests/unit/ 全部 .py 测试文件(已知 ~110 个)
  - 对照 packages/core/src/*/__tests__/ 的 .ts 测试文件
  - 列出"Python 有但 TS 无对应"的测试清单
  - 列出"TS 有但 Python 无对应"的测试清单(新增)
  - 估算迁移完成率(TS 测试数 / Python 测试数)
  - 产出: audit-report.md §H2 + audit-findings.md 对应 P1 条目
  - Verify: ~110 测试文件全部对照

- [ ] **T.H3** tests/integration/ 14 个 Python 集成测试是否迁移 [D]
  - 列出 tests/integration/ 全部 14 个 .py 测试文件
  - 检测 packages/ 下是否有对应 TS 集成测试
  - 列出未迁移清单
  - 产出: audit-report.md §H3 + audit-findings.md 对应 P1 条目
  - Verify: 14 集成测试全部对照

- [ ] **T.H4** tests/e2e/ 2 个 Python E2E 测试是否迁移 [D]
  - 列出 tests/e2e/ 全部 2 个 .py 测试文件(test_cli.py / test_cli_extended.py)
  - 检测 packages/ 下是否有 e2e 测试目录
  - 列出未迁移清单
  - 产出: audit-report.md §H4 + audit-findings.md 对应 P1 条目
  - Verify: 2 E2E 测试全部对照

- [ ] **T.H5** 1749 用例迁移声明 vs 实际 TS 测试用例数 [D]
  - execute spec T6.2 声明 "1749 用例迁移至 bun:test"
  - 执行 `bun test packages/ --json` 或类似命令统计 TS 测试用例总数
  - 对照 phase-6 日志"927 pass"
  - 计算 1749 - 927 = 822 缺口
  - 分析: 缺口是"未迁移"还是"TS 测试用例数本身就不及 Python"
  - 产出: audit-report.md §H5 + audit-findings.md 对应 P1 条目
  - Verify: 1749 声明 vs 实际差距量化

- [ ] **T.H6** VCR cassette 迁移(YAML → JSON)实际状态 [D]
  - 读取 phase-6 日志"recordedTests 骨架, @opencode-ai/http-recorder 未安装"
  - 检测 tests/testing/cassettes/ 或类似目录的 YAML cassette
  - 检测 packages/core/src/testing/recorded-tests.ts 实现
  - 列出未迁移的 YAML cassette 数
  - 产出: audit-report.md §H6 + audit-findings.md 对应 P2 条目
  - Verify: cassette 迁移状态确认

- [ ] **T.H7** @opencode-ai/http-recorder 未安装影响 [D]
  - 读取 phase-6 日志"@opencode-ai/http-recorder 未安装, recordedTests 为骨架实现"
  - 检测 packages/core/package.json 是否有此依赖
  - 分析: 未安装对 Provider 测试的影响(无法回放真实 LLM 响应)
  - 产出: audit-report.md §H7 + audit-findings.md 对应 P2 条目
  - Verify: http-recorder 影响分析

- [ ] **T.H8** effect/testing 不可用影响 [D]
  - 读取 phase-6 日志"effect@3.21.4 未导出 TestConsole/TestClock"
  - 检测 packages/core/src/testing/test-effect-factory.ts 的自建 makeCapturingConsole + makeFixedClock
  - 分析: 自建替代是否真的等价(虚拟时间 + 状态捕获)
  - 产出: audit-report.md §H8 + audit-findings.md 对应 P2/P3 条目
  - Verify: effect/testing 替代方案评估

- [ ] **T.H9** Bun bench API 不可用 → 性能基准有效性 [D]
  - 读取 phase-6 日志"Bun 1.3.14 的 bun:test 未导出 bench/run, 使用 performance.now() 手动计时"
  - 检测 packages/core/src/benchmarks/{render,provider,memory}.bench.ts 实现
  - 分析: performance.now() 手动计时 vs Bun bench API 的精度差异
  - 产出: audit-report.md §H9 + audit-findings.md 对应 P3 条目
  - Verify: 性能基准有效性评估

- [ ] **T.H10** 性能基准与 Python 版本对比缺失 [D]
  - execute spec T6.3 要求 "与 Python 版本对比"
  - 检测 packages/core/src/benchmarks/ 是否有 Python 对比数据
  - 检测 docs/performance-budget.md 与 Python 性能基线的对照
  - 列出"声明对比但实际未对比"的清单
  - 产出: audit-report.md §H10 + audit-findings.md 对应 P2 条目
  - Verify: Python 对比缺失确认

- [ ] **T.H11** 覆盖率 80% 门禁实际达标情况 [D]
  - 读取根 bunfig.toml 的 coverageThreshold = { lines = 0.8 }
  - 执行 `bun test packages/ --coverage`(记录 lines 覆盖率)
  - 对照 phase-1 日志"骨架阶段覆盖率不达标, coverageThreshold 移除(coverage=false)"
  - 分析: 当前覆盖率是否真的达到 80% 门禁
  - 产出: audit-report.md §H11 + audit-findings.md 对应 P1 条目(若不达标)
  - Verify: 覆盖率数字记录

---

## 维度 I: Phase 7 发布与切换检测 [D]

> 目标: 检测 README、release.yml、12 平台、6 渠道、签名公证、Python 弃用矛盾
> 依赖: T0 完成
> 可并行: I1-I7 可并行

- [ ] **T.I1** README.md 是否更新 [D]
  - execute spec C7.10 要求 "README.md 更新"
  - 读取 README.md,检测是否反映新架构(TS+OpenTUI+Electron)
  - 检测是否仍提及 Python 安装方式
  - 产出: audit-report.md §I1 + audit-findings.md 对应 P2 条目
  - Verify: README 状态确认

- [ ] **T.I2** 发布流水线 release.yml 语法 [D]
  - 读取 .github/workflows/release.yml
  - 验证 YAML 语法(可用 `bunx js-yaml` 或类似)
  - 检测 6 job 完整性: version / build-cli / sign-cli-windows / build-electron / publish / nix-hashes
  - 检测权限: id-token: write + contents: write + packages: write
  - 产出: audit-report.md §I2
  - Verify: release.yml 语法通过

- [ ] **T.I3** 12 平台二进制矩阵实际可构建性 [D]
  - 读取 scripts/build-standalone.ts 的 allTargets(12 个)
  - 检测 Bun compile 是否真的支持 12 目标
  - 分析: musl/avx2 子变体是否真的可构建
  - 产出: audit-report.md §I3 + audit-findings.md 对应 P2 条目(声明 12 但未实际构建)
  - Verify: 12 平台清单完整性

- [ ] **T.I4** 6 渠道发布配置完整性 [D]
  - 检测 scripts/publish.ts 的 6 渠道: npm / GitHub Releases / GHCR Docker / AUR / Homebrew / Nix
  - 检测 4 个配置模板: packages/opencode/package.json + scripts/nix/opencode.nix + scripts/homebrew/opencode.rb + scripts/aur/PKGBUILD
  - 列出"配置存在但需发布时填充"的字段(sha256 / version 等)
  - 产出: audit-report.md §I4
  - Verify: 6 渠道配置完整

- [ ] **T.I5** 签名公证配置(Azure/Apple/AWS)可执行性 [D]
  - 读取 .github/workflows/release.yml 的 sign-cli-windows / build-electron job
  - 检测 Azure Trusted Signing / Apple Developer ID / AWS IAM 配置
  - 分析: 配置是否需要密钥(无法本地验证,但可校验配置完整性)
  - 产出: audit-report.md §I5 + audit-findings.md 对应 P3 条目
  - Verify: 签名配置完整性

- [ ] **T.I6** 迁移指南/弃用公告/回退预案文档完整性 [D]
  - 读取 docs/migration-guide.md(9 章)
  - 读取 docs/deprecation-notice.md(8 章)
  - 读取 docs/rollback-plan.md(8 章)
  - 检测每份文档的章节完整性
  - 产出: audit-report.md §I6
  - Verify: 3 份文档章节完整

- [ ] **T.I7** Python 弃用策略与 src/codepilot/ 仍存在矛盾 [D]
  - 读取 docs/deprecation-notice.md 的 EOL 时间表
  - 检测 src/codepilot/ 仍存在 14 个 Python 文件
  - 检测 packages/codepilot-{foundation,security,tools}/ 3 个 Python 包仍存在
  - 分析: "声明弃用"与"代码仍在"的矛盾
  - 分析: legacy/python/ 备份与 src/codepilot/ 残留的关系
  - 产出: audit-report.md §I7 + audit-findings.md 对应 P1 条目
  - Verify: 矛盾分析完成

---

## 维度 J: 跨 Phase 集成检测 [D]

> 目标: 检测 Effect Layer 装配链、循环依赖、CLI/TUI/Desktop 入口可启动性
> 依赖: T0 完成
> 可并行: J1-J5 可并行

- [ ] **T.J1** Effect Layer 装配链路整体可运行性 [D]
  - 检测 packages/core/src/layers/index.ts 的 Layer 装配入口
  - 检测 Layer.mergeAll / Layer.provideMerge 的使用
  - 检测是否存在 main entry 真的提供所有 Service 的 Layer
  - 编写最小 Effect.gen 程序调用各 Service,验证 Layer 可装配
  - 产出: audit-report.md §J1 + audit-findings.md 对应 P0 条目(若无法装配)
  - Verify: Layer 装配验证

- [ ] **T.J2** 各模块 Service 间循环依赖 [D]
  - 读取 phase-3 日志"session/manager.ts 动态 import agent/session 避免循环依赖"
  - 全仓库 grep: `Effect.promise.*import|require\(.*\)`
  - 列出所有动态 import,分析是否真的解决循环依赖
  - 检测 tsc --noEmit 是否报循环依赖警告
  - 产出: audit-report.md §J2 + audit-findings.md 对应 P2 条目
  - Verify: 循环依赖清单

- [ ] **T.J3** packages/cli/ app.ts 与 packages/core 集成 [D]
  - 读取 packages/cli/src/app.ts / args.ts / console-display.ts / llm-adapter.ts / repl.ts
  - 检测 cli 是否真的调用 packages/core 的 Service
  - 检测 cli 是否还在调用 src/codepilot/ Python 入口(若 cli 是 TS, 不应调用 Python)
  - 产出: audit-report.md §J3 + audit-findings.md 对应 P1 条目
  - Verify: cli 集成度评估

- [ ] **T.J4** 整个应用是否能启动(CLI/TUI/Desktop 任一入口) [D]
  - 检测 packages/cli/src/index.ts 的入口
  - 检测 packages/tui/src/index.ts 的入口
  - 检测 packages/desktop/src/main.ts 的入口
  - 尝试执行 CLI 入口(若可): `bun run packages/cli/src/index.ts --help` 或类似
  - 分析: 任一入口是否真的可启动(不要求完整功能,仅启动不崩溃)
  - 产出: audit-report.md §J4 + audit-findings.md 对应 P0/P1 条目
  - Verify: 入口可启动性确认

- [ ] **T.J5** ADR-022 Bun+Node 双栈实际验证 [D]
  - 读取 ADR-022(Bun+Node 双栈决策)
  - 检测 packages/desktop 是否真的用 Node(Electron) 而非 Bun
  - 检测 packages/cli 是否用 Bun
  - 检测是否存在 Bun sidecar 在 Electron 中(utilityProcess.fork 内嵌)
  - 产出: audit-report.md §J5 + audit-findings.md 对应 P2 条目
  - Verify: 双栈落地情况

---

## 维度 K: ADR 落地检测 [D]

> 目标: 检测 ADR-022..028 七条决策实际落地情况
> 依赖: T0 完成
> 可并行: K1-K7 可并行

- [ ] **T.K1** ADR-022 Bun+Node 双栈落地 [D]
  - 读取 docs/adr/022-runtime-selection.md
  - 验证 Status: Accepted
  - 验证 Decision 字段非空
  - 检测实际代码是否符合双栈声明
  - 产出: audit-report.md §K1
  - Verify: ADR-022 落地确认

- [ ] **T.K2** ADR-023 OpenTUI FFI+Zig 全量落地 [D]
  - 读取 docs/adr/023-opentui-renderer.md
  - 验证 Status: Accepted
  - 检测 packages/tui/src/renderer-detector.ts 是否真的不降级
  - 检测 packages/tui/src/render.ts 的 FfiRendererUnavailable 抛错路径
  - 检测 Zig 0.15.2 是否安装(phase-1 日志称"环境无 Zig")
  - 分析: 当前环境(Node 24, 无 Zig)下 ADR-023 是否可执行
  - 产出: audit-report.md §K2 + audit-findings.md 对应 P0 条目
  - Verify: ADR-023 落地与可行性

- [ ] **T.K3** ADR-024 全盘 Effect-TS 落地 [D]
  - 读取 docs/adr/024-effect-architecture.md
  - 全仓库检测: 是否有非 Effect 的 async/await 实现(除 desktop 入口 DP-desktop-1 决策)
  - 全仓库检测: Context.Tag 使用模式
  - 列出"非 Effect"的代码片段
  - 产出: audit-report.md §K3 + audit-findings.md 对应 P2 条目
  - Verify: ADR-024 全盘性确认

- [ ] **T.K4** ADR-025 OpenCode 协议栈落地 [D]
  - 读取 docs/adr/025-client-server-protocol.md
  - 检测 packages/core/src/protocol/types.ts 与 OpenCode 协议对齐
  - 检测 packages/client/ + packages/server/ 是否有实质实现(已知仅 index.ts 占位)
  - 产出: audit-report.md §K4 + audit-findings.md 对应 P1 条目(client/server 仅占位)
  - Verify: ADR-025 落地确认

- [ ] **T.K5** ADR-026 Electron 桌面端落地 [D]
  - 读取 docs/adr/026-desktop-strategy.md
  - 检测 packages/desktop/ 完整性(10 文件 + electron-builder.yml)
  - 检测 Electron 42.3.3 是否真的安装
  - 产出: audit-report.md §K5
  - Verify: ADR-026 落地确认

- [ ] **T.K6** ADR-027 全盘 Drizzle 落地 [D]
  - 读取 docs/adr/027-storage-migration.md
  - 检测 packages/core/src/db/ + 各模块的 Drizzle 表(memory/scheduler/repomap/context/session/legacy-db)
  - 检测是否仍有 JSON fallback(phase-3 日志称"memory 模块 JSON fallback 移除")
  - 检测 Drizzle migrations 目录
  - 产出: audit-report.md §K6 + audit-findings.md 对应 P1 条目
  - Verify: ADR-027 全盘性确认

- [ ] **T.K7** ADR-028 测试基础设施 bun:test 落地 [D]
  - 读取 docs/adr/028-testing-infrastructure.md
  - 检测 bun:test 是否真的替代 pytest
  - 检测 tests/ 目录仍存在 Python 测试(已知 ~130 个)
  - 分析: "全盘 bun:test"声明 vs 实际 Python 测试仍存在
  - 产出: audit-report.md §K7 + audit-findings.md 对应 P1 条目
  - Verify: ADR-028 落地与声明差距

---

## 维度 L: 风险与遗留汇总 [M]

> 目标: 汇总各执行日志"风险与遗留"+"待后续完善"项目
> 依赖: A-K 全部完成
> 可并行: 不可并行,必须主 agent 整合

- [ ] **T.L1** 各执行日志"风险与遗留问题"项目汇总 [M]
  - 整合 T.A4 的扫描结果
  - 按风险类别分类: 技术 / 架构 / 运维 / 资源 / 数据 / 生态 / 回滚
  - 与 risk-register.md 42 条风险对照
  - 列出"风险已发生"的清单
  - 产出: audit-report.md §L1 + audit-findings.md 对应 P0-P3 条目
  - Verify: 风险汇总完整

- [ ] **T.L2** 各执行日志"待后续完善"项目汇总 [M]
  - 整合 T.A3 的扫描结果
  - 按 Phase 分类汇总
  - 估算每项的工作量(组件数 / LoC / 测试数)
  - 产出: audit-report.md §L2 + audit-findings.md 对应 P1/P2 条目
  - Verify: 待完善项目汇总完整

- [ ] **T.L3** 已知降级/简化清单 [M]
  - 整合 T.D5 (Context 降级) / T.D6 (Provider 缺失) / T.D8 (工具缺失) / T.E2 (vcr/watch/keyring/doctor) / T.F2 (11 骨架) / T.F7 (IPC 8/50) / T.G1 (SchemaSync 骨架) / T.G2 (migrate* 仅统计)
  - 按严重度分级
  - 产出: audit-report.md §L3 + audit-findings.md 对应 P0-P3 条目
  - Verify: 降级清单完整

- [ ] **T.L4** 未迁移 Python 代码清单 [M]
  - 整合 T.B1 (src/codepilot/ 14 文件) / T.B2 (3 个 Python 包) / T.H2-H4 (tests/ ~130 文件)
  - 按"应迁移但未迁移" / "应删除但未删除" / "保留作为 legacy 备份"分类
  - 估算未迁移 LoC 总量
  - 产出: audit-report.md §L4 + audit-findings.md 对应 P1 条目
  - Verify: 未迁移清单完整

- [ ] **T.L5** 审计报告整合与产出 [M]
  - 整合 A-K 全部维度的检测结论到 audit-report.md
  - 整合全部问题到 audit-findings.md(P0/P1/P2/P3 分级)
  - 整合 tasks.md / checklist.md 同步建议到 audit-progress-sync.md
  - 统计 P0/P1/P2/P3 各级问题数
  - 撰写审计结论(不含 Go/No-Go 建议,仅事实陈述)
  - Verify: 三份文件完整 + 统计数字一致

---

## Task Dependencies

```
T0 (前置) ──> A1-A4 (并行) ─┐
T0 ──> B1-B5 (并行) ─────────┤
T0 ──> C1-C6 (并行) ─────────┤
T0 ──> D1-D8 (并行) ─────────┤
T0 ──> E1-E8 (并行) ─────────┼──> L1-L5 (顺序整合)
T0 ──> F1-F8 (并行) ─────────┤
T0 ──> G1-G6 (并行) ─────────┤
T0 ──> H1-H11 (并行) ────────┤
T0 ──> I1-I7 (并行) ─────────┤
T0 ──> J1-J5 (并行) ─────────┤
T0 ──> K1-K7 (并行) ─────────┘
```

- T0 → A-K: 工具就绪后才能并行检测
- A-K → L: L 维度需整合 A-K 全部结论
- L1-L5 内部顺序: L1 (风险) → L2 (待完善) → L3 (降级) → L4 (未迁移) → L5 (整合产出)

---

## 并行执行建议

用户允许超出 5 个 sub-agent 限制,建议:

1. **第一波**: T0.1 + T0.2 (主 agent,顺序)
2. **第二波**: A-D 维度 (4 sub-agent,每个负责一个维度的全部子任务)
3. **第三波**: E-H 维度 (4 sub-agent)
4. **第四波**: I-K 维度 (3 sub-agent)
5. **第五波**: L1-L5 (主 agent 顺序整合)

或更细粒度: 每个维度内的子任务并行(如 D1-D8 同时 8 sub-agent),共 11 波次。

---

## 检测项总数统计

| 维度 | 子任务数 | 检测项数(估算) |
|------|---------|---------------|
| T0 | 2 | 2 |
| A | 4 | ~120 (75+ checklist + 42 风险 + 8 日志) |
| B | 5 | ~50 (14 文件 + 3 包 + 16 目录 + ~50 TODO + 4 入口) |
| C | 6 | ~30 |
| D | 8 | ~40 |
| E | 8 | ~30 |
| F | 8 | ~40 |
| G | 6 | ~20 |
| H | 11 | ~150 (130 测试 + 20 其他) |
| I | 7 | ~20 |
| J | 5 | ~15 |
| K | 7 | ~30 |
| L | 5 | 整合 |
| **合计** | **82** | **~567** |
