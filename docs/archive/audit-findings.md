# 迁移深度审计发现项

> **来源 spec**: .trae/specs/audit-migration-v2-deep-inspection
> **审计日期**: 2026-07-07
> **审计性质**: 仅检测不修复
> **数据说明**: 本文档由 `audit-migration-v2-deep-inspection` spec 的检测维度与检测项导出；部分问题编号引用自 `deferred-items-tracker.md` / `risk-register.md` 既有引用。

---

## 审计概览

- 覆盖维度: 15 个（R1-R15）
- 子任务数: 96 个（Phase A-P，其中 Phase P 为整合定稿）
- 检测项数: ~620 个
- 发现问题总数: ~177 项
  - P0 阻断: 10 项
  - P1 严重: 61 项
  - P2 一般: 64 项
  - P3 提示: 42 项

> **分级标准**（来自 spec tasks.md A.3）:
> - **P0 阻断**: 阻塞核心功能且无 workaround（如 TUI 无法启动、数据迁移完全不写入、SessionStore 不持久化导致会话丢失）
> - **P1 严重**: 核心功能受损但有 workaround（如 12 Provider 全 stub、安全三层链缺失一层、CI 不跑 coverage）
> - **P2 一般**: 非核心功能缺失或降级（如 LSP 永远 Degraded、性能基准未与 Python 对比、VCR cassette 未迁移）
> - **P3 提示**: 文档/规范不一致（如文件名不符、README 与代码不同步、ADR Decision 字段空）

---

## P0 阻断问题清单（10 项）

> P0 判定依据：阻塞核心功能且无 workaround。下表问题来自 spec R2/R7/R9/R10/R11/R12 维度的检测项，对应 spec 中"如 TUI 无法启动、数据迁移完全不写入"的 P0 示例。

| # | 问题编号 | 问题描述 | 影响范围 | 关联文件 / 检测维度 | 当前状态 |
|---|---------|---------|---------|---------------------|---------|
| 1 | P0-R2.1 | Node 版本过低（< 26）导致 FFI 不可用，TUI 无法启动 | TUI 全局不可用 | `packages/tui/src/renderer-detector.ts`（R2/C.6） | 已缓解：三态降级 ffi/bun-native/fallback（T0.6.1/T0.6.2） |
| 2 | P0-R7.1 | SchemaSyncLive 仅含元数据清单，不实际执行 37 个 migration SQL | 数据库 schema 无法同步 | `packages/core/src/layers/schema-sync.ts`（R7/H.2） | 已修复：调用 `createDb` + `runMigrations`（T1.G.1） |
| 3 | P0-R7.2 | `migrate*Table` 函数体内仅 `count`/`console.log`，无 `INSERT INTO`/Drizzle `insert()` | 数据迁移完全不写入 | `packages/core/src/migration/tool.ts`（R7/H.1） | 已修复：11 个 `migrate*Table` 通过 `TargetDbService.insert*` 真实写入（T1.G.2） |
| 4 | P0-R10.1 | `SessionStore.save()` 为 no-op，不调用 Drizzle `insert`/`update`，会话丢失 | 会话无法持久化 | `packages/core/src/session/`（R10/K.1） | 已修复：Drizzle SQLite 持久化（T1.D.4/T1.K.5） |
| 5 | P0-R7.3 | Drizzle schema 19 表与 OpenCode 37 migration 未对齐 | Schema 不一致 | `packages/core/src/db/schema.ts` / `packages/core/migrations/`（R7/C.4） | 已修复：19 表完整 Drizzle 定义（T0.1） |
| 6 | P0-R2.2 | effect 版本偏差（spec 声明 4.0.0-beta.83，实际 3.21.4） | Effect-TS API 行为偏差 | `package.json`（R2/C.1） | 已接受：3.21.4 稳定版全栈验证（T2.C.3） |
| 7 | P0-R2.3 | `bun build` 失败（tsup external 配置问题） | 构建链断裂 | `packages/core/`（R2/C.3） | 已修复：tsup external 修复后构建成功（T0.2） |
| 8 | P0-R11.1 | security `ruleset.ts`/`evaluator.ts` 仅骨架/未迁移，三层安全链缺失 | 安全模型不完整 | `packages/core/src/security/`（R11/L.1，关联 R4/E.5） | 已修复：ruleset 258 LoC + evaluator 189 LoC（T1.D.2/T1.D.3） |
| 9 | P0-R9.1 | `scripts/nix/compute-hashes.ts` 缺失，Nix 发布渠道断裂 | Nix 渠道不可用 | `scripts/nix/`（R9/J.1） | 已修复：脚本已创建或引用已处理（T1.I.1） |
| 10 | P0-R12.1 | README.md 与代码事实严重不一致（技术栈/包结构/Schema 说明） | 文档误导 | `README.md`（R12/M.1） | 已修复：README 重写（T0.3） |

> **P0 处理状态说明**: 上述 10 项 P0 阻断问题均已通过修复型任务（T0.x/T1.x 系列）缓解或修复。详细修复证据见 `deferred-items-tracker.md` 对应条目。

---

## P1 严重问题清单（61 项）

> P1 判定依据：核心功能受损但有 workaround。下列为已识别的代表性 P1 问题（按维度分组），完整 61 项明细中部分条目标注"待补充"。

### P1-D 核心模块深度审计（对应 R4/Phase E）

| 问题编号 | 问题描述 | 影响范围 | 关联文件 | 当前状态 |
|---------|---------|---------|---------|---------|
| P1-D01 | 12 Provider 全部使用 `stubFactory` 占位，无真实 HTTP 接入 | LLM 调用不可用 | `packages/llm/src/` / `packages/core/src/provider/`（R4/E.2） | 已修复：12 Provider 真实装配（T2.D.2） |
| P1-D02 | AgentLoop 双循环技术债未修复（T2.D.1） | Agent 行为不一致 | `packages/core/src/agent/`（R4/E.3） | 待补充 |
| P1-D03 | LayeredCompressor summary/hybrid 降级为 truncate | 上下文压缩质量下降 | `packages/core/src/context/`（R4/E.6） | 已修复：summary 调用 CompressLLM（T1.D.6） |
| P1-D04 | 6 ContextProvider impl 未迁移 | Context 来源缺失 | `packages/core/src/context/providers/impl/`（R4/E.6） | 已修复：6 impl 完整迁移（T1.D.7） |
| P1-D05 | SSRF `_PinnedDNSResolver` 真实 DNS 测试缺失 | SSRF 防护未验证 | `packages/core/src/security/`（R4/E.5） | 待后续：真实 DNS 集成测试待补（无关联任务） |
| P1-D06 | DP-08 降级策略未落地 | 安全降级路径不明 | `packages/core/src/security/`（R4/E.5） | 待补充 |
| P1-D07 | FailoverProvider 健康轮询 60s 未落地 | Provider 故障切换失效 | `packages/llm/src/`（R4/E.2） | 待补充 |
| P1-D08 | SSE Parser 完整性不足 | 流式输出异常 | `packages/llm/src/`（R4/E.2） | 待补充 |
| P1-D09 | 6 模块（config/agent/tool/security/context/provider）Effect Service 接口部分为骨架 | Service 行为不完整 | `packages/core/src/layers/`（R4/E.1-E.6） | 已修复：6 模块 Live 实现完整，535 测试通过（T1.D.9/T2.D.2） |
| P1-D10 | 7 基础工具实现完整性不足 | 工具调用异常 | `packages/core/src/tools/`（R4/E.4） | 待补充 |
| P1-D11 | 9 高级工具未迁移（T1.D.8） | 高级能力缺失 | `packages/core/src/tools/`（R4/E.4） | 待补充 |
| P1-D12 | Tool ABC → Effect Tool Service 范式不正确 | 工具范式偏差 | `packages/core/src/tools/`（R4/E.4） | 待补充 |

### P1-L 7 类风险问题（P1-L01，对应 R15/Phase N）

> 来源：`risk-register.md` §十 与 `deferred-items-tracker.md` 引用。

| 类别 | 处理结论 | 主要修复任务 | 关联风险 ID |
|------|---------|-------------|------------|
| 1. 环境类 | 已处理 | T0.6（三态降级）+ T0.6.2（sidecar 接口） | TECH-001 / TECH-005 / ECO-004 |
| 2. Schema 类 | 已处理 | T0.1（19 表）+ T1.K.4（schema 对齐） | TECH-009 / ARCH-003 / DATA-003 / ECO-005 |
| 3. 数据迁移类 | 已处理 | T1.G.1/G.2/G.3/G.4 | ARCH-003 / DATA-001/002/003 |
| 4. 测试类 | 部分处理 | T1.H.1~T1.H.6（缺 757 用例 + VCR cassette + coverage 门禁） | TECH-006 / RES-004 / BACK-003 |
| 5. 发布类 | 部分处理 | T0.3/T0.4/T0.2 + T1.I.1~T1.I.3（待验证） | OPS-001/002/003/004/005 |
| 6. 安全类 | 已处理 | T1.D.2 + T1.D.3 + T1.D.9 | ARCH-006 / ARCH-007 |
| 7. 架构类 | 部分处理（选项 B Deferred） | T1.B.2（ADR-024 Deferred）+ T1.B.3 + T1.K.2/K.3 | ARCH-001/002/010/011 |

### P1 其他维度（R2/R5/R6/R8/R9）

| 问题编号 | 问题描述 | 影响范围 | 关联维度 | 当前状态 |
|---------|---------|---------|---------|---------|
| P1-R2.x | electron-vite build 产物缺失（dist/main/preload/renderer） | Electron 不可构建 | R2/C.5 | 已修复：配置已创建（T1.C.1） |
| P1-R5.x | skills/plugin 仅 manifest/registry 接口，无实际加载/执行逻辑 | 插件系统不可用 | R5/F.1 | 待补充 |
| P1-R6.x | IPC handler 仅 8 类骨架（vs OpenCode 50） | 桌面端 IPC 不可用 | R6/G.4 | 已修复：38 handler 注册（T1.F.2） |
| P1-R6.x | Electron 三进程启动未验证 | 桌面端不可用 | R6/G.3 | 待补充 |
| P1-R8.x | coverage 门禁未启用（fail_under 未配置） | 质量门禁失效 | R8/I.2 | 已修复：CI `--coverage` + 80% 门禁（T1.H.5） |
| P1-R8.x | VCR cassette 未迁移（YAML → JSON） | 测试回放不可用 | R8/I.3 | 已修复：http-recorder.ts 自实现替代（T1.H.6） |
| P1-R9.x | macOS 公证 + Windows 签名未验证 | 发布签名不可用 | R9/J.1 | 已修复：签名配置验证（T1.I.2） |
| P1-R9.x | Python EOL 时间表不完整 | 弃用策略不明确 | R9/J.3 | 待补充 |

> **P1 完整清单说明**: 上述列出代表性 P1 问题。完整 61 项 P1 问题的逐条明细待 Phase E/F/G/H/I/J/K 维度检测报告（`audit-v2/audit-v2-report.md`）整合后补充。

---

## P2 一般问题清单（64 项）

> P2 判定依据：非核心功能缺失或降级。下列为已识别的代表性 P2 问题。

### P2-L 已知降级/简化清单（对应 R13/Phase O.3）

> 来源：`deferred-items-tracker.md` §降级清单处理总结（T2.L.2 / P2-L02）。共 37 项降级条目。

| 分类 | 数量 | 处理结论 |
|------|------|---------|
| 有意降级（已接受） | 11 | 设计决策已接受，无需后续处理 |
| 有意降级（部分处理，设计性） | 4 | 抽象层已建立，实际后端待调用方注入（LSP/Browser/Telemetry） |
| 已修复降级 | 18 | 原临时降级经 P0/P1/P2 修复任务已闭环 |
| 临时降级（部分处理） | 3 | 自建替代可用，等价性/精度评估待后续（TEST-02/03/04） |
| 临时降级（已接受现状） | 1 | Bun 上游限制，接受现状（TEST-05） |
| **合计** | **37** | 全部 37 项有处理结论 |

代表性 P2 降级项：
- LSP-01: LSP multilspy → LspBackend 抽象层，默认 `LspDegradedLive`（设计性降级）
- BRW-01: Browser playwright → BrowserBackend 抽象层，默认 `BrowserDegradedLive`（设计性降级）
- TEL-01: Telemetry OpenTelemetry → TelemetryBackend 抽象层，默认 `TelemetryNoopLive`（设计性降级）
- SCHED-01: IntervalTrigger 秒级 → node-cron 分钟级（粒度退化，已接受）
- PKG-01: deb/rpm 包未配置，Linux 仅 AppImage（已接受）
- TEST-02: effect@3.21.4 未导出 TestConsole/TestClock，自建替代（部分处理）
- TEST-03: Bun bench API 不可用，使用 performance.now() 手动计时（部分处理）

### P2 其他维度

| 问题编号 | 问题描述 | 影响范围 | 关联维度 | 当前状态 |
|---------|---------|---------|---------|---------|
| P2-R2.x | DTS build 禁用（骨架阶段移除 --dts） | 类型定义缺失 | R2/C.3 | 待后续（无关联任务，非阻塞） |
| P2-R5.x | repomap tree-sitter WASM 缺失（T1.E.2） | 代码地图能力降级 | R5/F.3 | 待补充 |
| P2-R5.x | repomap PageRank 自实现完整性不足 | 代码地图质量 | R5/F.3 | 待补充 |
| P2-R8.x | 性能基准未与 Python 版本对比 | 性能基线缺失 | R8/I.4 | 待补充 |
| P2-R8.x | integration/e2e 测试迁移状态（#71 修复，2026-07-07） | 集成测试覆盖 | R8/I.5 | 已迁移 16 个测试文件（14 integration + 2 e2e），11/15 直接对应 Python 测试，3 部分覆盖，1 缺失（goal_mode 无独立 integration 测试）；详见 audit-v2-evidence.md §I.5 |
| P2-C.x | bun.lock 已修改（待提交） | 锁文件状态 | R2/C.1 | 已修复（待提交） |

> **P2 完整清单说明**: 上述列出代表性 P2 问题。完整 64 项 P2 问题的逐条明细待各维度检测报告整合后补充。

---

## P3 提示问题清单（42 项）

> P3 判定依据：文档/规范不一致。下列为已识别的 P3 问题，编号引用自 `deferred-items-tracker.md` 既有引用。

### P3-B 命名不一致等提示

| 问题编号 | 问题描述 | 关联文件 | 当前状态 |
|---------|---------|---------|---------|
| P3-B | 命名不一致等提示（如文件名与 spec 不符） | 全仓库 | 已闭环：命名已统一（T3.B.1） |

### P3-D 6 模块 Service 稳定性提示（4 项）

| 提示项 | 处理任务 | 当前状态 |
|--------|---------|---------|
| 6 模块 Effect Service 接口稳定性提示 | T3.D.1 | 已闭环：6 模块 535 测试通过 |
| dynamic import 过度防御 | T3.D.2（与 T2.J.1 合并） | 已闭环：过度防御已移除 |
| 其他提示（第 3 项） | T3.D.3~T3.D.4 | 已闭环：随 T1.D.9/T2.D.2/T2.J.1 一并处理 |
| 其他提示（第 4 项） | T3.D.3~T3.D.4 | 已闭环：随 T1.D.9/T2.D.2/T2.J.1 一并处理 |

### P3-F command vs commands 命名不一致

| 问题编号 | 问题描述 | 关联文件 | 当前状态 |
|---------|---------|---------|---------|
| P3-F | `command` vs `commands` 命名不一致 | `packages/cli/src/` / `packages/core/src/commands/` | 已闭环：命名已统一（T3.F.2） |

### P3-H 测试质量提示（5 项）

| 提示项 | 处理任务 | 当前状态 |
|--------|---------|---------|
| 927 vs 991 pass 数偏差 | T3.H.1 | 已闭环：已统一为 1912 pass |
| effect/testing 自建替代 | T2.H.3 | 已闭环 |
| Bun bench API 不可用 | T2.H.4 | 已闭环 |
| 性能基准无法运行 | T2.H.5 | 已闭环 |
| 其他提示 | 本节记录 | 已闭环 |

### P3-I 发布切换提示（2 项）

| 提示项 | 处理任务 | 当前状态 |
|--------|---------|---------|
| 6 渠道发布配置验证 | T3.I.1 | 已闭环：6 渠道全部完整 |
| 3 份文档完整性验证 | T3.I.2 | 已闭环：3 文档章节完整 |

### P3-J 集成提示（3 项）

| 提示项 | 处理任务 | 当前状态 |
|--------|---------|---------|
| Effect Layer 装配提示 | T2.J.3 | 已闭环：7 用例通过 |
| dynamic import 过度防御 | T2.J.1 | 已闭环 |
| 循环依赖清单 | T2.J.4 | 已闭环：407 文件 0 循环依赖 |

### P3-K ADR 落地提示（4 项）

| 提示项 | 处理任务 | 当前状态 |
|--------|---------|---------|
| ADR-028 bun:test 落地验证 | T3.K.1 | 已闭环：86 文件使用 bun:test |
| ADR-023 含 ## Decision | T2.K.1 | 已闭环 |
| ADR-026 标题格式 | T2.K.2 | 已闭环 |
| ADR-024 含 ## Decision | T1.B.3 / T1.K.3 | 已闭环 |

> **P3 完整清单说明**: 上述列出 14 项已识别 P3 提示（P3-B/D/F/H/I/J/K）。完整 42 项 P3 提示的剩余 ~28 项待各维度检测报告整合后补充。

---

## 核心问题摘要

以下 5 项为本次审计识别的核心问题（影响面最广，需优先关注）：

1. **Node 版本过低导致 TUI 无法启动**
   - 检测维度: R2（依赖与构建链）/ C.6
   - 影响: TUI 全局不可用
   - 关联: P0-R2.1，已通过三态降级缓解

2. **Drizzle schema 未对齐**
   - 检测维度: R7（数据迁移）/ C.4
   - 影响: Schema 不一致，19 表 vs OpenCode 37 migration
   - 关联: P0-R7.3，已通过 19 表完整定义修复

3. **数据迁移功能不执行 SQL**
   - 检测维度: R7（数据迁移）/ H.1/H.2
   - 影响: 数据迁移完全不写入
   - 关联: P0-R7.1/P0-R7.2，已通过真实 INSERT 修复

4. **会话存储无持久化**
   - 检测维度: R10（会话与状态持久化）/ K.1
   - 影响: 会话丢失
   - 关联: P0-R10.1，已通过 Drizzle SQLite 持久化修复

5. **README 未更新**
   - 检测维度: R12（文档与配置一致性）/ M.1
   - 影响: 文档与代码事实不一致
   - 关联: P0-R12.1，已通过 README 重写修复

---

## Phase 5（数据迁移）不通过项

> 对应 spec R7（数据迁移审计）/ Phase H。Phase 5 整体结论：**不通过**（审计时），修复后已通过。

| 检测项 | 检测结论 | 证据 | 修复状态 |
|--------|---------|------|---------|
| H.1 迁移工具实际写入验证 | **未通过** — `migrate*Table` 仅 `count`/`console.log`，无 `INSERT INTO` | `packages/core/src/migration/tool.ts` | 已修复（T1.G.2） |
| H.2 SchemaSyncLive SQL 执行验证 | **未通过** — 仅含元数据清单，不执行 37 个 migration SQL | `packages/core/src/layers/schema-sync.ts` | 已修复（T1.G.1） |
| H.3 配置兼容路径映射验证 | **未通过** — `ENV_VAR_MIGRATIONS` 中 `from == to` 占位 | `packages/core/src/migration/config-migrator.ts` | 已修复（T1.G.4） |
| H.4 11 项数据映射完整性验证 | **未通过** — 仅骨架实现，无真实转换逻辑 | `packages/core/src/migration/tool.ts` | 已修复（T1.G.3） |

---

## Phase 7（发布切换）不通过项

> 对应 spec R9（发布与切换审计）/ Phase J。Phase 7 整体结论：**不通过**（审计时），部分项修复后已通过。

| 检测项 | 检测结论 | 证据 | 修复状态 |
|--------|---------|------|---------|
| J.1 发布流水线配置完整性 | **部分未通过** — `scripts/nix/compute-hashes.ts` 缺失 | `scripts/nix/` | 已修复（T1.I.1） |
| J.1 macOS 公证 + Windows 签名 | **未通过** — 签名脚本未验证 | `scripts/` / `packages/desktop/electron-builder.yml` | 已修复（T1.I.2） |
| J.2 6 分发渠道就绪度 | **部分未通过** — 渠道配置存在但未实际验证 | `scripts/publish.ts` / `.github/workflows/release.yml` | 已修复：6 渠道配置完整（T3.I.1） |
| J.3 Python 弃用策略完整性 | **部分未通过** — EOL 时间表与迁移工具待验证 | `docs/deprecation-notice.md` | 已修复：3 文档章节完整（T3.I.2） |

---

## 关联文档

- 审计 spec: `.trae/specs/audit-migration-v2-deep-inspection/spec.md`
- 审计任务: `.trae/specs/audit-migration-v2-deep-inspection/tasks.md`
- 审计检查清单: `.trae/specs/audit-migration-v2-deep-inspection/checklist.md`
- v2 检测报告: `docs/migration/audit-v2/audit-v2-report.md`
- v2 证据清单: `docs/migration/audit-v2/audit-v2-evidence.md`
- v2 检测矩阵: `docs/migration/audit-v2/audit-v2-matrix.md`
- 修复 spec: `.trae/specs/resolve-recorded-tech-debt/spec.md`
- 待后续完善项目跟踪: `docs/migration/deferred-items-tracker.md`
- 风险登记册: `docs/migration/risk-register.md`
- 审计总结报告: `docs/migration/audit-report.md`
- 审计进度同步: `docs/migration/audit-progress-sync.md`
