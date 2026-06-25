# CLI 参考文档

> CodePilot CLI v0.2.0 完整命令行接口参考

## 命令行参数

| 参数 | 简写 | 类型 | 说明 |
|------|------|------|------|
| `prompt` | — | string (可选) | 单次执行模式的提示词。不提供则进入交互式 REPL |
| `--provider` | — | string | LLM provider 名称（需在配置文件 providers 段中定义） |
| `--model` | — | string | 模型名称 |
| `--api-key` | — | string | API Key（优先级低于环境变量和配置文件） |
| `--workspace` | — | string | 工作目录 |
| `--no-approve` | — | flag | 禁用审批（YOLO 模式，危险操作仍需确认） |
| `--no-auto-commit` | — | flag | 禁用 Git 自动提交 |
| `--config` | — | string | 配置文件路径 |
| `--verbose` | — | flag | 详细日志（ConsoleRenderer + DEBUG 级别） |
| `--dry-run` | — | flag | 模拟运行（不实际执行工具） |
| `--continue` | `-c` | flag | 继续最近一次会话（断点续跑） |
| `--resume` | `-r` | string | 恢复指定 session_id 的会话 |
| `--api-version` | — | string | API 版本（默认 `v1`，支持 `v1`/`v2`） |
| `--version` | — | flag | 显示版本号 |

## Slash 命令

在 REPL 模式中，以 `/` 开头的命令会被解析为 slash 命令。

### 会话管理

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/sessions` | `[limit]` | 列出最近会话（默认 10 条） | v1 |
| `/resume` | `<session_id>` | 恢复指定会话 | v1 |
| `/clear` | — | 清除当前会话历史 | v1 |
| `/export` | `[format]` | 导出会话（支持 `json`/`markdown`/`text`） | v1 |

### 工具与配置

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/tools` | — | 列出所有已注册工具 | v1 |
| `/model` | `[model_name]` | 查看/切换当前模型 | v1 |
| `/config` | — | 显示当前配置 | v1 |

### 代码与搜索

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/repomap` | — | 生成代码仓库结构图 | v1 |
| `/diagnose` | `[target]` | 诊断工具/配置/系统状态 | v1 |

### 记忆

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/memory` | — | 列出当前工作区记忆 | v1 |
| `/memory` | `<text>` | 保存记忆到当前工作区 | v1 |
| `/memory` | `--global <text>` | 保存全局记忆 | v1 |
| `/memory` | `--clear` | 清除当前工作区记忆 | v1 |

### Git

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/git` | `status` | 查看 Git 状态 | v1 |
| `/git` | `diff` | 查看未提交的变更 | v1 |
| `/git` | `commit <message>` | 提交当前变更 | v1 |

### MCP

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/mcp` | — | 列出所有 MCP 服务器状态 | v1 |
| `/mcp` | `connect <server>` | 连接指定 MCP 服务器 | v1 |
| `/mcp` | `disconnect <server>` | 断开指定 MCP 服务器 | v1 |

### 其他

| 命令 | 参数 | 说明 | 版本 |
|------|------|------|------|
| `/help` | — | 显示帮助信息 | v1 |
| `/exit` | — | 退出 REPL | v1 |
| `/undo` | `[turn_count]` | 撤销最近 N 轮对话（默认 1） | v1 |
| `/cost` | — | 显示当前会话的 token 用量和费用 | v1 |

## 使用示例

### 单次执行模式

```bash
# 单次执行：生成一个 Python 函数
codepilot "写一个快速排序函数"

# 指定 provider 和 model
codepilot --provider openai --model gpt-4o "重构这段代码"

# 断点续跑
codepilot -c

# 恢复指定会话
codepilot -r abc123de
```

### 交互式 REPL

```bash
# 启动 REPL
codepilot

# REPL 中使用 slash 命令
> /tools
> /model gpt-4o
> /memory 这是一个 Django 项目
> /repomap
> /cost
> /exit
```

### 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `CODEPILOT_API_KEY` | LLM API Key | — |
| `CODEPILOT_PROVIDER` | 默认 provider | `xunfei` |
| `CODEPILOT_MODEL` | 默认模型 | `astron-code-latest` |
| `CODEPILOT_WORKSPACE` | 工作目录 | `.` |
| `CODEPILOT_METRICS_ENABLED` | 启用 Prometheus 指标端点 | `0` |
| `CODEPILOT_METRICS_PORT` | 指标端点端口 | `9100` |
| `CODEPILOT_OTEL_ENABLED` | 启用 OpenTelemetry 链路追踪 | `0` |
| `CODEPILOT_AUDIT_HMAC_KEY` | 审计日志 HMAC 签名密钥 | 随机生成 |
| `CODEPILOT_LOG_FILE` | 日志文件路径（启用文件日志轮转） | — |

## 版本化策略

CLI 接口采用语义版本化（SemVer）：

- **v1**（当前）：初始版本，包含所有上述命令和参数
- **v2**（规划中）：将引入 streaming API、多 agent 协作、插件系统

通过 `--api-version` 参数可指定版本，确保向后兼容：

```bash
codepilot --api-version v1 "你的提示词"
```

slash 命令的版本前缀机制：v2 引入的新命令将使用 `/v2:` 前缀（如 `/v2:stream`），
v1 命令保持不变，确保升级无破坏性变更。
