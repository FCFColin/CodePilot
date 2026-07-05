"""Goal Mode 编排器 — 持续循环直到目标完成。

接收目标描述后自动运行 Agent 循环：
  注入目标 prompt → 运行 agent → 持续续行直到完成标记出现

续行逻辑由 AgentLoop._run_loop 内部处理。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import structlog

if TYPE_CHECKING:
    from codepilot.agent.loop import AgentLoop
    from codepilot.context.manager import ContextManager

logger = structlog.get_logger(__name__)

# Goal 完成标记（AgentLoop 也引用此常量）
GOAL_ACHIEVED_MARKER = "[GOAL_ACHIEVED]"

# Goal Mode System Prompt 后缀
GOAL_SYSTEM_PROMPT_SUFFIX = """
## 目标驱动模式

你的目标是: {goal}

在此模式下，你将持续自动工作直到目标完成。
每次完成任务的一部分后，检查是否已完成全部目标。

当目标完全达成时，在回复末尾添加标记: {marker}
不要询问用户许可或确认——基于你的判断自主行动。
"""

# 续行提示（AgentLoop._run_loop 引用此常量）
CONTINUATION_PROMPT = """
## 继续执行

请继续推进目标。如果目标已完成，请在回复末尾添加 {marker}。
如果遇到阻碍，调整策略再试。不要询问用户。
"""


class GoalLoop:
    """目标驱动持续循环编排器。

    职责：
    - 设置/恢复 system prompt
    - 设置 Goal Mode 标志
    - 调用 AgentLoop.run() 执行
    - 实际续行逻辑在 AgentLoop._run_loop 内部
    """

    def __init__(
        self,
        agent_loop: AgentLoop,
        context_manager: ContextManager,
    ) -> None:
        self._agent_loop = agent_loop
        self._context_manager = context_manager

    async def run(self, goal: str) -> str:
        """运行目标直到完成或取消。

        Args:
            goal: 目标描述。

        Returns:
            Agent 的完整回复内容。
        """
        if not goal or not goal.strip():
            return "目标描述不能为空"

        goal = goal.strip()

        # 保存原始 system prompt
        original_prompt = self._agent_loop.system_prompt

        # 追加 Goal Mode 指令
        goal_suffix_raw = GOAL_SYSTEM_PROMPT_SUFFIX.format(
            goal=goal,
            marker=GOAL_ACHIEVED_MARKER,
        )
        self._agent_loop.system_prompt = original_prompt + goal_suffix_raw
        self._agent_loop._effective_system_prompt = self._agent_loop.system_prompt

        # 设置 Goal Mode 标志
        self._agent_loop.goal_mode = True
        self._agent_loop.goal_description = goal

        try:
            # AgentLoop.run() → _run_loop() 内部处理续行和 cap 跳过
            final_result = await self._agent_loop.run(goal)
        finally:
            # 恢复原始状态
            self._agent_loop.goal_mode = False
            self._agent_loop.goal_description = ""
            self._agent_loop.system_prompt = original_prompt
            self._agent_loop._effective_system_prompt = original_prompt

        return final_result or ""


__all__ = [
    "GOAL_ACHIEVED_MARKER",
    "CONTINUATION_PROMPT",
    "GOAL_SYSTEM_PROMPT_SUFFIX",
    "GoalLoop",
]
