"""跨会话持久记忆系统。

存储位置：
- 项目级：<workspace>/.codepilot/memories.json
- 用户级：~/.codepilot/memories.json

两种记忆统一使用 JSON 格式存储，每条记忆包含 text、scope、
created_at、schema_version 字段。
旧版 Markdown 格式（memories.md）在加载时自动迁移为 JSON。

在系统提示中自动附加相关记忆。
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import structlog
from filelock import FileLock

from codepilot_foundation.migrations import MEMORY_MIGRATIONS, migrate
from codepilot_foundation.utils import atomic_write

logger = structlog.get_logger(__name__)


class MemoryManager:
    """跨会话记忆管理器。

    项目级和用户级记忆统一使用 JSON 格式存储，结构一致：
    [{"text": "...", "scope": "...", "created_at": "...", "schema_version": 1}]
    """

    def __init__(self, workspace_root: str) -> None:
        self.workspace_root = workspace_root
        self._project_memories_path = (
            Path(workspace_root) / ".codepilot" / "memories.json"
        )
        # 旧版 Markdown 路径（用于迁移）
        self._legacy_project_memories_path = (
            Path(workspace_root) / ".codepilot" / "memories.md"
        )
        self._global_memories_path = Path.home() / ".codepilot" / "memories.json"
        self._project_memories: list[dict[str, Any]] = []
        self._global_memories: list[dict[str, Any]] = []
        self._load_memories()

    def _load_memories(self) -> None:
        """加载所有记忆。"""
        self._project_memories = self._read_project_file()
        if self._project_memories:
            logger.debug("已加载项目记忆", count=len(self._project_memories))

        self._global_memories = self._read_global_file()
        if self._global_memories:
            logger.debug("已加载全局记忆", count=len(self._global_memories))

    def _read_project_file(self) -> list[dict[str, Any]]:
        """从磁盘读取项目级记忆（JSON 格式）。

        若 JSON 文件不存在但旧版 Markdown 文件存在，自动执行迁移：
        读取 Markdown → 转换为 JSON → 写入新文件。
        """
        # 优先读取 JSON 格式
        if self._project_memories_path.is_file():
            return self._read_json_file(self._project_memories_path)

        # 迁移旧版 Markdown 格式
        if self._legacy_project_memories_path.is_file():
            migrated = self._migrate_legacy_markdown()
            if migrated:
                return migrated

        return []

    def _read_json_file(self, path: Path) -> list[dict[str, Any]]:
        """读取 JSON 格式的记忆文件。"""
        try:
            lock_path = str(path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                content = path.read_text(encoding="utf-8")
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
            logger.warning("加载记忆文件失败", path=str(path), error=str(e))
            return []

    def _migrate_legacy_markdown(self) -> list[dict[str, Any]]:
        """将旧版 Markdown 格式的项目记忆迁移为 JSON。

        读取 memories.md，解析每行记忆，构造 JSON entry 列表，
        写入 memories.json，然后删除 memories.md。
        """
        try:
            content = self._legacy_project_memories_path.read_text(encoding="utf-8")
        except OSError as e:
            logger.warning("读取旧版记忆文件失败", error=str(e))
            return []

        lines = [
            line.strip().lstrip("- ").strip()
            for line in content.splitlines()
            if line.strip() and not line.strip().startswith("#")
        ]
        if not lines:
            return []

        migrated = [
            {
                "text": text,
                "scope": "project",
                "created_at": datetime.now(UTC).isoformat(),
                "schema_version": 1,
            }
            for text in lines
        ]

        # 写入新的 JSON 文件
        try:
            self._project_memories_path.parent.mkdir(parents=True, exist_ok=True)
            json_content = json.dumps(migrated, ensure_ascii=False, indent=2)
            atomic_write(self._project_memories_path, json_content)
            # 删除旧版文件
            self._legacy_project_memories_path.unlink(missing_ok=True)
            logger.info(
                "项目记忆已从 Markdown 迁移到 JSON",
                count=len(migrated),
            )
        except OSError:
            logger.exception("迁移项目记忆失败")

        return migrated

    def _read_global_file(self) -> list[dict[str, Any]]:
        """从磁盘读取用户级记忆（JSON 格式）。"""
        if not self._global_memories_path.is_file():
            return []
        return self._read_json_file(self._global_memories_path)

    def save_project_memory(self, text: str, scope: str = "project") -> None:
        """保存项目级记忆。

        顺序：先读盘 → 合并 → 写文件 → 更新内存缓存。
        整个读-改-写过程在单个文件锁内完成，避免并发丢失更新。
        """
        entry = {
            "text": text,
            "scope": scope,
            "created_at": datetime.now(UTC).isoformat(),
            "schema_version": 1,
        }
        lock_path = str(self._project_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_project_file()
            updated = existing + [entry]
            self._write_json_file(self._project_memories_path, updated)
            self._project_memories = updated

    def save_global_memory(self, text: str, scope: str = "general") -> None:
        """保存用户级记忆。

        顺序：先读盘 → 合并 → 写文件 → 更新内存缓存。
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
            self._write_json_file(self._global_memories_path, updated)
            self._global_memories = updated

    def delete_project_memory(self, index: int) -> bool:
        """删除项目级记忆。"""
        lock_path = str(self._project_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_project_file()
            if not (0 <= index < len(existing)):
                return False
            updated = existing[:index] + existing[index + 1 :]
            self._write_json_file(self._project_memories_path, updated)
            self._project_memories = updated
            return True

    def delete_global_memory(self, index: int) -> bool:
        """删除用户级记忆。"""
        lock_path = str(self._global_memories_path) + ".lock"
        with FileLock(lock_path, is_singleton=True):
            existing = self._read_global_file()
            if not (0 <= index < len(existing)):
                return False
            updated = existing[:index] + existing[index + 1 :]
            self._write_json_file(self._global_memories_path, updated)
            self._global_memories = updated
            return True

    def get_all_memories_text(self) -> str:
        """获取格式化的记忆文本，用于系统提示。"""
        parts = []
        if self._project_memories:
            parts.append("[Project Memory]")
            for m in self._project_memories:
                text = m.get("text", "") if isinstance(m, dict) else str(m)
                parts.append(f"- {text}")
        if self._global_memories:
            parts.append("[Global Memory]")
            for gm in self._global_memories:
                text = gm.get("text", "") if isinstance(gm, dict) else str(gm)
                parts.append(f"- {text}")
        return "\n".join(parts)

    def list_memories(self) -> dict[str, Any]:
        """列出所有记忆。"""
        return {
            "project": self._project_memories,
            "global": self._global_memories,
        }

    def clear_all_memories(self) -> None:
        """清除所有项目级和用户级记忆。"""
        self._write_json_file(self._project_memories_path, [])
        self._write_json_file(self._global_memories_path, [])
        self._project_memories = []
        self._global_memories = []
        logger.info("所有记忆已清除")

    def _write_json_file(self, path: Path, memories: list[dict[str, Any]]) -> None:
        """将记忆列表以 JSON 格式写入文件（原子写入）。"""
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            content = json.dumps(memories, ensure_ascii=False, indent=2)
            lock_path = str(path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                atomic_write(path, content)
        except OSError:
            logger.exception("保存记忆文件失败", path=str(path))
