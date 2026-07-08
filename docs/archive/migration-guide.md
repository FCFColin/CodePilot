# CodePilot → OpenCode 迁移指南

> **Phase**: 7 (发布与切换)
> **目标受众**: CodePilot Python 版本用户
> **关联 ADR**: ADR-022 (运行时) / ADR-027 (存储) / ADR-028 (测试)
> **最后更新**: 2026-07-06

本文档指导用户从 CodePilot (Python) 迁移至 OpenCode (TypeScript + Bun + OpenTUI)。

---

## 一、迁移概览

| 维度 | CodePilot (旧) | OpenCode (新) |
|------|----------------|---------------|
| 语言 | Python 3.11+ | TypeScript |
| 运行时 | asyncio | Bun (ADR-022 Option 3) |
| UI 栈 | Rich + prompt_toolkit | OpenTUI + SolidJS |
| 存储 | JSON/JSONL + SQLite (4 表) | Drizzle SQLite (19 表 + 事件溯源) |
| 桌面端 | 无 | Electron (ADR-026 Option 1) |
| 安装方式 | `pip install codepilot` | `npm install -g opencode-ai` / brew / nix / AUR |
| 发布渠道 | PyPI 单渠道 | npm + GitHub Releases + GHCR + AUR + Homebrew + Nix (6 渠道) |

迁移涉及 3 类变更: 环境变量前缀、配置目录、数据格式。新版本提供自动化迁移工具 (`codepilot-migrate`)。

---

## 二、环境变量前缀切换 (CODEPILOT_ → OPENCODE_)

### 2.1 环境变量映射表 (7 项)

| 旧变量 (CODEPILOT_) | 新变量 (OPENCODE_) | 说明 |
|---------------------|---------------------|------|
| `CODEPILOT_API_KEY` | `OPENCODE_API_KEY` | LLM API 密钥 |
| `CODEPILOT_MODEL` | `OPENCODE_MODEL` | 默认模型 ID |
| `CODEPILOT_PROVIDER` | `OPENCODE_PROVIDER` | 默认 provider |
| `CODEPILOT_CONFIG_DIR` | `OPENCODE_CONFIG_DIR` | 配置目录路径 |
| `CODEPILOT_DATA_DIR` | `OPENCODE_DATA_DIR` | 数据目录路径 |
| `CODEPILOT_LOG_LEVEL` | `OPENCODE_LOG_LEVEL` | 日志级别 |
| `CODEPILOT_DISABLE_TELEMETRY` | `OPENCODE_DISABLE_TELEMETRY` | 禁用遥测 |

### 2.2 手动切换 (Shell)

```bash
# Bash/Zsh (.bashrc / .zshrc)
# 注释旧变量, 新增新变量
# export CODEPILOT_API_KEY="sk-xxx"      # 旧 (已弃用)
export OPENCODE_API_KEY="sk-xxx"          # 新
export OPENCODE_PROVIDER="xunfei"
export OPENCODE_LOG_LEVEL="INFO"
```

```powershell
# PowerShell ($PROFILE)
# $env:CODEPILOT_API_KEY="sk-xxx"         # 旧 (已弃用)
$env:OPENCODE_API_KEY="sk-xxx"             # 新
$env:OPENCODE_PROVIDER="xunfei"
```

### 2.3 自动切换 (迁移工具)

迁移工具自动映射白名单内的环境变量, 不删除旧变量 (向后兼容, 支持回退):

```bash
opencode migrate --env
```

输出示例:
```
[migrate] CODEPILOT_API_KEY → OPENCODE_API_KEY (value: sk-***)
[migrate] CODEPILOT_PROVIDER → OPENCODE_PROVIDER (value: xunfei)
[migrate] 5 variables mapped, 2 unmapped (未设置)
```

> **注意**: 迁移工具仅映射白名单内的 7 个变量。自定义的 `CODEPILOT_*` 变量不会被迁移 (避免误迁移)。

---

## 三、配置文件迁移 (.codepilot/ → .local/share/opencode/)

### 3.1 文件迁移清单 (4 项)

| 旧路径 | 新路径 | 说明 |
|--------|--------|------|
| `~/.codepilot/data.db` | `~/.local/share/opencode/opencode.db` | 主 SQLite (4 表 → 19 表 schema 迁移) |
| `~/.codepilot/memories.json` | `~/.local/share/opencode/memories.json.bak` | 全局 memories (迁入 Drizzle 后保留备份) |
| `~/.codepilot/config.json` | `~/.local/share/opencode/config.json.bak` | 用户配置 (转换为 opencode.jsonc 后保留备份) |
| `~/.codepilot/audit.jsonl` | `~/.local/share/opencode/audit.jsonl.bak` | 审计日志 (迁入 event 表后保留备份) |

### 3.2 迁移策略

- **复制不删除**: 源文件保留 (后缀 `.bak`), 支持回退
- **schema 转换**: 4 表 SQLite → 19 表 Drizzle schema (含事件溯源)
- **配置转换**: `config.json` → `opencode.jsonc` (含 `$schema` + `metadata.codepilot` 兼容字段)

### 3.3 手动迁移

```bash
# 1. 创建目标目录
mkdir -p ~/.local/share/opencode

# 2. 复制 (不删除源文件)
cp ~/.codepilot/data.db ~/.local/share/opencode/opencode.db
cp ~/.codepilot/memories.json ~/.local/share/opencode/memories.json.bak
cp ~/.codepilot/config.json ~/.local/share/opencode/config.json.bak
cp ~/.codepilot/audit.jsonl ~/.local/share/opencode/audit.jsonl.bak

# 3. 首次启动 opencode 会自动应用 Drizzle migration (37 文件)
opencode --version
```

### 3.4 自动迁移 (迁移工具)

```bash
# 全量迁移 (配置 + 数据 + schema)
opencode migrate --all

# 仅配置文件
opencode migrate --config

# 仅数据 (SQLite 4 表 → 19 表)
opencode migrate --data

# 验证迁移结果
opencode migrate --verify
```

---

## 四、数据迁移工具使用

### 4.1 工具位置

| 组件 | 路径 |
|------|------|
| 迁移工具入口 | `packages/core/src/migration/` |
| 配置迁移器 | `packages/core/src/migration/config-migrator.ts` |
| Schema 同步器 | `packages/core/src/migration/schema-sync.ts` |
| 数据迁移服务 | `packages/core/src/migration/tool.ts` (DataMigrationService) |
| 语义损失处理 | `packages/core/src/migration/semantic-loss.ts` (6 处) |

### 4.2 6 阶段迁移流程

`DataMigrationService.migrate()` 按以下顺序执行:

1. **Schema 同步**: `schemaSync.applyMigrations` (OpenCode 37 migration 文件)
2. **sessions 迁移**: 旧 sessions 表 → session + session_message
3. **memories 迁移**: memories 表 → memory 表
4. **audit_logs → event 表**: audit_logs 12 事件类型 → event 表行
5. **data_migration 表去重**: 清理重复迁移记录
6. **配置迁移**: `.codepilot/` → `.local/share/opencode/`

### 4.3 命令行使用

```bash
# 执行迁移 (含备份)
opencode migrate

# 执行迁移 (不备份源文件, 不可逆)
opencode migrate --no-backup

# 干运行 (不实际写入, 仅输出迁移计划)
opencode migrate --dry-run

# 验证迁移结果完整性
opencode migrate --verify

# 仅迁移环境变量
opencode migrate --env
```

### 4.4 迁移结果验证

```bash
opencode migrate --verify
```

输出示例:
```
[verify] sessions: 142 rows migrated ✓
[verify] memories: 38 rows migrated ✓
[verify] audit_logs → event: 1207 rows migrated ✓
[verify] data_migration: 0 duplicates ✓
[verify] config: opencode.jsonc generated ✓
[verify] env: 5/7 variables mapped ✓
[verify] ALL CHECKS PASSED
```

### 4.5 6 处语义损失点 (ADR-027 §3)

迁移工具自动处理以下 6 处语义损失:

| # | 语义损失点 | 处理方式 |
|---|-----------|---------|
| 1 | memories 表无对应字段 | 字段对齐 + 路径归一化 |
| 2 | audit_logs 12 事件 → event 表行 | `AUDIT_EVENT_TYPE_MAP` 映射 |
| 3 | 时间戳精度 (微秒 → 毫秒) | `isoToMillisTimestamp` 截断 |
| 4 | Windows 路径归一化 | `normalizeWindowsPath` (含 UNC 路径) |
| 5 | RepoMap 缓存 | `repomapCacheStrategy: "rebuild"` (可重建, 不迁移) |
| 6 | data_migration 表去重 | `deduplicateDataMigrationRows` |

---

## 五、安装新版本

### 5.1 npm (推荐)

```bash
npm install -g opencode-ai
```

postinstall 脚本自动根据平台安装对应的 12 个子包之一。

### 5.2 Homebrew (macOS/Linux)

```bash
brew tap codepilot/tap
brew install opencode
```

### 5.3 AUR (Arch Linux)

```bash
yay -S opencode-bin
```

### 5.4 Nix

```bash
nix run github:codepilot/cli#opencode
```

### 5.5 GitHub Releases (直接下载二进制)

```bash
# Linux x64
curl -L https://github.com/codepilot/cli/releases/latest/download/opencode-linux-x64.tar.gz | tar xz
sudo mv opencode /usr/local/bin/

# macOS arm64
curl -L https://github.com/codepilot/cli/releases/latest/download/opencode-darwin-arm64.zip -o opencode.zip
unzip opencode.zip && sudo mv opencode /usr/local/bin/
```

### 5.6 Docker (GHCR)

```bash
docker run --rm -it ghcr.io/codepilot/opencode:latest
```

---

## 六、回退方案

若迁移后发现问题, 可回退至 Python 版本:

1. 源数据保留 (`.bak` 后缀), 未删除
2. 旧环境变量未清除, 向后兼容
3. Python 版本仍可从 PyPI 安装: `pip install codepilot`

详见 [回退预案](./rollback-plan.md)。

---

## 七、常见问题 (FAQ)

### Q1: 迁移后旧数据是否会被删除?

**不会**。迁移工具采用"复制不删除"策略, 源文件保留 `.bak` 后缀。详见 ADR-027 风险 B2 (数据迁移不可逆)。

### Q2: 迁移后 `opencode` 命令找不到?

确认安装路径在 `PATH` 中:
```bash
which opencode
# npm 全局: /usr/local/bin/opencode
# Homebrew: /opt/homebrew/bin/opencode
```

### Q3: Windows 上路径归一化有问题?

迁移工具处理 UNC 路径 (`\\server\share\`) 与正斜杠混用。若仍有问题, 提交 issue 并附上路径样本。

### Q4: 环境变量未自动迁移?

迁移工具仅映射白名单内的 7 个变量。自定义的 `CODEPILOT_*` 变量需手动改为 `OPENCODE_*`。

### Q5: Bun 版本不兼容?

新版本要求 Bun >= 1.3.0 (ADR-022)。安装方式:
```bash
curl -fsSL https://bun.sh/install | bash
```

### Q6: OpenTUI 渲染异常?

OpenTUI 在 Node.js 下有 6 项功能限制 (ADR-022 Option 3 劣势)。推荐使用 Bun 运行时以获得完整功能。若使用 Electron 桌面端则无此问题。

### Q7: Electron 桌面端如何安装?

桌面端通过 GitHub Releases 下载:
- macOS: `.dmg` / `.zip`
- Windows: `.exe` (NSIS, 已签名)
- Linux: `.AppImage` / `.deb` / `.rpm`

### Q8: 迁移工具报 `Effect.die` 中断?

Schema 同步过程中若遇到不兼容的 migration 文件, 会触发 `Effect.die` 中断。`SchemaSyncLive` 通过 `Effect.catchAll` 捕获并设置 `dieInterrupted=true`, 迁移结果中会标注。请提交 issue 并附上 migration 文件清单。

### Q9: 如何查看迁移日志?

```bash
opencode migrate --verbose
# 或查看 ~/.local/share/opencode/migration.log
```

### Q10: Python 版本还能用多久?

详见 [弃用公告](./deprecation-notice.md)。Python 版本进入维护期, 仅接受安全修复, 不再接受新功能。

---

## 八、迁移检查清单

- [ ] 安装 Bun >= 1.3.0
- [ ] 安装 opencode-ai (`npm install -g opencode-ai`)
- [ ] 运行 `opencode migrate --dry-run` 查看迁移计划
- [ ] 运行 `opencode migrate` 执行迁移
- [ ] 运行 `opencode migrate --verify` 验证结果
- [ ] 更新环境变量 (CODEPILOT_ → OPENCODE_)
- [ ] 更新 shell 配置 (.bashrc / .zshrc / $PROFILE)
- [ ] 运行 `opencode --version` 确认安装
- [ ] 运行 `opencode` 测试基本功能
- [ ] (可选) 安装 Electron 桌面端

---

## 九、获取帮助

- **Issues**: https://github.com/codepilot/cli/issues
- **迁移日志**: `~/.local/share/opencode/migration.log`
- **回退预案**: [rollback-plan.md](./rollback-plan.md)
- **弃用公告**: [deprecation-notice.md](./deprecation-notice.md)
