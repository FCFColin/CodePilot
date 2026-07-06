"""Cron/定时任务调度子包。

提供 SchedulerManager（基于 APScheduler 的定时任务管理）。
apscheduler 不可用时降级到错误提示。
"""

from codepilot.scheduler.manager import ScheduledTask, SchedulerManager

__all__ = ["SchedulerManager", "ScheduledTask"]
