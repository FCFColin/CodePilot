"""应用组合根 - 依赖注入。

组装所有组件：provider / sandbox / approval / compressor /
context_manager / tool_registry / display / agent_loop。
实现 REPL 主循环与 slash 命令处理。

组件创建逻辑委托给 app_factory 模块，降低本模块体积。

注意：本模块不直接 print()，所有输出通过 DisplayManager（ui/ 子包）完成。
"""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING

import structlog
from aiolimiter import AsyncLimiter

if TYPE_CHECKING:
    from codepilot.mcp.client import MCPClientManager

from codepilot_foundation.exceptions import CodePilotError
from codepilot_foundation.undo import UndoTracker

from codepilot._repl import (
    _MAX_USER_INPUT_LENGTH,
    resume_from_history,
    run_repl,
)
from codepilot.agent.goal_loop import GoalLoop
from codepilot.agent.loop import AgentLoop
from codepilot.app_commands import SlashCommandHandler
from codepilot.commands.goal import GoalCommands
from codepilot.app_factory import (
    build_system_prompt,
    create_compressor,
    create_context_manager,
    create_context_providers,
    create_hook_registry,
    create_provider,
    create_repo_mapper,
    create_tool_registry,
    recreate_agent_loop,
    setup_mcp_if_available,
)
from codepilot.config import Config
from codepilot.db import DatabaseManager
from codepilot.context.project_instructions import load_project_instructions
from codepilot.context.token_counter import TokenCounter
from codepilot.cost.tracker import CostTracker
from codepilot.git import GitManager
from codepilot.hooks import HookRegistry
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
from codepilot.ui.display import DisplayManager

# 向后兼容：以下符号历史上定义于本模块，保留再导出以兼容 `from codepilot.app import ...`
__all__ = [
    "App",
    "create_app",
    "MCPToolWrapper",
    "TrackedToolWrapper",
    "UndoTracker",
    "_UICallbackWithCost",
]

# 默认需审批的操作类型（/approve 关闭 YOLO 时恢复）
_DEFAULT_APPROVAL_OPS: list[str] = list(DEFAULT_APPROVAL_OPS)

logger = structlog.get_logger(__name__)


class App:
    """应用容器，组装所有组件并提供 REPL/单次执行入口。"""

    _graceful_shutdown: bool

    def __init__(self, config: Config) -> None:
        self.config = config
        from codepilot.audit import audit_logger as _default_audit_logger
        self._audit_logger = _default_audit_logger
        self._graceful_shutdown = False
        self._db = DatabaseManager()

        self._init_provider(config)
        self._init_security(config)
        self._init_context(config)
        self._init_persistence(config)
        self._init_agent(config)

        from codepilot.commands._context import CommandContext

        ctx = CommandContext(
            agent_loop=self.agent_loop,
            config=self.config,
            display=self.display,
            provider=self.provider,
            sandbox=self.sandbox,
            approval=self.approval,
            context_manager=self.context_manager,
            tool_registry=self.tool_registry,
            session_manager=self.session_manager,
            session_storage=self.session_storage,
            session_exporter=self.session_exporter,
            mcp_manager=self.mcp_manager,
            memory_manager=self.memory_manager,
            undo_tracker=self.undo_tracker,
            git_manager=self.git_manager,
            token_counter=self.token_counter,
            cost_tracker=self._cost_tracker,
            hook_registry=self.hook_registry,
            audit_logger=self._audit_logger,
            recreate_provider_and_loop=self._recreate_provider_and_loop,
        )
        self.commands = SlashCommandHandler(ctx)
        # Goal Mode 支持
        self._goal_loop = GoalLoop(self.agent_loop, self.context_manager)
        goal_cmds = GoalCommands(ctx, self._goal_loop)
        self.commands.set_goal_commands(goal_cmds)

    def _init_provider(self, config: Config) -> None:
        self.provider: BaseProvider = create_provider(config)
        self.token_counter = TokenCounter()

    def _init_security(self, config: Config) -> None:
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

    def _init_context(self, config: Config) -> None:
        self.compressor = create_compressor(config, self.provider, self.token_counter)
        self.context_manager = create_context_manager(
            config, self.token_counter, self.compressor,
        )
        # SystemContext 提供者依赖 context_manager 和 repo_mapper，
        # 在 _init_persistence 中 repo_mapper 创建后注册
        self._last_run_error: str | None = None

    def _init_persistence(self, config: Config) -> None:
        self.undo_tracker = UndoTracker()
        self.git_manager = GitManager(Path(config.security.workspace_root), None)
        # P0-1: 创建 QuestionManager 用于 question 工具
        from codepilot.security.question import QuestionManager
        self.question_manager = QuestionManager()
        # P2-12: 创建 LSPManager（multilspy 可选依赖）
        try:
            from codepilot.lsp import LSPManager
            self.lsp_manager = LSPManager(config.security.workspace_root)
        except Exception:
            self.lsp_manager = None
        # P2-13: 创建 BrowserSession（playwright 可选依赖）
        try:
            from codepilot.browser import BrowserSession
            self.browser_session = BrowserSession()
        except Exception:
            self.browser_session = None
        # P2-15: 创建 SchedulerManager（apscheduler 可选依赖）
        try:
            from codepilot.scheduler import SchedulerManager
            self.scheduler_manager = SchedulerManager()
        except Exception:
            self.scheduler_manager = None
        self.tool_registry = create_tool_registry(
            config, self.context_manager, self.undo_tracker,
            self.git_manager, audit_logger=self._audit_logger,
            question_handler=self.question_manager,
            lsp_manager=self.lsp_manager,
            browser_session=self.browser_session,
            scheduler_manager=self.scheduler_manager,
        )
        self.session_storage = SessionStorage()
        self.session_manager = SessionManager(
            storage=self.session_storage,
            provider=config.provider,
            model=config.providers[config.provider].model,
            workspace_root=Path(config.security.workspace_root),
        )
        self.session_exporter = SessionExporter()
        self.session_manager.start_session()

        self.hook_registry: HookRegistry = create_hook_registry(
            config, self.git_manager,
        )
        self.repo_mapper: RepoMapper | None = create_repo_mapper(config)

    def _init_agent(self, config: Config) -> None:
        self.display = DisplayManager(
            config=config.ui, provider_name=config.provider,
            model_name=config.providers[config.provider].model,
            context_manager=self.context_manager,
        )
        self.mcp_manager: MCPClientManager | None = None
        setup_mcp_if_available(self)
        self.memory_manager = MemoryManager(config.security.workspace_root, self._db)

        # Agent 注册表：从配置加载自定义 agent
        from codepilot.agent.registry import AgentInfo, AgentRegistry

        # P1: 子代理注册（tool_registry 已就绪）
        from codepilot.app_factory import create_subagents, register_delegate_tools

        self._subagent_registry = create_subagents(self.provider, self.tool_registry)
        register_delegate_tools(self._subagent_registry, self.tool_registry)

        # P1-6: 创建 SubAgentOrchestrator 并注入 SpawnSubagentTool
        from codepilot.subagent.orchestrator import SubAgentOrchestrator
        self._subagent_orchestrator = SubAgentOrchestrator(
            self.provider, self.tool_registry
        )
        spawn_tool = self.tool_registry.get("spawn_subagent")
        if spawn_tool is not None:
            spawn_tool._orchestrator = self._subagent_orchestrator

        self.agent_registry = AgentRegistry()
        for name, cfg in config.agents.items():
            self.agent_registry.register(AgentInfo(
                name=name,
                description=cfg.description,
                mode=cfg.mode,
                system_prompt=cfg.prompt,
                permission_rules=cfg.permission,
                model_override=cfg.model,
                max_tool_calls=cfg.max_tool_calls,
            ))
        # 根据 config.agent 选择初始模式
        initial_agent = self.agent_registry.get(config.agent)
        if initial_agent is not None:
            self._mode_config = self.agent_registry.to_mode_config(initial_agent)
        else:
            self._mode_config = None

        # P0: 注册 SystemContext 提供者（所有依赖已就绪）
        create_context_providers(
            config,
            context_manager=self.context_manager,
            repo_mapper=self.repo_mapper,
            memory_manager=self.memory_manager,
        )
        self._project_instructions = load_project_instructions(
            str(config.security.workspace_root),
        )
        self._cost_tracker = CostTracker()
        self._system_prompt = build_system_prompt(
            self._project_instructions, self.memory_manager,
        )
        self._llm_limiter = AsyncLimiter(10, 60)
        self._tool_limiter = AsyncLimiter(60, 60)
        self.agent_loop = AgentLoop(
            provider=self.provider, context_manager=self.context_manager,
            tool_registry=self.tool_registry,
            sandbox=self.sandbox, approval=self.approval,
            ui_callback=self.display, system_prompt=self._system_prompt,
            session_manager=self.session_manager,
            hook_registry=self.hook_registry,
            max_lint_retries=config.hooks.max_lint_retries,
            repo_mapper=self.repo_mapper,
            llm_limiter=self._llm_limiter,
            tool_limiter=self._tool_limiter,
            max_iterations=config.context.max_iterations,
            max_session_tokens=config.context.max_session_tokens,
            mode_config=self._mode_config,
        )

    async def _init_db(self) -> None:
        """异步连接数据库并加载记忆。"""
        await self._db.connect()
        self._audit_logger.set_db(self._db)
        self.memory_manager.load_from_db()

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

    async def run_repl(self) -> None:
        """运行交互式 REPL 主循环。"""
        await run_repl(self)

    async def run_deep_dry_run(self, prompt: str) -> None:
        """Deep dry-run 模式：模拟 Agent 循环而不执行任何操作。"""
        from codepilot.agent.dry_run import run_deep_dry_run as _run_deep

        await _run_deep(self, prompt)

    async def run_goal(self, goal: str) -> None:
        """Goal Mode 入口：从 CLI --goal 参数启动。"""
        self._last_run_error = None
        try:
            self.undo_tracker.mark_turn_start()
            result = await self._goal_loop.run(goal)
            if result:
                await self.display.on_info(result)
        except KeyboardInterrupt:
            self.agent_loop.cancel()
            await self.display.on_error("目标执行已中断")
            self._last_run_error = "interrupted"
        except CodePilotError as e:
            await self.display.on_error(f"错误: {e}")
            self._last_run_error = str(e)

    async def run_single(self, prompt: str) -> None:
        """单次执行模式：处理完 prompt 后退出。"""
        self._last_run_error = None
        try:
            if len(prompt) > _MAX_USER_INPUT_LENGTH:
                await self.display.on_error(
                    f"input too long (max {_MAX_USER_INPUT_LENGTH} chars)"
                )
                self._last_run_error = "input too long"
                return
            self.undo_tracker.mark_turn_start()
            await self.agent_loop.run(prompt)
        except KeyboardInterrupt:
            self.agent_loop.cancel()
            await self.display.on_error("操作已中断")
            self._last_run_error = "interrupted"
        except CodePilotError as e:
            await self.display.on_error(f"错误: {e}")
            self._last_run_error = str(e)
        finally:
            await self.close()

    async def close(self) -> None:
        """释放所有异步资源（HTTP 客户端、数据库连接等）。"""
        await self._db.close()
        if hasattr(self.provider, "close"):
            await self.provider.close()

    async def resume_from_history(self, session_id: str | None = None) -> bool:
        """加载历史会话消息注入 context_manager，实现断点续跑。"""
        return await resume_from_history(self, session_id)

    async def _handle_slash_command(self, command: str) -> bool:
        """处理 slash 命令（委托 commands 模块）。"""
        return await self.commands.handle(command)


async def create_app(config: Config) -> App:
    """工厂函数，根据 config 创建 App。"""
    app = App(config)
    await app._init_db()
    await app._init_git()
    return app
