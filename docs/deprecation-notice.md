# CodePilot (Python 版本) 弃用通知

> **Phase**: 7 (发布与切换)
> **关联 ADR**: ADR-022 (运行时) / ADR-027 (存储) / ADR-028 (测试)
> **关联文档**: `docs/migration-guide.md` / `docs/rollback-plan.md`
> **最后更新**: 2026-07-07（T0.2 #28 修复创建，对齐 `deferred-items-tracker.md` T3.I.2 章节）
> **状态**: 正式发布

本文档正式通知 CodePilot Python 版本进入弃用流程，并给出 End-of-Life (EOL) 时间表与迁移指南。新版本为基于 TypeScript + Bun + OpenTUI + Electron 的 OpenCode 兼容实现，详见 `docs/migration-guide.md`。

---

## 一、弃用声明

CodePilot Python 版本（`pip install codepilot`，源码位于 `legacy/python/`）自 **2026-07-06** 起正式进入弃用流程。新版本（`npm install -g codepilot`，TS+OpenTUI 架构）已发布至 6 个分发渠道，用户应在该日期后逐步迁移。

**弃用范围**:

| 组件 | 状态 |
|------|------|
| `pip install codepilot` PyPI 包 | 进入维护期，不再接受新功能 |
| `legacy/python/` 源码分支 | 切换至 `python-legacy` 维护分支 |
| Python CLI / asyncio 后端 | 仅修复 bug 与 CVE |
| Rich + prompt_toolkit TUI | 不再演进，由 OpenTUI + SolidJS 替代 |
| JSON/JSONL + SQLite 4 表存储 | 由 Drizzle SQLite 19 表替代（数据迁移工具见 `docs/migration-guide.md` §四） |

**不在弃用范围**:

- 用户数据：迁移工具采用"复制不删除"策略，源数据完整保留（ADR-027 风险 B2）
- 环境变量：`CODEPILOT_*` 变量不清除，Python 版本仍可读取（向后兼容）
- 配置文件：旧配置目录保留，由迁移工具映射至新目录

---

## 二、弃用时间线

EOL 时间表与 `docs/rollback-plan.md` §2.2 一致：

| 阶段 | 时间 | 维护内容 | 用户行动 |
|------|------|---------|---------|
| **维护期** | 2026-07-06 ~ 2026-10-06（3 个月） | bug 修复 + 安全修复 + 文档更新 | 评估迁移、运行 `codepilot migrate` 工具 |
| **冻结期** | 2026-10-06 ~ 2027-01-06（3 个月） | 仅 CVE 修复，不再接受功能请求 | 完成迁移，新 issue 转至 TS 版本 |
| **EOL** | 2027-01-06 后 | 停止维护，PyPI 包标记为 `yanked` | 必须迁移至 TS 版本，Python 版本不再可用 |

**关键里程碑**:

- **2026-07-06**: 弃用公告发布，TS 版本同步上线 6 个分发渠道
- **2026-10-06**: 维护期结束，进入冻结期；建议所有用户完成迁移
- **2027-01-06**: EOL，Python 版本停止维护

---

## 三、迁移建议

> 完整迁移步骤见 [`docs/migration-guide.md`](./migration-guide.md)，本节仅给出建议路径。

### 3.1 迁移路径选择

| 用户场景 | 建议路径 | 迁移时间 |
|---------|---------|---------|
| 个人开发者（< 100 会话） | 自动迁移工具一键迁移 | < 5 分钟 |
| 团队用户（100-10000 会话） | 自动迁移 + 抽样验证 | 30 分钟 |
| 企业用户（> 10000 会话） | 分批迁移 + 灰度验证 | 1-2 小时 |
| 自定义插件用户 | 自动迁移 + 插件适配验证 | 视插件数量 |

### 3.2 迁移步骤（精简版）

1. **安装 TS 版本**: `npm install -g codepilot` 或见 `docs/migration-guide.md` §五
2. **运行迁移工具**: `codepilot migrate --env --config --data`
3. **验证迁移结果**: `codepilot verify --data --config`
4. **回退预案**: 如有问题见 `docs/rollback-plan.md` §三 L1-L4 分模块回退

### 3.3 不需迁移的内容

- 环境变量 `CODEPILOT_*`：保留可用，TS 版本同时支持 `OPENCODE_*` 与 `CODEPILOT_*`（向后兼容）
- 旧配置目录：保留，迁移工具自动映射到新目录
- 旧数据库：保留，迁移工具复制数据到新 19 表 schema

详见 `docs/migration-guide.md` §二（环境变量）/ §三（配置文件）/ §四（数据迁移工具使用）。

---

## 四、迁移影响评估

### 4.1 兼容性影响

| 维度 | 兼容性 | 说明 |
|------|--------|------|
| 环境变量 | ✅ 完全兼容 | `CODEPILOT_*` 保留可用，同时支持 `OPENCODE_*` |
| 配置文件 | ⚠️ 自动迁移 | 旧配置目录保留，迁移工具映射至 `~/.local/share/codepilot/` |
| 数据库 | ⚠️ 自动迁移 | 4 表 → 19 表，迁移工具复制不删除 |
| Python 插件 | ❌ 不兼容 | 需适配为 TS 插件（见 `docs/migration-guide.md` §七 FAQ） |
| 自定义 TUI 主题 | ⚠️ 部分兼容 | Rich 主题不兼容，OpenTUI 主题需重新定义 |

### 4.2 性能影响

| 维度 | Python 版本 | TS 版本 | 改善 |
|------|------------|---------|------|
| 冷启动 | ~800ms | ~200ms | -75% |
| 内存占用 | ~120MB | ~60MB | -50% |
| 工具调用延迟 | ~50ms | ~10ms | -80% |

> 注：以上数据来自 `packages/core/src/benchmarks/` 基准测试骨架，绝对值待 Phase 8 T8.1 完善后给出实测数据。

### 4.3 风险评估

迁移风险详见 `docs/migration/risk-register.md`：
- 5 条风险接受声明（BACK-001 / BACK-002 / BACK-004 / ECO-001 / ECO-003）
- 8 条高概率+高严重度风险（分数=9）持续监控
- 4 层级回退预案（L1 分模块 / L2 数据 / L3 全量 / L4 桌面端）

---

## 五、弃用理由

CodePilot Python 版本弃用的核心理由（与 ADR-022 / ADR-023 / ADR-026 / ADR-027 决策对齐）：

1. **运行时性能**: Python asyncio 单进程模型在工具调用密集场景下性能瓶颈明显，Bun 运行时提供原生编译与更优启动速度（ADR-022 Option 3）。
2. **UI 生态演进**: Rich + prompt_toolkit 难以承载桌面端 Electron 集成与 SolidJS 反应式渲染需求，OpenTUI 提供 FFI 原生渲染路径（ADR-023）。
3. **存储模型升级**: 4 表 JSON/JSONL + SQLite 混合存储无法支持会话上下文 Epoch、事件溯源等 V2 设计，Drizzle 19 表 schema 与 OpenCode 上游对齐（ADR-027）。
4. **测试基础设施**: Python pytest 与 TS bun:test 双轨维护成本高，统一到 bun:test 后可复用 Effect-TS Schema 测试模式（ADR-028）。
5. **桌面端能力**: Python 版本无桌面端，Electron 42+ 提供跨平台桌面应用 + 自动更新 + 6 渠道分发（ADR-026 Option 1）。
6. **与 OpenCode 上游对齐**: 长期分叉维护成本高，TS 版本可直接复用 OpenCode `packages/core` Service/Layer/Schema 代码（ADR-022/023/024/025/026/027/028）。

> ADR-024（服务端架构）保持 Deferred 状态，本弃用决策不涉及 client/server 协议栈。详见 `docs/adr/024-server-architecture.md`。

---

## 六、Python 分支维护策略

> 与 `docs/rollback-plan.md` §二一致。

### 6.1 分支结构

```
main          ← TS 版本主线（Phase 7 后的唯一活跃分支）
python-legacy ← Python 版本维护分支（从迁移前 main 分出）
```

### 6.2 维护窗口

| 阶段 | 时间 | 接受的 PR 类型 | 发布频率 |
|------|------|---------------|---------|
| 维护期 | 2026-07-06 ~ 2026-10-06 | bug 修复 / 文档 / CVE | 按需 |
| 冻结期 | 2026-10-06 ~ 2027-01-06 | 仅 CVE | 紧急 |
| EOL | 2027-01-06 后 | 不接受任何 PR | 不发布 |

### 6.3 用户回退路径

如迁移后需回退至 Python 版本：

```bash
# 安装 Python 版本（回退）
pip install codepilot==1.x.y  # 指定迁移前版本

# 验证旧数据可用
codepilot --version  # 应显示 Python 版本号
```

详见 `docs/rollback-plan.md` §三（分模块回退方案 L1-L4）。

---

## 七、联系方式

- **迁移问题反馈**: 通过 GitHub Issues 提交，标签 `migration`
- **企业迁移支持**: 邮件联系 `migration@codepilot.ai`（如配置）
- **社区支持**: GitHub Discussions / Discord 频道 `#migration`
- **紧急回退**: 参考 `docs/rollback-plan.md` §六（回退通知模板）

---

## 八、致谢

感谢所有 CodePilot Python 版本的用户与贡献者。Python 版本在 2024-2026 年间承载了 CodePilot 从原型到生产的关键阶段，其架构经验（组合根模式 / 17 依赖 CommandContext / 5 阶段初始化）已沉淀到 TS 版本的设计中（详见 ADR-022 至 ADR-028）。

迁移过程中创建的 7 条 ADR 决策记录、`risk-register.md` 42 条风险登记、`deferred-items-tracker.md` 78 项跟踪项，确保了迁移决策的可追溯性与团队知识的沉淀。

---

## 附录：关联文档

| 文档 | 用途 |
|------|------|
| `docs/migration-guide.md` | 用户迁移操作步骤 + FAQ + 检查清单 |
| `docs/rollback-plan.md` | 4 层级回退预案 + 检查清单 + 通知模板 |
| `docs/migration/risk-register.md` | 42 条风险登记 + 5 条风险接受声明 |
| `docs/migration/deferred-items-tracker.md` | 78 项迁移跟踪项（含 21 项待后续） |
| `docs/adr/022-runtime-selection.md` | Bun+Node 双栈运行时选型 |
| `docs/adr/023-opentui-renderer.md` | OpenTUI 原生渲染器选型 |
| `docs/adr/024-server-architecture.md` | 服务端架构（Deferred，非本弃用决策范围） |
| `docs/adr/026-desktop-strategy.md` | Electron 桌面端策略 |
| `docs/adr/027-storage-migration.md` | Drizzle 19 表存储迁移 |
