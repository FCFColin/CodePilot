"""metrics 模块单元测试。

覆盖：_healthz_app 健康检查端点、_make_combined_app 路由分发、
start_metrics_server 守护线程启动、业务指标调用、_NoOpMetric 空操作降级。
"""

from __future__ import annotations

import importlib.util
import json
import sys
import threading
from pathlib import Path
from typing import Any
from unittest import mock

from codepilot import metrics

# ---------------------------------------------------------------------------
# WSGI 测试辅助
# ---------------------------------------------------------------------------


def _call_wsgi(app: Any, path: str) -> tuple[dict[str, Any], bytes]:
    """调用 WSGI app 并返回 (status_headers, body)。

    模拟 WSGI 协议中的 environ 和 start_response 回调，
    收集响应状态、headers 和 body 字节流。
    """
    response_body: list[bytes] = []
    status_headers: dict[str, Any] = {}

    def start_response(status: str, headers: list[tuple[str, str]]) -> None:
        status_headers["status"] = status
        status_headers["headers"] = headers

    result = app({"PATH_INFO": path, "REQUEST_METHOD": "GET"}, start_response)
    response_body.extend(result)
    return status_headers, b"".join(response_body)


# ---------------------------------------------------------------------------
# _healthz_app 测试
# ---------------------------------------------------------------------------


class TestHealthzApp:
    """_healthz_app 应正确处理 /healthz 和 /readyz 健康检查端点。"""

    def test_healthz_returns_200(self) -> None:
        """/healthz 应返回 200 和 {"status": "healthy"} JSON。"""
        status_headers, body = _call_wsgi(metrics._healthz_app, "/healthz")

        assert status_headers["status"] == "200 OK"
        data = json.loads(body)
        assert data == {"status": "healthy"}

        # Content-Type 应为 application/json
        headers = dict(status_headers["headers"])
        assert headers["Content-Type"] == "application/json"

    def test_readyz_returns_200(self) -> None:
        """/readyz 应返回 200 和 {"status": "ready"} JSON。"""
        status_headers, body = _call_wsgi(metrics._healthz_app, "/readyz")

        assert status_headers["status"] == "200 OK"
        data = json.loads(body)
        assert data == {"status": "ready"}

        headers = dict(status_headers["headers"])
        assert headers["Content-Type"] == "application/json"

    def test_unknown_path_returns_empty(self) -> None:
        """未知路径应返回空列表且不调用 start_response。"""
        status_headers, body = _call_wsgi(metrics._healthz_app, "/unknown")

        assert body == b""
        # start_response 未被调用，status_headers 中无 status 键
        assert "status" not in status_headers


# ---------------------------------------------------------------------------
# _make_combined_app 测试
# ---------------------------------------------------------------------------


class TestCombinedApp:
    """_make_combined_app 应按优先级路由 /healthz > /readyz > /metrics。"""

    def test_routes_healthz(self) -> None:
        """组合应用应将 /healthz 路由到 _healthz_app。"""
        app = metrics._make_combined_app()
        status_headers, body = _call_wsgi(app, "/healthz")

        assert status_headers["status"] == "200 OK"
        data = json.loads(body)
        assert data == {"status": "healthy"}

    def test_routes_readyz(self) -> None:
        """组合应用应将 /readyz 路由到 _healthz_app。"""
        app = metrics._make_combined_app()
        status_headers, body = _call_wsgi(app, "/readyz")

        assert status_headers["status"] == "200 OK"
        data = json.loads(body)
        assert data == {"status": "ready"}

    def test_falls_through_to_prometheus_for_metrics(self) -> None:
        """/metrics 应透传到 prometheus WSGI app。"""
        mock_prom_app = mock.MagicMock()
        mock_prom_app.return_value = [b"prometheus metrics output"]

        with mock.patch.object(metrics, "make_wsgi_app") as mock_make:
            mock_make.return_value = mock_prom_app
            app = metrics._make_combined_app()

            status_headers, body = _call_wsgi(app, "/metrics")

            # prometheus app 应被调用
            mock_prom_app.assert_called_once()
            assert body == b"prometheus metrics output"


# ---------------------------------------------------------------------------
# start_metrics_server 测试
# ---------------------------------------------------------------------------


class TestStartMetricsServer:
    """start_metrics_server 应在守护线程中启动 HTTP server。"""

    def test_starts_server(self) -> None:
        """start_metrics_server 应调用 make_server 并在守护线程运行 serve_forever。"""
        mock_httpd = mock.MagicMock()
        started = threading.Event()
        mock_httpd.serve_forever.side_effect = lambda: started.set()

        with mock.patch.object(metrics, "make_server") as mock_make_server:
            mock_make_server.return_value = mock_httpd
            metrics.start_metrics_server(port=9100)

            # 等待守护线程调用 serve_forever
            assert started.wait(timeout=2.0), "serve_forever 应在守护线程中被调用"
            mock_make_server.assert_called_once()

            # 验证端口参数：make_server("0.0.0.0", port, app)
            args = mock_make_server.call_args.args
            assert args[0] == "0.0.0.0"
            assert args[1] == 9100


# ---------------------------------------------------------------------------
# 业务指标测试
# ---------------------------------------------------------------------------


class TestBusinessMetrics:
    """业务指标应支持 labels/inc/set 调用且不抛异常。"""

    def test_cost_total_inc(self) -> None:
        """COST_TOTAL 应支持 labels + inc 链式调用。"""
        metrics.COST_TOTAL.labels(provider="deepseek", model="deepseek-chat").inc()
        metrics.COST_TOTAL.labels(provider="deepseek", model="deepseek-chat").inc(0.5)

    def test_compression_total_inc(self) -> None:
        """COMPRESSION_TOTAL 应支持按 method 标签 inc。"""
        metrics.COMPRESSION_TOTAL.labels(method="simple").inc()
        metrics.COMPRESSION_TOTAL.labels(method="llm").inc()

    def test_approval_total_inc(self) -> None:
        """APPROVAL_TOTAL 应支持按 decision 标签 inc。"""
        metrics.APPROVAL_TOTAL.labels(decision="approved").inc()
        metrics.APPROVAL_TOTAL.labels(decision="rejected").inc()

    def test_mcp_connection_status_set(self) -> None:
        """MCP_CONNECTION_STATUS 应支持按 server 标签 set。"""
        metrics.MCP_CONNECTION_STATUS.labels(server="test-server").set(1)
        metrics.MCP_CONNECTION_STATUS.labels(server="test-server").set(0)


# ---------------------------------------------------------------------------
# _NoOpMetric 测试（隔离加载以模拟 prometheus_client 不可用）
# ---------------------------------------------------------------------------


class TestNoOpMetric:
    """_NoOpMetric 所有方法应为空操作，仅在 prometheus_client 不可用时定义。"""

    @staticmethod
    def _load_noop_module() -> Any:
        """隔离加载 metrics 模块副本，模拟 prometheus_client 不可用。

        通过 importlib 加载独立模块实例，避免污染全局 codepilot.metrics。
        """
        metrics_path = Path(metrics.__file__)
        spec = importlib.util.spec_from_file_location(
            "_metrics_noop_isolated", metrics_path
        )
        assert spec is not None and spec.loader is not None
        mod = importlib.util.module_from_spec(spec)

        # 让 prometheus_client 导入失败，触发 else 分支定义 _NoOpMetric
        with mock.patch.dict(sys.modules, {"prometheus_client": None}):
            spec.loader.exec_module(mod)

        return mod

    def test_noop_methods_are_noops(self) -> None:
        """_NoOpMetric 的 labels/observe/inc/dec/set 均应为空操作。"""
        mod = self._load_noop_module()
        assert mod._PROMETHEUS_AVAILABLE is False

        noop_cls = mod._NoOpMetric
        metric = noop_cls()

        # labels 返回自身，支持链式调用
        assert metric.labels("a", "b") is metric
        assert metric.labels(provider="x") is metric

        # 所有操作方法应不抛异常且返回 None
        assert metric.observe(1.5) is None
        assert metric.inc() is None
        assert metric.inc(2) is None
        assert metric.dec() is None
        assert metric.dec(1) is None
        assert metric.set(0.5) is None

        # 链式调用 labels().inc() 不抛异常
        metric.labels("x").inc(1)
        metric.labels("x").set(0)

    def test_noop_module_metrics_are_noop_instances(self) -> None:
        """prometheus 不可用时所有指标应为 _NoOpMetric 实例。"""
        mod = self._load_noop_module()

        assert isinstance(mod.LLM_REQUEST_DURATION, mod._NoOpMetric)
        assert isinstance(mod.COST_TOTAL, mod._NoOpMetric)
        assert isinstance(mod.MCP_CONNECTION_STATUS, mod._NoOpMetric)
        # 调用不应抛异常
        mod.LLM_REQUEST_DURATION.labels("p", "m").observe(0.5)
        mod.COST_TOTAL.labels(provider="p", model="m").inc()
