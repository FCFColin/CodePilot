from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import structlog
from codepilot_foundation.migrations import MEMORY_MIGRATIONS, migrate
from codepilot_foundation.utils import atomic_write
from filelock import FileLock

from codepilot.db.manager import DatabaseManager

logger = structlog.get_logger(__name__)


class MemoryManager:
    def __init__(
        self,
        workspace_root: str,
        db: DatabaseManager | None = None,
    ) -> None:
        self.workspace_root = workspace_root
        self._db = db
        self._sync_conn: sqlite3.Connection | None = None
        self._project_memories_path = (
            Path(workspace_root) / ".codepilot" / "memories.json"
        )
        self._legacy_project_memories_path = (
            Path(workspace_root) / ".codepilot" / "memories.md"
        )
        self._global_memories_path = Path.home() / ".codepilot" / "memories.json"
        self._project_memories: list[dict[str, Any]] = []
        self._global_memories: list[dict[str, Any]] = []
        self._project_ids: list[int] = []
        self._global_ids: list[int] = []

        if self._db is not None:
            self._sync_conn = self._db.get_sync_conn()
        else:
            self._load_memories_from_files()

    def load_from_db(self) -> None:
        if self._sync_conn is None:
            return
        self._load_from_db()

    def _load_from_db(self) -> None:
        conn = self._sync_conn
        cursor = conn.execute(
            "SELECT * FROM memories WHERE scope = ? AND workspace_root = ? ORDER BY id",
            ("project", self.workspace_root),
        )
        for row in cursor.fetchall():
            self._project_memories.append(dict(row))
            self._project_ids.append(row["id"])

        cursor = conn.execute(
            "SELECT * FROM memories WHERE scope = ?"
            " AND workspace_root IS NULL ORDER BY id",
            ("general",),
        )
        for row in cursor.fetchall():
            self._global_memories.append(dict(row))
            self._global_ids.append(row["id"])

    def _load_memories(self) -> None:
        self._load_memories_from_files()

    def _load_memories_from_files(self) -> None:
        self._project_memories = self._read_project_file()
        if self._project_memories:
            logger.debug("已加载项目记忆", count=len(self._project_memories))
        self._global_memories = self._read_global_file()
        if self._global_memories:
            logger.debug("已加载全局记忆", count=len(self._global_memories))

    def _read_project_file(self) -> list[dict[str, Any]]:
        if self._project_memories_path.is_file():
            return self._read_json_file(self._project_memories_path)
        if self._legacy_project_memories_path.is_file():
            migrated = self._migrate_legacy_markdown()
            if migrated:
                return migrated
        return []

    def _read_json_file(self, path: Path) -> list[dict[str, Any]]:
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
        try:
            self._project_memories_path.parent.mkdir(parents=True, exist_ok=True)
            json_content = json.dumps(migrated, ensure_ascii=False, indent=2)
            atomic_write(self._project_memories_path, json_content)
            self._legacy_project_memories_path.unlink(missing_ok=True)
            logger.info(
                "项目记忆已从 Markdown 迁移到 JSON",
                count=len(migrated),
            )
        except OSError:
            logger.exception("迁移项目记忆失败")
        return migrated

    def _read_global_file(self) -> list[dict[str, Any]]:
        if not self._global_memories_path.is_file():
            return []
        return self._read_json_file(self._global_memories_path)

    def save_project_memory(self, text: str, scope: str = "project") -> None:
        entry = {
            "text": text,
            "scope": scope,
            "created_at": datetime.now(UTC).isoformat(),
            "schema_version": 1,
        }
        if self._sync_conn is not None:
            cursor = self._sync_conn.execute(
                "INSERT INTO memories (text, scope, workspace_root, schema_version)"
                " VALUES (?, ?, ?, ?)",
                (text, scope, self.workspace_root, 1),
            )
            self._sync_conn.commit()
            self._project_memories.append(entry)
            self._project_ids.append(cursor.lastrowid)
        else:
            lock_path = str(self._project_memories_path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                existing = self._read_project_file()
                updated = existing + [entry]
                self._write_json_file(self._project_memories_path, updated)
                self._project_memories = updated

    def save_global_memory(self, text: str, scope: str = "general") -> None:
        entry = {
            "text": text,
            "scope": scope,
            "created_at": datetime.now(UTC).isoformat(),
            "schema_version": 1,
        }
        if self._sync_conn is not None:
            cursor = self._sync_conn.execute(
                "INSERT INTO memories (text, scope, workspace_root, schema_version)"
                " VALUES (?, ?, NULL, ?)",
                (text, scope, 1),
            )
            self._sync_conn.commit()
            self._global_memories.append(entry)
            self._global_ids.append(cursor.lastrowid)
        else:
            lock_path = str(self._global_memories_path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                existing = self._read_global_file()
                updated = existing + [entry]
                self._write_json_file(self._global_memories_path, updated)
                self._global_memories = updated

    def delete_project_memory(self, index: int) -> bool:
        if self._sync_conn is not None:
            if not (0 <= index < len(self._project_ids)):
                return False
            id_ = self._project_ids.pop(index)
            self._project_memories.pop(index)
            self._sync_conn.execute("DELETE FROM memories WHERE id = ?", (id_,))
            self._sync_conn.commit()
            return True
        else:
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
        if self._sync_conn is not None:
            if not (0 <= index < len(self._global_ids)):
                return False
            id_ = self._global_ids.pop(index)
            self._global_memories.pop(index)
            self._sync_conn.execute("DELETE FROM memories WHERE id = ?", (id_,))
            self._sync_conn.commit()
            return True
        else:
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
        return {
            "project": self._project_memories,
            "global": self._global_memories,
        }

    def clear_all_memories(self) -> None:
        if self._sync_conn is not None:
            self._sync_conn.execute("DELETE FROM memories")
            self._sync_conn.commit()
        else:
            self._write_json_file(self._project_memories_path, [])
            self._write_json_file(self._global_memories_path, [])
        self._project_memories = []
        self._global_memories = []
        self._project_ids = []
        self._global_ids = []
        logger.info("所有记忆已清除")

    def _write_json_file(self, path: Path, memories: list[dict[str, Any]]) -> None:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            content = json.dumps(memories, ensure_ascii=False, indent=2)
            lock_path = str(path) + ".lock"
            with FileLock(lock_path, is_singleton=True):
                atomic_write(path, content)
        except OSError:
            logger.exception("保存记忆文件失败", path=str(path))
