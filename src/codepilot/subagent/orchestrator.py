"""SubAgentOrchestrator — 子代理编排器。

支持主 Agent 通过 spawn_subagent 工具派发子任务，
使用 asyncio.gather 实现并行子任务执行。
子 Agent 复用 AgentLoop 但使用独立的配置（工具池、system prompt、模型）。

参考：cline 的 spawn_agent + 委托 Agent、opencode 的 subagent 嵌套。
不采用 cline 的完整 Teams 系统（过于复杂），保持基础并行编排。
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any

import structlog

from codepilot.agent.loop import AgentLoop
from codepilot.config._models import ContextConfig
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import BaseProvider
from codepilot.subagent.tracker import get_tracker
from codepilot.tools.registry import ToolRegistry

logger = structlog.get_logger(__name__)


@dataclass
class SubAgentTask:
    """子代理任务定义。"""

    task: str  # 任务描述
    system_prompt: str = ""  # 自定义系统提示
    tool_names: list[str] = field(default_factory=list)  # 工具池限制（空=只读工具）
    max_tool_calls: int = 10  # 最大工具调用数
    max_iterations: int = 15  # 最大迭代数
    max_context_tokens: int = 32000  # 子代理上下文窗口


@dataclass
class SubAgentResult:
    """子代理执行结果。"""

    task: str
    success: bool
    output: str
    error: str = ""


class SubAgentOrchestrator:
    """子代理编排器。

    管理子代理的创建、配置和并行执行。
    子 Agent 复用 AgentLoop 但使用独立的 Pipeline 配置。

    使用方式：
    ```python
    orchestrator = SubAgentOrchestrator(provider, tool_registry)
    # 单任务
    result = await orchestrator.spawn(task="查找所有 TODO 注释")
    # 并行多任务
    results = await orchestrator.spawn_parallel([
        SubAgentTask(task="分析模块A"),
        SubAgentTask(task="分析模块B"),
    ])
    ```
    """

    # 默认只读工具集（子代理默认只有只读权限）
    DEFAULT_READONLY_TOOLS = [
        "read_file", "list_files", "search_code", "web_fetch", "get_context",
    ]

    def __init__(
        self,
        provider: BaseProvider,
        tool_registry: ToolRegistry,
    ) -> None:
        self._provider = provider
        self._tool_registry = tool_registry

    async def spawn(self, task_def: SubAgentTask) -> SubAgentResult:
        """执行单个子代理任务。

        Args:
            task_def: 子代理任务定义。

        Returns:
            SubAgentResult 执行结果。
        """
        name = f"subagent-{id(task_def) % 10000}"
        done = get_tracker().begin(name)
        try:
            loop = self._create_agent_loop(task_def)
            result = await loop.run(task_def.task)
            logger.info(
                "子代理任务完成",
                task_length=len(task_def.task),
                result_length=len(result),
            )
            return SubAgentResult(
                task=task_def.task,
                success=True,
                output=result,
            )
        except Exception as e:
            logger.exception("子代理任务失败", error=str(e))
            return SubAgentResult(
                task=task_def.task,
                success=False,
                output="",
                error=str(e),
            )
        finally:
            done()

    async def spawn_parallel(
        self, task_defs: list[SubAgentTask]
    ) -> list[SubAgentResult]:
        """并行执行多个子代理任务。

        使用 asyncio.gather 实现并行执行。
        所有子代理同时启动，结果按输入顺序返回。

        Args:
            task_defs: 子代理任务定义列表。

        Returns:
            SubAgentResult 列表（与输入顺序一致）。
        """
        if not task_defs:
            return []

        logger.info("启动并行子代理", count=len(task_defs))
        results = await asyncio.gather(
            *[self.spawn(td) for td in task_defs],
            return_exceptions=False,
        )
        logger.info(
            "并行子代理全部完成",
            count=len(results),
            success_count=sum(1 for r in results if r.success),
            fail_count=sum(1 for r in results if not r.success),
        )
        return list(results)

    def _create_agent_loop(self, task_def: SubAgentTask) -> AgentLoop:
        """为子代理创建独立的 AgentLoop。"""
        config = ContextConfig(max_tokens=task_def.max_context_tokens)
        token_counter = TokenCounter()
        sub_context = ContextManager(
            config=config,
            token_counter=token_counter,
            compressor=None,
        )

        # 工具池控制
        tool_names = task_def.tool_names or self.DEFAULT_READONLY_TOOLS
        tools = self._tool_registry.subset(*tool_names)

        system_prompt = task_def.system_prompt or (
            "You are a subagent. Focus on the assigned task and provide "
            "a concise, focused result. Use available tools as needed. "
            "Do not modify files unless explicitly required."
        )

        return AgentLoop(
            provider=self._provider,
            context_manager=sub_context,
            tool_registry=tools,
            sandbox=None,
            approval=None,
            ui_callback=None,
            max_tool_calls_per_turn=task_def.max_tool_calls,
            system_prompt=system_prompt,
            max_iterations=task_def.max_iterations,
        )


__all__ = ["SubAgentOrchestrator", "SubAgentTask", "SubAgentResult"]
