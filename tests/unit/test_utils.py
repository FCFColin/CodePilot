"""utils 模块单元测试。

覆盖：atomic_write（正常写入、创建父目录、encoding 参数、
失败时清理临时文件）、deprecated 装饰器（DeprecationWarning、
alternative 消息、仍调用原函数）。
使用 tmp_path 隔离文件系统操作。
"""

from __future__ import annotations

import warnings
from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot.utils import atomic_write, deprecated

# ============================================================================
# TestAtomicWrite
# ============================================================================


class TestAtomicWrite:
    """atomic_write 测试。"""

    def test_normal_write(self, tmp_path: Path) -> None:
        """正常写入文件，内容正确。"""
        file_path = tmp_path / "output.txt"
        content = "hello world\n第二行"
        atomic_write(str(file_path), content)
        assert file_path.read_text(encoding="utf-8") == content

    def test_creates_parent_directory(self, tmp_path: Path) -> None:
        """父目录不存在时自动创建。"""
        file_path = tmp_path / "nested" / "deep" / "dir" / "output.txt"
        assert not file_path.parent.exists()
        atomic_write(str(file_path), "data")
        assert file_path.exists()
        assert file_path.read_text(encoding="utf-8") == "data"

    def test_with_encoding(self, tmp_path: Path) -> None:
        """指定 encoding 参数写入文件。"""
        file_path = tmp_path / "gbk.txt"
        content = "中文内容"
        atomic_write(str(file_path), content, encoding="gbk")
        # 用相同编码读回验证
        assert file_path.read_text(encoding="gbk") == content

    def test_cleans_up_temp_file_on_failure(self, tmp_path: Path) -> None:
        """os.replace 失败时清理临时文件，无 .tmp 残留。"""
        file_path = tmp_path / "fail.txt"

        def failing_replace(src: str, dst: str) -> None:
            raise OSError("simulated replace failure")

        with (
            patch("codepilot.utils.os.replace", side_effect=failing_replace),
            pytest.raises(OSError, match="simulated replace failure"),
        ):
            atomic_write(str(file_path), "content")

        # 目标文件未生成
        assert not file_path.exists()
        # 临时目录中无 .tmp 残留文件
        tmp_files = list(tmp_path.glob("*.tmp"))
        assert tmp_files == []


# ============================================================================
# TestDeprecated
# ============================================================================


class TestDeprecated:
    """deprecated 装饰器测试。"""

    def test_issues_deprecation_warning(self) -> None:
        """被装饰函数调用时发出 DeprecationWarning。"""

        @deprecated(since="0.1.0", removal="0.3.0")
        def old_func() -> int:
            return 42

        with pytest.warns(DeprecationWarning) as record:
            old_func()
        assert len(record) == 1
        warning = record[0].message
        assert "old_func" in str(warning)
        assert "0.1.0" in str(warning)
        assert "0.3.0" in str(warning)

    def test_with_alternative_message(self) -> None:
        """提供 alternative 时警告信息包含替代方案。"""

        @deprecated(since="1.0", removal="2.0", alternative="new_func")
        def old_func() -> None:
            pass

        with pytest.warns(DeprecationWarning) as record:
            old_func()
        msg = str(record[0].message)
        assert "new_func" in msg

    def test_still_calls_function(self) -> None:
        """装饰器不改变原函数行为，返回值正确。"""

        @deprecated(since="0.1", removal="1.0")
        def add(a: int, b: int) -> int:
            return a + b

        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            result = add(3, 4)
        assert result == 7
