"""工具执行性能基准测试。"""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.list_files import ListFilesTool


@pytest.fixture
def workspace(tmp_path: Path) -> Path:
    """创建测试工作区。"""
    (tmp_path / "file1.py").write_text("print('hello')\n" * 100)
    (tmp_path / "file2.py").write_text("print('world')\n" * 100)
    (tmp_path / "subdir").mkdir()
    (tmp_path / "subdir" / "file3.py").write_text("x = 1\n" * 100)
    return tmp_path


def test_read_file_benchmark(benchmark, workspace: Path) -> None:
    """基准：读取文件。"""
    tool = ReadFileTool(workspace_root=str(workspace))

    def _run_sync() -> object:
        loop = asyncio.new_event_loop()
        try:
            return loop.run_until_complete(tool.execute({"path": "file1.py"}))
        finally:
            loop.close()

    benchmark(_run_sync)


def test_list_files_benchmark(benchmark, workspace: Path) -> None:
    """基准：列出文件。"""
    tool = ListFilesTool(workspace_root=str(workspace))
    benchmark(lambda: asyncio.run(tool.execute({"path": "."})))
