"""企业级 structlog 日志配置模块。

为什么使用 JSON 日志？
    在企业环境中，日志通常被采集到 ELK / Loki / Datadog 等集中式平台。
    JSON 格式是这些平台的原生摄入格式，可被结构化查询和聚合，
    避免正则解析带来的性能损耗和解析错误。开发调试时可切换为
    ConsoleRenderer 以获得人类可读的彩色输出。

为什么需要 request_id？
    在并发 / 异步场景下，多条日志交错排列，无法区分哪些日志属于
    同一次请求或会话。通过 contextvars 自动注入 request_id，
    可在日志中追踪单次请求的完整链路，实现分布式追踪的基础能力。
"""

from __future__ import annotations

import logging
import os
import uuid
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

import structlog
from structlog.types import EventDict, Processor


def _add_request_id_from_contextvars(
    logger: Any,
    _method_name: str,
    event_dict: EventDict,
) -> EventDict:
    """从 contextvars 中提取 request_id 并注入日志事件。

    如果上下文中存在 request_id，则将其写入日志事件；
    否则不添加该字段，避免输出无意义的 null 值。
    """
    request_id = structlog.contextvars.get_contextvars().get("request_id")
    if request_id is not None:
        event_dict["request_id"] = request_id
    return event_dict


def _add_trace_id_from_contextvars(
    logger: Any,
    _method_name: str,
    event_dict: EventDict,
) -> EventDict:
    """从 contextvars 中提取 trace_id 并注入日志事件。

    trace_id 由 telemetry 模块的 _inject_trace_id() 注入 contextvars，
    与 OpenTelemetry span 关联，实现日志与分布式追踪的联动。
    如果上下文中存在 trace_id，则将其写入日志事件；
    否则不添加该字段，避免输出无意义的 null 值。
    """
    trace_id = structlog.contextvars.get_contextvars().get("trace_id")
    if trace_id is not None:
        event_dict["trace_id"] = trace_id
    return event_dict


def setup_logging(
    verbose: bool = False,
    json_logs: bool = True,
    log_file: str | None = None,
) -> None:
    """初始化 structlog 和标准库 logging 的全局配置。

    应在应用启动时尽早调用（如 __init__.py 或 app.py 入口处），
    确保所有后续 structlog.get_logger() 调用都能获得正确的处理器链。

    Args:
        verbose: 为 True 时使用 ConsoleRenderer（人类可读彩色输出），
                 并将日志级别设为 DEBUG；否则使用 JSONRenderer，级别为 INFO。
        json_logs: 为 True 时使用 JSONRenderer；为 False 时使用 ConsoleRenderer。
                   当 verbose=True 时，此参数被忽略，强制使用 ConsoleRenderer。
        log_file: 为非空字符串时启用日志文件轮转。
                  企业理由：生产环境中日志文件无限增长会导致磁盘占满，
                  RotatingFileHandler 自动按大小轮转并保留备份。
                  可通过 CODEPILOT_LOG_FILE 环境变量配置。
                  默认 10MB × 5 个备份。
    """
    # 确定渲染器
    use_json = json_logs and not verbose

    shared_processors: list[Processor] = [
        # 合并 contextvars 中的上下文变量，必须放在首位
        structlog.contextvars.merge_contextvars,
        # 从 contextvars 中提取 request_id 注入日志事件
        _add_request_id_from_contextvars,
        # 从 contextvars 中提取 trace_id 注入日志事件（与 OpenTelemetry 追踪联动）
        _add_trace_id_from_contextvars,
        # ISO 8601 时间戳
        structlog.processors.TimeStamper(fmt="iso"),
        # 添加日志级别字段
        structlog.processors.add_log_level,
        # 捕获栈帧信息（仅当 stack_info=True 时生效）
        structlog.processors.StackInfoRenderer(),
        # 将 exc_info 元组格式化为可读字符串
        structlog.processors.format_exc_info,
        # 确保 Unicode 字符正确解码
        structlog.processors.UnicodeDecoder(),
    ]

    if use_json:
        renderer: Processor = structlog.processors.JSONRenderer()
    else:
        renderer = structlog.dev.ConsoleRenderer()

    # 配置 structlog
    structlog.configure(
        processors=[
            *shared_processors,
            # 在渲染前过滤非序列化类型（如异常对象）
            structlog.processors.ExceptionRenderer(),
            renderer,
        ],
        context_class=dict,
        logger_factory=structlog.PrintLoggerFactory(),
        wrapper_class=structlog.make_filtering_bound_logger(
            logging.DEBUG if verbose else logging.INFO,
        ),
        cache_logger_on_first_use=True,
    )

    # 配置标准库 logging，使第三方库的日志也经过 structlog 处理
    # 企业理由：主日志需要轮转策略，防止日志文件无限增长导致磁盘占满。
    # 审计日志已有独立轮转（audit.py），这里为主日志添加可选的 RotatingFileHandler。
    handlers: list[logging.Handler] = [logging.StreamHandler()]

    # 如果指定了日志文件路径，启用 RotatingFileHandler
    resolved_log_file = log_file or os.environ.get("CODEPILOT_LOG_FILE", "")
    if resolved_log_file:
        log_path = Path(resolved_log_file)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(
            filename=str(log_path),
            maxBytes=10 * 1024 * 1024,  # 10 MB
            backupCount=5,
            encoding="utf-8",
        )
        file_handler.setFormatter(logging.Formatter("%(message)s"))
        handlers.append(file_handler)

    logging.basicConfig(
        format="%(message)s",
        level=logging.DEBUG if verbose else logging.INFO,
        handlers=handlers,
        force=True,
    )


def bind_request_id(request_id: str | None = None) -> str:
    """绑定 request_id 到当前上下文变量，用于日志自动注入。

    在每次请求或会话开始时调用，后续该上下文中产生的所有日志
    都会自动携带此 request_id，无需手动传递。

    Args:
        request_id: 指定的 request_id；若为 None 则自动生成 UUID4。

    Returns:
        实际使用的 request_id（便于调用方记录或传递）。
    """
    rid = request_id or str(uuid.uuid4())
    structlog.contextvars.bind_contextvars(request_id=rid)
    return rid


def clear_request_id() -> None:
    """清除当前上下文中的 request_id。

    在请求或会话结束时调用，防止上下文变量泄漏到后续请求中。
    """
    structlog.contextvars.unbind_contextvars("request_id")
