"""REPL 主循环逻辑。

从 app.py 中独立出来的 REPL 交互循环、信号处理、会话恢复等功能。
"""

from __future__ import annotations

import asyncio
import os
import signal
import sys
from typing import TYPE_CHECKING, Any

import structlog
from prompt_toolkit import PromptSession
from prompt_toolkit.history import FileHistory

from codepilot_foundation.exceptions import CodePilotError
from codepilot.mcp.sandbox_proxy import MCPSandboxProxy
from codepilot.tool_wrappers import MCPToolWrapper
from codepilot.ui.banner import show_banner

if TYPE_CHECKING:
    from codepilot.app import App

logger = structlog.get_logger(__name__)

# REPL 输入提示符
_PROMPT_TEXT = "You › "

# 用户输入最大长度
_MAX_USER_INPUT_LENGTH = 50000

# 输入历史文件路径（惰性初始化，避免模块导入时受 monkeypatch 影响）
_HISTORY_FILE: str | None = None


def _get_history_file() -> str:
    global _HISTORY_FILE
    if _HISTORY_FILE is None:
        _HISTORY_FILE = os.path.join(os.path.expanduser("~"), ".codepilot_history")
    return _HISTORY_FILE


def _setup_repl_signals(app: App) -> None:
    """设置 REPL 优雅退出信号处理器。"""
    app._graceful_shutdown = False

    def _handle_signal(_signum: int, _frame: Any) -> None:
        logger.info("收到退出信号，正在保存会话...")
        app._graceful_shutdown = True

    signal.signal(signal.SIGINT, _handle_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_signal)


async def _run_agent_turn(app: App, user_input: str) -> None:
    """执行一轮 Agent 循环。"""
    if len(user_input) > _MAX_USER_INPUT_LENGTH:
        await app.display.on_error(
            f"input too long (max {_MAX_USER_INPUT_LENGTH} chars)"
        )
        return
    try:
        app.undo_tracker.mark_turn_start()
        from codepilot.logging_config import bind_request_id, clear_request_id

        rid = bind_request_id()
        logger.info(
            "LLM 调用",
            provider=app.config.provider,
            model=app.config.providers[app.config.provider].model,
            input_length=len(user_input),
            request_id=rid,
        )
        await app.agent_loop.run(user_input)
    except KeyboardInterrupt:
        app.agent_loop.cancel()
        await app.display.on_error("操作已中断")
    except CodePilotError as e:
        await app.display.on_error(f"错误: {e}")
    finally:
        clear_request_id()


async def _cleanup_repl(app: App) -> None:
    """REPL 退出清理——保存会话、断开 MCP、关闭缓存。"""
    try:
        await app.session_manager.save()
        logger.info("会话已保存")
    except Exception as e:
        logger.warning("会话保存失败", error=str(e))
    if app.mcp_manager is not None:
        try:
            await app.mcp_manager.disconnect_all()
        except Exception as e:
            logger.warning("MCP 断开失败", error=str(e))
    if app.repo_mapper is not None:
        try:
            app.repo_mapper.close()
        except Exception as e:
            logger.warning("RepoMapper 关闭失败", error=str(e))
    logger.info("CodePilot 已关闭")


async def run_repl(app: App) -> None:  # noqa: PLR0915
    """运行交互式 REPL 主循环。"""
    show_banner(app.config, app.display.console)

    if app.mcp_manager is not None:
        try:
            await app.mcp_manager.connect_all()
            mcp_tools = app.mcp_manager.get_all_tools()
            for mcp_tool in mcp_tools:
                wrapper = MCPToolWrapper(
                    mcp_tool,
                    app.mcp_manager,
                    sandbox_proxy=MCPSandboxProxy(app.sandbox),
                )
                app.tool_registry.register(wrapper)
            if mcp_tools:
                app.display.console.print(
                    f"[green]已连接 MCP 服务器，加载 {len(mcp_tools)} 个工具[/green]"
                )
        except Exception as e:
            app.display.console.print(f"[yellow]MCP 连接失败: {e}[/yellow]")

    is_tty = sys.stdin.isatty()
    session: PromptSession[str] | None = None
    if is_tty:
        try:
            session = PromptSession(history=FileHistory(_get_history_file()))
        except OSError:
            session = PromptSession()

    _setup_repl_signals(app)

    try:
        while True:
            if app._graceful_shutdown:
                break
            if session is not None:
                try:
                    user_input = await session.prompt_async(_PROMPT_TEXT)
                except KeyboardInterrupt:
                    app.display.console.print("[dim]^C[/dim]")
                    continue
                except EOFError:
                    app.display.console.print("[dim]再见！[/dim]")
                    break
            else:
                try:
                    line = await asyncio.to_thread(sys.stdin.readline)
                except (KeyboardInterrupt, OSError):
                    app.display.console.print("[dim]再见！[/dim]")
                    break
                if not line:
                    app.display.console.print("[dim]再见！[/dim]")
                    break
                user_input = line.rstrip("\r\n")

            if not user_input.strip():
                continue

            if len(user_input) > _MAX_USER_INPUT_LENGTH:
                app.display.console.print(
                    f"[bold red]input too long"
                    f" (max {_MAX_USER_INPUT_LENGTH} chars)[/bold red]"
                )
                continue

            if user_input.startswith("/"):
                try:
                    should_exit = await _handle_slash_command(app, user_input)
                except CodePilotError as e:
                    app.display.console.print(f"[bold red]命令错误: {e}[/bold red]")
                    continue
                if should_exit:
                    break
                continue

            await _run_agent_turn(app, user_input)
    finally:
        await _cleanup_repl(app)


async def _handle_slash_command(app: App, command: str) -> bool:
    """处理 slash 命令（委托 commands 模块）。"""
    return await app.commands.handle(command)


async def resume_from_history(app: App, session_id: str | None = None) -> bool:
    """加载历史会话消息注入 context_manager，实现断点续跑。"""
    if session_id is None:
        latest = await app.session_storage.get_latest()
        if latest is None:
            app.display.console.print("[yellow]没有可恢复的历史会话[/yellow]")
            return False
        session_id = latest["session_id"]
    else:
        try:
            latest = await app.session_storage.load(session_id)
        except Exception as e:
            app.display.console.print(f"[bold red]加载会话失败: {e}[/bold red]")
            return False

    messages = latest.get("messages", [])
    if not messages:
        app.display.console.print(f"[yellow]会话 {session_id} 无历史消息[/yellow]")
        return False

    for msg in messages:
        role = msg.get("role", "user")
        content = msg.get("content", "")
        await app.context_manager.add_message(role, content)

    app.display.console.print(
        f"[green]已恢复会话 {session_id}（{len(messages)} 条消息）[/green]"
    )
    return True
