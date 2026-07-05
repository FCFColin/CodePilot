"""测试 GoalLoop 常量与基础行为。"""

from codepilot.agent.goal_loop import (
    CONTINUATION_PROMPT,
    GOAL_ACHIEVED_MARKER,
    GOAL_SYSTEM_PROMPT_SUFFIX,
)


class TestGoalLoopConstants:
    def test_goal_achieved_marker_format(self):
        assert GOAL_ACHIEVED_MARKER == "[GOAL_ACHIEVED]"

    def test_continuation_prompt_contains_marker_placeholder(self):
        assert "{marker}" in CONTINUATION_PROMPT

    def test_goal_system_prompt_contains_goal_placeholder(self):
        assert "{goal}" in GOAL_SYSTEM_PROMPT_SUFFIX

    def test_goal_system_prompt_contains_marker_placeholder(self):
        assert "{marker}" in GOAL_SYSTEM_PROMPT_SUFFIX

    def test_goal_system_prompt_can_be_formatted(self):
        prompt = GOAL_SYSTEM_PROMPT_SUFFIX.format(goal="test goal", marker="[DONE]")
        assert "test goal" in prompt
        assert "[DONE]" in prompt
