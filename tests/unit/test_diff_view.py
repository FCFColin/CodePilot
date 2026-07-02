"""diff_view 模块单元测试。

覆盖：_colorize_diff_line、_build_diff_text、render_diff、render_new_file。
纯函数测试，通过 rich.text.Text 属性验证着色结果。
"""

from __future__ import annotations

from rich.text import Text

from codepilot.ui.diff_view import (
    _build_diff_text,
    _colorize_diff_line,
    render_diff,
    render_new_file,
)


class TestColorizeDiffLine:
    """单行 diff 着色。"""

    def test_added_line_green(self) -> None:
        t = _colorize_diff_line("+new line")
        assert t.style == "green"

    def test_removed_line_red(self) -> None:
        t = _colorize_diff_line("-old line")
        assert t.style == "red"

    def test_hunk_header_cyan(self) -> None:
        t = _colorize_diff_line("@@ -1,3 +1,4 @@")
        assert t.style == "cyan"

    def test_file_header_yellow(self) -> None:
        t = _colorize_diff_line("+++ b/new.py")
        assert t.style == "yellow"
        t = _colorize_diff_line("--- a/old.py")
        assert t.style == "yellow"

    def test_context_line_default(self) -> None:
        t = _colorize_diff_line(" normal context")
        assert t.style is None or t.style == ""


class TestBuildDiffText:
    """构建着色 diff 文本。"""

    def test_normal_diff(self) -> None:
        lines = ["@@ -1 +1 @@", "-old", "+new"]
        result = _build_diff_text(lines, max_lines=10)
        assert isinstance(result, Text)
        assert "old" in result.plain
        assert "new" in result.plain

    def test_empty_diff(self) -> None:
        result = _build_diff_text([], max_lines=10)
        assert isinstance(result, Text)
        assert result.plain == ""

    def test_truncated_diff(self) -> None:
        lines = [f"line {i}" for i in range(20)]
        result = _build_diff_text(lines, max_lines=5)
        assert "more lines omitted" in result.plain
        assert "line 0" in result.plain
        assert "line 10" not in result.plain

    def test_exact_max_lines(self) -> None:
        lines = [f"line {i}" for i in range(5)]
        result = _build_diff_text(lines, max_lines=5)
        assert "more lines omitted" not in result.plain


class TestRenderDiff:
    """render_diff 集成测试。"""

    def test_identical_texts(self) -> None:
        panel = render_diff("hello", "hello")
        assert "无差异" in panel.renderable.plain

    def test_different_texts(self) -> None:
        panel = render_diff("hello\nworld", "hello\npython")
        assert "Diff" in panel.title
        assert "python" in panel.renderable.plain

    def test_truncated_diff(self) -> None:
        old_text = "\n".join(f"line {i}" for i in range(100))
        new_text = "\n".join(f"line {i}" for i in range(100))
        new_text = new_text + "\n" + "\n".join(f"extra {i}" for i in range(100))
        panel = render_diff(old_text, new_text, max_lines=10)
        assert "omitted" in panel.renderable.plain

    def test_empty_new_text(self) -> None:
        panel = render_diff("hello", "")
        assert "Diff" in panel.title

    def test_empty_old_text(self) -> None:
        panel = render_diff("", "hello")
        assert "Diff" in panel.title


class TestRenderNewFile:
    """render_new_file 测试。"""

    def test_normal_content(self) -> None:
        panel = render_new_file("line1\nline2\nline3")
        assert "New File" in panel.title
        assert "line1" in panel.renderable.plain
        assert "line2" in panel.renderable.plain

    def test_empty_content(self) -> None:
        panel = render_new_file("")
        assert "New File" in panel.title

    def test_truncated_content(self) -> None:
        content = "\n".join(f"line {i}" for i in range(100))
        panel = render_new_file(content, max_lines=5)
        assert "omitted" in panel.renderable.plain

    def test_exact_max_lines(self) -> None:
        content = "\n".join(f"line {i}" for i in range(5))
        panel = render_new_file(content, max_lines=5)
        assert "omitted" not in panel.renderable.plain

    def test_all_lines_have_plus_prefix(self) -> None:
        panel = render_new_file("a\nb\nc")
        rendered = panel.renderable.plain
        assert "+" in rendered