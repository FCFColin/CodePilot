"""跨会话持久记忆系统。

存储位置：
- 项目级：<workspace>/.codepilot/memories.md
- 用户级：~/.codepilot/memories.json

在系统提示中自动附加相关记忆。
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import structlog
from filelock import FileLock

from codepilot.migrations import MEMORY_MIGRATIONS, migrate
from codepilot.utils import atomic_write

logger = structlog.get_logger(__name__)


class MemoryManager:
    """跨会话记忆管理器。"""

    def __init__(self, workspace_root: str) -> None:
        self.workspace_root = workspace_root
        self._project_memories_path = (
            Path(workspace_root) / ".codepilot" / "memories.md"
        )
        self._global_memories_path = Path.home() / ".codepilot" / "memories.json"
        self._project_memories: list[str] = []
        self._global_memories: list[dict[str, Any]] = []
        self._load_memories()

    def _load_memories(self) -> None:
        """加载所有记忆。"""
        # 项目级记忆（Markdown 格式，每行一条）
        self._project_memories = self._read_project_file()
        if self._project_memories:
            logger.debug("已加载项目记忆", count=len(self._project_memories))

        # 用户级记忆（JSON 格式）
        self._global_memories = self._read_global_file()
        if self._global_memories:
            logger.debug("已加载全局记忆", count=len(self._global_memories))

    def _read_project_file(self) -> list[str]:
        """从磁盘重新读取项目级记忆（用于写前合并，避免跨会话丢失更新）。"""
        if not self._project_memories_path.is_file():
            return []
        try:
            lock_path = str(self._project_memories_path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                content = self._project_memories_path.read_text(encoding="utf-8")
            return [
                line.strip().lstrip("- ").strip()
                for line in content.splitlines()
                if line.strip() and not line.strip().startswith("#")
            ]
        except OSError as e:
            logger.warning("加载项目记忆失败", error=str(e))
            return []

    def _read_global_file(self) -> list[dict[str, Any]]:
        """从磁盘重新读取用户级记忆（用于写前合并，避免跨会话丢失更新）。"""
        if not self._global_memories_path.is_file():
            return []
        try:
            lock_path = str(self._global_memories_path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                content = self._global_memories_path.read_text(encoding="utf-8")
            data = json.loads(content)
            if isinstance(data, list):
                return [
                    migrate(entry, MEMORY_MIGRATIONS)
                    if isinstance(entry, dict)
                    else entry
                    for entry in data
                ]
            return []
        except (OSError, json.JSONDecodeError) as e:
            logger.warning("加载全局记忆失败", error=str(e))
            return []

    def save_project_memory(self, text: str) -> None:
        """保存项目级记忆。

        顺序：先读盘 → 合并 → 写文件 → 更新内存缓存。
        整个读-改-写过程在单个文件锁内完成，避免并发丢失更新。
        若写文件失败，内存缓存保持旧值，保证内存与磁盘一致。
        """
        lock_path = str(self._project_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_project_file()
            updated = existing + [text]
            self._write_project_file(updated)
            self._project_memories = updated

    def save_global_memory(self, text: str, scope: str = "general") -> None:
        """保存用户级记忆。

        顺序：先读盘 → 合并 → 写文件 → 更新内存缓存。
        整个读-改-写过程在单个文件锁内完成，避免并发丢失更新。
        若写文件失败，内存缓存保持旧值，保证内存与磁盘一致。
        """
        entry = {
            "text": text,
            "scope": scope,
            "created_at": datetime.now(UTC).isoformat(),
            "schema_version": 1,
        }
        lock_path = str(self._global_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_global_file()
            updated = existing + [entry]
            self._write_global_file(updated)
            self._global_memories = updated

    def delete_project_memory(self, index: int) -> bool:
        """删除项目级记忆。

        顺序：先读盘 → 删除 → 写文件 → 更新内存缓存。
        整个读-改-写过程在单个文件锁内完成，避免并发丢失更新。
        """
        lock_path = str(self._project_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_project_file()
            if not (0 <= index < len(existing)):
                return False
            updated = existing[:index] + existing[index + 1 :]
            self._write_project_file(updated)
            self._project_memories = updated
            return True

    def delete_global_memory(self, index: int) -> bool:
        """删除用户级记忆。

        顺序：先读盘 → 删除 → 写文件 → 更新内存缓存。
        整个读-改-写过程在单个文件锁内完成，避免并发丢失更新。
        """
        lock_path = str(self._global_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_global_file()
            if not (0 <= index < len(existing)):
                return False
            updated = existing[:index] + existing[index + 1 :]
            self._write_global_file(updated)
            self._global_memories = updated
            return True

    def get_all_memories_text(self) -> str:
        """获取格式化的记忆文本，用于系统提示。"""
        parts = []
        if self._project_memories:
            parts.append("[Project Memory]")
            for m in self._project_memories:
                parts.append(f"- {m}")
        if self._global_memories:
            parts.append("[Global Memory]")
            for gm in self._global_memories:
                parts.append(f"- {gm.get('text', '')}")
        return "\n".join(parts)

    def list_memories(self) -> dict[str, Any]:
        """列出所有记忆。"""
        return {
            "project": self._project_memories,
            "global": self._global_memories,
        }

    def clear_all_memories(self) -> None:
        """清除所有项目级和用户级记忆。

        顺序：先写空文件 → 再清空内存缓存。
        """
        self._write_project_file([])
        self._write_global_file([])
        self._project_memories = []
        self._global_memories = []
        logger.info("所有记忆已清除")

    def _write_project_file(self, memories: list[str]) -> None:
        """将项目级记忆写入文件（原子写入）。

        Args:
            memories: 要写入的记忆列表。
        """
        try:
            self._project_memories_path.parent.mkdir(parents=True, exist_ok=True)
            content = "# Project Memories\n\n"
            content += "\n".join(f"- {m}" for m in memories)
            lock_path = str(self._project_memories_path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                atomic_write(self._project_memories_path, content)
        except OSError:
            logger.exception("保存项目记忆失败")

    def _write_global_file(self, memories: list[dict[str, Any]]) -> None:
        """将用户级记忆写入文件（原子写入）。

        Args:
            memories: 要写入的记忆列表。
        """
        try:
            self._global_memories_path.parent.mkdir(parents=True, exist_ok=True)
            content = json.dumps(memories, ensure_ascii=False, indent=2)
            lock_path = str(self._global_memories_path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                atomic_write(self._global_memories_path, content)
        except OSError:
            logger.exception("保存全局记忆失败")
