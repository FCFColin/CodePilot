"""Prometheus 指标导出模块。

企业理由：Prometheus + Grafana 是 K8s 生态监控标准。
黄金信号（Latency/Traffic/Errors/Saturation）是 SRE 实践的核心指标体系。
CLI 工具通常不需要 metrics 端点，但作为企业级实践学习很有价值。

权衡：prometheus_client 作为可选依赖，未安装时所有指标操作为 no-op。
"""

from __future__ import annotations

import json
import threading
from typing import Any
from wsgiref.simple_server import make_server

try:
    from prometheus_client import Counter, Gauge, Histogram, make_wsgi_app

    _PROMETHEUS_AVAILABLE = True
except ImportError:
    _PROMETHEUS_AVAILABLE = False


# 指标定义（仅在 prometheus_client 可用时创建）
if _PROMETHEUS_AVAILABLE:
    # Latency: LLM 请求延迟分布（P50/P95/P99 通过 Histogram 计算）
    LLM_REQUEST_DURATION = Histogram(
        "codepilot_llm_request_duration_seconds",
        "LLM API 请求延迟（秒）",
        labelnames=["provider", "model"],
        buckets=(0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0),
    )
    # Traffic: Token 用量
    LLM_TOKENS_TOTAL = Counter(
        "codepilot_llm_tokens_total",
        "LLM Token 总用量",
        labelnames=["provider", "model", "type"],  # 输入/输出类型
    )
    # Errors: LLM 调用失败次数
    LLM_ERRORS_TOTAL = Counter(
        "codepilot_llm_errors_total",
        "LLM 调用失败总次数",
        labelnames=["provider", "model"],
    )
    # Errors: 工具调用计数（含成功/失败状态）
    TOOL_CALLS_TOTAL = Counter(
        "codepilot_tool_calls_total",
        "工具调用总次数",
        labelnames=["tool", "status"],  # 成功/错误状态
    )
    # Latency: 工具执行延迟
    TOOL_DURATION = Histogram(
        "codepilot_tool_duration_seconds",
        "工具执行延迟（秒）",
        labelnames=["tool"],
        buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0),
    )
    # Saturation: 上下文利用率
    CONTEXT_UTILIZATION = Gauge(
        "codepilot_context_utilization_ratio",
        "上下文窗口利用率（0-1）",
    )
    # Saturation: 活跃会话数
    ACTIVE_SESSIONS = Gauge(
        "codepilot_active_sessions",
        "活跃会话数",
    )
    # Errors: 审计日志写入失败次数
    AUDIT_WRITE_FAILURES = Counter(
        "codepilot_audit_write_failures_total",
        "审计日志写入失败总次数",
    )
    # 业务指标: LLM 调用成本
    COST_TOTAL = Counter(
        "codepilot_cost_total",
        "累计 LLM 调用成本（美元）",
        labelnames=["provider", "model"],
    )
    # 业务指标: 上下文压缩次数
    COMPRESSION_TOTAL = Counter(
        "codepilot_compression_total",
        "上下文压缩次数",
        labelnames=["method"],  # simple / llm
    )
    # 业务指标: 操作审批次数
    APPROVAL_TOTAL = Counter(
        "codepilot_approval_total",
        "操作审批次数",
        labelnames=["decision"],  # approved / rejected
    )
    # 业务指标: MCP 服务器连接状态
    MCP_CONNECTION_STATUS = Gauge(
        "codepilot_mcp_connection_status",
        "MCP 服务器连接状态",
        labelnames=["server"],
    )
else:
    # No-op 占位符
    class _NoOpMetric:
        def labels(self, *args: Any, **kwargs: Any) -> _NoOpMetric:
            return self

        def observe(self, *args: Any, **kwargs: Any) -> None:
            pass

        def inc(self, *args: Any, **kwargs: Any) -> None:
            pass

        def dec(self, *args: Any, **kwargs: Any) -> None:
            pass

        def set(self, *args: Any, **kwargs: Any) -> None:
            pass

    LLM_REQUEST_DURATION = _NoOpMetric()  # type: ignore[assignment]
    LLM_TOKENS_TOTAL = _NoOpMetric()  # type: ignore[assignment]
    LLM_ERRORS_TOTAL = _NoOpMetric()  # type: ignore[assignment]
    TOOL_CALLS_TOTAL = _NoOpMetric()  # type: ignore[assignment]
    TOOL_DURATION = _NoOpMetric()  # type: ignore[assignment]
    CONTEXT_UTILIZATION = _NoOpMetric()  # type: ignore[assignment]
    ACTIVE_SESSIONS = _NoOpMetric()  # type: ignore[assignment]
    COST_TOTAL = _NoOpMetric()  # type: ignore[assignment]
    COMPRESSION_TOTAL = _NoOpMetric()  # type: ignore[assignment]
    APPROVAL_TOTAL = _NoOpMetric()  # type: ignore[assignment]
    MCP_CONNECTION_STATUS = _NoOpMetric()  # type: ignore[assignment]


def _get_security_headers() -> list[tuple[str, str]]:
    """返回安全 HTTP 响应头。

    企业理由：OWASP Top 10 A05（安全配置错误）要求所有 HTTP 端点
    设置安全响应头。/metrics 和 /healthz 端点虽非业务 API，
    但仍需防护点击劫持和 MIME 类型嗅探攻击。
    """
    return [
        ("X-Content-Type-Options", "nosniff"),
        ("X-Frame-Options", "DENY"),
        ("Cache-Control", "no-store"),
        ("X-XSS-Protection", "1; mode=block"),
        ("Referrer-Policy", "no-referrer"),
    ]


def _healthz_app(
    environ: dict[str, Any],
    start_response: Any,
) -> list[bytes]:
    """WSGI 应用：处理 /healthz 和 /readyz 健康检查端点。

    企业理由：K8s liveness/readiness probe 需要标准 HTTP 端点，
    exec 探针（codepilot --version）开销大且无法反映运行时健康状态。
    """
    path = environ.get("PATH_INFO", "")
    status_map = {"/healthz": "healthy", "/readyz": "ready"}
    if path in status_map:
        body = json.dumps({"status": status_map[path]}).encode("utf-8")
        start_response(
            "200 OK",
            [("Content-Type", "application/json"), *_get_security_headers()],
        )
        return [body]
    return []


def _make_combined_app() -> Any:
    """创建组合 WSGI 应用：/healthz + /readyz + /metrics。

    路由优先级：/healthz > /readyz > /metrics（Prometheus）。
    """
    prometheus_app = make_wsgi_app()

    def app(environ: dict[str, Any], start_response: Any) -> list[bytes]:
        path = environ.get("PATH_INFO", "")
        if path in ("/healthz", "/readyz"):
            return _healthz_app(environ, start_response)
        return list(prometheus_app(environ, start_response))

    return app


# 默认绑定地址：127.0.0.1（仅本地访问，OWASP A05 安全配置）
_DEFAULT_METRICS_BIND = "127.0.0.1"


def start_metrics_server(
    port: int = 9100,
    bind_address: str = _DEFAULT_METRICS_BIND,
) -> None:
    """启动 Prometheus metrics + 健康检查 HTTP server。

    企业理由：/metrics 端点是 Prometheus 抓取指标的标准接口。
    /healthz 和 /readyz 供 K8s liveness/readiness probe 使用。
    默认绑定 127.0.0.1 防止共享环境中暴露 metrics 无鉴权（OWASP A05）。
    """
    if _PROMETHEUS_AVAILABLE:
        app = _make_combined_app()
        httpd = make_server(bind_address, port, app)
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
    # else: no-op


__all__ = [
    "LLM_REQUEST_DURATION",
    "LLM_TOKENS_TOTAL",
    "LLM_ERRORS_TOTAL",
    "TOOL_CALLS_TOTAL",
    "TOOL_DURATION",
    "CONTEXT_UTILIZATION",
    "ACTIVE_SESSIONS",
    "AUDIT_WRITE_FAILURES",
    "COST_TOTAL",
    "COMPRESSION_TOTAL",
    "APPROVAL_TOTAL",
    "MCP_CONNECTION_STATUS",
    "start_metrics_server",
]
