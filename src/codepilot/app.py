"""应用组合根 - 依赖注入。

组装所有组件：provider / sandbox / approval / compressor /
context_manager / tool_registry / display / agent_loop。
实现 REPL 主循环与 slash 命令处理。

注意：本模块不直接 print()，所有输出通过 DisplayManager（ui/ 子包）完成。
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import signal
import sys
from pathlib import Path
from typing import Any, cast

import structlog
from prompt_toolkit import PromptSession
from prompt_toolkit.history import FileHistory

from codepilot.agent.loop import DEFAULT_SYSTEM_PROMPT, AgentLoop
from codepilot.app_commands import SlashCommandHandler
from codepilot.config import Config
from codepilot.context.compressor import CompressionStrategy, ContextCompressor
from codepilot.context.manager import ContextManager
from codepilot.context.project_instructions import load_project_instructions
from codepilot.context.token_counter import TokenCounter
from codepilot.cost.tracker import CostTracker
from codepilot.exceptions import CodePilotError
from codepilot.git import GitManager
from codepilot.hooks import GitCommitHook, HookRegistry, LintHook
from codepilot.mcp.client import MCPClientManager
from codepilot.memory.manager import MemoryManager
from codepilot.metrics import ACTIVE_SESSIONS, start_metrics_server
from codepilot.providers.anthropic import AnthropicProvider
from codepilot.providers.base import BaseProvider
from codepilot.providers.openai_compat import OpenAICompatProvider
from codepilot.repomap import RepoMapper
from codepilot.security.approval import ApprovalManager
from codepilot.security.sandbox import Sandbox
from codepilot.session import SessionExporter, SessionManager, SessionStorage
from codepilot.tool_wrappers import (
    MCPToolWrapper,
    TrackedToolWrapper,
    _UICallbackWithCost,
)
from codepilot.tools.registry import (
    DEFAULT_APPROVAL_OPS,
    ToolRegistry,
)
from codepilot.ui.banner import show_banner
from codepilot.ui.display import DisplayManager
from codepilot.undo import UndoTracker

# 向后兼容：以下符号历史上定义于本模块，保留再导出以兼容 `from codepilot.app import ...`
__all__ = [
    "App",
    "MCPToolWrapper",
    "TrackedToolWrapper",
    "UndoTracker",
    "_UICallbackWithCost",
]

# REPL 输入提示符
_PROMPT_TEXT = "You › "

# 输入历史文件路径（用户目录下）
_HISTORY_FILE = os.path.join(os.path.expanduser("~"), ".codepilot_history")

# 默认需审批的操作类型（/approve 关闭 YOLO 时恢复）
_DEFAULT_APPROVAL_OPS: list[str] = list(DEFAULT_APPROVAL_OPS)

logger = structlog.get_logger(__name__)


# ============================================================================
# 应用容器
# ============================================================================


class App:
    """应用容器，组装所有组件并提供 REPL/单次执行入口。"""

    def __init__(self, config: Config) -> None:
        self.config = config

        self._init_providers()
        self._init_security()
        self._init_tools()
        self._init_ui()
        self.commands = SlashCommandHandler(self)
        # _init_git 需要 async，延迟到 create_app 中调用

    def _init_providers(self) -> None:
        """初始化 Provider 和 TokenCounter。"""
        self.provider: BaseProvider = self._create_provider(self.config)
        self.token_counter = TokenCounter()

    def _init_security(self) -> None:
        """初始化安全组件：Sandbox、ApprovalManager 及 YOLO 审计。"""
        config = self.config

        self.sandbox = Sandbox(
            workspace_root=config.security.workspace_root,
            allowed_dirs=config.security.allowed_dirs,
            blocked_paths=config.security.blocked_paths,
            command_blacklist=config.security.command_blacklist,
            command_whitelist_mode=config.security.command_whitelist_mode,
            command_whitelist=config.security.command_whitelist,
        )

        self.approval = ApprovalManager(
            require_approval_for=config.security.require_approval_for,
            auto_approve_read=config.security.auto_approve_read,
        )

        # --no-approve 审计日志：require_approval_for 为空说明 YOLO 模式已通过命令行启用
        if not config.security.require_approval_for:
            from codepilot.audit import audit_logger

            audit_logger.log_yolo_toggle(enabled=True, trigger="--no-approve")
            logger.critical("YOLO 模式已通过 --no-approve 启用，所有操作无需审批")

    def _init_tools(self) -> None:
        """初始化上下文压缩、上下文管理、撤销追踪和工具注册表。"""
        config = self.config

        # layered 策略由 ContextManager 委托 LayeredCompressor 执行；
        # 此处的 ContextCompressor 仅承担非分层策略与分层内部的摘要生成，
        # 因此 layered 时内层退化为 summary。
        ctx_strategy = config.context.compression_strategy
        inner_strategy = "summary" if ctx_strategy == "layered" else ctx_strategy
        self.compressor = ContextCompressor(
            provider=self.provider,
            token_counter=self.token_counter,
            strategy=cast(CompressionStrategy, inner_strategy),
            save_full_history=config.context.save_full_history,
            history_file=config.context.history_file,
        )

        self.context_manager = ContextManager(
            config=config.context,
            token_counter=self.token_counter,
            compressor=self.compressor,
            system_prompt=DEFAULT_SYSTEM_PROMPT,
        )

        self.undo_tracker = UndoTracker()
        self.git_manager = GitManager(Path(config.security.workspace_root), None)
        self.tool_registry = self._create_tool_registry(config)

    async def _init_git(self) -> None:
        """异步初始化 GitManager（检测 git 仓库）。"""
        repo = await GitManager._detect_repo(Path(self.config.security.workspace_root))
        self.git_manager = GitManager(Path(self.config.security.workspace_root), repo)

    def _init_ui(self) -> None:
        """初始化 UI 组件、会话管理、钩子、MCP、记忆、AgentLoop。"""
        config = self.config

        self.display = DisplayManager(
            config=config.ui,
            provider_name=config.provider,
            model_name=config.providers[config.provider].model,
            context_manager=self.context_manager,
        )

        # 会话持久化
        self.session_storage = SessionStorage()
        current_model = config.providers[config.provider].model
        self.session_manager = SessionManager(
            storage=self.session_storage,
            provider=config.provider,
            model=current_model,
            workspace_root=Path(config.security.workspace_root),
        )
        self.session_exporter = SessionExporter()
        self.session_manager.start_session()
        with contextlib.suppress(Exception):
            ACTIVE_SESSIONS.inc()

        # 启动 Prometheus metrics HTTP server
        try:
            start_metrics_server()
            logger.info("Prometheus metrics server started", port=9100)
        except Exception as e:
            logger.warning("Failed to start metrics server", error=str(e))

        self.hook_registry = self._create_hook_registry(config)
        self.repo_mapper = self._create_repo_mapper(config)

        self.mcp_manager: MCPClientManager | None = None
        if config.mcp_servers:
            self.mcp_manager = MCPClientManager(config.mcp_servers)

        self.memory_manager = MemoryManager(config.security.workspace_root)

        self._project_instructions = load_project_instructions(
            str(config.security.workspace_root)
        )

        self._cost_tracker = CostTracker()
        self._system_prompt = self._build_system_prompt()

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
        )

    @staticmethod
    def _create_provider(config: Config) -> BaseProvider:
        """根据 config.provider 创建对应的 provider 实例。

        从 providers 字典中获取当前 provider 的配置并创建实例。
        """
        if config.provider not in config.providers:
            raise CodePilotError(
                f"未知的 provider: {config.provider}，"
                f"可选值: {', '.join(config.providers.keys())}"
            )

        prov_config = config.providers[config.provider]
        if prov_config.type == "anthropic":
            return AnthropicProvider(prov_config)
        # 默认 type == "openai"
        return OpenAICompatProvider(prov_config)

    def _create_tool_registry(self, config: Config) -> ToolRegistry:
        """创建工具注册表，对文件操作工具添加撤销追踪与 Git 自动提交。

        Args:
            config: 配置对象。

        Returns:
            配置好的工具注册表。
        """
        # 创建基础工具注册表
        registry = ToolRegistry.create_default_registry(
            context_manager=self.context_manager,
            workspace_root=config.security.workspace_root,
            require_approval_for=config.security.require_approval_for,
        )

        # 包装需要撤销追踪的工具
        workspace_root = config.security.workspace_root
        auto_commit_enabled = config.git.auto_commit
        for tool_name in ("write_file", "edit_file"):
            original_tool = registry.get(tool_name)
            if original_tool is not None:
                wrapped_tool = TrackedToolWrapper(
                    original_tool,
                    self.undo_tracker,
                    workspace_root,
                    git_manager=self.git_manager,
                    auto_commit_enabled=auto_commit_enabled,
                )
                registry.register(wrapped_tool)

        return registry

    def _create_hook_registry(self, config: Config) -> HookRegistry:
        """创建 HookRegistry，根据 config.hooks 注册内置钩子。

        - auto_lint 为 True：注册 LintHook
        - auto_git_commit 为 True 且 git.auto_commit 为 True：注册 GitCommitHook

        Args:
            config: 配置对象。

        Returns:
            配置好的 HookRegistry 实例。
        """
        registry = HookRegistry()
        if config.hooks.auto_lint:
            registry.register(LintHook())
        if config.hooks.auto_git_commit and config.git.auto_commit:
            registry.register(GitCommitHook(self.git_manager))
        return registry

    def _create_repo_mapper(self, config: Config) -> RepoMapper | None:
        """创建 RepoMapper（可选功能）。

        tree-sitter 不可用或 repomap.enabled 为 False 时返回 None。

        Args:
            config: 配置对象。

        Returns:
            RepoMapper 实例；不可用时返回 None。
        """
        if not config.repomap.enabled:
            return None
        try:
            mapper = RepoMapper(
                workspace_root=Path(config.security.workspace_root),
                max_tokens=config.repomap.max_tokens,
            )
            if not mapper.is_available():
                return None
            return mapper
        except Exception:
            return None

    def _build_system_prompt(self) -> str:
        """构建含项目指令和记忆的系统提示。

        将项目指令文件内容和跨会话记忆追加到默认系统提示尾部。

        Returns:
            完整的系统提示字符串。
        """
        prompt = DEFAULT_SYSTEM_PROMPT
        if self._project_instructions:
            prompt = (
                f"{prompt}\n\n## Project Instructions\n{self._project_instructions}"
            )
        # 附加记忆内容
        if self.memory_manager is not None:
            memories_text = self.memory_manager.get_all_memories_text()
            if memories_text:
                prompt = f"{prompt}\n\n## Memories\n{memories_text}"
        return prompt

    def _recreate_provider_and_loop(self) -> None:
        """重新创建 provider 和 agent_loop（/model 和 /provider 命令使用）。

        更新 self.provider、self.agent_loop 引用，以及 compressor 的 provider。
        context_manager 和 tool_registry 保持不变。
        """
        new_provider = self._create_provider(self.config)
        self.provider = new_provider
        # 同步 UI 的 provider/model，使费用估算按当前模型计价
        self.display.provider_name = self.config.provider
        self.display.model_name = self.config.providers[self.config.provider].model
        # 更新 compressor 的 provider 引用（用于 summary 策略）
        if self.context_manager.compressor is not None:
            self.context_manager.compressor.provider = new_provider
        # 重新创建 agent_loop
        self.agent_loop = AgentLoop(
            provider=new_provider,
            context_manager=self.context_manager,
            tool_registry=self.tool_registry,
            sandbox=self.sandbox,
            approval=self.approval,
            ui_callback=_UICallbackWithCost(
                self.display, self._cost_tracker, self.config
            ),
            system_prompt=self._system_prompt,
            session_manager=self.session_manager,
            hook_registry=self.hook_registry,
            max_lint_retries=self.config.hooks.max_lint_retries,
            repo_mapper=self.repo_mapper,
        )

    # ------------------------------------------------------------------
    # REPL 与单次执行
    # ------------------------------------------------------------------

    def _setup_repl_signals(self) -> None:
        """T10：设置 REPL 优雅退出信号处理器。"""
        self._graceful_shutdown = False

        def _handle_signal(_signum: int, _frame: Any) -> None:
            """优雅退出信号处理。"""
            logger.info("收到退出信号，正在保存会话...")
            self._graceful_shutdown = True

        signal.signal(signal.SIGINT, _handle_signal)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, _handle_signal)

    async def _run_agent_turn(self, user_input: str) -> None:
        """T10：执行一轮 Agent 循环。"""
        try:
            self.undo_tracker.mark_turn_start()
            from codepilot.logging_config import (
                bind_request_id,
                clear_request_id,
            )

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
        """T10：REPL 退出清理——保存会话、断开 MCP、关闭遥测。"""
        with contextlib.suppress(Exception):
            ACTIVE_SESSIONS.dec()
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
        from codepilot.telemetry import shutdown_telemetry

        shutdown_telemetry()
        logger.info("CodePilot 已关闭")

    async def run_repl(self) -> None:
        """运行交互式 REPL 主循环。

        TTY 模式使用 prompt_toolkit 的 PromptSession 异步读取输入，支持历史记录；
        非 TTY 模式（管道/重定向）回退到 sys.stdin.readline，避免 prompt_toolkit
        在非交互式 stdin 上挂起。
        捕获 KeyboardInterrupt（Ctrl+C）中断当前 agent_loop，回到提示符；
        EOFError（Ctrl+D）退出。
        """
        # 显示启动 banner
        show_banner(self.config, self.display.console)

        # 连接 MCP 服务器（如果配置了）
        if self.mcp_manager is not None:
            try:
                await self.mcp_manager.connect_all()
                # 将 MCP 工具合并到工具注册表
                mcp_tools = self.mcp_manager.get_all_tools()
                for mcp_tool in mcp_tools:
                    wrapper = MCPToolWrapper(mcp_tool, self.mcp_manager)
                    self.tool_registry.register(wrapper)
                if mcp_tools:
                    self.display.console.print(
                        f"[green]已连接 MCP 服务器，"
                        f"加载 {len(mcp_tools)} 个工具[/green]"
                    )
            except Exception as e:
                self.display.console.print(f"[yellow]MCP 连接失败: {e}[/yellow]")

        # 检测 stdin 是否为 TTY
        is_tty = sys.stdin.isatty()

        # TTY 模式下初始化带历史记录的 PromptSession
        session: PromptSession[str] | None = None
        if is_tty:
            try:
                session = PromptSession(history=FileHistory(_HISTORY_FILE))
            except OSError:
                # 历史文件目录不可写时回退到无历史模式
                session = PromptSession()

        # 企业理由：12-Factor 第九条要求进程可优雅关闭
        self._setup_repl_signals()

        try:
            while True:
                # 优雅退出检查：信号触发后跳出循环进入 finally 清理
                if self._graceful_shutdown:
                    break
                # 读取用户输入
                if session is not None:
                    # TTY 模式：使用 prompt_toolkit
                    try:
                        user_input = await session.prompt_async(_PROMPT_TEXT)
                    except KeyboardInterrupt:
                        # Ctrl+C：中断当前操作，回到提示符
                        self.display.console.print("[dim]^C[/dim]")
                        continue
                    except EOFError:
                        # Ctrl+D：退出
                        self.display.console.print("[dim]再见！[/dim]")
                        break
                else:
                    # 非 TTY 模式：使用 readline（在线程中执行避免阻塞事件循环）
                    try:
                        line = await asyncio.to_thread(sys.stdin.readline)
                    except (KeyboardInterrupt, OSError):
                        self.display.console.print("[dim]再见！[/dim]")
                        break
                    # readline 返回空串表示 EOF
                    if not line:
                        self.display.console.print("[dim]再见！[/dim]")
                        break
                    # 去除行尾换行符
                    user_input = line.rstrip("\r\n")

                # 空输入跳过
                if not user_input.strip():
                    continue

                # slash 命令处理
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

                # Agent 循环
                await self._run_agent_turn(user_input)
        finally:
            await self._cleanup_repl()

    async def run_single(self, prompt: str) -> None:
        """单次执行模式：处理完 prompt 后退出。

        Args:
            prompt: 用户提示词。
        """
        try:
            self.undo_tracker.mark_turn_start()
            await self.agent_loop.run(prompt)
        except KeyboardInterrupt:
            self.agent_loop.cancel()
            await self.display.on_error("操作已中断")
        except CodePilotError as e:
            await self.display.on_error(f"错误: {e}")

    # ------------------------------------------------------------------
    # Slash 命令（委托 SlashCommandHandler）
    # ------------------------------------------------------------------

    async def _handle_slash_command(self, command: str) -> bool:
        """处理 slash 命令（委托 commands 模块）。"""
        return await self.commands.handle(command)

    async def resume_from_history(self, session_id: str | None = None) -> bool:
        """加载历史会话消息注入 context_manager，实现断点续跑。

        Args:
            session_id: 指定会话 ID。为 None 时加载最近一个会话。

        Returns:
            True 表示成功加载历史，False 表示无可用历史。
        """
        if session_id is None:
            latest = self.session_storage.get_latest()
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

        # 注入历史消息到 context_manager
        for msg in messages:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            await self.context_manager.add_message(role, content)

        self.display.console.print(
            f"[green]已恢复会话 {session_id}（{len(messages)} 条消息）[/green]"
        )
        return True


# ============================================================================
# 工厂函数
# ============================================================================


async def create_app(config: Config) -> App:
    """工厂函数，根据 config 创建 App。

    Args:
        config: 已加载并验证的 Config 对象。

    Returns:
        初始化好的 App 实例。
    """
    app = App(config)
    await app._init_git()
    return app


__all__ = ["App", "create_app", "UndoTracker", "TrackedToolWrapper", "MCPToolWrapper"]
