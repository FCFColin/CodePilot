"""_panels 模块单元测试。

覆盖：format_arguments、mask_api_key、build_tool_call_panel、build_tool_result_panel、
build_error_panel、build_security_block_panel、build_compression_panel、build_user_input_panel。
"""

from __future__ import annotations

from codepilot.ui._panels import (
    build_compression_panel,
    build_error_panel,
    build_security_block_panel,
    build_tool_call_panel,
    build_tool_result_panel,
    build_user_input_panel,
    format_arguments,
    mask_api_key,
)


class TestFormatArguments:
    """工具参数格式化。"""

    def test_empty_dict(self) -> None:
        assert format_arguments({}) == ""

    def test_string_value(self) -> None:
        result = format_arguments({"file_path": "src/main.py"})
        assert 'file_path="src/main.py"' in result

    def test_string_truncation(self) -> None:
        long_str = "a" * 100
        result = format_arguments({"content": long_str})
        assert "..." in result
        assert len(result) <= 100

    def test_int_value(self) -> None:
        result = format_arguments({"max_lines": 50})
        assert "max_lines=50" in result

    def test_float_value(self) -> None:
        result = format_arguments({"temperature": 0.7})
        assert "temperature=0.7" in result

    def test_bool_true(self) -> None:
        result = format_arguments({"verbose": True})
        assert "verbose=True" in result

    def test_none_value(self) -> None:
        result = format_arguments({"optional": None})
        assert "optional=None" in result

    def test_dict_value(self) -> None:
        result = format_arguments({"params": {"a": 1}})
        assert "params=" in result

    def test_multiple_args(self) -> None:
        result = format_arguments({"path": "file.txt", "recursive": True})
        assert "path" in result
        assert "recursive" in result


class TestMaskApiKey:
    """API Key 掩码。"""

    def test_normal_key(self) -> None:
        assert mask_api_key("sk-1234567890abcdef") == "***cdef"

    def test_short_key(self) -> None:
        assert mask_api_key("abc") == "****"
        assert mask_api_key("ab") == "****"
        assert mask_api_key("a") == "****"

    def test_empty_key(self) -> None:
        assert mask_api_key("") == "(未设置)"

    def test_exactly_four_chars(self) -> None:
        assert mask_api_key("abcd") == "****"


class TestBuildToolCallPanel:
    """工具调用面板。"""

    def test_with_arguments(self) -> None:
        panel = build_tool_call_panel("read_file", {"path": "test.txt"})
        assert "read_file" in panel.renderable.plain
        assert "test.txt" in panel.renderable.plain

    def test_without_arguments(self) -> None:
        panel = build_tool_call_panel("list_files", {})
        assert "list_files" in panel.renderable.plain


class TestBuildToolResultPanel:
    """工具结果面板。"""

    def test_success(self) -> None:
        panel = build_tool_result_panel("read_file", "content", True, 50)
        assert "read_file" in panel.renderable.plain
        assert "content" in panel.renderable.plain

    def test_failure(self) -> None:
        panel = build_tool_result_panel("write_file", "permission denied", False, 50)
        assert "write_file" in panel.renderable.plain
        assert "permission denied" in panel.renderable.plain

    def test_truncated(self) -> None:
        long_result = "\n".join(f"line {i}" for i in range(100))
        panel = build_tool_result_panel("test", long_result, True, 5)
        assert "omitted" in panel.renderable.plain


class TestBuildErrorPanel:
    """错误面板。"""

    def test_error_message(self) -> None:
        panel = build_error_panel("something went wrong")
        assert "something went wrong" in panel.renderable.plain


class TestBuildSecurityBlockPanel:
    """安全拒绝面板。"""

    def test_operation_and_reason(self) -> None:
        panel = build_security_block_panel("write", "path is blocked")
        assert "write" in panel.renderable.plain
        assert "path is blocked" in panel.renderable.plain


class TestBuildCompressionPanel:
    """压缩通知面板。"""

    def test_normal_stats(self) -> None:
        panel = build_compression_panel(
            {"before_tokens": 10000, "after_tokens": 5000, "strategy": "hybrid", "messages_compressed": 3}
        )
        text = panel.renderable.plain
        assert "hybrid" in text
        assert "3" in text
        assert "10,000" in text
        assert "5,000" in text
        assert "50.0%" in text

    def test_before_zero(self) -> None:
        panel = build_compression_panel(
            {"before_tokens": 0, "after_tokens": 0, "strategy": "summary", "messages_compressed": 0}
        )
        text = panel.renderable.plain
        assert "summary" in text
        assert "0.0%" in text


class TestBuildUserInputPanel:
    """用户输入面板。"""

    def test_user_input(self) -> None:
        panel = build_user_input_panel("hello, please fix this bug")
        assert "hello, please fix this bug" in panel.renderable.plain