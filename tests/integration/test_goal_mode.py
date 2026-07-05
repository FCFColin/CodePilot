"""集成测试：Goal Mode CLI 参数解析与命令路由。"""

from codepilot.app_commands import SlashCommandHandler
from codepilot.cli import parse_args


class TestGoalCLIArg:
    def test_goal_long_form(self):
        args = parse_args(["--goal", "implement auth"])
        assert args.goal == "implement auth"

    def test_goal_short_form(self):
        args = parse_args(["-g", "fix bugs"])
        assert args.goal == "fix bugs"

    def test_goal_empty_by_default(self):
        args = parse_args([])
        assert args.goal is None

    def test_goal_and_prompt_together(self):
        """--goal 和 prompt 同时存在时，--goal 优先（在 cli.py 判断顺序）。"""
        args = parse_args(["-g", "goal task", "prompt task"])
        assert args.goal == "goal task"
        assert args.prompt == "prompt task"


class TestGoalSlashCommand:
    def test_goal_in_slash_map(self):
        assert "/goal" in SlashCommandHandler.SLASH_COMMAND_MAP
        assert SlashCommandHandler.SLASH_COMMAND_MAP["/goal"] == "handle_goal"

    def test_goal_registered_in_handler_routes(self):
        assert "handle_goal" in SlashCommandHandler._HANDLER_ROUTES
        assert SlashCommandHandler._HANDLER_ROUTES["handle_goal"] == "_goal"
