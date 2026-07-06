from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import structlog
import yaml

logger = structlog.get_logger(__name__)


def load_markdown_agents(agents_dir: str = ".codepilot/agents") -> list[dict[str, Any]]:
    """从 markdown 文件加载子代理定义。

    每个 .md 文件格式:
    ---
    name: my_agent
    description: 我的自定义代理
    max_tool_calls: 10
    ---
    这里是 system prompt 内容...

    Args:
        agents_dir: agents 目录路径（默认 .codepilot/agents）。

    Returns:
        解析后的 agent 配置列表，每个包含 name, description, system_prompt 等。
    """
    agents: list[dict[str, Any]] = []
    base = Path(agents_dir)
    if not base.is_dir():
        logger.debug("agents 目录不存在", path=agents_dir)
        return agents

    for filepath in sorted(base.glob("*.md")):
        content = filepath.read_text(encoding="utf-8")
        m = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)", content, re.DOTALL)
        if not m:
            logger.warning("跳过无效的 agent markdown 文件", path=str(filepath))
            continue
        meta = yaml.safe_load(m.group(1))
        if not isinstance(meta, dict) or "name" not in meta:
            logger.warning("agent markdown 缺少 name 字段", path=str(filepath))
            continue
        meta["system_prompt"] = m.group(2).strip()
        agents.append(meta)
        logger.debug("加载 markdown agent", name=meta["name"])

    return agents
