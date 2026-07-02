"""LoopDetector 补充单元测试。

覆盖：record_call 循环检测、window_size/max_repeats 边界、reset、空参数。
"""

from __future__ import annotations

from codepilot.agent.loop_detector import LoopDetector


class TestLoopDetector:
    """LoopDetector 核心逻辑。"""

    def test_no_loop_with_unique_calls(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        assert not detector.record_call("read_file", {"path": "/a"})
        assert not detector.record_call("read_file", {"path": "/b"})
        assert not detector.record_call("read_file", {"path": "/c"})

    def test_detects_loop(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        detector.record_call("read_file", {"path": "/a"})
        detector.record_call("read_file", {"path": "/a"})
        result = detector.record_call("read_file", {"path": "/a"})
        assert result

    def test_loop_with_same_arguments(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        for _ in range(3):
            detector.record_call("read_file", {"path": "/x"})
        assert detector.record_call("read_file", {"path": "/x"})

    def test_different_arguments_no_loop(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        for i in range(10):
            assert not detector.record_call("read_file", {"path": f"/file_{i}"})

    def test_different_tool_names_no_loop(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        names = ["read_file", "write_file", "search_code", "list_files", "web_fetch"]
        for name in names:
            assert not detector.record_call(name, {})
        # Cycle through again - different tools so no loop
        for name in names:
            assert not detector.record_call(name, {})

    def test_reset_clears_state(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        for _ in range(3):
            detector.record_call("read_file", {"path": "/x"})
        detector.reset()
        assert not detector.record_call("read_file", {"path": "/x"})

    def test_empty_arguments(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        assert not detector.record_call("read_file", {})

    def test_nested_arguments(self) -> None:
        detector = LoopDetector(window_size=5, max_repeats=3)
        detector.record_call("tool", {"nested": {"deep": {"key": "val"}}})
        detector.record_call("tool", {"nested": {"deep": {"key": "val"}}})
        result = detector.record_call("tool", {"nested": {"deep": {"key": "val"}}})
        assert result

    def test_custom_window_size(self) -> None:
        detector = LoopDetector(window_size=2, max_repeats=2)
        assert not detector.record_call("read_file", {"path": "/a"})
        result = detector.record_call("read_file", {"path": "/a"})
        assert result

    def test_custom_max_repeats(self) -> None:
        detector = LoopDetector(window_size=10, max_repeats=5)
        for _ in range(4):
            detector.record_call("read_file", {"path": "/x"})
        # 5 identical within window of 50: max count = 5 >= 5 → loop
        assert detector.record_call("read_file", {"path": "/x"})