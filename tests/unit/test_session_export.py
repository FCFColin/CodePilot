"""SessionExporter 单元测试。

覆盖：Markdown 导出、JSON 导出、空会话、大体积会话、thinking 折叠。
"""

from __future__ import annotations

import json
from typing import Any

from codepilot.session.export import SessionExporter
from codepilot.session._record import SessionRecord


def _make_record(**overrides: Any) -> SessionRecord:
    """创建测试用 SessionRecord。"""
    record: SessionRecord = {
        "session_id": "test-session-001",
        "start_time": "2024-01-01T10:00:00",
        "end_time": "2024-01-01T10:05:00",
        "provider": "deepseek",
        "model": "deepseek-coder",
        "workspace_root": "/home/user/project",
        "token_usage": {"input_tokens": 100, "output_tokens": 50, "total": 150},
        "messages": [],
        "tool_calls": [],
    }
    record.update(overrides)
    return record


class TestToMarkdown:
    """Markdown 导出测试。"""

    def test_basic_export(self) -> None:
        """基本 Markdown 导出包含元数据表格。"""
        exporter = SessionExporter()
        record = _make_record()
        md = exporter.to_markdown(record)
        assert "# CodePilot 会话记录 test-session-001" in md
        assert "| session_id | `test-session-001` |" in md
        assert "| provider | deepseek |" in md
        assert "| model | deepseek-coder |" in md
        assert "| input_tokens | 100 |" in md
        assert "| output_tokens | 50 |" in md
        assert "| total_tokens | 150 |" in md

    def test_with_messages(self) -> None:
        """包含对话消息的 Markdown 导出。"""
        exporter = SessionExporter()
        record = _make_record(
            messages=[
                {"role": "user", "content": "你好"},
                {"role": "assistant", "content": "你好！有什么可以帮你？"},
            ]
        )
        md = exporter.to_markdown(record)
        assert "### 🧑 User" in md
        assert "你好" in md
        assert "### 🤖 Assistant" in md
        assert "你好！有什么可以帮你？" in md

    def test_with_tool_calls(self) -> None:
        """包含工具调用的 Markdown 导出。"""
        exporter = SessionExporter()
        record = _make_record(
            tool_calls=[
                {
                    "tool_name": "read_file",
                    "arguments": {"path": "test.py"},
                    "result": "print('hello')",
                    "duration_ms": 50,
                    "timestamp": "2024-01-01T10:01:00",
                }
            ]
        )
        md = exporter.to_markdown(record)
        assert "## 工具调用汇总" in md
        assert "| 1 | read_file" in md
        assert "50" in md

    def test_tool_result_truncation(self) -> None:
        """工具结果超过 200 字符时截断。"""
        exporter = SessionExporter()
        long_result = "x" * 300
        record = _make_record(
            tool_calls=[
                {
                    "tool_name": "read_file",
                    "arguments": {},
                    "result": long_result,
                    "duration_ms": 10,
                    "timestamp": "",
                }
            ]
        )
        md = exporter.to_markdown(record)
        # 截断到 200 字符 + "..."
        assert "..." in md

    def test_thinking_collapsible(self) -> None:
        """assistant 消息的 thinking 用折叠块显示。"""
        exporter = SessionExporter()
        record = _make_record(
            messages=[
                {
                    "role": "assistant",
                    "content": "好的",
                    "thinking": "让我想想...",
                }
            ]
        )
        md = exporter.to_markdown(record)
        assert "<details><summary>🤔 Thinking</summary>" in md
        assert "让我想想..." in md
        assert "</details>" in md

    def test_empty_session(self) -> None:
        """空会话导出仍包含元数据。"""
        exporter = SessionExporter()
        record = _make_record(messages=[], tool_calls=[])
        md = exporter.to_markdown(record)
        assert "## 元数据" in md
        assert "## 对话历史" in md
        assert "## 工具调用汇总" not in md

    def test_end_time_none_shows_in_progress(self) -> None:
        """end_time 为 None 时显示"进行中"。"""
        exporter = SessionExporter()
        record = _make_record(end_time=None)
        md = exporter.to_markdown(record)
        assert "| 结束时间 | (进行中) |" in md


class TestToJson:
    """JSON 导出测试。"""

    def test_basic_export(self) -> None:
        """基本 JSON 导出。"""
        exporter = SessionExporter()
        record = _make_record()
        json_str = exporter.to_json(record)
        data = json.loads(json_str)
        assert data["session_id"] == "test-session-001"
        assert data["provider"] == "deepseek"

    def test_chinese_characters(self) -> None:
        """中文字符正确编码（ensure_ascii=False）。"""
        exporter = SessionExporter()
        record = _make_record(
            messages=[{"role": "user", "content": "你好世界"}]
        )
        json_str = exporter.to_json(record)
        assert "你好世界" in json_str

    def test_indented_output(self) -> None:
        """JSON 输出带缩进。"""
        exporter = SessionExporter()
        record = _make_record()
        json_str = exporter.to_json(record)
        assert "  " in json_str  # 缩进