"""PlanTool 补充单元测试。

覆盖：create/update/status 每种操作的 happy path、边界情况、错误路径。
"""

from __future__ import annotations

import pytest

from codepilot.tools._impl.plan_tool import PlanTool
from codepilot.tools.registry import ToolResult


@pytest.fixture(autouse=True)
def reset_plan() -> None:
    """每个测试前清除全局计划状态。"""
    PlanTool.clear_plan()
    yield
    PlanTool.clear_plan()


class TestPlanToolGetParameters:
    """参数定义。"""

    def test_requires_action(self) -> None:
        params = PlanTool().get_parameters()
        assert "action" in params["required"]


class TestPlanToolCreate:
    """创建计划。"""

    async def test_create_with_title_and_steps(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "create",
            "title": "Test Plan",
            "steps": [
                {"id": "1", "description": "Step 1"},
                {"id": "2", "description": "Step 2"},
            ],
        })
        assert result.success
        assert "Test Plan" in str(result)
        assert "Step 1" in str(result)

    async def test_create_without_steps_fails(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "create",
            "title": "Empty Plan",
            "steps": [],
        })
        assert not result.success
        assert "至少一个步骤" in str(result)

    async def test_create_defaults_status_to_pending(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "1", "description": "Step"}],
        })
        plan = PlanTool.get_current_plan()
        assert plan["steps"][0]["status"] == "pending"

    async def test_create_without_title_uses_default(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "create",
            "steps": [{"id": "1", "description": "Step"}],
        })
        assert result.success
        assert "未命名计划" in str(result)


class TestPlanToolUpdate:
    """更新计划。"""

    async def test_update_step_status(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "title": "Plan",
            "steps": [{"id": "1", "description": "Step 1"}, {"id": "2", "description": "Step 2"}],
        })
        result = await tool._execute({
            "action": "update",
            "step_id": "1",
            "step_status": "completed",
        })
        assert result.success
        plan = PlanTool.get_current_plan()
        assert plan["steps"][0]["status"] == "completed"

    async def test_update_without_plan_fails(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "update",
            "step_id": "1",
            "step_status": "completed",
        })
        assert not result.success
        assert "没有活跃的计划" in str(result)

    async def test_update_missing_step_id_fails(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "1", "description": "Step"}],
        })
        result = await tool._execute({
            "action": "update",
            "step_id": "",
            "step_status": "completed",
        })
        assert not result.success
        assert "step_id 和 step_status" in str(result)

    async def test_update_nonexistent_step_fails(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "1", "description": "Step"}],
        })
        result = await tool._execute({
            "action": "update",
            "step_id": "999",
            "step_status": "completed",
        })
        assert not result.success
        assert "未找到步骤" in str(result)


class TestPlanToolStatus:
    """获取状态。"""

    async def test_status_without_plan(self) -> None:
        tool = PlanTool()
        result = await tool._execute({"action": "status"})
        assert result.success
        assert "没有活跃的计划" in str(result)

    async def test_status_with_plan(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "title": "My Plan",
            "steps": [{"id": "1", "description": "Step"}],
        })
        result = await tool._execute({"action": "status"})
        assert result.success
        assert "My Plan" in str(result)


class TestPlanToolUnknownAction:
    """未知操作。"""

    async def test_unknown_action_fails(self) -> None:
        tool = PlanTool()
        result = await tool._execute({"action": "invalid"})
        assert not result.success
        assert "未知操作" in str(result)


class TestPlanToolClassMethods:
    """类方法。"""

    def test_get_current_plan(self) -> None:
        assert PlanTool.get_current_plan() is None

    def test_clear_plan(self) -> None:
        PlanTool._current_plan = {"title": "test", "steps": []}
        PlanTool.clear_plan()
        assert PlanTool._current_plan is None