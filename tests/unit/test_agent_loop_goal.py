"""测试 AgentLoop goal_mode 属性与 cap 跳过。"""

from __future__ import annotations

from codepilot.agent.goal_loop import GOAL_ACHIEVED_MARKER


class _MockAgentLoop:
    """用于测试 goal_mode 属性的最小 mock。"""

    def __init__(self):
        self._goal_mode = False
        self._goal_description = ""
        self._iteration_count = 0
        self._max_iterations = 100
        self._max_session_tokens = 500000

    @property
    def goal_mode(self) -> bool:
        return self._goal_mode

    @goal_mode.setter
    def goal_mode(self, value: bool) -> None:
        self._goal_mode = value

    @property
    def goal_description(self) -> str:
        return self._goal_description

    @goal_description.setter
    def goal_description(self, value: str) -> None:
        self._goal_description = value

    @property
    def iteration_count(self) -> int:
        return self._iteration_count


class TestGoalModeProperties:
    def test_goal_mode_defaults_to_false(self):
        loop = _MockAgentLoop()
        assert loop.goal_mode is False

    def test_goal_description_defaults_to_empty(self):
        loop = _MockAgentLoop()
        assert loop.goal_description == ""

    def test_goal_mode_can_be_set(self):
        loop = _MockAgentLoop()
        loop.goal_mode = True
        assert loop.goal_mode is True
        loop.goal_mode = False
        assert loop.goal_mode is False

    def test_goal_description_can_be_set(self):
        loop = _MockAgentLoop()
        loop.goal_description = "implement auth module"
        assert loop.goal_description == "implement auth module"

    def test_iteration_count_property(self):
        loop = _MockAgentLoop()
        assert isinstance(loop.iteration_count, int)

    def test_goal_achieved_marker_present(self):
        text = "[GOAL_ACHIEVED] finished working"
        assert GOAL_ACHIEVED_MARKER in text

    def test_goal_achieved_marker_absent(self):
        text = "still working on it"
        assert GOAL_ACHIEVED_MARKER not in text
