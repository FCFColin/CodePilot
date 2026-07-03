from __future__ import annotations

from codepilot_foundation.utils import atomic_write, deprecated


class TestAtomicWrite:
    def test_writes_content_to_file(self, tmp_path) -> None:
        f = tmp_path / "test.txt"
        atomic_write(f, "hello world")
        assert f.read_text(encoding="utf-8") == "hello world"

    def test_creates_parent_directories(self, tmp_path) -> None:
        f = tmp_path / "a" / "b" / "test.txt"
        atomic_write(f, "content")
        assert f.read_text(encoding="utf-8") == "content"

    def test_overwrites_existing_file(self, tmp_path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("old", encoding="utf-8")
        atomic_write(f, "new content")
        assert f.read_text(encoding="utf-8") == "new content"

    def test_no_tmp_file_left_on_success(self, tmp_path) -> None:
        f = tmp_path / "test.txt"
        atomic_write(f, "data")
        tmp_files = list(tmp_path.glob("*.tmp"))
        assert len(tmp_files) == 0

    def test_cleans_up_on_failure(self, tmp_path) -> None:
        import os

        f = tmp_path / "nonexistent" / "test.txt"
        with open(os.devnull, "w") as devnull:
            try:
                atomic_write(f, "data")
            except (OSError, FileNotFoundError):
                pass
        tmp_files = list(tmp_path.glob("**/*.tmp"))
        assert len(tmp_files) == 0

    def test_encoding_respected(self, tmp_path) -> None:
        f = tmp_path / "test.txt"
        content = "你好世界"
        atomic_write(f, content, encoding="utf-8")
        assert f.read_text(encoding="utf-8") == content


class TestDeprecated:
    def test_deprecated_warns(self) -> None:
        @deprecated(since="1.0", removal="2.0")
        def old_func() -> str:
            return "result"

        import warnings

        with warnings.catch_warnings(record=True) as w:
            warnings.simplefilter("always")
            result = old_func()
            assert result == "result"
            assert len(w) == 1
            assert issubclass(w[0].category, DeprecationWarning)
            assert "1.0" in str(w[0].message)
            assert "2.0" in str(w[0].message)

    def test_deprecated_with_alternative(self) -> None:
        @deprecated(since="1.0", removal="2.0", alternative="new_func")
        def old_func() -> str:
            return "old"

        import warnings

        with warnings.catch_warnings(record=True) as w:
            warnings.simplefilter("always")
            old_func()
            assert "new_func" in str(w[0].message)

    def test_passes_arguments(self) -> None:
        @deprecated(since="1.0", removal="2.0")
        def add(a: int, b: int) -> int:
            return a + b

        import warnings

        with warnings.catch_warnings(record=True):
            warnings.simplefilter("always")
            assert add(3, 4) == 7
