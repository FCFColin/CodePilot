from __future__ import annotations

from typing import Any

import structlog
from pydantic import BaseModel, Field

from codepilot.subagent import get_default as get_subagent_registry
from codepilot_tools._base import BaseTool
from codepilot_foundation.protocols._tool import ToolResult

logger = structlog.get_logger(__name__)


class DelegateParams(BaseModel):
    task: str = Field(description="委托给子代理的任务描述")


class DelegateTool(BaseTool):
    """委托工具 — 将任务交给指定子代理执行。"""

    name = ""
    description = ""
    params_model = DelegateParams
    readonly = True

    def __init__(self, subagent_name: str, subagent_description: str) -> None:
        super().__init__()
        self.name = f"delegate_{subagent_name}"
        self.description = subagent_description
        self._subagent_name = subagent_name

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        task = arguments.get("task", "")
        if not task.strip():
            return ToolResult.fail("任务描述不能为空")

        registry = get_subagent_registry()
        agent = registry.get(self._subagent_name)
        if agent is None:
            return ToolResult.fail(f"子代理 '{self._subagent_name}' 未注册")

        logger.info("委托给子代理", subagent=self._subagent_name, task_len=len(task))
        try:
            result = await agent.run(task)
            return ToolResult.ok(result)
        except Exception as e:
            logger.exception("子代理委托失败", subagent=self._subagent_name)
            return ToolResult.fail(f"子代理执行失败: {e}")
