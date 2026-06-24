# Tasks

## P0: 修复预存测试基础设施问题（阻塞所有后续任务）

- [x] Task 1: 修复全局 rate_limiter 单例测试干扰
  - [x] SubTask 1.1: 在 `tests/conftest.py` 添加 `reset_rate_limiter` autouse fixture，每个测试前重置 `codepilot.rate_limiter.llm_rate_limiter` 的内部状态（窗口起始时间、请求计数）
  - [x] SubTask 1.2: 验证集成测试套件连续运行不再出现"速率限制触发"误报

- [x] Task 2: 修复 Windows 环境变量长度限制
  - [x] SubTask 2.1: 定位触发 `ValueError: the environment variable is longer than 32767 characters` 的测试（可能是 OpenTelemetry 或 subprocess 设置过长的 PATH/PYTHONPATH）
  - [x] SubTask 2.2: 在 conftest.py 添加 `clean_env` autouse fixture，测试后清理累积的环境变量；或修改触发测试使用 `monkeypatch` 替代直接 `os.environ` 赋值
  - [x] SubTask 2.3: 验证完整测试套件在 Windows 上 0 errors

- [x] Task 3: 注册 pytest 自定义标记并配置覆盖率门槛
  - [x] SubTask 3.1: 在 `pyproject.toml` 的 `[tool.pytest.ini_options]` 中注册 `integration` mark
  - [x] SubTask 3.2: 在 `pyproject.toml` 的 `[tool.coverage.report]` 中配置 `fail_under = 80`
  - [x] SubTask 3.3: 在 `pyproject.toml` 中添加 `[tool.coverage.report]` 的 per-file 门槛配置（使用 `exclude_lines` 和 `fail_under`）

## P1: 覆盖率低于 60% 的文件补充测试（必须达到 ≥60%）

- [ ] Task 4: 为 `crypto.py`（0%）补充测试
  - [ ] SubTask 4.1: 测试 `encrypt_pii`/`decrypt_pii` 正常加解密往返
  - [ ] SubTask 4.2: 测试密钥缺失时抛出正确异常
  - [ ] SubTask 4.3: 测试空字符串、Unicode、二进制数据的加解密
  - [ ] SubTask 4.4: 测试错误密钥解密时抛出 `InvalidToken`

- [ ] Task 5: 为 `__main__.py`（0%）补充测试
  - [ ] SubTask 5.1: 测试 `python -m codepilot` 入口调用 `main()`

- [ ] Task 6: 为 `metrics.py`（43%）补充测试
  - [ ] SubTask 6.1: 测试 `/healthz` 端点返回 200 和 JSON 状态
  - [ ] SubTask 6.2: 测试 `/readyz` 端点返回 200 和就绪状态
  - [ ] SubTask 6.3: 测试 `start_metrics_server` 启动/关闭生命周期
  - [ ] SubTask 6.4: 测试业务指标（COST_TOTAL、COMPRESSION_TOTAL、APPROVAL_TOTAL、MCP_CONNECTION_STATUS）的 inc/set 操作
  - [ ] SubTask 6.5: 测试 `CODEPILOT_METRICS_ENABLED` 环境变量控制

- [ ] Task 7: 为 `telemetry.py`（45%）补充测试
  - [ ] SubTask 7.1: 测试 `setup_telemetry` 初始化 tracer provider
  - [ ] SubTask 7.2: 测试 `shutdown_telemetry` 清理资源
  - [ ] SubTask 7.3: 测试 `trace_id` 注入到 structlog 上下文
  - [ ] SubTask 7.4: 测试 span 创建和属性注入
  - [ ] SubTask 7.5: 测试 OTLP exporter 配置（endpoint、headers）
  - [ ] SubTask 7.6: 测试采样率配置

- [ ] Task 8: 为 `mcp/client.py`（49%）补充测试
  - [ ] SubTask 8.1: 测试 `connect_all` 成功连接多个服务器
  - [ ] SubTask 8.2: 测试 `connect_all` 部分服务器连接失败的错误处理
  - [ ] SubTask 8.3: 测试 `call_tool` 返回 ToolResult 的成功/失败路径
  - [ ] SubTask 8.4: 测试 `call_tool` 超时和重试逻辑
  - [ ] SubTask 8.5: 测试 `disconnect` 清理连接
  - [ ] SubTask 8.6: 测试 `list_tools` 返回工具定义
  - [ ] SubTask 8.7: 对抗性：测试恶意服务器返回畸形 JSON 的处理

- [ ] Task 9: 为 `audit.py`（54%）补充测试
  - [ ] SubTask 9.1: 测试哈希链完整性：连续写入后 `verify_integrity()` 返回 True
  - [ ] SubTask 9.2: 对抗性：篡改审计日志文件后 `verify_integrity()` 返回 False 并报告断裂位置
  - [ ] SubTask 9.3: 测试 `_recover_last_hash` 从损坏文件恢复
  - [ ] SubTask 9.4: 测试 `log_path_blocked`/`log_command_blocked`/`log_yolo_toggle` 各审计方法
  - [ ] SubTask 9.5: 测试并发写入审计日志的安全性（FileLock）
  - [ ] SubTask 9.6: 测试空审计日志文件的边界情况

- [ ] Task 10: 为 `utils.py`（56%）补充测试
  - [ ] SubTask 10.1: 测试 `atomic_write` 正常写入
  - [ ] SubTask 10.2: 对抗性：测试 `atomic_write` 写入中断后不留临时文件
  - [ ] SubTask 10.3: 测试 `atomic_write` 目标目录不存在时创建
  - [ ] SubTask 10.4: 测试 `atomic_write` 并发写入同一文件的安全性

- [ ] Task 11: 为 `context/layered_compressor.py`（60%）补充测试
  - [ ] SubTask 11.1: 测试分层压缩的各层触发阈值
  - [ ] SubTask 11.2: 测试压缩后上下文不丢失关键信息
  - [ ] SubTask 11.3: 测试空消息列表和单条消息的边界情况

## P2: 重要文件提升至 ≥90%（核心业务逻辑）

- [ ] Task 12: 为 `agent/loop.py`（60%→90%）补充测试
  - [ ] SubTask 12.1: 测试 `_execute_tool` 幂等工具超时自动重试
  - [ ] SubTask 12.2: 测试 `_execute_tool` 非幂等工具超时不重试
  - [ ] SubTask 12.3: 测试 `_inject_trace_id` 注入 trace_id 到 span
  - [ ] SubTask 12.4: 测试 TOOL_DURATION/TOOL_CALLS_TOTAL 指标记录
  - [ ] SubTask 12.5: 测试 COST_TOTAL 业务指标记录
  - [ ] SubTask 12.6: 测试只读工具并发执行路径
  - [ ] SubTask 12.7: 测试非只读工具串行执行路径
  - [ ] SubTask 12.8: 测试 `max_tool_calls_per_turn` 上限触发后的错误通知
  - [ ] SubTask 12.9: 对抗性：测试 provider 抛出异常时的错误传播
  - [ ] SubTask 12.10: 测试多轮上下文累积和 token 计数

- [ ] Task 13: 为 `app.py`（67%→90%）补充测试
  - [ ] SubTask 13.1: 测试 `TrackedToolWrapper._execute` 的 undo 跟踪逻辑
  - [ ] SubTask 13.2: 测试 `TrackedToolWrapper._execute` 的 git auto-commit 逻辑
  - [ ] SubTask 13.3: 测试 `--no-approve` 触发 `audit_logger.log_yolo_toggle`
  - [ ] SubTask 13.4: 测试 `ACTIVE_SESSIONS.inc()/dec()` 生命周期
  - [ ] SubTask 13.5: 测试 `shutdown_telemetry` 在 finally 块中调用
  - [ ] SubTask 13.6: 测试 session resume 从历史记录恢复
  - [ ] SubTask 13.7: 对抗性：测试工具执行失败时 undo 回滚

- [ ] Task 14: 为 `security/sandbox.py`（83%→90%）补充测试
  - [ ] SubTask 14.1: 对抗性：测试 URL 编码变体绕过（`%2e%2e%2f`）
  - [ ] SubTask 14.2: 对抗性：测试双重 URL 编码绕过
  - [ ] SubTask 14.3: 测试符号链接逃逸检测
  - [ ] SubTask 14.4: 测试 null byte 注入拦截
  - [ ] SubTask 14.5: 测试过长路径拦截
  - [ ] SubTask 14.6: 测试 `audit_logger.log_path_blocked` 在拦截时被调用

- [ ] Task 15: 为 `providers/openai_compat.py`（79%→90%）补充测试
  - [ ] SubTask 15.1: 测试 `wait_exponential_jitter` 重试策略
  - [ ] SubTask 15.2: 测试 `circuit_breaker_registry.get()` 熔断器集成
  - [ ] SubTask 15.3: 测试流式 stall 保护（`asyncio.wait_for`）
  - [ ] SubTask 15.4: 测试 `httpx.Timeout(connect=..., read=..., write=10.0, pool=5.0)` 配置
  - [ ] SubTask 15.5: 测试 `retry_if_exception_type` 只重试特定异常
  - [ ] SubTask 15.6: 对抗性：测试恶意服务器返回畸形 SSE 数据

- [ ] Task 16: 为 `providers/anthropic.py`（78%→90%）补充测试
  - [ ] SubTask 16.1: 同 Task 15 的测试项，针对 Anthropic provider
  - [ ] SubTask 16.2: 测试 Anthropic 特有的 thinking delta 处理
  - [ ] SubTask 16.3: 测试 Anthropic tool_use 事件解析

- [ ] Task 17: 为 `security/approval.py`（76%→90%）补充测试
  - [ ] SubTask 17.1: 测试交互式审批的 Y/N 输入
  - [ ] SubTask 17.2: 测试 `--no-approve` 模式跳过审批
  - [ ] SubTask 17.3: 测试审批超时处理
  - [ ] SubTask 17.4: 测试审批详情格式化
  - [ ] SubTask 17.5: 对抗性：测试恶意输入不导致命令注入

- [ ] Task 18: 为 `hooks/builtin.py`（76%→90%）补充测试
  - [ ] SubTask 18.1: 测试 `LintHook` 检测到 lint 错误时的事件
  - [ ] SubTask 18.2: 测试 `GitCommitHook` 在非 git 目录的优雅降级
  - [ ] SubTask 18.3: 测试 hook 执行超时处理

## P3: 其余文件提升覆盖率（总体达到 ≥80%）

- [ ] Task 19: 为 `context/compressor.py`（69%）补充测试
  - [ ] SubTask 19.1: 测试各压缩策略的触发条件
  - [ ] SubTask 19.2: 测试压缩后 token 计数减少
  - [ ] SubTask 19.3: 测试空上下文和满上下文的边界情况

- [ ] Task 20: 为 `context/manager.py`（70%）补充测试
  - [ ] SubTask 20.1: 测试上下文超限时的自动压缩
  - [ ] SubTask 20.2: 测试系统提示词注入
  - [ ] SubTask 20.3: 测试多轮对话的上下文累积

- [ ] Task 21: 为 `context/token_counter.py`（71%）补充测试
  - [ ] SubTask 21.1: 测试各模型的 token 计数准确性
  - [ ] SubTask 21.2: 测试空字符串、超长字符串的边界情况
  - [ ] SubTask 21.3: 测试未知模型的 fallback 逻辑

- [ ] Task 22: 为 `tools/file_edit.py`（75%）、`tools/list_files.py`（71%）、`tools/search_code.py`（72%）、`tools/web_fetch.py`（78%）、`tools/diagnose.py`（79%）补充测试
  - [ ] SubTask 22.1: file_edit: 测试多匹配、零匹配、文件不存在
  - [ ] SubTask 22.2: list_files: 测试空目录、深层嵌套、忽略模式
  - [ ] SubTask 22.3: search_code: 测试正则注入、空结果、大文件
  - [ ] SubTask 22.4: web_fetch: 对抗性 SSRF 测试（localhost、内网 IP、非 HTTP 端口）
  - [ ] SubTask 22.5: diagnose: 测试各诊断项的检测逻辑

- [ ] Task 23: 为 `git/manager.py`（78%）、`logging_config.py`（71%）、`resilience.py`（80%）、`ui/display.py`（82%）、`repomap/mapper.py`（84%）补充测试
  - [ ] SubTask 23.1: git/manager: 测试无 git 环境的优雅降级
  - [ ] SubTask 23.2: logging_config: 测试 JSON 格式化、trace_id 注入
  - [ ] SubTask 23.3: resilience: 测试熔断器开/半开/闭状态转换
  - [ ] SubTask 23.4: ui/display: 测试各渲染方法的输出格式
  - [ ] SubTask 23.5: repomap/mapper: 测试大仓库的映射生成

- [ ] Task 24: 为 `memory/manager.py`（88%）、`session/manager.py`（89%）、`tools/shell_exec.py`（89%）、`cli.py`（87%）补充测试达到 ≥90%
  - [ ] SubTask 24.1: memory/manager: 测试 schema 迁移、并发写入
  - [ ] SubTask 24.2: session/manager: 测试 session 恢复、导出
  - [ ] SubTask 24.3: shell_exec: 测试命令注入拦截、超时
  - [ ] SubTask 24.4: cli: 测试各 CLI 参数解析

## P4: 集成测试补充

- [ ] Task 25: 补充端到端集成测试
  - [ ] SubTask 25.1: 测试完整对话流程（用户输入→工具调用→结果→最终响应）
  - [ ] SubTask 25.2: 测试多工具串联执行（read→edit→shell_exec）
  - [ ] SubTask 25.3: 测试 session 持久化和恢复
  - [ ] SubTask 25.4: 测试 MCP 工具与内置工具混合调用
  - [ ] SubTask 25.5: 对抗性：测试沙箱拒绝后 AgentLoop 的错误恢复

# Task Dependencies

- Task 1, 2, 3 必须先完成（修复测试基础设施），后续任务才能可靠运行
- Task 4-11（P1）可并行，互不依赖
- Task 12-18（P2）可并行，互不依赖
- Task 19-24（P3）可并行，互不依赖
- Task 25（P4）依赖 Task 12-18 完成（需要被测功能稳定）
