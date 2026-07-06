"""Cron 定时任务工具。

提供 schedule_cron 工具，支持 create/list/delete 定时任务。
依赖 SchedulerManager（apscheduler 可选依赖），不可用时返回降级提示。

参考：cline（完整 Cron 系统）、langcli（ScheduleCronTool）。
"""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

import structlog
from pydantic import BaseModel, Field

from codepilot_tools._base import BaseTool
from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools.registry import ToolResult

logger = structlog.get_logger(__name__)


@runtime_checkable
class SchedulerManagerProtocol(Protocol):
    """调度管理器协议。"""

    @property
    def available(self) -> bool: ...

    async def create_task(
        self, name: str, cron_expr: str, task_prompt: str
    ) -> Any: ...

    async def delete_task(self, task_id: str) -> bool: ...

    def list_tasks(self) -> list[Any]: ...


# 支持的操作
_ACTIONS = {"create", "list", "delete", "enable", "disable"}


class ScheduleCronParams(BaseModel):
    """schedule_cron 工具参数。"""

    action: str = Field(
        description=(
            "操作类型: create（创建定时任务）、list（列出所有任务）、"
            "delete（删除任务）、enable（启用任务）、disable（禁用任务）"
        )
    )
    name: str | None = Field(
        default=None,
        description="任务名称（action=create 时必填）",
    )
    cron_expr: str | None = Field(
        default=None,
        description=(
            "Cron 表达式（action=create 时必填），"
            "如 '*/5 * * * *'（每5分钟）或 '0 9 * * 1-5'（工作日9点）"
        ),
    )
    task_prompt: str | None = Field(
        default=None,
        description="任务执行时发送给 Agent 的 prompt（action=create 时必填）",
    )
    task_id: str | None = Field(
        default=None,
        description="任务 ID（action=delete/enable/disable 时必填）",
    )


class ScheduleCronTool(BaseTool):
    """Cron 定时任务管理工具。

    支持创建、列出、删除、启用、禁用定时任务。
    依赖 SchedulerManager（apscheduler 可选依赖）。

    注意：调度只在 CodePilot 运行时生效，
    CLI 退出后定时任务不会执行（除非配合 headless 模式）。
    """

    name = "schedule_cron"
    params_model = ScheduleCronParams
    readonly = False
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "管理 Cron 定时任务。支持创建（create）、列出（list）、"
        "删除（delete）、启用（enable）、禁用（disable）操作。"
        "注意：调度只在 CodePilot 运行时生效。"
        "需要安装 apscheduler: pip install apscheduler"
    )

    def __init__(self, scheduler_manager: SchedulerManagerProtocol | None = None) -> None:
        self._scheduler = scheduler_manager

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        if self._scheduler is None or not self._scheduler.available:
            return ToolResult.fail(
                "调度功能不可用（apscheduler 未安装）。"
                "请安装: pip install apscheduler"
            )

        action = arguments.get("action", "").lower()
        if action not in _ACTIONS:
            return ToolResult.fail(
                f"不支持的操作: {action}。可选: {', '.join(sorted(_ACTIONS))}"
            )

        try:
            if action == "create":
                name = arguments.get("name")
                cron_expr = arguments.get("cron_expr")
                task_prompt = arguments.get("task_prompt")
                if not name or not cron_expr or not task_prompt:
                    return ToolResult.fail(
                        "action=create 需要 name、cron_expr 和 task_prompt 参数"
                    )
                task = await self._scheduler.create_task(name, cron_expr, task_prompt)
                if task is None:
                    return ToolResult.fail("创建定时任务失败（cron 表达式可能无效）")
                d = task.to_dict() if hasattr(task, "to_dict") else {}
                return ToolResult.ok(
                    f"定时任务已创建\n"
                    f"  ID: {d.get('id', '')}\n"
                    f"  名称: {d.get('name', '')}\n"
                    f"  Cron: {d.get('cron_expr', '')}\n"
                    f"  Prompt: {d.get('task_prompt', '')}..."
                )

            elif action == "list":
                tasks = self._scheduler.list_tasks()
                if not tasks:
                    return ToolResult.ok("当前没有定时任务")
                lines = [f"共 {len(tasks)} 个定时任务:"]
                for t in tasks:
                    d = t.to_dict() if hasattr(t, "to_dict") else {}
                    status = "启用" if d.get("enabled", True) else "禁用"
                    lines.append(
                        f"  [{status}] {d.get('id', '')} - {d.get('name', '')} "
                        f"(Cron: {d.get('cron_expr', '')}, "
                        f"运行次数: {d.get('run_count', 0)})"
                    )
                return ToolResult.ok("\n".join(lines))

            elif action == "delete":
                task_id = arguments.get("task_id")
                if not task_id:
                    return ToolResult.fail("action=delete 需要 task_id 参数")
                success = await self._scheduler.delete_task(task_id)
                if success:
                    return ToolResult.ok(f"定时任务 {task_id} 已删除")
                return ToolResult.fail(f"删除任务失败（ID {task_id} 不存在）")

            elif action == "enable":
                task_id = arguments.get("task_id")
                if not task_id:
                    return ToolResult.fail("action=enable 需要 task_id 参数")
                success = await self._scheduler.enable_task(task_id)
                if success:
                    return ToolResult.ok(f"定时任务 {task_id} 已启用")
                return ToolResult.fail(f"启用任务失败（ID {task_id} 不存在）")

            elif action == "disable":
                task_id = arguments.get("task_id")
                if not task_id:
                    return ToolResult.fail("action=disable 需要 task_id 参数")
                success = await self._scheduler.disable_task(task_id)
                if success:
                    return ToolResult.ok(f"定时任务 {task_id} 已禁用")
                return ToolResult.fail(f"禁用任务失败（ID {task_id} 不存在）")

        except Exception as e:
            logger.exception("schedule_cron 执行失败", action=action)
            return ToolResult.fail(f"schedule_cron 失败: {e}")


__all__ = ["ScheduleCronTool"]
