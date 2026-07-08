# ADR-016: Provider 流式接口采用 async generator + typed events

## 状态

Accepted — 2026-06-26

（此决策已在代码中实施但从未被正式记录，本 ADR 为追溯性文档化。）

## 上下文

CodePilot CLI 需要同时支持 OpenAI 兼容 API 和 Anthropic API 作为 LLM 后端。两个 API 都支持流式响应，但流式协议差异显著：

- **OpenAI**：Server-Sent Events，`delta.content` 增量文本，`delta.tool_calls` 增量工具调用
- **Anthropic**：SSE 事件类型区分 `content_block_start`/`content_block_delta`/`content_block_stop`，支持 `thinking` 内容块

`AgentLoop` 需要以统一方式消费两种 provider 的流式响应，包括：
- 流式文本片段（实时显示给用户）
- 思考过程片段（Anthropic extended thinking）
- 工具调用请求（累积参数后执行）
- token 用量统计
- 流结束信号

## 决策

`BaseProvider.chat()` 返回 `AsyncIterator[AgentEvent]`，通过 async generator yield 类型化事件。

事件类型定义在 `providers/base.py`：

```python
class AgentEvent:
    """所有 provider 事件的基类。"""

class TextDelta(AgentEvent):
    """流式文本片段。"""
    text: str

class ThinkingDelta(AgentEvent):
    """思考过程片段（Anthropic extended thinking）。"""
    text: str

class ToolCall(AgentEvent):
    """工具调用请求。"""
    id: str
    name: str
    arguments: dict[str, Any]

class Usage(AgentEvent):
    """token 用量统计。"""
    input_tokens: int
    output_tokens: int

class Done(AgentEvent):
    """流结束信号。"""
    stop_reason: str

class Error(AgentEvent):
    """流式错误。"""
    message: str
```

`AgentLoop._call_provider()` 通过 `async for event in provider.chat(...)` 消费事件流，使用 `isinstance(event, TextDelta)` 等判断事件类型。

## 理由

1. **Pythonic 流式处理：** async generator 是 Python 处理流式数据的标准惯用法，语言层面原生支持 `async for` 语法。
2. **类型安全：** typed events（而非裸 dict）提供 mypy 编译期检查，避免键名拼写错误和类型不匹配。
3. **统一抽象：** 屏蔽 OpenAI 和 Anthropic 的流式协议差异，AgentLoop 只需处理统一的事件类型。
4. **可扩展性：** 新增事件类型（如 `ImageDelta`、`AudioDelta`）只需添加新的 event 子类，无需修改 AgentLoop 的消费逻辑。
5. **背压友好：** async generator 天然支持背压——消费者未调用 `__anext__` 时，生产者不会继续推送。

## 放弃的替代方案

- **回调函数模式：** `provider.chat(on_text=..., on_tool=..., on_done=...)`。已排除。原因：回调嵌套深、错误传播复杂、难以表达"流结束"语义。
- **Queue-based 模式：** provider 向 `asyncio.Queue` 推送事件，消费者从队列读取。已排除。原因：引入额外队列对象和任务管理，对单消费者场景过度设计。
- **直接返回完整响应：** `provider.chat() -> ChatResponse`。已排除。原因：无法支持流式实时显示，用户体验差。
- **OpenAI SDK 的 `Stream` 对象直接透传：** 已排除。原因：与 Anthropic SDK 的流式对象不兼容，且泄露 provider 实现细节。

## 后果

### 优势

- AgentLoop 与 provider 实现完全解耦，新增 provider 只需实现 `chat()` 返回事件流
- 事件类型提供编译期类型安全（mypy strict 验证）
- 流式实时显示体验良好（用户看到逐字输出）
- EventEmitter 可统一代理 UI 回调，避免 AgentLoop 直接耦合 UI

### 劣势

- OpenAI 的增量工具调用参数需要 provider 内部累积（`_accumulate_tool_call_args`），增加 provider 实现复杂度
- 事件类型继承层次较深（6 个子类），但对 mypy 友好
- async generator 的异常处理需要 `try/except` 包裹 `async for`，不如同步迭代直观

## 验证口径

- `providers/base.py` 定义所有事件类型
- `AgentLoop._call_provider()` 使用 `async for event in provider.chat(...)` 消费事件
- `isinstance(event, ...)` 用于事件类型分发
- 两个 provider（OpenAI/Anthropic）都实现 `chat()` 返回 `AsyncIterator[AgentEvent]`
