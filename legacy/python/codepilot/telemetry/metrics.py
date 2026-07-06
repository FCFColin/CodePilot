"""指标定义。提供 LLM 调用、工具执行、错误等计数器与直方图。"""

from __future__ import annotations

from codepilot.telemetry import get_meter


class Metrics:
    """指标容器，惰性初始化。"""

    def __init__(self) -> None:
        self._initialized = False
        self._meter = None

        # 计数器
        self.llm_calls = None
        self.tool_calls = None
        self.tool_errors = None
        self.security_blocks = None
        self.session_count = None

        # 直方图
        self.llm_latency = None
        self.tool_latency = None
        self.tool_input_tokens = None
        self.tool_output_tokens = None

    def _ensure_init(self) -> None:
        if self._initialized:
            return
        self._initialized = True
        meter = get_meter()
        if meter is None:
            return
        self._meter = meter
        self.llm_calls = meter.create_counter("llm.calls", unit="1", description="LLM 调用次数")
        self.tool_calls = meter.create_counter("tool.calls", unit="1", description="工具调用次数")
        self.tool_errors = meter.create_counter("tool.errors", unit="1", description="工具执行错误次数")
        self.security_blocks = meter.create_counter("security.blocks", unit="1", description="安全拦截次数")
        self.session_count = meter.create_counter("session.count", unit="1", description="会话次数")
        self.llm_latency = meter.create_histogram("llm.latency", unit="ms", description="LLM 调用延迟")
        self.tool_latency = meter.create_histogram("tool.latency", unit="ms", description="工具执行延迟")
        self.tool_input_tokens = meter.create_histogram("llm.input_tokens", unit="1", description="LLM 输入 token")
        self.tool_output_tokens = meter.create_histogram("llm.output_tokens", unit="1", description="LLM 输出 token")

    def record_llm_call(self, input_tokens: int = 0, output_tokens: int = 0, latency_ms: float = 0.0) -> None:
        self._ensure_init()
        if self._meter is None:
            return
        self.llm_calls.add(1)
        if input_tokens:
            self.tool_input_tokens.record(input_tokens)
        if output_tokens:
            self.tool_output_tokens.record(output_tokens)
        if latency_ms:
            self.llm_latency.record(latency_ms)

    def record_tool_call(self, name: str, duration_ms: float = 0.0, error: bool = False) -> None:
        self._ensure_init()
        if self._meter is None:
            return
        attrs = {"tool_name": name}
        self.tool_calls.add(1, attributes=attrs)
        if error:
            self.tool_errors.add(1, attributes=attrs)
        if duration_ms:
            self.tool_latency.record(duration_ms, attributes=attrs)

    def record_security_block(self, block_type: str) -> None:
        self._ensure_init()
        if self._meter is None:
            return
        self.security_blocks.add(1, attributes={"type": block_type})

    def record_session(self) -> None:
        self._ensure_init()
        if self._meter is None:
            return
        self.session_count.add(1)


metrics = Metrics()
