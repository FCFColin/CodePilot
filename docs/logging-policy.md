# 日志级别策略

> 本文档定义 CodePilot CLI 的日志级别使用规范，确保团队成员统一日志输出标准。
> 参考：RFC 5424 (Syslog Protocol) 日志级别定义
> **版本**: 0.2.0
> **最后更新**: 2026-07-07

## 日志级别定义

### DEBUG — 开发调试

**用途**：详细的内部状态、参数值、控制流信息，仅用于开发调试。

**规则**：
- 生产环境（`json_logs=True`）不输出 DEBUG 日志
- 开发环境（`verbose=True`）输出 DEBUG 日志
- 不得包含敏感信息（API Key、密码、PII）

**示例**：
```python
logger.debug("配置加载完成", provider=config.provider)
logger.debug("会话已保存", session_id=record["session_id"], path=str(file_path))
logger.debug("注册工具", name=tool.name)
```

### INFO — 业务里程碑事件

**用途**：记录业务流程中的关键节点，帮助理解系统行为。

**规则**：
- 生产环境输出
- 每个业务流程的开始和结束应有 INFO 日志
- 不得高频输出（避免日志噪音）

**示例**：
```python
logger.info("开始处理用户输入", input_length=len(user_input))
logger.info("Agent 循环完成", tool_calls=tool_call_count)
logger.info("默认工具注册表已创建", count=len(registry._tools))
logger.info("所有 MCP 服务器已断开")
```

### WARNING — 可恢复异常

**用途**：系统遇到可恢复的异常或降级行为，需要关注但不影响核心功能。

**规则**：
- 生产环境输出
- 应包含足够的上下文用于诊断
- 每条 WARNING 应有对应的处理逻辑说明

**示例**：
```python
logger.warning("LLM 速率限制触发", provider=provider_name)
logger.warning("上下文压缩失败，回退到截断", error=str(e))
logger.warning("MCP 服务器连接失败", server=server_name, error=str(e))
logger.warning("会话文件超过 50MB", session_id=record["session_id"], file_size_mb=...)
```

### ERROR — 需关注的失败

**用途**：操作失败，影响当前请求但系统可继续运行。

**规则**：
- 生产环境输出
- 必须包含完整上下文（provider, model, tool_name 等）
- 记录至本地日志文件，供用户查看
- 使用 `logger.exception()` 自动包含堆栈追踪

**示例**：
```python
logger.exception("Provider 调用失败", provider=provider_name, model=model_name)
logger.exception("工具执行异常", name=tool_name)
logger.error("审计日志写入失败", event_type=event_type.value)
```

### CRITICAL — 系统级安全事件

**用途**：安全敏感事件或系统级状态变更，需要立即关注。

**规则**：
- 生产环境输出
- 必须记录到审计日志（audit_logger）
- 记录至本地日志文件，供用户立即查看

**示例**：
```python
logger.critical("熔断器状态变更", name=self.name, old_state=old_state.value, new_state=new_state.value)
# 审计日志同步记录
audit_logger.log_circuit_breaker_change(old_state=old_state.value, new_state=new_state.value)
```

## 上下文字段规范

所有日志应包含以下上下文字段（适用时）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `request_id` | str | 请求唯一标识（自动注入，用于关联同一请求的日志） |
| `provider` | str | LLM Provider 名称 |
| `model` | str | 模型名称 |
| `tool_name` | str | 工具名称 |
| `session_id` | str | 会话 ID |
| `error` | str | 错误信息字符串 |

## 反模式

❌ **禁止**：在循环中输出 INFO 日志（会导致日志风暴）
❌ **禁止**：在 ERROR 日志中遗漏上下文（导致无法排查）
❌ **禁止**：使用 `print()` 代替 `logger`（绕过日志系统）
❌ **禁止**：在日志中输出 API Key、密码等敏感信息
❌ **禁止**：使用 `logger.error()` 记录可恢复的降级行为（应使用 WARNING）
