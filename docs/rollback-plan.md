# CodePilot → OpenCode 迁移回退预案

> **Phase**: 7 (发布与切换)
> **关联 ADR**: ADR-022 / ADR-027 / ADR-028
> **最后更新**: 2026-07-06
> **触发条件**: 迁移后发现严重问题需回退至 Python 版本

---

## 一、回退预案概览

本预案定义迁移至 TS+OpenTUI 架构后, 出现严重问题时的回退路径。回退分 3 个层级: 分模块回退、分支维护、全量回退。

### 1.1 回退触发条件

| 条件 | 层级 | 紧急度 |
|------|------|--------|
| 单个模块功能回归 | L1 分模块回退 | 中 |
| 数据迁移损坏 | L2 数据回退 | 高 |
| 核心 CLI 不可用 | L3 全量回退 | 紧急 |
| OpenTUI 渲染崩溃 (影响 >50% 用户) | L3 全量回退 | 紧急 |
| Electron 桌面端崩溃 | L1 桌面端回退 | 中 |

### 1.2 回退原则

1. **数据保留**: 迁移工具"复制不删除"策略, 源数据始终保留 (ADR-027 风险 B2)
2. **向后兼容**: 环境变量 `CODEPILOT_*` 未清除, Python 版本可直接读取
3. **分阶段**: 优先分模块回退, 避免全量回退的影响范围
4. **可逆性**: 每个回退步骤可独立执行, 不依赖其他步骤

---

## 二、Python 分支维护策略

### 2.1 分支结构

```
main          ← TS 版本主线 (Phase 7 后的唯一活跃分支)
python-legacy ← Python 版本维护分支 (从迁移前 main 分出)
```

### 2.2 维护窗口 (与弃用公告一致)

| 阶段 | 时间 | 维护内容 |
|------|------|---------|
| 维护期 | 2026-07-06 ~ 2026-10-06 | bug 修复 + 安全修复 |
| 冻结期 | 2026-10-06 ~ 2027-01-06 | 仅 CVE 修复 |
| EOL | 2027-01-06 后 | 停止维护 |

### 2.3 回退时的分支切换

```bash
# 用户侧: 安装 Python 版本 (回退)
pip install codepilot==1.x.y  # 指定迁移前版本

# 开发者侧: 切换到 python-legacy 分支修复
git checkout python-legacy
git cherry-pick <fix-commit>
git push origin python-legacy
```

---

## 三、分模块回退方案

### 3.1 模块回退矩阵

| 模块 | TS 包 | Python 等价 | 回退方式 | 影响 |
|------|-------|-------------|---------|------|
| CLI 入口 | `packages/opencode` | `src/codepilot/cli.py` | 安装 Python 版本 | CLI 不可用 |
| TUI 渲染 | `packages/tui` | `src/codepilot/ui/` (Rich) | 回退至 Python 版本 | UI 降级 |
| 核心 agent | `packages/core` | `src/codepilot/agent/` | 回退至 Python 版本 | agent 功能 |
| LLM 集成 | `packages/llm` | `src/codepilot/providers/` | 回退至 Python 版本 | provider |
| 桌面端 | `packages/desktop` | 无 | 禁用桌面端 | 仅 TUI 可用 |
| 数据存储 | `packages/core/db` | `src/codepilot/db/` | schema 回退 | 数据格式 |
| MCP | `packages/core/mcp` | `src/codepilot/mcp/` | 回退至 Python 版本 | MCP 功能 |

### 3.2 L1: 单模块回退

适用: 单个模块功能回归, 核心可用。

**示例: TUI 渲染回归**

```bash
# 1. 禁用 OpenTUI, 回退至 Python TUI
pip install codepilot
export CODEPILOT_TUI_BACKEND="rich"  # 显式指定 Rich

# 2. 或使用 TS 版本的 legacy-ui 模块
export OPENCODE_TUI_BACKEND="legacy"
opencode
```

**示例: 桌面端回归**

```bash
# 禁用 Electron 桌面端, 仅用 TUI
opencode --no-desktop
# 或卸载桌面端
npm uninstall -g @opencode-ai/desktop
```

### 3.3 L2: 数据回退

适用: 数据迁移损坏或结果不正确。

```bash
# 1. 确认源数据保留
ls ~/.codepilot/
# data.db  memories.json  config.json  audit.jsonl  (源文件未删除)

# 2. 删除迁移后的数据
rm -rf ~/.local/share/opencode/

# 3. 回退至 Python 版本
pip install codepilot
codepilot  # 直接读取 ~/.codepilot/ 原数据

# 4. (可选) 重新迁移
opencode migrate --verbose  # 查看详细日志定位问题
```

### 3.4 L3: 全量回退

适用: 核心 CLI 不可用、OpenTUI 崩溃影响 >50% 用户。

```bash
# 1. 卸载 TS 版本
npm uninstall -g opencode-ai

# 2. 安装 Python 版本
pip install codepilot

# 3. 恢复环境变量 (若已切换)
# 编辑 ~/.bashrc / ~/.zshrc, 取消注释 CODEPILOT_* 变量
# 或直接使用 (向后兼容, CODEPILOT_* 变量未清除)

# 4. 验证
codepilot --version
codepilot
```

### 3.5 L4: CI/CD 回退

适用: 发布流水线故障。

```bash
# 1. 回退 .github/workflows/release.yml 至 Python 版本
git checkout python-legacy -- .github/workflows/release.yml
# Python 版本使用 release-please + PyPI

# 2. 回退 package.json
git checkout python-legacy -- pyproject.toml

# 3. 推送 hotfix
git commit -am "hotfix: rollback release pipeline to Python"
git push origin main
```

---

## 四、回退检查清单

### 4.1 数据完整性检查

```bash
# 源数据是否保留
ls ~/.codepilot/data.db ~/.codepilot/memories.json ~/.codepilot/config.json

# 源环境变量是否保留
env | grep CODEPILOT_

# 迁移日志
cat ~/.local/share/opencode/migration.log
```

### 4.2 功能验证检查

```bash
# Python 版本基本功能
codepilot --version
codepilot --help
codepilot chat "hello"

# 数据读取
codepilot memory list
codepilot session list
```

---

## 五、迁移里程碑评估

### 5.1 评估指标

| 指标 | 阈值 | 回退触发 |
|------|------|---------|
| 迁移成功率 | < 95% | L2 数据回退 |
| 迁移后 CLI 启动失败率 | > 5% | L3 全量回退 |
| OpenTUI 渲染崩溃率 | > 10% | L1 TUI 回退 |
| Electron 桌面端崩溃率 | > 20% | L1 桌面端回退 |
| 用户 issue 报告 | > 50/周 | 评估回退 |
| 测试通过率 | < 90% | 阻止发布 |

### 5.2 评估时间点

| 时间点 | 评估内容 | 决策 |
|--------|---------|------|
| T+0 (发布) | 发布流水线是否成功 | 失败则修复, 不阻塞用户 |
| T+1 day | 早期用户反馈 | 监控 issue 数 |
| T+1 week | 迁移成功率 | < 95% 触发 L2 |
| T+2 weeks | 崩溃率统计 | 超阈值触发 L1/L3 |
| T+1 month | 全面稳定性评估 | 决定是否继续推进或回退 |
| T+3 months | 弃用公告维护期结束 | 决定是否进入冻结期 |

### 5.3 决策流程

```
发现问题
   │
   ▼
评估严重度 (用户影响 %)
   │
   ├── < 5% → 修复, 不回退
   ├── 5-20% → L1 分模块回退
   ├── 20-50% → L2 数据回退 + 评估 L3
   └── > 50% → L3 全量回退
         │
         ▼
   通知用户 + 提供回退指南
         │
         ▼
   修复问题 → 重新发布 → 重新评估
```

---

## 六、回退通知模板

### 6.1 用户通知

```
[CodePilot] 版本回退通知

由于 [问题描述], 我们建议用户临时回退至 Python 版本:

1. npm uninstall -g opencode-ai
2. pip install codepilot
3. 您的数据已保留, 无需重新迁移

问题跟踪: [issue link]
预计修复时间: [ETA]

对此造成的不便深表歉意。
```

### 6.2 内部通知

```
[Internal] Phase 7 回退触发

触发条件: [条件]
回退层级: [L1/L2/L3]
影响范围: [用户数 / %]
回退步骤: [详见 rollback-plan.md §3.x]

负责人: [on-call]
时间线: [发现时间 → 决策时间 → 执行时间 → 恢复时间]
```

---

## 七、回退后的恢复

### 7.1 问题修复后重新迁移

```bash
# 1. 更新 TS 版本至修复版本
npm install -g opencode-ai@latest

# 2. 重新运行迁移 (源数据保留)
opencode migrate

# 3. 验证
opencode migrate --verify
```

### 7.2 增量迁移 (若部分数据已损坏)

```bash
# 仅迁移损坏的部分
opencode migrate --data-only --sessions
opencode migrate --data-only --memories
opencode migrate --verify
```

---

## 八、关联文档

- [迁移指南](./migration-guide.md)
- [弃用公告](./deprecation-notice.md)
- [执行日志 Phase 7](./migration/execution-log/phase-7-release.md)
- [ADR-027 存储迁移](./adr/027-storage-migration.md)
- [风险登记册](./migration/risk-register.md)
