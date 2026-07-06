"""Scheduler 管理器单元测试。

覆盖：SchedulerManager 降级行为、任务管理、工具降级行为。
apscheduler 不可用时测试降级路径。
"""

from __future__ import annotations

from codepilot.scheduler.manager import ScheduledTask, SchedulerManager


class TestSchedulerManagerDegrade:
    """apscheduler 不可用时的降级行为测试。"""

    async def test_create_task_degraded(self) -> None:
        """apscheduler 不可用时 create_task 返回 None。"""
        manager = SchedulerManager()
        if not manager.available:
            result = await manager.create_task("test", "*/5 * * * *", "do something")
            assert result is None

    async def test_delete_task_degraded(self) -> None:
        """apscheduler 不可用时 delete_task 返回 False。"""
        manager = SchedulerManager()
        if not manager.available:
            assert await manager.delete_task("nonexistent") is False

    async def test_list_tasks_empty(self) -> None:
        """空管理器 list_tasks 返回空列表。"""
        manager = SchedulerManager()
        assert manager.list_tasks() == []

    async def test_get_task_nonexistent(self) -> None:
        """不存在的任务返回 None。"""
        manager = SchedulerManager()
        assert manager.get_task("nonexistent") is None

    async def test_start_degraded(self) -> None:
        """apscheduler 不可用时 start 返回 False。"""
        manager = SchedulerManager()
        if not manager.available:
            assert await manager.start() is False

    async def test_stop_no_error(self) -> None:
        """stop 不抛异常。"""
        manager = SchedulerManager()
        await manager.stop()


class TestScheduledTask:
    """ScheduledTask 数据类测试。"""

    def test_to_dict(self) -> None:
        """to_dict 返回正确字典。"""
        from datetime import datetime

        task = ScheduledTask(
            id="abc123",
            name="test_task",
            cron_expr="*/5 * * * *",
            task_prompt="do something",
            created_at=datetime(2026, 1, 1),
            run_count=3,
        )
        d = task.to_dict()
        assert d["id"] == "abc123"
        assert d["name"] == "test_task"
        assert d["cron_expr"] == "*/5 * * * *"
        assert d["run_count"] == 3
        assert d["enabled"] is True


class TestScheduleCronToolDegraded:
    """schedule_cron 工具在 apscheduler 不可用时的降级行为测试。"""

    async def test_create_action_degraded(self) -> None:
        """create 操作在不可用时返回错误。"""
        from codepilot_tools._impl.scheduler import ScheduleCronTool

        tool = ScheduleCronTool(scheduler_manager=None)
        result = await tool.execute({
            "action": "create",
            "name": "test",
            "cron_expr": "*/5 * * * *",
            "task_prompt": "do something",
        })
        assert not result.success
        assert "不可用" in result.error

    async def test_list_action_degraded(self) -> None:
        """list 操作在不可用时返回错误。"""
        from codepilot_tools._impl.scheduler import ScheduleCronTool

        tool = ScheduleCronTool(scheduler_manager=None)
        result = await tool.execute({"action": "list"})
        assert not result.success

    async def test_invalid_action(self) -> None:
        """无效操作返回错误。"""
        from codepilot_tools._impl.scheduler import ScheduleCronTool

        tool = ScheduleCronTool(scheduler_manager=None)
        result = await tool.execute({"action": "invalid"})
        assert not result.success

    async def test_create_missing_params(self) -> None:
        """create 缺少参数返回错误。"""
        from codepilot_tools._impl.scheduler import ScheduleCronTool

        tool = ScheduleCronTool(scheduler_manager=None)
        result = await tool.execute({
            "action": "create",
            "name": "test",
        })
        assert not result.success
