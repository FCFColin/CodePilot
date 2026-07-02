"""__main__ 模块单元测试。

覆盖：python -m codepilot --version 子进程调用、
模块导入并调用 main（mock main 验证被调用）。
"""

from __future__ import annotations

import os
import runpy
import subprocess
import sys
from unittest.mock import patch

import pytest


class TestMainModule:
    """__main__ 入口测试。"""

    @pytest.mark.skipif(os.name == "nt", reason="Windows 进程环境问题跳过子进程测试")
    def test_python_m_version(self) -> None:
        """python -m codepilot --version 返回码 0 且输出包含版本信息。"""
        result = subprocess.run(
            [sys.executable, "-m", "codepilot", "--version"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        assert result.returncode == 0
        assert "CodePilot" in result.stdout

    def test_module_calls_main(self) -> None:
        """以 __main__ 运行模块时调用 codepilot.cli.main。"""
        with patch("codepilot.cli.main") as mock_main:
            runpy.run_module("codepilot", run_name="__main__")
            mock_main.assert_called_once()
