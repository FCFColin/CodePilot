"""定时任务调度管理器。

使用 APScheduler 作为调度引擎，支持 cron 表达式和 interval 触发。
apscheduler 不可用时所有操作返回错误提示。

调度只在 CodePilot 运行时生效（非跨重启持久），
除非配合 headless 模式使用。

参考：cline（完整 Cron 系统）、langcli（ScheduleCronTool）。
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Coroutine

import structlog

logger = structlog.get_logger(__name__)

# APScheduler 可选依赖
_APSCHEDULER_AVAILABLE = False
try:
    from apscheduler.schedulers.asyncio import AsyncIOScheduler
    from apscheduler.triggers.cron import CronTrigger
    from apscheduler.triggers.interval import IntervalTrigger

    _APSCHEDULER_AVAILABLE = True
except Exception as e:  # pragma: no cover
    logger.debug("apscheduler 不可用，调度功能将降级", error=str(e))

# 全局并发限制
_GLOBAL_MAX_CONCURRENCY = 5


@dataclass
class ScheduledTask:
    """定时任务信息。"""

    id: str
    name: str
    cron_expr: str
    task_prompt: str
    created_at: datetime = field(default_factory=datetime.now)
    last_run: datetime | None = None
    run_count: int = 0
    enabled: bool = True
    lease_seconds: int = 300  # 任务认领租约（防止重复执行）

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "cron_expr": self.cron_expr,
            "task_prompt": self.task_prompt[:200],
            "created_at": self.created_at.isoformat(),
            "last_run": self.last_run.isoformat() if self.last_run else None,
            "run_count": self.run_count,
            "enabled": self.enabled,
        }


class SchedulerManager:
    """定时任务调度管理器。

    使用 APScheduler 管理 cron 定时任务。
    支持创建、列出、删除定时任务。

    apscheduler 不可用时，所有操作返回错误。
    调度只在 CodePilot 运行时生效（单进程，非持久守护进程）。
    """

    def __init__(
        self,
        task_runner: Callable[[str], Coroutine[Any, Any, str]] | None = None,
    ) -> None:
        """初始化 SchedulerManager。

        Args:
            task_runner: 任务执行回调，接收 prompt 返回结果。
                         如果为 None，任务不会实际执行。
        """
        self._task_runner = task_runner
        self._tasks: dict[str, ScheduledTask] = {}
        self._scheduler: Any | None = None
        self._available = _APSCHEDULER_AVAILABLE
        self._running = False

        if not self._available:
            logger.info(
                "SchedulerManager 初始化：apscheduler 不可用，调度功能将降级",
            )

    @property
    def available(self) -> bool:
        """返回调度功能是否可用。"""
        return self._available

    async def start(self) -> bool:
        """启动调度器。"""
        if not self._available:
            return False
        if self._running:
            return True
        try:
            self._scheduler = AsyncIOScheduler()
            self._scheduler.start()
            self._running = True
            logger.info("调度器已启动")
            return True
        except Exception as e:
            logger.warning("调度器启动失败", error=str(e))
            return False

    async def stop(self) -> None:
        """停止调度器。"""
        if self._scheduler is not None:
            try:
                self._scheduler.shutdown(wait=False)
                logger.info("调度器已停止")
            except Exception as e:
                logger.warning("调度器停止失败", error=str(e))
            self._scheduler = None
        self._running = False

    async def create_task(
        self,
        name: str,
        cron_expr: str,
        task_prompt: str,
    ) -> ScheduledTask | None:
        """创建定时任务。

        Args:
            name: 任务名称。
            cron_expr: Cron 表达式（如 "*/5 * * * *" 或 "0 9 * * 1-5"）。
            task_prompt: 任务执行时发送给 Agent 的 prompt。

        Returns:
            创建的 ScheduledTask，失败返回 None。
        """
        if not self._available:
            logger.warning("调度器不可用，无法创建任务")
            return None

        if not self._running:
            await self.start()

        task_id = str(uuid.uuid4())[:8]
        task = ScheduledTask(
            id=task_id,
            name=name,
            cron_expr=cron_expr,
            task_prompt=task_prompt,
        )

        try:
            # 解析 cron 表达式
            trigger = CronTrigger.from_crontab(cron_expr)

            # 添加定时任务
            self._scheduler.add_job(
                func=self._execute_task,
                trigger=trigger,
                args=[task_id],
                id=task_id,
                name=name,
                max_instances=1,  # 防止重复执行
                coalesce=True,  # 合并积压的执行
            )

            self._tasks[task_id] = task
            logger.info(
                "定时任务已创建",
                task_id=task_id,
                name=name,
                cron=cron_expr,
            )
            return task
        except Exception as e:
            logger.warning(
                "创建定时任务失败",
                name=name,
                cron=cron_expr,
                error=str(e),
            )
            return None

    async def delete_task(self, task_id: str) -> bool:
        """删除定时任务。

        Args:
            task_id: 任务 ID。

        Returns:
            是否删除成功。
        """
        if not self._available:
            return False

        if task_id not in self._tasks:
            return False

        try:
            if self._scheduler is not None:
                self._scheduler.remove_job(task_id)
            del self._tasks[task_id]
            logger.info("定时任务已删除", task_id=task_id)
            return True
        except Exception as e:
            logger.warning("删除定时任务失败", task_id=task_id, error=str(e))
            return False

    def list_tasks(self) -> list[ScheduledTask]:
        """列出所有定时任务。"""
        return list(self._tasks.values())

    def get_task(self, task_id: str) -> ScheduledTask | None:
        """获取指定任务。"""
        return self._tasks.get(task_id)

    async def enable_task(self, task_id: str) -> bool:
        """启用任务。"""
        task = self._tasks.get(task_id)
        if task is None:
            return False
        task.enabled = True
        if self._scheduler is not None:
            try:
                job = self._scheduler.get_job(task_id)
                if job is not None:
                    job.resume()
            except Exception:
                pass
        return True

    async def disable_task(self, task_id: str) -> bool:
        """禁用任务。"""
        task = self._tasks.get(task_id)
        if task is None:
            return False
        task.enabled = False
        if self._scheduler is not None:
            try:
                job = self._scheduler.get_job(task_id)
                if job is not None:
                    job.pause()
            except Exception:
                pass
        return True

    async def _execute_task(self, task_id: str) -> None:
        """执行定时任务（由 APScheduler 调用）。

        Args:
            task_id: 任务 ID。
        """
        task = self._tasks.get(task_id)
        if task is None or not task.enabled:
            return

        if self._task_runner is None:
            logger.warning("任务执行器未设置，跳过执行", task_id=task_id)
            return

        logger.info("开始执行定时任务", task_id=task_id, name=task.name)
        try:
            result = await self._task_runner(task.task_prompt)
            task.last_run = datetime.now()
            task.run_count += 1
            logger.info(
                "定时任务执行完成",
                task_id=task_id,
                name=task.name,
                run_count=task.run_count,
                result_len=len(result) if result else 0,
            )
        except Exception as e:
            logger.exception(
                "定时任务执行失败",
                task_id=task_id,
                name=task.name,
                error=str(e),
            )
            task.last_run = datetime.now()
            task.run_count += 1


__all__ = ["SchedulerManager", "ScheduledTask"]
