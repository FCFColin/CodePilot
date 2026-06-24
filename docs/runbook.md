# CodePilot CLI 运维手册（Runbook）

> 最后更新：2026-06-23 | 版本：0.3.0

---

## 故障分级

| 等级 | 定义 | 响应时间 | 示例 |
|------|------|----------|------|
| SEV1 | 服务完全不可用 | 15 分钟 | 所有 Provider 不可用、进程崩溃无法恢复 |
| SEV2 | 核心功能降级 | 1 小时 | 单个 Provider 超时率 >50%、上下文压缩频繁触发 |
| SEV3 | 非核心功能异常 | 4 小时 | 记忆加载失败、RepoMap 生成异常、UI 显示错误 |

---

## 黄金信号监控查询

以下查询基于 Prometheus 指标，覆盖 Google SRE 四大黄金信号（Latency / Traffic / Errors / Saturation）。

### Latency（延迟）

```promql
# LLM 请求 P95 延迟
histogram_quantile(0.95, rate(codepilot_llm_request_duration_seconds_bucket[5m]))

# 工具调用 P95 延迟
histogram_quantile(0.95, rate(codepilot_tool_duration_seconds_bucket[5m]))
```

### Traffic（流量）

```promql
# LLM 请求速率
rate(codepilot_llm_request_duration_seconds_count[5m])

# Token 消耗速率（按类型）
rate(codepilot_llm_tokens_total[5m])

# 工具调用速率
rate(codepilot_tool_calls_total[5m])
```

### Errors（错误）

```promql
# 工具调用错误率
rate(codepilot_tool_calls_total{status="error"}[5m])
/ rate(codepilot_tool_calls_total[5m])

# 审计日志写入失败速率
rate(codepilot_audit_write_failures_total[5m])
```

### Saturation（饱和度）

```promql
# 上下文窗口利用率
codepilot_context_utilization_ratio

# 活跃会话数
codepilot_active_sessions
```

---

## Jaeger 追踪通用步骤

1. **从日志获取 trace_id**：
   ```bash
   grep "trace_id" ~/.codepilot/logs/codepilot-log-*.log | tail -20
   ```

2. **在 Jaeger UI 查询**：
   - 打开 `http://<jaeger-host>:16686`
   - 在 Search 页面输入 trace_id
   - 或直接访问 `http://<jaeger-host>:16686/trace/<trace_id>`

3. **分析 span 链路**：
   - 找到耗时最长的 span
   - 检查 span tags 中的错误信息
   - 对比正常请求与异常请求的 span 差异

---

## 故障 1：Provider API 不可用

> **严重等级：SEV1** | 响应时间：15 分钟

### 现象

- Agent 循环返回 `[LLM 调用失败: ...]` 错误消息
- 日志中出现 `Provider 调用失败` 或 `Provider 返回错误`
- 熔断器状态变更为 OPEN（日志：`熔断器状态变更 ... OPEN`）
- 审计日志中出现 `CIRCUIT_BREAKER_STATE_CHANGE` 事件

### 可观测性查询

```promql
# 确认 LLM 请求速率是否归零
rate(codepilot_llm_request_duration_seconds_count[5m]) == 0

# 按 Provider 分组查看请求速率
rate(codepilot_llm_request_duration_seconds_count[5m]) by (provider)

# 查看工具调用错误率是否飙升
rate(codepilot_tool_calls_total{status="error"}[5m])
```

### Jaeger 追踪

1. 在日志中搜索包含 `trace_id` 的错误条目
2. 使用 trace_id 在 Jaeger UI 中搜索：`http://<jaeger-host>:16686/trace/<trace_id>`
3. 检查 `llm.request` span 的错误信息和耗时

### 诊断步骤

```bash
# 1. 检查熔断器状态（日志中搜索）
grep "熔断器状态变更" ~/.codepilot/audit.jsonl | tail -5

# 2. 检查网络连通性
curl -s -o /dev/null -w "%{http_code}" https://api.deepseek.com
curl -s -o /dev/null -w "%{http_code}" https://api.anthropic.com

# 3. 检查 API Key 是否有效（不输出 Key 本身）
echo $CODEPILOT_API_KEY | wc -c  # 应 > 1

# 4. 检查 YAML 配置中的 Provider 设置
cat .codepilot.yml | grep -A5 "providers"

# 5. 检查最近错误日志
grep "Provider" ~/.codepilot/logs/codepilot-log-*.md | tail -20
```

### 缓解措施

| 措施 | 操作 | 适用场景 |
|------|------|---------|
| 切换 Provider | `/provider xunfei` 或 `/provider deepseek` | 单个 Provider 故障 |
| 切换模型 | `/model deepseek-chat` | 模型级别限流 |
| 等待熔断恢复 | 等待 60 秒（默认 reset_timeout）后重试 | 瞬时故障 |
| 检查 API 余额 | 登录 Provider 控制台检查余额和限流状态 | 429 限流 |
| 使用本地模型 | 配置 Ollama 作为 OpenAI 兼容 Provider | Provider 全面不可用 |

### 根因分析

| 错误类型 | 典型错误信息 | 根因 |
|----------|-------------|------|
| 超时 | `timed out` / `connect_timeout` | 网络不通或 Provider 响应慢 |
| 认证失败 | `401 Unauthorized` / `invalid_api_key` | API Key 无效或过期 |
| 限流 | `429 Too Many Requests` / `rate_limit` | 请求频率超限 |
| 服务端错误 | `500 Internal Server Error` / `503 Service Unavailable` | Provider 侧故障 |
| 熔断 | `熔断器 [...] 处于 OPEN 状态` | 连续 5 次失败触发熔断 |

---

## 故障 2：上下文压缩失败

> **严重等级：SEV2** | 响应时间：1 小时

### 现象

- `/compact` 命令返回 `压缩失败: ...` 错误
- 日志中出现 `provider 调用失败，summary 回退到 truncate`
- 上下文利用率持续 > 85% 但未自动压缩
- 对话质量下降（丢失早期上下文信息）

### 可观测性查询

```promql
# 上下文利用率是否超过阈值
codepilot_context_utilization_ratio > 0.85

# LLM 请求延迟是否因压缩调用而增加
histogram_quantile(0.95, rate(codepilot_llm_request_duration_seconds_bucket[5m]))
```

### Jaeger 追踪

1. 搜索 `context.compress` span，查看压缩耗时和策略
2. 检查 `compression_strategy` 是 summary / truncate / hybrid
3. 对比正常压缩与失败压缩的 span 差异

### 诊断步骤

```bash
# 1. 检查当前上下文状态
# 在 REPL 中执行:
/debug context

# 2. 检查压缩策略配置
cat .codepilot.yml | grep -A10 "context"

# 3. 检查压缩相关日志
grep "压缩" ~/.codepilot/logs/codepilot-log-*.md | tail -20

# 4. 检查历史文件是否可写
ls -la .codepilot_history.jsonl
touch .codepilot_history.jsonl  # 测试写入权限
```

### 手动恢复

| 步骤 | 操作 | 说明 |
|------|------|------|
| 1 | `/compact` | 手动触发压缩 |
| 2 | 修改压缩策略 | 在 `.codepilot.yml` 中设置 `context.compression_strategy: truncate`（不依赖 LLM） |
| 3 | 清空对话 | `/clear` 清空全部历史，从头开始 |
| 4 | 调整阈值 | 增大 `context.max_tokens` 或降低 `context.compression_threshold` |
| 5 | 减少保留轮数 | 减小 `context.preserve_recent_turns` 释放更多空间 |

### 压缩策略选择指南

| 策略 | 依赖 LLM | 信息保留 | 适用场景 |
|------|----------|---------|---------|
| summary | 是 | 高（结构化摘要） | Provider 可用、需要保留细节 |
| truncate | 否 | 低（仅标记截断） | Provider 不可用、快速释放空间 |
| hybrid | 部分 | 中（工具输出截断 + 对话摘要） | 工具输出占比大的场景 |
| layered | 部分 | 高（分层渐进压缩） | 长对话、需要精细控制 |

---

## 故障 3：会话数据丢失

> **严重等级：SEV3** | 响应时间：4 小时

### 现象

- `/sessions` 列表中缺少预期的会话记录
- 重启后无法恢复上次对话
- `~/.codepilot/` 目录下无对应会话文件
- 日志中出现 `会话保存失败` 或 `session 记录消息失败`

### 可观测性查询

```promql
# 活跃会话数异常
codepilot_active_sessions == 0

# 审计日志写入失败（可能关联磁盘问题）
rate(codepilot_audit_write_failures_total[5m]) > 0
```

### Jaeger 追踪

1. 搜索 `session.load` / `session.save` span，查看失败原因
2. 检查 span tags 中的 `error.message` 和 `error.type`

### 诊断步骤

```bash
# 1. 检查会话存储目录
ls -la ~/.codepilot/sessions/
ls -la ~/.codepilot/logs/

# 2. 检查磁盘空间
df -h ~/.codepilot/

# 3. 检查文件权限
stat ~/.codepilot/
stat ~/.codepilot/sessions/

# 4. 搜索保存失败日志
grep "会话保存失败\|session 记录" ~/.codepilot/logs/codepilot-log-*.md

# 5. 检查历史文件（JSONL 格式，可能包含压缩前的完整对话）
ls -la .codepilot_history.jsonl
wc -l .codepilot_history.jsonl
```

### 备份恢复

| 恢复源 | 路径 | 恢复方式 |
|--------|------|---------|
| 会话存储 | `~/.codepilot/sessions/*.json` | 自动加载（`/sessions` 查看） |
| 对话日志 | `~/.codepilot/logs/codepilot-log-*.md` | 手动查看 Markdown 日志 |
| 历史文件 | `.codepilot_history.jsonl` | 压缩前的完整对话记录 |
| Git 历史 | 工作区 `.git/` | 文件变更可通过 Git 恢复 |
| 审计日志 | `~/.codepilot/audit.jsonl` | 安全操作记录 |

### 预防措施

1. **定期备份**：`cp -r ~/.codepilot/ ~/.codepilot-backup-$(date +%Y%m%d)/`
2. **启用完整历史**：`.codepilot.yml` 中设置 `context.save_full_history: true`
3. **Git 自动提交**：确保 `git.auto_commit: true`，文件变更有版本记录
4. **监控磁盘空间**：设置磁盘使用率告警（> 90%）

---

## 故障 4：安全沙箱误拦截

> **严重等级：SEV2** | 响应时间：1 小时

### 现象

- 工具执行返回 `path is blocked` / `path escapes workspace root` / `writing to sensitive path`
- 工具执行返回 `chain segment '...' rejected: blacklisted` / `not in whitelist`
- 审计日志中出现 `COMMAND_BLOCKED` 或 `PATH_BLOCKED` 事件
- 合法操作被拒绝，影响正常工作流

### 可观测性查询

```promql
# 按工具分组查看错误率（安全拦截通常表现为工具调用 error）
rate(codepilot_tool_calls_total{status="error"}[5m]) by (tool)

# 工具执行延迟（安全检查增加延迟）
histogram_quantile(0.95, rate(codepilot_tool_duration_seconds_bucket{tool="shell_exec"}[5m]))
```

### 诊断步骤

```bash
# 1. 查看审计日志中的拦截记录
grep "BLOCKED" ~/.codepilot/audit.jsonl | tail -10

# 2. 检查安全配置
cat .codepilot.yml | grep -A20 "security"

# 3. 确认工作区根目录
# 在 REPL 中执行:
/debug context
# 查看 workspace_root 是否正确

# 4. 检查路径解析结果
python -c "import os; print(os.path.realpath('.'))"
python -c "import os; print(os.path.realpath('你的路径'))"
```

### 白名单调整

#### 场景 A：命令被误拦截

```yaml
# .codepilot.yml
security:
  # 方案 1：关闭白名单模式（使用黑名单模式，仅拦截危险命令）
  command_whitelist_mode: false

  # 方案 2：添加命令到白名单
  command_whitelist:
    - ls
    - cat
    - grep
    - find
    - echo
    - python
    - node
    - npm
    - pip
    - git
    - make
    - cargo
    - go
    - docker        # 新增
    - kubectl       # 新增
    - npx           # 新增

  # 方案 3：从黑名单中移除（谨慎操作）
  command_blacklist:
    - "rm -rf /"
    - "rm -rf ~"
    # ... 保留其他危险命令
```

#### 场景 B：路径被误拦截

```yaml
# .codepilot.yml
security:
  # 方案 1：添加额外允许目录
  allowed_dirs:
    - /tmp/codepilot
    - /data/projects

  # 方案 2：从阻止列表中移除路径（谨慎操作）
  blocked_paths:
    # - "~"  # 移除 home 目录阻止（不推荐）
    - /etc
    - /usr
    # ... 保留其他系统目录
```

#### 场景 C：敏感文件写入被拒

敏感文件列表（硬编码在 `security/sandbox.py`）：
- `.env`, `.env.local`, `.env.production`, `.env.development`
- `.codepilot.yml`, `.codepilot_history.jsonl`
- `.git/` 目录下的 `COMMIT_EDITMSG`, `config`, `index`, `HEAD`, `hooks`

**无法通过配置绕过**，需修改源码中的 `_SENSITIVE_FILENAMES` 和 `_GIT_SENSITIVE_NAMES` 集合（不推荐）。

### 临时绕过

- `/approve` 开启 YOLO 模式（**注意：所有安全检查将被跳过**）
- YOLO 模式有 30 分钟超时，超时后自动关闭

---

## 故障 5：MCP 服务器连接失败

> **严重等级：SEV3** | 响应时间：4 小时

### 现象

- 启动时显示 `MCP 连接失败: ...`
- `/mcp` 命令显示服务器状态为 `disconnected`
- MCP 工具调用返回 `Error: MCP server '...' not connected`
- 日志中出现 `MCP 服务器连接失败`

### 可观测性查询

```promql
# MCP 相关工具调用错误率
rate(codepilot_tool_calls_total{tool="mcp_call", status="error"}[5m])

# 整体工具调用速率（MCP 不可用时可能下降）
rate(codepilot_tool_calls_total[5m])
```

### 诊断步骤

```bash
# 1. 检查 MCP 配置
cat .codepilot.yml | grep -A20 "mcp_servers"

# 2. 检查 MCP 服务器进程是否运行（stdio 模式）
ps aux | grep <command>

# 3. 检查 MCP 服务器 HTTP 端点（HTTP 模式）
curl -s <url>/health 2>&1 || echo "连接失败"

# 4. 检查 mcp 包是否安装
pip show mcp 2>/dev/null || echo "mcp 包未安装"

# 5. 检查 MCP 服务器日志
# stdio 模式：查看服务器自身日志
# HTTP 模式：检查服务器端日志
```

### 重连策略

| 步骤 | 操作 | 说明 |
|------|------|------|
| 1 | 检查配置 | 确认 `.codepilot.yml` 中 `mcp_servers` 配置正确 |
| 2 | 安装依赖 | `pip install "mcp>=1.27,<2"` |
| 3 | 手动启动服务器 | 先在终端手动启动 MCP 服务器，确认无报错 |
| 4 | 重启 CodePilot | 退出并重新启动 CodePilot，自动重连 |
| 5 | 检查环境变量 | MCP 服务器配置中的 `${VAR}` 引用是否正确解析 |

### 常见错误与解决

| 错误 | 原因 | 解决方案 |
|------|------|---------|
| `mcp 包未安装` | 缺少 mcp 依赖 | `pip install "mcp>=1.27,<2"` |
| `command not found` | stdio 模式命令路径错误 | 使用绝对路径或确认 PATH |
| `Connection refused` | HTTP 服务器未启动 | 先启动 MCP 服务器 |
| `missing command or url` | 配置格式错误 | 每个服务器需包含 `command` 或 `url` |
| `环境变量未解析` | `${VAR}` 引用的变量未设置 | 设置对应环境变量或使用默认值 |

### MCP 配置示例

```yaml
# .codepilot.yml
mcp_servers:
  # stdio 模式
  filesystem:
    command: npx
    args:
      - "-y"
      - "@modelcontextprotocol/server-filesystem"
      - "/path/to/allowed/dir"
    env:
      NODE_OPTIONS: "--max-old-space-size=4096"

  # HTTP 模式
  remote-api:
    url: "http://localhost:3001/mcp"
```
