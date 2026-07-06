"""CLI 入口点。

完整集成：parse_args → load_config → create_app → REPL/单次执行。
支持 Ctrl+C 优雅退出、CodePilotError 错误处理。
支持 -c/--continue 断点续跑、-r/--resume 指定会话恢复。
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import warnings
from typing import Any

from codepilot import __version__
from codepilot.app import create_app
from codepilot.config import load_config
from codepilot_foundation.exceptions import CodePilotError, ConfigError, ToolError
from codepilot.logging_config import setup_logging


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:  # noqa: PLR0915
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
    parser.add_argument("--dry-run", action="store_true", help="预览模式：显示系统提示词和可用工具，不执行任何操作")
    parser.add_argument("--deep-dry-run", action="store_true", help="深度预览：构建完整上下文、显示成本估算、模拟工具执行链")
    parser.add_argument("--json", action="store_true", dest="json_output", help="以 JSON 格式输出执行结果（用于 CI/CD 集成）")
    parser.add_argument(
        "--show-tools",
        action="store_true",
        help="[已废弃] 请使用配置项 ui.show_tool_calls 代替",
    )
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
        "-g",
        "--goal",
        dest="goal",
        help="目标模式：设定目标后持续自动执行直到完成（如 -g \"实现用户认证模块\"）",
    )
    parser.add_argument(
        "--version", action="version", version=f"CodePilot v{__version__}"
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:  # noqa: PLR0915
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

    # 结构化日志：verbose 模式切换 ConsoleRenderer 便于本地调试
    setup_logging(verbose=args.verbose)

    # 版本化策略确保 CLI 接口向后兼容演进。
    # v1 命令和参数保持不变，v2 新功能通过 --api-version v2 启用。
    # slash 命令的 v2 新命令使用 /v2: 前缀机制。
    # argparse choices=["v1", "v2"] 已保证 api_version 合法性

    # 加载配置（fail-fast 校验 API Key）
    try:
        config = load_config(args)
    except ConfigError as e:
        sys.stderr.write(f"配置错误: {e}\n")
        sys.exit(2)

    # 创建应用容器（组装所有组件）
    try:
        app = asyncio.run(create_app(config))
    except CodePilotError as e:
        sys.stderr.write(f"初始化失败: {e}\n")
        sys.exit(3)

    # 断点续跑：-c 加载最近会话，-r 加载指定会话
    if args.resume_session:
        asyncio.run(app.resume_from_history(args.resume_session))
    elif args.continue_last:
        asyncio.run(app.resume_from_history())

    # 运行 REPL 或单次执行
    exit_code = 0
    try:
        if args.goal:
            asyncio.run(app.run_goal(args.goal))
            if args.json_output:
                _emit_json_result(app, args.goal, exit_code)
            return
        if args.prompt:
            if args.deep_dry_run:
                asyncio.run(app.run_deep_dry_run(args.prompt))
            elif args.dry_run:
                _do_dry_run(app, args.prompt)
            else:
                asyncio.run(app.run_single(args.prompt))
            if args.json_output:
                _emit_json_result(app, args.prompt, exit_code)
        else:
            if args.dry_run or args.deep_dry_run:
                sys.stderr.write("dry-run 模式需要提供 prompt\n")
                sys.exit(2)
            if args.json_output:
                sys.stderr.write("json 输出模式需要提供 prompt\n")
                sys.exit(2)
            asyncio.run(app.run_repl())
    except KeyboardInterrupt:
        sys.exit(0)
    except ToolError as e:
        sys.stderr.write(f"工具执行错误: {e}\n")
        if args.json_output:
            _emit_json_result(app, getattr(args, "prompt", ""), 4, str(e))
        sys.exit(4)
    except CodePilotError as e:
        sys.stderr.write(f"错误: {e}\n")
        if args.json_output:
            _emit_json_result(app, getattr(args, "prompt", ""), 3, str(e))
        sys.exit(3)


def _do_dry_run(app: Any, prompt: str) -> None:
    """dry-run 模式：打印系统提示词、可用工具和 prompt 后退出。"""
    print("=" * 60)
    print("  CodePilot — Dry Run")
    print("=" * 60)
    print()
    print(f"  Provider: {app.config.provider}")
    print(f"  Model:    {app.config.providers[app.config.provider].model}")
    print(f"  Workspace: {app.config.security.workspace_root}")
    print()
    print("  System Prompt:")
    print("-" * 60)
    print(app._system_prompt)
    print("-" * 60)
    print()
    print("  User Prompt:")
    print("-" * 60)
    print(f"  {prompt}")
    print("-" * 60)
    print()
    print("  Available Tools:")
    for tool in app.tool_registry.list_tools():
        print(f"    - {tool.name}: {tool.description}")
    print()
    print(f"  Total tools: {len(app.tool_registry.list_tools())}")
    print("=" * 60)
    print("  Dry run complete. No actions were executed.")
    print("=" * 60)


def _emit_json_result(app: Any, prompt: str, exit_code: int = 0, error: str | None = None) -> None:
    """输出 JSON 格式的执行结果摘要。"""
    import json

    session = app.session_manager
    last_error = getattr(app, "_last_run_error", None) or error
    status = "error" if (exit_code != 0 or last_error) else "success"
    ec = exit_code if exit_code != 0 else (3 if last_error else 0)
    result: dict[str, object] = {
        "status": status,
        "exit_code": ec,
        "session_id": session.session_id if hasattr(session, "session_id") else None,
        "provider": app.config.provider,
        "model": app.config.providers[app.config.provider].model,
        "prompt": prompt,
        "workspace": app.config.security.workspace_root,
    }
    if last_error:
        result["error"] = last_error
    print(json.dumps(result, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
