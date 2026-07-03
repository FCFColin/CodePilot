"""app_factory 模块单元测试。

覆盖：create_provider、create_compressor、create_context_manager、
create_tool_registry、create_hook_registry、create_repo_mapper、
build_system_prompt、recreate_agent_loop。
"""

from __future__ import annotations

from unittest.mock import MagicMock, Mock, patch

import pytest

from codepilot_foundation.exceptions import CodePilotError


class TestCreateProvider:
    """Provider 创建。"""

    def test_unknown_provider_raises_error(self) -> None:
        from codepilot.app_factory import create_provider

        config = Mock()
        config.provider = "unknown"
        config.providers = {"openai": Mock(type="openai")}
        with pytest.raises(CodePilotError):
            create_provider(config)

    def test_anthropic_provider(self) -> None:
        from codepilot.app_factory import create_provider

        config = Mock()
        config.provider = "anthropic"
        config.providers = {"anthropic": Mock(type="anthropic")}
        with patch("codepilot.app_factory.AnthropicProvider") as mock_cls:
            result = create_provider(config)
            mock_cls.assert_called_once_with(config.providers["anthropic"])

    def test_openai_compat_provider(self) -> None:
        from codepilot.app_factory import create_provider

        config = Mock()
        config.provider = "openai"
        config.providers = {"openai": Mock(type="openai")}
        with patch("codepilot.app_factory.OpenAICompatProvider") as mock_cls:
            result = create_provider(config)
            mock_cls.assert_called_once_with(config.providers["openai"])


class TestCreateCompressor:
    """压缩器创建。"""

    def test_default_strategy(self) -> None:
        from codepilot.app_factory import create_compressor

        config = Mock()
        config.context.compression_strategy = "hybrid"
        config.context.save_full_history = True
        config.context.history_file = None
        provider = Mock()
        token_counter = Mock()
        with patch("codepilot.app_factory.ContextCompressor") as mock_cls:
            result = create_compressor(config, provider, token_counter)
            mock_cls.assert_called_once()

    def test_layered_strategy_maps_to_summary(self) -> None:
        from codepilot.app_factory import create_compressor

        config = Mock()
        config.context.compression_strategy = "layered"
        config.context.save_full_history = True
        config.context.history_file = None
        provider = Mock()
        token_counter = Mock()
        with patch("codepilot.app_factory.ContextCompressor") as mock_cls:
            result = create_compressor(config, provider, token_counter)
            call_kwargs = mock_cls.call_args[1]
            assert call_kwargs["strategy"] == "summary"


class TestCreateContextManager:
    """上下文管理器创建。"""

    def test_creates_with_default_system_prompt(self) -> None:
        from codepilot.app_factory import create_context_manager

        config = Mock()
        token_counter = Mock()
        compressor = Mock()
        with patch("codepilot.app_factory.ContextManager") as mock_cls:
            result = create_context_manager(config, token_counter, compressor)
            mock_cls.assert_called_once()
            call_kwargs = mock_cls.call_args[1]
            assert call_kwargs["config"] is config.context
            assert call_kwargs["token_counter"] is token_counter
            assert call_kwargs["compressor"] is compressor


class TestCreateToolRegistry:
    """工具注册表创建。"""

    def test_creates_and_wraps_tools(self) -> None:
        from codepilot.app_factory import create_tool_registry

        config = Mock()
        config.security.workspace_root = "/workspace"
        config.security.require_approval_for = ["shell_exec"]
        config.git.auto_commit = True
        context_manager = Mock()
        undo_tracker = Mock()
        git_manager = Mock()
        audit_logger = Mock()

        mock_registry = MagicMock()
        mock_registry.get.return_value = Mock()

        with patch(
            "codepilot.app_factory.ToolRegistry.create_default_registry",
            return_value=mock_registry,
        ) as mock_create:
            with patch("codepilot.app_factory.TrackedToolWrapper") as mock_wrapper:
                result = create_tool_registry(
                    config, context_manager, undo_tracker, git_manager, audit_logger
                )
                mock_create.assert_called_once()
                assert mock_wrapper.call_count == 2


class TestCreateHookRegistry:
    """Hook 注册表创建。"""

    def test_both_hooks_enabled(self) -> None:
        from codepilot.app_factory import create_hook_registry

        config = Mock()
        config.hooks.auto_lint = True
        config.hooks.auto_git_commit = True
        config.git.auto_commit = True
        git_manager = Mock()

        with patch("codepilot.app_factory.HookRegistry") as mock_registry_cls:
            with patch("codepilot.app_factory.LintHook") as mock_lint:
                with patch("codepilot.app_factory.GitCommitHook") as mock_git:
                    mock_registry = mock_registry_cls.return_value
                    result = create_hook_registry(config, git_manager)
                    assert mock_registry.register.call_count == 2

    def test_no_hooks(self) -> None:
        from codepilot.app_factory import create_hook_registry

        config = Mock()
        config.hooks.auto_lint = False
        config.hooks.auto_git_commit = False
        git_manager = Mock()

        with patch("codepilot.app_factory.HookRegistry") as mock_registry_cls:
            mock_registry = mock_registry_cls.return_value
            result = create_hook_registry(config, git_manager)
            mock_registry.register.assert_not_called()


class TestCreateRepoMapper:
    """Repository mapper 创建。"""

    def test_disabled_returns_none(self) -> None:
        from codepilot.app_factory import create_repo_mapper

        config = Mock()
        config.repomap.enabled = False
        assert create_repo_mapper(config) is None

    def test_unavailable_returns_none(self) -> None:
        from codepilot.app_factory import create_repo_mapper

        config = Mock()
        config.repomap.enabled = True
        config.repomap.max_tokens = 4096
        config.security.workspace_root = "/workspace"

        with patch("codepilot.app_factory.RepoMapper") as mock_mapper:
            mock_mapper.return_value.is_available.return_value = False
            assert create_repo_mapper(config) is None

    def test_available_returns_mapper(self) -> None:
        from codepilot.app_factory import create_repo_mapper

        config = Mock()
        config.repomap.enabled = True
        config.repomap.max_tokens = 4096
        config.security.workspace_root = "/workspace"

        with patch("codepilot.app_factory.RepoMapper") as mock_mapper:
            mock_mapper.return_value.is_available.return_value = True
            result = create_repo_mapper(config)
            assert result is not None


class TestBuildSystemPrompt:
    """系统提示构建。"""

    def test_base_prompt_only(self) -> None:
        from codepilot.app_factory import build_system_prompt

        result = build_system_prompt("", None)
        from codepilot.agent.loop import DEFAULT_SYSTEM_PROMPT
        assert result == DEFAULT_SYSTEM_PROMPT

    def test_with_project_instructions(self) -> None:
        from codepilot.app_factory import build_system_prompt

        result = build_system_prompt("custom instructions", None)
        assert "custom instructions" in result
        assert "Project Instructions" in result

    def test_with_memories(self) -> None:
        from codepilot.app_factory import build_system_prompt

        memory_manager = Mock()
        memory_manager.get_all_memories_text.return_value = "stored memory"
        result = build_system_prompt("", memory_manager)
        assert "stored memory" in result
        assert "Memories" in result

    def test_empty_memories_omitted(self) -> None:
        from codepilot.app_factory import build_system_prompt

        memory_manager = Mock()
        memory_manager.get_all_memories_text.return_value = ""
        result = build_system_prompt("", memory_manager)
        assert "Memories" not in result


class TestRecreateAgentLoop:
    """AgentLoop 重建。"""

    def test_creates_agent_loop(self) -> None:
        from codepilot.app_factory import recreate_agent_loop

        config = Mock()
        config.hooks.max_lint_retries = 3
        config.ui = Mock()
        provider = Mock()
        context_manager = Mock()
        tool_registry = Mock()
        sandbox = Mock()
        approval = Mock()
        display = Mock()
        cost_tracker = Mock()
        session_manager = Mock()
        hook_registry = Mock()
        repo_mapper = Mock()
        llm_limiter = Mock()
        tool_limiter = Mock()

        with patch("codepilot.app_factory.AgentLoop") as mock_cls:
            result = recreate_agent_loop(
                config, provider, context_manager, tool_registry,
                sandbox, approval, display, cost_tracker,
                "system prompt", session_manager, hook_registry,
                repo_mapper, llm_limiter, tool_limiter,
            )
            mock_cls.assert_called_once()