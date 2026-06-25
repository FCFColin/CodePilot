"""CLI 入口点。

完整集成：parse_args → load_config → create_app → REPL/单次执行。
支持 Ctrl+C 优雅退出、CodePilotError 错误处理。
支持 -c/--continue 断点续跑、-r/--resume 指定会话恢复。
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
import warnings

from codepilot import __version__
from codepilot.app import create_app
from codepilot.config import load_config
from codepilot.exceptions import CodePilotError, ConfigError
from codepilot.logging_config import setup_logging
from codepilot.metrics import start_metrics_server
from codepilot.telemetry import setup_telemetry


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """解析命令行参数。

    Args:
        argv: 参数列表，默认从 sys.argv 读取。

    Returns:
        解析后的 Namespace。
    """
    parser = argparse.ArgumentParser(
        prog="codepilot",
        description="CodePilot - 终端 AI 编码智能体",
    )
    parser.add_argument("prompt", nargs="?", help="单次执行模式的提示词")
    parser.add_argument(
        "--provider", help="LLM provider 名称（需在配置文件 providers 段中定义）"
    )
    parser.add_argument("--model", help="模型名")
    parser.add_argument("--api-key", help="API Key")
    parser.add_argument("--workspace", help="工作目录")
    parser.add_argument(
        "--no-approve", action="store_true", help="禁用审批（YOLO 模式）"
    )
    parser.add_argument(
        "--no-auto-commit",
        action="store_true",
        help="禁用 Git 自动提交",
    )
    parser.add_argument("--config", help="配置文件路径")
    parser.add_argument("--verbose", action="store_true", help="详细日志")
    parser.add_argument(
        "--show-tools",
        action="store_true",
        help="[已废弃] 请使用配置项 ui.show_tool_calls 代替",
    )
    parser.add_argument("--dry-run", action="store_true", help="模拟运行（不实际执行）")
    parser.add_argument(
        "--api-version",
        dest="api_version",
        default="v1",
        choices=["v1", "v2"],
        help="CLI 接口版本（默认 v1）。v2 引入 streaming API 和多 agent 协作",
    )
    parser.add_argument(
        "-c",
        "--continue",
        dest="continue_last",
        action="store_true",
        help="继续最近一次会话（断点续跑）",
    )
    parser.add_argument(
        "-r",
        "--resume",
        dest="resume_session",
        metavar="SESSION_ID",
        help="恢复指定 session_id 的会话",
    )
    parser.add_argument(
        "--version", action="version", version=f"CodePilot v{__version__}"
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    """CLI 主入口。

    解析参数 → 加载配置 → 创建 App → 根据 prompt 决定 REPL 或单次模式。
    捕获 ConfigError 输出到 stderr 并以非零码退出；
    捕获 KeyboardInterrupt 优雅退出；
    捕获 CodePilotError 输出错误信息。

    Args:
        argv: 命令行参数列表，默认从 sys.argv 读取。
    """
    args = parse_args(argv)

    # 废弃参数警告
    if getattr(args, "show_tools", False):
        warnings.warn(
            "--show-tools 已废弃，请使用配置项 ui.show_tool_calls 代替。"
            "该参数将在下个主版本中移除。",
            DeprecationWarning,
            stacklevel=2,
        )

    # 企业理由：JSON 日志是 ELK/Splunk 索引的前提；
    # verbose 模式切换 ConsoleRenderer 便于开发调试
    setup_logging(verbose=args.verbose)

    # 企业理由：分布式追踪是跨服务链路可视化与瓶颈定位的基础；默认关闭保持轻量
    setup_telemetry(
        enabled=os.environ.get("CODEPILOT_OTEL_ENABLED", "").lower()
        in ("1", "true", "yes")
    )

    # 企业理由：Prometheus /metrics 端点是 K8s 生态监控标准接口；默认关闭保持轻量
    if os.getenv("CODEPILOT_METRICS_ENABLED", "").strip() == "1":
        start_metrics_server(port=int(os.environ.get("CODEPILOT_METRICS_PORT", "9100")))

    # 企业理由：版本化策略确保 CLI 接口向后兼容演进。
    # v1 命令和参数保持不变，v2 新功能通过 --api-version v2 启用。
    # slash 命令的 v2 新命令使用 /v2: 前缀机制。
    api_version = getattr(args, "api_version", "v1")
    if api_version not in ("v1", "v2"):
        sys.stderr.write(f"不支持的 API 版本: {api_version}\n")
        sys.exit(1)

    # 加载配置（fail-fast 校验 API Key）
    try:
        config = load_config(args)
    except ConfigError as e:
        sys.stderr.write(f"配置错误: {e}\n")
        sys.exit(1)

    # 创建应用容器（组装所有组件）
    try:
        app = asyncio.run(create_app(config))
    except CodePilotError as e:
        sys.stderr.write(f"初始化失败: {e}\n")
        sys.exit(1)

    # 断点续跑：-c 加载最近会话，-r 加载指定会话
    if args.resume_session:
        asyncio.run(app.resume_from_history(args.resume_session))
    elif args.continue_last:
        asyncio.run(app.resume_from_history())

    # 运行 REPL 或单次执行
    try:
        if args.prompt:
            asyncio.run(app.run_single(args.prompt))
        else:
            asyncio.run(app.run_repl())
    except KeyboardInterrupt:
        # Ctrl+C 优雅退出
        sys.exit(0)
    except CodePilotError as e:
        sys.stderr.write(f"错误: {e}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
