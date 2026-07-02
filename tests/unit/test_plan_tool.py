from __future__ import annotations

import pytest

from codepilot.tools._impl.plan_tool import PlanTool


@pytest.fixture(autouse=True)
def _clear_plan() -> None:
    PlanTool.clear_plan()


class TestPlanCreate:
    async def test_create_valid_plan(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "create",
            "title": "Test Plan",
            "steps": [
                {"id": "s1", "description": "Step 1"},
                {"id": "s2", "description": "Step 2"},
            ],
        })
        assert result.success
        assert "Test Plan" in result.data
        assert "s1" in result.data
        assert "s2" in result.data

    async def test_create_no_steps_fails(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "create",
            "title": "Empty Plan",
            "steps": [],
        })
        assert not result.success
        assert "至少一个步骤" in result.error

    async def test_create_sets_default_status(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Auto pending"}],
        })
        plan = PlanTool.get_current_plan()
        assert plan is not None
        assert plan["steps"][0]["status"] == "pending"

    async def test_create_without_title(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step"}],
        })
        assert result.success


class TestPlanUpdate:
    async def test_update_step_status(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step 1", "status": "pending"}],
        })
        result = await tool._execute({
            "action": "update",
            "step_id": "s1",
            "step_status": "completed",
        })
        assert result.success
        assert "completed" in result.data or "✅" in result.data

    async def test_update_without_plan_fails(self) -> None:
        tool = PlanTool()
        result = await tool._execute({
            "action": "update",
            "step_id": "s1",
            "step_status": "completed",
        })
        assert not result.success

    async def test_update_missing_params_fails(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step"}],
        })
        result = await tool._execute({"action": "update"})
        assert not result.success

    async def test_update_nonexistent_step_fails(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step"}],
        })
        result = await tool._execute({
            "action": "update",
            "step_id": "nonexistent",
            "step_status": "completed",
        })
        assert not result.success
        assert "未找到" in result.error


class TestPlanStatus:
    async def test_status_without_plan(self) -> None:
        tool = PlanTool()
        result = await tool._execute({"action": "status"})
        assert result.success
        assert "没有活跃的计划" in result.data

    async def test_status_with_plan(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step"}],
        })
        result = await tool._execute({"action": "status"})
        assert result.success
        assert "进度" in result.data

    async def test_progress_shows_correctly(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [
                {"id": "s1", "description": "Step 1"},
                {"id": "s2", "description": "Step 2"},
            ],
        })
        result = await tool._execute({"action": "status"})
        assert "0/2" in result.data


class TestPlanInvalidAction:
    async def test_unknown_action_fails(self) -> None:
        tool = PlanTool()
        result = await tool._execute({"action": "invalid"})
        assert not result.success


class TestPlanClassMethods:
    def test_get_current_plan_empty(self) -> None:
        assert PlanTool.get_current_plan() is None

    async def test_get_current_plan_after_create(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step"}],
        })
        assert PlanTool.get_current_plan() is not None

    async def test_clear_plan(self) -> None:
        tool = PlanTool()
        await tool._execute({
            "action": "create",
            "steps": [{"id": "s1", "description": "Step"}],
        })
        PlanTool.clear_plan()
        assert PlanTool.get_current_plan() is None
