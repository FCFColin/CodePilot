from __future__ import annotations

from codepilot.agent.loop_detector import LoopDetector


class TestLoopDetector:
    def test_unique_calls_no_loop(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        assert d.record_call("read_file", {"path": "a.py"}) is False
        assert d.record_call("read_file", {"path": "b.py"}) is False
        assert d.record_call("write_file", {"path": "c.py"}) is False

    def test_repeated_same_call_triggers(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is True

    def test_different_arguments_different_hash(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        assert d.record_call("read_file", {"path": "a.py"}) is False
        assert d.record_call("read_file", {"path": "a.py"}) is False
        assert d.record_call("read_file", {"path": "b.py"}) is False

    def test_different_tool_names_different_hash(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("write_file", {"path": "x.py"}) is False
        assert d.record_call("search_code", {"path": "x.py"}) is False

    def test_reset_clears_state(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        d.record_call("read_file", {"path": "x.py"})
        d.record_call("read_file", {"path": "x.py"})
        assert d.record_call("read_file", {"path": "x.py"}) is True
        d.reset()
        assert d.record_call("read_file", {"path": "x.py"}) is False

    def test_window_sliding(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        # Fill window with different calls
        for i in range(10):
            d.record_call("read_file", {"path": f"{i}.py"})
        # Add 3 same calls - old ones should slide out
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is True

    def test_max_repeats_4_requires_4(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=4)
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is False
        assert d.record_call("read_file", {"path": "x.py"}) is True

    def test_empty_detector_no_loop(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        assert d.record_call("read_file", {"path": "x.py"}) is False

    def test_all_same_calls_triggers_after_threshold(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=3)
        for _ in range(2):
            d.record_call("edit_file", {"path": "x.py", "new": "y"})
        assert d.record_call("edit_file", {"path": "x.py", "new": "y"}) is True

    def test_dict_sort_keys_normalizes_arguments(self) -> None:
        d = LoopDetector(window_size=5, max_repeats=2)
        assert d.record_call("test", {"b": 1, "a": 2}) is False
        assert d.record_call("test", {"a": 2, "b": 1}) is True
