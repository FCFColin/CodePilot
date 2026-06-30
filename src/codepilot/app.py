"""应用组合根 - 依赖注入。

组装所有组件：provider / sandbox / approval / compressor /
context_manager / tool_registry / display / agent_loop。
实现 REPL 主循环与 slash 命令处理。

组件创建逻辑委托给 app_factory 模块，降低本模块体积。

注意：本模块不直接 print()，所有输出通过 DisplayManager（ui/ 子包）完成。
"""

from __future__ import annotations

import asyncio
import os
import signal
import sys
from pathlib import Path
from typing import Any

import structlog
from aiolimiter import AsyncLimiter
from prompt_toolkit import PromptSession
from prompt_toolkit.history import FileHistory

from codepilot.agent.loop import AgentLoop
from codepilot.app_commands import SlashCommandHandler
from codepilot.app_factory import (
    build_system_prompt,
    create_compressor,
    create_context_manager,
    create_hook_registry,
    create_provider,
    create_repo_mapper,
    create_tool_registry,
    recreate_agent_loop,
)
from codepilot.config import Config
from codepilot.context.project_instructions import load_project_instructions
from codepilot.context.token_counter import TokenCounter
from codepilot.cost.tracker import CostTracker
from codepilot.exceptions import CodePilotError
from codepilot.git import GitManager
from codepilot.hooks import HookRegistry
from codepilot.mcp.client import MCPClientManager
from codepilot.mcp.sandbox_proxy import MCPSandboxProxy
from codepilot.memory.manager import MemoryManager
from codepilot.providers.base import BaseProvider
from codepilot.repomap import RepoMapper
from codepilot.security.approval import ApprovalManager
from codepilot.security.sandbox import Sandbox
from codepilot.session import SessionExporter, SessionManager, SessionStorage
from codepilot.tool_wrappers import (
    MCPToolWrapper,
    TrackedToolWrapper,
    _UICallbackWithCost,
)
from codepilot.tools.registry import DEFAULT_APPROVAL_OPS
from codepilot.ui.banner import show_banner
from codepilot.ui.display import DisplayManager
from codepilot.undo import UndoTracker

# 向后兼容：以下符号历史上定义于本模块，保留再导出以兼容 `from codepilot.app import ...`
__all__ = [
    "App",
    "create_app",
    "MCPToolWrapper",
    "TrackedToolWrapper",
    "UndoTracker",
    "_UICallbackWithCost",
]

# REPL 输入提示符
_PROMPT_TEXT = "You › "

# 输入历史文件路径（惰性初始化，避免模块导入时受 monkeypatch 影响）
_HISTORY_FILE: str | None = None


def _get_history_file() -> str:
    global _HISTORY_FILE
    if _HISTORY_FILE is None:
        _HISTORY_FILE = os.path.join(os.path.expanduser("~"), ".codepilot_history")
    return _HISTORY_FILE

# 默认需审批的操作类型（/approve 关闭 YOLO 时恢复）
_DEFAULT_APPROVAL_OPS: list[str] = list(DEFAULT_APPROVAL_OPS)

logger = structlog.get_logger(__name__)


class App:
    """应用容器，组装所有组件并提供 REPL/单次执行入口。"""

    def __init__(self, config: Config) -> None:
        self.config = config

        # 审计日志（默认使用模块级单例，支持 DI 覆盖）
        from codepilot.audit import audit_logger as _default_audit_logger

        self._audit_logger = _default_audit_logger

        # Provider 和 TokenCounter
        self.provider: BaseProvider = create_provider(config)
        self.token_counter = TokenCounter()

        # 安全组件
        self.sandbox = Sandbox(
            workspace_root=config.security.workspace_root,
            allowed_dirs=config.security.allowed_dirs,
            blocked_paths=config.security.blocked_paths,
            command_blacklist=config.security.command_blacklist,
            command_whitelist_mode=config.security.command_whitelist_mode,
            command_whitelist=config.security.command_whitelist,
            audit_logger=self._audit_logger,
        )
        self.approval = ApprovalManager(
            require_approval_for=config.security.require_approval_for,
            auto_approve_read=config.security.auto_approve_read,
            audit_logger=self._audit_logger,
        )
        if not config.security.require_approval_for:
            self._audit_logger.log_yolo_toggle(enabled=True, trigger="--no-approve")
            logger.critical("YOLO 模式已通过 --no-approve 启用，所有操作无需审批")

        # 上下文压缩与管理
        self.compressor = create_compressor(config, self.provider, self.token_counter)
        self.context_manager = create_context_manager(
            config, self.token_counter, self.compressor
        )

        # 撤销追踪与工具注册表
        self.undo_tracker = UndoTracker()
        self.git_manager = GitManager(Path(config.security.workspace_root), None)
        self.tool_registry = create_tool_registry(
            config, self.context_manager, self.undo_tracker, self.git_manager,
            audit_logger=self._audit_logger,
        )

        # UI
        self.display = DisplayManager(
            config=config.ui,
            provider_name=config.provider,
            model_name=config.providers[config.provider].model,
            context_manager=self.context_manager,
        )

        # 会话持久化
        self.session_storage = SessionStorage()
        self.session_manager = SessionManager(
            storage=self.session_storage,
            provider=config.provider,
            model=config.providers[config.provider].model,
            workspace_root=Path(config.security.workspace_root),
        )
        self.session_exporter = SessionExporter()
        self.session_manager.start_session()

        # Hook 注册表与 RepoMapper
        self.hook_registry: HookRegistry = create_hook_registry(
            config, self.git_manager
        )
        self.repo_mapper: RepoMapper | None = create_repo_mapper(config)

        # MCP
        self.mcp_manager: MCPClientManager | None = None
        if config.mcp_servers:
            self.mcp_manager = MCPClientManager(
                config.mcp_servers,
                audit_logger=self._audit_logger,
            )

        # 记忆与项目指令
        self.memory_manager = MemoryManager(config.security.workspace_root)
        self._project_instructions = load_project_instructions(
            str(config.security.workspace_root)
        )

        # 成本追踪与速率限制
        self._cost_tracker = CostTracker()
        self._system_prompt = build_system_prompt(
            self._project_instructions, self.memory_manager
        )
        self._llm_limiter = AsyncLimiter(10, 60)
        self._tool_limiter = AsyncLimiter(60, 60)

        # AgentLoop
        self.agent_loop = AgentLoop(
            provider=self.provider,
            context_manager=self.context_manager,
            tool_registry=self.tool_registry,
            sandbox=self.sandbox,
            approval=self.approval,
            ui_callback=self.display,
            system_prompt=self._system_prompt,
            session_manager=self.session_manager,
            hook_registry=self.hook_registry,
            max_lint_retries=config.hooks.max_lint_retries,
            repo_mapper=self.repo_mapper,
            llm_limiter=self._llm_limiter,
            tool_limiter=self._tool_limiter,
        )

        self.commands = SlashCommandHandler(self)

    async def _init_git(self) -> None:
        """异步初始化 GitManager（检测 git 仓库）。"""
        repo = await GitManager._detect_repo(Path(self.config.security.workspace_root))
        self.git_manager = GitManager(Path(self.config.security.workspace_root), repo)

    def _recreate_provider_and_loop(self) -> None:
        """重新创建 provider 和 agent_loop（/model 和 /provider 命令使用）。"""
        new_provider = create_provider(self.config)
        self.provider = new_provider
        self.display.provider_name = self.config.provider
        self.display.model_name = self.config.providers[self.config.provider].model
        if self.context_manager.compressor is not None:
            self.context_manager.compressor.provider = new_provider
        self.agent_loop = recreate_agent_loop(
            config=self.config,
            provider=new_provider,
            context_manager=self.context_manager,
            tool_registry=self.tool_registry,
            sandbox=self.sandbox,
            approval=self.approval,
            display=self.display,
            cost_tracker=self._cost_tracker,
            system_prompt=self._system_prompt,
            session_manager=self.session_manager,
            hook_registry=self.hook_registry,
            repo_mapper=self.repo_mapper,
            llm_limiter=self._llm_limiter,
            tool_limiter=self._tool_limiter,
        )

    # ------------------------------------------------------------------
    # REPL 与单次执行
    # ------------------------------------------------------------------

    def _setup_repl_signals(self) -> None:
        """设置 REPL 优雅退出信号处理器。"""
        self._graceful_shutdown = False

        def _handle_signal(_signum: int, _frame: Any) -> None:
            logger.info("收到退出信号，正在保存会话...")
            self._graceful_shutdown = True

        signal.signal(signal.SIGINT, _handle_signal)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, _handle_signal)

    async def _run_agent_turn(self, user_input: str) -> None:
        """执行一轮 Agent 循环。"""
        try:
            self.undo_tracker.mark_turn_start()
            from codepilot.logging_config import bind_request_id, clear_request_id

            rid = bind_request_id()
            logger.info(
                "LLM 调用",
                provider=self.config.provider,
                model=self.config.providers[self.config.provider].model,
                input_length=len(user_input),
                request_id=rid,
            )
            await self.agent_loop.run(user_input)
        except KeyboardInterrupt:
            self.agent_loop.cancel()
            await self.display.on_error("操作已中断")
        except CodePilotError as e:
            await self.display.on_error(f"错误: {e}")
        finally:
            clear_request_id()

    async def _cleanup_repl(self) -> None:
        """REPL 退出清理——保存会话、断开 MCP、关闭缓存。"""
        try:
            await self.session_manager.save()
            logger.info("会话已保存")
        except Exception as e:
            logger.warning("会话保存失败", error=str(e))
        if self.mcp_manager is not None:
            try:
                await self.mcp_manager.disconnect_all()
            except Exception as e:
                logger.warning("MCP 断开失败", error=str(e))
        if self.repo_mapper is not None:
            try:
                self.repo_mapper.close()
            except Exception as e:
                logger.warning("RepoMapper 关闭失败", error=str(e))
        logger.info("CodePilot 已关闭")

    async def run_repl(self) -> None:
        """运行交互式 REPL 主循环。"""
        show_banner(self.config, self.display.console)

        if self.mcp_manager is not None:
            try:
                await self.mcp_manager.connect_all()
                mcp_tools = self.mcp_manager.get_all_tools()
                for mcp_tool in mcp_tools:
                    wrapper = MCPToolWrapper(
                        mcp_tool,
                        self.mcp_manager,
                        sandbox_proxy=MCPSandboxProxy(self.sandbox),
                    )
                    self.tool_registry.register(wrapper)
                if mcp_tools:
                    self.display.console.print(
                        f"[green]已连接 MCP 服务器，"
                        f"加载 {len(mcp_tools)} 个工具[/green]"
                    )
            except Exception as e:
                self.display.console.print(f"[yellow]MCP 连接失败: {e}[/yellow]")

        is_tty = sys.stdin.isatty()
        session: PromptSession[str] | None = None
        if is_tty:
            try:
                session = PromptSession(history=FileHistory(_get_history_file()))
            except OSError:
                session = PromptSession()

        self._setup_repl_signals()

        try:
            while True:
                if self._graceful_shutdown:
                    break
                if session is not None:
                    try:
                        user_input = await session.prompt_async(_PROMPT_TEXT)
                    except KeyboardInterrupt:
                        self.display.console.print("[dim]^C[/dim]")
                        continue
                    except EOFError:
                        self.display.console.print("[dim]再见！[/dim]")
                        break
                else:
                    try:
                        line = await asyncio.to_thread(sys.stdin.readline)
                    except (KeyboardInterrupt, OSError):
                        self.display.console.print("[dim]再见！[/dim]")
                        break
                    if not line:
                        self.display.console.print("[dim]再见！[/dim]")
                        break
                    user_input = line.rstrip("\r\n")

                if not user_input.strip():
                    continue

                if user_input.startswith("/"):
                    try:
                        should_exit = await self._handle_slash_command(user_input)
                    except CodePilotError as e:
                        self.display.console.print(
                            f"[bold red]命令错误: {e}[/bold red]"
                        )
                        continue
                    if should_exit:
                        break
                    continue

                await self._run_agent_turn(user_input)
        finally:
            await self._cleanup_repl()

    async def run_single(self, prompt: str) -> None:
        """单次执行模式：处理完 prompt 后退出。"""
        try:
            self.undo_tracker.mark_turn_start()
            await self.agent_loop.run(prompt)
        except KeyboardInterrupt:
            self.agent_loop.cancel()
            await self.display.on_error("操作已中断")
        except CodePilotError as e:
            await self.display.on_error(f"错误: {e}")

    async def _handle_slash_command(self, command: str) -> bool:
        """处理 slash 命令（委托 commands 模块）。"""
        return await self.commands.handle(command)

    async def resume_from_history(self, session_id: str | None = None) -> bool:
        """加载历史会话消息注入 context_manager，实现断点续跑。"""
        if session_id is None:
            latest = await self.session_storage.get_latest()
            if latest is None:
                self.display.console.print("[yellow]没有可恢复的历史会话[/yellow]")
                return False
            session_id = latest["session_id"]
        else:
            try:
                latest = await self.session_storage.load(session_id)
            except Exception as e:
                self.display.console.print(f"[bold red]加载会话失败: {e}[/bold red]")
                return False

        messages = latest.get("messages", [])
        if not messages:
            self.display.console.print(f"[yellow]会话 {session_id} 无历史消息[/yellow]")
            return False

        for msg in messages:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            await self.context_manager.add_message(role, content)

        self.display.console.print(
            f"[green]已恢复会话 {session_id}（{len(messages)} 条消息）[/green]"
        )
        return True


async def create_app(config: Config) -> App:
    """工厂函数，根据 config 创建 App。"""
    app = App(config)
    await app._init_git()
    return app
