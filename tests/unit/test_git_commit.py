"""CommitMessageGenerator 单元测试。

覆盖：generate 的规则行为、generate_from_llm 的 LLM 调用与回退。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import pytest

from codepilot.git.commit import CommitMessageGenerator
from codepilot.providers.base import TextDelta


class TestGenerate:
    """规则生成提交信息。"""

    def test_add_action(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("add new feature in src/main.py")
        assert result.startswith("[codepilot]")
        assert "add" in result

    def test_modify_action(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("modify existing function in utils.py")
        assert "modify" in result

    def test_delete_action(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("delete deprecated code in old.py")
        assert "delete" in result

    def test_fix_action(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("fix bug in calculator.py")
        assert "fix" in result

    def test_refactor_action(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("refactor module structure in core/")
        assert "refactor" in result

    def test_default_action_update(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("update some files in project")
        assert "update" in result

    def test_includes_filenames(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("modify src/main.py and src/utils.py")
        assert "src/main.py" in result
        assert "src/utils.py" in result

    def test_no_filename_uses_summary(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("general cleanup")
        assert "general cleanup" in result

    def test_truncation(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate(
            "modify " + "verylongfilename_" * 20 + ".py",
            max_length=50,
        )
        assert len(result) <= 50
        assert result.endswith("...")

    def test_exact_length_no_truncation(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("fix bug in a.py", max_length=72)
        assert not result.endswith("...")

    def test_prefix_always_present(self) -> None:
        gen = CommitMessageGenerator()
        result = gen.generate("anything")
        assert result.startswith("[codepilot]")


class TestGenerateFromLLM:
    """LLM 生成提交信息。"""

    @pytest.mark.asyncio
    async def test_successful_generation(self) -> None:
        gen = CommitMessageGenerator()
        mock_provider = AsyncMock()
        async def _iter():
            yield TextDelta(text="fix login bug")
        mock_provider.chat.return_value = _iter()

        result = await gen.generate_from_llm(mock_provider, "fix login bug in auth.py")
        assert result.startswith("[codepilot]")
        mock_provider.chat.assert_called_once()

    @pytest.mark.asyncio
    async def test_auto_add_prefix(self) -> None:
        gen = CommitMessageGenerator()
        mock_provider = AsyncMock()
        async def _iter():
            yield TextDelta(text="update config")
        mock_provider.chat.return_value = _iter()

        result = await gen.generate_from_llm(mock_provider, "update config")
        assert result.startswith("[codepilot]")

    @pytest.mark.asyncio
    async def test_truncate_long_message(self) -> None:
        gen = CommitMessageGenerator()
        mock_provider = AsyncMock()
        long_msg = "a" * 100
        async def _iter():
            yield TextDelta(text=long_msg)
        mock_provider.chat.return_value = _iter()

        result = await gen.generate_from_llm(mock_provider, "test")
        assert len(result) <= 72

    @pytest.mark.asyncio
    async def test_fallback_on_exception(self) -> None:
        gen = CommitMessageGenerator()
        mock_provider = AsyncMock()
        mock_provider.chat.side_effect = RuntimeError("API error")

        result = await gen.generate_from_llm(mock_provider, "fix bug in app.py")
        assert result.startswith("[codepilot]")
        # Should fallback to rule-based generation
        assert "fix" in result