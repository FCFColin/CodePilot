from __future__ import annotations

import structlog

from codepilot.agent.loop import AgentLoop
from codepilot.config._models import ContextConfig
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import BaseProvider
from codepilot.subagent.tracker import get_tracker
from codepilot.tools.registry import ToolRegistry

logger = structlog.get_logger(__name__)

_RESEARCH_SYSTEM_PROMPT = (
    "You are a research subagent. Your job is to investigate the codebase "
    "and answer questions concisely.\n\n"
    "Use read-only tools (read_file, search_code, list_files, web_fetch) to "
    "gather information. Do NOT modify any files.\n\n"
    "When you have enough information, provide a focused answer. "
    "Be concise and cite specific file paths and line numbers."
)


class ResearchSubagent:
    """只读研究子代理。拥有独立的上下文窗口和只读工具子集。"""

    def __init__(
        self,
        provider: BaseProvider,
        tool_registry: ToolRegistry,
        system_prompt: str = _RESEARCH_SYSTEM_PROMPT,
        max_tool_calls: int = 8,
        max_iterations: int = 15,
    ) -> None:
        self._provider = provider
        self._tool_registry = tool_registry
        self._system_prompt = system_prompt
        self._max_tool_calls = max_tool_calls
        self._max_iterations = max_iterations

    @property
    def name(self) -> str:
        return "research"

    @property
    def description(self) -> str:
        return (
            "Investigate the codebase or filesystem and return a focused answer. "
            "Use this for research questions instead of reading files yourself."
        )

    async def run(self, task: str) -> str:
        done = get_tracker().begin(self.name)
        try:
            config = ContextConfig(max_tokens=32000)
            token_counter = TokenCounter()
            sub_context = ContextManager(
                config=config,
                token_counter=token_counter,
                compressor=None,
            )
            tools = self._tool_registry.subset(
                "read_file", "list_files", "search_code", "web_fetch", "get_context",
            )
            loop = AgentLoop(
                provider=self._provider,
                context_manager=sub_context,
                tool_registry=tools,
                sandbox=None,
                approval=None,
                ui_callback=None,
                max_tool_calls_per_turn=self._max_tool_calls,
                system_prompt=self._system_prompt,
                max_iterations=self._max_iterations,
            )
            result = await loop.run(task)
            logger.debug("子代理完成", name=self.name, result_len=len(result))
            return result
        except Exception as e:
            logger.exception("子代理执行失败", name=self.name)
            return f"[子代理 {self.name} 执行失败: {e}]"
        finally:
            done()
