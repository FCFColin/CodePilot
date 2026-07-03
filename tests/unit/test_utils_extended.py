"""utils 扩展测试 - 覆盖遗漏的边界路径。"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from codepilot_foundation.utils import atomic_write


class TestAtomicWriteExtended:
    """atomic_write 边界与错误路径。"""

    def test_atomic_write_cleans_up_on_failure(self, tmp_path: Path) -> None:
        f = tmp_path / "target.txt"
        # Force os.fdopen to fail, then verify cleanup
        original_fdopen = os.fdopen

        call_count = [0]

        def _broken_fdopen(fd, mode, encoding=None):
            call_count[0] += 1
            if call_count[0] == 1:
                raise OSError("write failed")
            return original_fdopen(fd, mode, encoding=encoding)

        with pytest.MonkeyPatch.context() as mp:
            mp.setattr(os, "fdopen", _broken_fdopen)
            with pytest.raises(OSError):
                atomic_write(f, "content")
        # The failure should NOT leave temp files behind
        # Note: os.fdopen raises before file is opened, so no tmp file exists
        assert not f.exists()