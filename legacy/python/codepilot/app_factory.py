"""应用组件工厂。

从 app.py 提取的组件创建逻辑，降低 App 类的体积。
包含 provider、tool registry、hook registry、repo mapper 的创建函数，
以及系统提示构建和 provider 重建逻辑。
"""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

import structlog
from aiolimiter import AsyncLimiter

from codepilot.agent.loop import DEFAULT_SYSTEM_PROMPT, AgentLoop
from codepilot.config import Config
from codepilot.context.compressor import CompressionStrategy, ContextCompressor
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot.cost.tracker import CostTracker
from codepilot_foundation.exceptions import CodePilotError
from codepilot.git import GitManager
from codepilot.hooks import GitCommitHook, HookRegistry, LintHook
from codepilot.memory.manager import MemoryManager

if TYPE_CHECKING:
    from codepilot.app import App
from codepilot.providers import AnthropicProvider, OpenAICompatProvider
from codepilot.providers.base import BaseProvider
from codepilot.providers._impl.failover_provider import FailoverProvider, ProviderFailoverError
from codepilot.repomap import RepoMapper
from codepilot.tool_wrappers import TrackedToolWrapper, _UICallbackWithCost
from codepilot.tools.registry import ToolRegistry
from codepilot_foundation.undo import UndoTracker

logger = structlog.get_logger(__name__)


def create_provider(config: Config) -> BaseProvider:
    """根据 config.provider 创建对应的 provider 实例。"""
    if config.provider not in config.providers:
        raise CodePilotError(
            f"未知的 provider: {config.provider}，"
            f"可选值: {', '.join(config.providers.keys())}"
        )

    prov_config = config.providers[config.provider]
    if prov_config.type == "anthropic":
        return AnthropicProvider(prov_config)
    return OpenAICompatProvider(prov_config)


def create_failover_provider(config: Config) -> BaseProvider:
    """创建支持 failover 的 provider（主 provider 故障时自动切换）。"""
    providers: list[BaseProvider] = []
    primary = config.provider
    if primary in config.providers:
        prov_config = config.providers[primary]
        if prov_config.type == "anthropic":
            providers.append(AnthropicProvider(prov_config))
        else:
            providers.append(OpenAICompatProvider(prov_config))

    for name, prov_config in config.providers.items():
        if name == primary:
            continue
        if prov_config.type == "anthropic":
            providers.append(AnthropicProvider(prov_config))
        else:
            providers.append(OpenAICompatProvider(prov_config))

    if len(providers) > 1:
        return FailoverProvider(providers)
    if providers:
        return providers[0]
    raise CodePilotError("至少需要配置一个 provider")


def create_compressor(
    config: Config,
    provider: BaseProvider,
    token_counter: TokenCounter,
) -> ContextCompressor:
    """创建上下文压缩器。"""
    ctx_strategy = config.context.compression_strategy
    inner_strategy = "summary" if ctx_strategy == "layered" else ctx_strategy
    return ContextCompressor(
        provider=provider,
        token_counter=token_counter,
        strategy=cast(CompressionStrategy, inner_strategy),
        save_full_history=config.context.save_full_history,
        history_file=config.context.history_file,
    )


def create_context_providers(
    config: Config,
    context_manager: ContextManager,
    repo_mapper: RepoMapper | None = None,
    memory_manager: MemoryManager | None = None,
) -> None:
    """创建并注册 SystemContext 提供者（P0: Context Provider 架构）。"""
    from codepilot.context.providers import ContextProviderRegistry
    from codepilot.context.providers.impl import (
        DateProvider,
        EnvironmentProvider,
        GitStatusProvider,
        InstructionsProvider,
        MemoryProvider,
        RepoMapProvider,
    )

    registry = ContextProviderRegistry()
    workspace = config.security.workspace_root

    providers_config = config.context.providers
    enabled = set(providers_config.enabled_providers)

    # 注册所有内置提供者
    registry.register(DateProvider())
    registry.register(EnvironmentProvider(workspace_root=workspace))
    registry.register(InstructionsProvider(workspace_root=workspace))
    registry.register(MemoryProvider(memory_manager=memory_manager))

    if providers_config.use_repo_map_as_provider:
        registry.register(RepoMapProvider(repo_mapper=repo_mapper, workspace_root=workspace))

    if providers_config.use_git_status:
        registry.register(GitStatusProvider(workspace_root=workspace))

    # 构建启用的 SystemContext
    system_context = registry.build_system_context(enabled_names=enabled if enabled else None)
    context_manager.system_context = system_context


def create_context_manager(
    config: Config,
    token_counter: TokenCounter,
    compressor: ContextCompressor,
) -> ContextManager:
    """创建上下文管理器。"""
    return ContextManager(
        config=config.context,
        token_counter=token_counter,
        compressor=compressor,
        system_prompt=DEFAULT_SYSTEM_PROMPT,
    )


def create_tool_registry(
    config: Config,
    context_manager: ContextManager,
    undo_tracker: UndoTracker,
    git_manager: GitManager,
    audit_logger: Any | None = None,
    question_handler: Any | None = None,
    lsp_manager: Any | None = None,
    browser_session: Any | None = None,
    scheduler_manager: Any | None = None,
) -> ToolRegistry:
    """创建工具注册表，对文件操作工具添加撤销追踪与 Git 自动提交。"""
    registry = ToolRegistry.create_default_registry(
        context_manager=context_manager,
        workspace_root=config.security.workspace_root,
        require_approval_for=config.security.require_approval_for,
        audit_logger=audit_logger,
        question_handler=question_handler,
        lsp_manager=lsp_manager,
        browser_session=browser_session,
        scheduler_manager=scheduler_manager,
    )

    workspace_root = config.security.workspace_root
    auto_commit_enabled = config.git.auto_commit
    for tool_name in ("write_file", "edit_file"):
        original_tool = registry.get(tool_name)
        if original_tool is not None:
            wrapped_tool = TrackedToolWrapper(
                original_tool,
                undo_tracker,
                workspace_root,
                git_manager=git_manager,
                auto_commit_enabled=auto_commit_enabled,
            )
            registry.register(wrapped_tool)

    return registry


def create_hook_registry(
    config: Config,
    git_manager: GitManager,
) -> HookRegistry:
    """创建 HookRegistry，根据 config.hooks 注册内置钩子。"""
    registry = HookRegistry()
    if config.hooks.auto_lint:
        registry.register(LintHook())
    if config.hooks.auto_git_commit and config.git.auto_commit:
        registry.register(GitCommitHook(git_manager))
    return registry


def create_repo_mapper(config: Config) -> RepoMapper | None:
    """创建 RepoMapper（可选功能）。

    tree-sitter 不可用或 repomap.enabled 为 False 时返回 None。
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
    except Exception as e:
        logger.exception("RepoMapper 创建失败", error=str(e))
        return None


def create_subagents(
    provider: BaseProvider,
    tool_registry: ToolRegistry,
) -> Any:
    """创建子代理注册表并注册内置子代理。"""
    from codepilot.subagent import ResearchSubagent, set_default
    from codepilot.subagent.registry import SubagentRegistry

    registry = SubagentRegistry()
    research = ResearchSubagent(provider=provider, tool_registry=tool_registry)
    registry.register(research)
    set_default(registry)
    logger.info("子代理注册表已创建", count=len(registry.names()))
    return registry


def register_delegate_tools(
    subagent_registry: Any,
    tool_registry: ToolRegistry,
) -> None:
    """为每个注册的子代理创建 DelegateTool 并注册到工具注册表。"""
    from codepilot.tools_delegate import DelegateTool

    for agent in subagent_registry.list():
        tool = DelegateTool(agent.name, agent.description)
        tool_registry.register(tool)
        logger.debug("委托工具已注册", tool=tool.name)


def setup_mcp_if_available(app: App) -> None:
    if not app.config.mcp_servers:
        return
    try:
        from codepilot.mcp.plugin import register as register_mcp

        register_mcp(app)
    except ImportError:
        pass


def build_system_prompt(
    project_instructions: str,
    memory_manager: MemoryManager | None,
) -> str:
    """构建含项目指令和记忆的系统提示。"""
    prompt = DEFAULT_SYSTEM_PROMPT
    if project_instructions:
        prompt = f"{prompt}\n\n## Project Instructions\n{project_instructions}"
    if memory_manager is not None:
        memories_text = memory_manager.get_all_memories_text()
        if memories_text:
            prompt = f"{prompt}\n\n## Memories\n{memories_text}"
    return prompt


def recreate_agent_loop(
    config: Config,
    provider: BaseProvider,
    context_manager: ContextManager,
    tool_registry: ToolRegistry,
    sandbox: object,
    approval: object,
    display: object,
    cost_tracker: CostTracker,
    system_prompt: str,
    session_manager: object,
    hook_registry: HookRegistry,
    repo_mapper: RepoMapper | None,
    llm_limiter: AsyncLimiter,
    tool_limiter: AsyncLimiter,
) -> AgentLoop:
    """重新创建 provider 和 agent_loop（/model 和 /provider 命令使用）。"""
    return AgentLoop(
        provider=provider,
        context_manager=context_manager,
        tool_registry=tool_registry,
        sandbox=sandbox,
        approval=approval,
        ui_callback=_UICallbackWithCost(display, cost_tracker, config),
        system_prompt=system_prompt,
        session_manager=session_manager,
        hook_registry=hook_registry,
        max_lint_retries=config.hooks.max_lint_retries,
        repo_mapper=repo_mapper,
        llm_limiter=llm_limiter,
        tool_limiter=tool_limiter,
        max_iterations=config.context.max_iterations,
        max_session_tokens=config.context.max_session_tokens,
    )
