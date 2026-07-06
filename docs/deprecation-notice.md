# CodePilot Python 版本弃用公告

> **公告日期**: 2026-07-06
> **生效日期**: 2026-07-06
> **关联 ADR**: ADR-022 (运行时) / ADR-027 (存储) / ADR-028 (测试)
> **状态**: 正式弃用 (Deprecation Notice)

---

## 一、弃用声明

CodePilot Python 版本 (`codepilot` PyPI 包) 自 2026-07-06 起正式进入弃用流程。项目已迁移至 TypeScript 全栈架构 (TypeScript + Bun + OpenTUI + Electron), 以 `opencode-ai` npm 包形式发布。

### 1.1 弃用范围

| 组件 | 状态 |
|------|------|
| `codepilot` PyPI 包 | 弃用 (进入维护期) |
| `src/codepilot/` Python 源码 | 弃用 (仅接受安全修复) |
| `tests/` Python 测试套件 | 弃用 (不随新功能更新) |
| Python CI 矩阵 (3 OS × 3 Python) | 弃用 (仅保留安全修复验证) |
| `pyproject.toml` / `requirements.txt` | 弃用 (冻结依赖) |

### 1.2 不受影响

| 组件 | 状态 |
|------|------|
| 既有用户数据 (`~/.codepilot/`) | 保留 (迁移工具读取, 不删除) |
| 既有环境变量 (`CODEPILOT_*`) | 保留 (向后兼容, 迁移工具映射) |
| 既有配置文件 (`.codepilot/config.json`) | 保留 (迁移工具转换) |
| Python 分支 (`python-legacy` branch) | 维护 (仅安全修复) |

---

## 二、弃用时间线

| 阶段 | 时间 | 状态 | 说明 |
|------|------|------|------|
| **阶段 0: 公告** | 2026-07-06 | ← 当前 | 发布弃用公告, 迁移指南, 回退预案 |
| **阶段 1: 维护期** | 2026-07-06 ~ 2026-10-06 | 即将开始 | Python 版本仅接受安全修复与关键 bug 修复, 不接受新功能 |
| **阶段 2: 冻结期** | 2026-10-06 ~ 2027-01-06 | 计划中 | Python 版本仅接受严重安全漏洞 (CVE) 修复 |
| **阶段 3: 支持结束 (EOL)** | 2027-01-06 | 计划中 | Python 版本停止维护, PyPI 包标记 `deprecated`, 不再发布任何更新 |
| **阶段 4: 归档** | 2027-04-06 | 计划中 | Python 源码归档至 `legacy/python/`, 仓库标记 `archived` |

> **关键里程碑**: 阶段 1 维护期 3 个月 → 阶段 2 冻结期 3 个月 → 阶段 3 EOL (距公告 6 个月)

---

## 三、迁移建议

### 3.1 立即迁移 (推荐)

适用人群: 所有 CodePilot 用户

```bash
# 1. 安装新版本
npm install -g opencode-ai

# 2. 运行迁移工具
opencode migrate

# 3. 验证
opencode migrate --verify
```

详见 [迁移指南](./migration-guide.md)。

### 3.2 延后迁移 (维护期内)

适用人群: 暂时无法迁移的用户

- Python 版本在维护期内 (至 2026-10-06) 仍可正常使用
- 建议在维护期内完成迁移, 冻结期仅修复 CVE
- 迁移工具持续可用, 数据保留至 EOL

### 3.3 长期保留 (不推荐)

适用人群: 无法迁移的特殊环境

- Python 版本在 EOL (2027-01-06) 后不再更新
- 既有数据与配置保留, 但无安全修复
- 建议 fork `python-legacy` 分支自行维护安全修复

---

## 四、迁移影响评估

### 4.1 用户侧影响

| 维度 | 影响 | 缓解 |
|------|------|------|
| 安装方式 | `pip install` → `npm install` | 迁移指南 §5 |
| 环境变量 | `CODEPILOT_*` → `OPENCODE_*` | 迁移工具自动映射 (白名单 7 项) |
| 配置目录 | `~/.codepilot/` → `~/.local/share/opencode/` | 迁移工具自动迁移 |
| 数据格式 | 4 表 SQLite → 19 表 Drizzle | 迁移工具自动转换 |
| 运行时依赖 | Python 3.11+ → Bun 1.3+ | npm postinstall 自动处理 |

### 4.2 开发者侧影响

| 维度 | 影响 | 缓解 |
|------|------|------|
| 语言 | Python → TypeScript | ADR-024 Effect-TS |
| 测试栈 | pytest → bun:test | ADR-028 |
| CI 矩阵 | 3×3=9 → 12 Bun + 6 Electron | T2.12 |
| 发布渠道 | PyPI 1 个 → npm/GH/AUR/brew/Nix 6 个 | Phase 7 |

### 4.3 数据安全

- 既有数据**不会被删除** (迁移工具复制不删除策略, ADR-027 风险 B2)
- 环境变量**不会被清除** (向后兼容, 支持回退)
- 配置文件保留 `.bak` 后缀
- 回退预案详见 [rollback-plan.md](./rollback-plan.md)

---

## 五、弃用理由

### 5.1 技术驱动

1. **OpenTUI 原生渲染器**: Rich + prompt_toolkit 命令式渲染无法满足复杂 TUI 需求 (ADR-021)
2. **Effect-TS 全栈**: 显式错误通道、依赖图、Layer 模式优于 Python asyncio 隐式传播 (ADR-024)
3. **Electron 桌面端**: 用户需求 GUI 桌面形态 (ADR-026)
4. **Drizzle SQLite**: 19 表 + 事件溯源优于 4 表简易存储 (ADR-027)

### 5.2 生态驱动

1. **OpenCode 上游对齐**: 与 OpenCode 主仓库架构一致, 可复用上游改进
2. **Bun 构建链**: standalone 二进制 (无运行时依赖) 优于 Python wheel
3. **6 渠道发布**: npm + GitHub + GHCR + AUR + Homebrew + Nix 优于 PyPI 单渠道

### 5.3 详细 ADR 依据

| ADR | 决策 | 弃用关联 |
|-----|------|---------|
| ADR-022 | Bun+Node 双栈 | Python asyncio 弃用 |
| ADR-023 | OpenTUI 原生渲染器 | Rich + prompt_toolkit 弃用 |
| ADR-024 | Effect-TS 全栈 | Python 组合根模式弃用 |
| ADR-025 | client-server 协议 | 单进程 CLI 弃用 |
| ADR-026 | Electron 桌面端 | 无桌面端弃用 |
| ADR-027 | Drizzle SQLite | JSON/JSONL + 4 表 SQLite 弃用 |
| ADR-028 | bun:test | pytest 弃用 |

---

## 六、Python 分支维护策略

### 6.1 分支

- `python-legacy`: Python 版本维护分支 (从 main 分出)
- `main`: TS 版本主线

### 6.2 维护规则

| 类型 | 阶段 1 维护期 | 阶段 2 冻结期 | 阶段 3 EOL |
|------|--------------|--------------|-----------|
| 新功能 | ❌ | ❌ | ❌ |
| bug 修复 | ✅ | ❌ | ❌ |
| 安全漏洞 (非 CVE) | ✅ | ❌ | ❌ |
| 严重安全漏洞 (CVE) | ✅ | ✅ | ❌ |
| 依赖更新 | ❌ (冻结) | ❌ | ❌ |
| 文档更新 | ✅ | ✅ | ❌ |

### 6.3 发布策略

- Python 版本仅在 `python-legacy` 分支发布 patch 版本 (如 `1.x.y+1`)
- 不发布 minor / major 版本
- PyPI 包 `codepilot` 标记 `Development Status :: 7 - Inactive`

---

## 七、联系方式

- **Issues**: https://github.com/codepilot/cli/issues (标签 `migration` / `deprecation`)
- **迁移指南**: [migration-guide.md](./migration-guide.md)
- **回退预案**: [rollback-plan.md](./rollback-plan.md)
- **执行日志**: [docs/migration/execution-log/](./migration/execution-log/)

---

## 八、致谢

感谢所有 CodePilot Python 版本的用户与贡献者。迁移至 TS 全栈架构是为了提供更好的渲染性能、桌面端体验与长期可维护性。新版本提供自动化迁移工具, 数据保留可回退, 详见上述文档。
