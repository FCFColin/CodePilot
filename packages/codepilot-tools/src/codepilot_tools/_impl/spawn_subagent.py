"""spawn_subagent 工具 — 派发子代理执行任务。

主 Agent 通过此工具派发子任务，子 Agent 在独立的上下文中执行，
使用受限的工具池和自定义系统提示。
支持并行执行多个子任务。

参考：cline 的 spawn_agent 工具、codepilot 的 subagent 嵌套。
"""

from __future__ import annotations

import asyncio
from typing import Any

import structlog
from pydantic import BaseModel, Field

from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools._base import BaseTool
from codepilot_tools.registry import ToolResult

logger = structlog.get_logger(__name__)


class SpawnSubagentParams(BaseModel):
    """spawn_subagent 工具参数模型。"""

    task: str = Field(
        description="子代理要执行的任务描述。应清晰、具体、可独立完成。"
    )
    system_prompt: str = Field(
        default="",
        description="自定义系统提示。为空时使用默认子代理提示。",
    )
    tool_names: list[str] = Field(
        default_factory=list,
        description="子代理可用的工具名称列表。为空时使用默认只读工具集。",
    )
    parallel_tasks: list[str] = Field(
        default_factory=list,
        description="并行执行的额外任务列表。每个任务独立执行，结果分别返回。",
    )


class SpawnSubagentTool(BaseTool):
    """派发子代理工具。

    主 Agent 通过此工具将子任务委托给子代理执行。
    子代理拥有独立的上下文窗口和受限的工具池。
    支持通过 parallel_tasks 参数并行执行多个子任务。
    """

    name = "spawn_subagent"
    params_model = SpawnSubagentParams
    prompt_file = "spawn_subagent.md"
    readonly = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "派发子代理执行独立任务。子代理拥有独立的上下文窗口和受限工具池。"
        "支持通过 parallel_tasks 参数并行执行多个子任务。"
        "适用于将复杂任务分片并行处理，或委托只读研究任务。"
    )

    def __init__(self, orchestrator: Any | None = None) -> None:
        self._orchestrator = orchestrator

    def _get_orchestrator(self) -> Any:
        """获取编排器（延迟初始化）。"""
        if self._orchestrator is not None:
            return self._orchestrator
        return None

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        task = arguments.get("task", "")
        system_prompt = arguments.get("system_prompt", "")
        tool_names = arguments.get("tool_names", [])
        parallel_tasks = arguments.get("parallel_tasks", [])

        if not task or not task.strip():
            return ToolResult.fail("task parameter is required")

        orchestrator = self._get_orchestrator()
        if orchestrator is None:
            return ToolResult.fail("子代理编排器未配置")

        from codepilot.subagent.orchestrator import SubAgentTask

        # 构建任务列表
        all_tasks: list[SubAgentTask] = [
            SubAgentTask(
                task=task,
                system_prompt=system_prompt,
                tool_names=tool_names,
            )
        ]

        for pt in parallel_tasks:
            if pt.strip():
                all_tasks.append(
                    SubAgentTask(
                        task=pt,
                        system_prompt=system_prompt,
                        tool_names=tool_names,
                    )
                )

        try:
            if len(all_tasks) == 1:
                # 单任务
                result = await orchestrator.spawn(all_tasks[0])
                if result.success:
                    return ToolResult.ok(
                        f"子代理任务完成。\n--- 结果 ---\n{result.output}"
                    )
                else:
                    return ToolResult.fail(
                        f"子代理任务失败: {result.error}"
                    )
            else:
                # 并行多任务
                results = await orchestrator.spawn_parallel(all_tasks)
                parts = []
                for i, r in enumerate(results):
                    status = "成功" if r.success else f"失败({r.error})"
                    output = r.output if r.success else ""
                    parts.append(
                        f"任务 {i + 1}: {r.task[:100]}... [{status}]\n{output}"
                    )
                return ToolResult.ok(
                    f"并行子代理全部完成（{len(results)} 个任务）。\n\n"
                    + "\n\n---\n\n".join(parts)
                )
        except Exception as e:
            logger.exception("spawn_subagent 执行失败")
            return ToolResult.fail(f"spawn_subagent failed: {e}")


__all__ = ["SpawnSubagentTool"]
