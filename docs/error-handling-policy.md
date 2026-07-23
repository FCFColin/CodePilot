# 错误处理策略

> 本文档定义 CodePilot CLI 中统一的错误处理策略。
> 所有代码（含新贡献）应遵循本文档的规则。
> **版本**: 0.2.0
> **最后更新**: 2026-07-07

---

## 1. 错误分类

CodePilot 将错误分为三类：

| 类别 | 定义 | 典型场景 | 处理策略 |
|------|------|---------|---------|
| **可恢复错误** | 操作失败但 Agent 主循环可以继续 | 工具执行失败、MCP 超时、Lint 错误 | 捕获 → 降级 → structlog 日志 → 返回错误信息 |
| **不可恢复错误** | 当前请求无法继续，需要通知用户 | Provider 认证失败、配置缺失、熔断器开启 | 包装为 `CodePilotError` 子类 → 传播 → 用户友好消息 |
| **清理错误** | 清理/关闭操作中的错误，不应影响主流程 | 会话保存失败、MCP 断开失败、缓存关闭失败 | `contextlib.suppress` 或 `try/except + log` |

---

## 2. 异常层次

定义在 `src/codepilot/exceptions.py`：

```
CodePilotError (基类)
├── ConfigError              — 配置错误（缺 API Key、无效参数）
├── ProviderError            — Provider 调用错误
│   ├── ProviderTimeoutError
│   ├── ProviderAuthError
│   ├── ProviderRateLimitedError
│   └── ProviderCircuitOpenError
├── ToolError                — 工具执行错误
├── SecurityError            — 安全校验错误
│   ├── SecurityPathBlockedError
│   └── SecurityCommandBlockedError
├── MCPConnectionError       — MCP 连接失败
└── MCPToolTimeoutError      — MCP 工具超时
```

---

## 3. 处理策略详解

### 3.1 可恢复错误

**模式：** 捕获 → 记录 structlog 日志 → 返回 `ToolResult.fail()` 或降级值

```python
# ✅ 正确：工具执行失败时返回错误结果
try:
    result = subprocess.run(cmd, capture_output=True, timeout=30)
    return ToolResult(success=True, data=result.stdout.decode())
except TimeoutError:
    logger.warning("命令执行超时", command=cmd)
    return ToolResult.fail(f"命令超时: {cmd}")
except OSError as e:
    logger.warning("命令执行失败", error=str(e))
    return ToolResult.fail(f"执行失败: {e}")
```

```python
# ✅ 正确：MCP 超时返回失败结果而非抛异常
except TimeoutError:
    logger.exception("MCP 工具调用超时", tool=name)
    return ToolResult.fail(f"工具 '{name}' 超时")
```

### 3.2 不可恢复错误

**模式：** 包装外部库异常为 `CodePilotError` 子类 → 传播给上层

```python
# ✅ 正确：Provider 认证失败时包装并传播
try:
    response = await self.client.messages.create(...)
except anthropic.AuthenticationError as e:
    raise ProviderAuthError(f"认证失败，请检查 API Key: {e}") from e
except anthropic.APITimeoutError as e:
    raise ProviderTimeoutError(f"请求超时: {e}") from e
```

```python
# ✅ 正确：配置缺失时 fail-fast
if not config.api_key.get_secret_value():
    raise ConfigError("缺少 API Key，请设置环境变量或配置文件")
```

**规则：**
- 始终使用 `raise ... from e` 保留原始异常链
- 错误消息应包含用户可操作的修复建议
- 不可恢复错误由 `App._run_agent_turn()` 统一捕获并显示给用户

### 3.3 清理错误

**模式：** `try/except + structlog 日志`，不传播

```python
# ✅ 正确：会话保存失败不中断主流程
async def _save_session(self) -> None:
    if self.session_manager is None:
        return
    try:
        await self.session_manager.save()
    except Exception as e:
        logger.warning("会话保存失败", error=str(e))
```

```python
# ✅ 正确：临时文件清理用 contextlib.suppress
except BaseException:
    with contextlib.suppress(OSError):
        os.unlink(tmp_path)
    raise
```

### 3.4 静默失败的适用场景

以下操作属于**非核心路径**，失败时只需记录日志，不中断主流程：

| 操作 | 模块 | 理由 |
|------|------|------|
| 会话保存 | `session/` | 不影响当前对话的进行 |
| 记忆加载/保存 | `memory/` | 记忆是增强功能，非必需 |
| Git 操作 | `git/` | Git 不可用时降级为无版本控制模式 |
| RepoMap 生成 | `repomap/` | tree-sitter 不可用时返回空字符串 |
| 缓存读写 | `repomap/mapper.py` | 缓存失败时重新解析 |
| 审计日志写入 | `audit.py` | 审计失败不应阻塞用户操作 |

---

## 4. 禁止模式

```python
# ❌ 禁止：裸 except
except:
    pass

# ❌ 禁止：except Exception pass（无日志）
except Exception:
    pass

# ❌ 禁止：捕获后丢弃异常信息
except Exception as e:
    pass  # e 被丢弃

# ❌ 禁止：在核心路径使用 except Exception（应精确捕获）
# 核心路径：AgentLoop._run_loop、Provider.chat、Tool.execute
except Exception:  # 应改为具体的异常类型
    return ToolResult.fail("unknown error")
```

**例外：** 清理路径（3.3 节）允许 `except Exception + logger.warning`，因为清理失败时无法做更多恢复。

---

## 5. 异常包装规则

外部库异常必须包装为 `CodePilotError` 子类后传播：

| 外部异常来源 | 包装为 | 包装位置 |
|-------------|--------|---------|
| `openai.*` | `ProviderError` / `ProviderTimeoutError` | `providers/openai_compat.py` |
| `anthropic.*` | `ProviderError` / `ProviderAuthError` | `providers/anthropic.py` |
| `httpx.*` | `ProviderError` | Provider 内部 |
| `OSError` (文件操作) | `ToolError` | `tools/*.py` |
| `subprocess.SubprocessError` | `ToolError` | `tools/shell_exec.py` |
| `json.JSONDecodeError` | `ConfigError` / `ToolError` | 配置加载 / 数据解析处 |
| `pydantic.ValidationError` | `ConfigError` | `config.py` |
| MCP SDK 异常 | `MCPConnectionError` / `MCPToolTimeoutError` | `mcp/client.py` |

---

## 6. 相关文档

- [ADR-002: structlog 日志策略](adr/002-structlog.md)
- [系统架构文档](../ARCHITECTURE.md)
- 异常定义：`src/codepilot/exceptions.py`
