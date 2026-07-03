"""迁移 CI 测试。

企业理由：迁移代码本身需要测试，确保升级路径正确。
CI 中应运行迁移测试，验证 schema 版本链的完整性和回滚能力。

测试策略：
1. 创建 v0 数据 → 迁移到 v1 → 验证字段完整性
2. v1 数据 → 回滚到 v0 → 验证字段完整性
3. 迁移幂等性：已迁移数据再次迁移不应变更
"""

from __future__ import annotations

from typing import Any

from codepilot_foundation.migrations import (
    AUDIT_MIGRATIONS,
    AUDIT_ROLLBACKS,
    MEMORY_MIGRATIONS,
    MEMORY_ROLLBACKS,
    SESSION_MIGRATIONS,
    SESSION_ROLLBACKS,
    migrate,
    rollback,
)

# ============================================================================
# Session 迁移测试
# ============================================================================


class TestSessionMigrations:
    """Session schema 迁移测试。"""

    def test_v0_to_v1_adds_schema_version(self) -> None:
        """v0 → v1 迁移添加 schema_version 字段。"""
        v0_data: dict[str, Any] = {
            "session_id": "abc123",
            "messages": [{"role": "user", "content": "hello"}],
            "provider": "openai",
        }
        v1_data = migrate(v0_data, SESSION_MIGRATIONS, target_version=1)
        assert v1_data["schema_version"] == 1
        # 原始字段保留
        assert v1_data["session_id"] == "abc123"
        assert v1_data["messages"] == [{"role": "user", "content": "hello"}]
        assert v1_data["provider"] == "openai"

    def test_v1_to_v0_removes_schema_version(self) -> None:
        """v1 → v0 回滚移除 schema_version 字段。"""
        v1_data: dict[str, Any] = {
            "session_id": "abc123",
            "schema_version": 1,
            "messages": [],
        }
        v0_data = rollback(v1_data, SESSION_ROLLBACKS, target_version=0)
        assert "schema_version" not in v0_data
        assert v0_data["session_id"] == "abc123"

    def test_migrate_idempotent(self) -> None:
        """已迁移数据再次迁移不应变更。"""
        v1_data: dict[str, Any] = {
            "session_id": "abc",
            "schema_version": 1,
        }
        result = migrate(v1_data, SESSION_MIGRATIONS, target_version=1)
        assert result == v1_data

    def test_rollback_idempotent(self) -> None:
        """已回滚数据再次回滚不应变更。"""
        v0_data: dict[str, Any] = {
            "session_id": "abc",
        }
        result = rollback(v0_data, SESSION_ROLLBACKS, target_version=0)
        assert result == v0_data

    def test_roundtrip_preserves_data(self) -> None:
        """迁移→回滚往返保留所有原始数据。"""
        original: dict[str, Any] = {
            "session_id": "test-session",
            "messages": [{"role": "user", "content": "test"}],
            "provider": "openai",
            "model": "gpt-4o",
            "start_time": "2026-06-25T10:00:00Z",
        }
        migrated = migrate(dict(original), SESSION_MIGRATIONS, target_version=1)
        assert migrated["schema_version"] == 1

        rolled_back = rollback(dict(migrated), SESSION_ROLLBACKS, target_version=0)
        assert "schema_version" not in rolled_back
        for key, value in original.items():
            assert rolled_back[key] == value

    def test_migrate_empty_dict(self) -> None:
        """空字典迁移不崩溃。"""
        result = migrate({}, SESSION_MIGRATIONS, target_version=1)
        assert result.get("schema_version") == 1

    def test_rollback_empty_dict(self) -> None:
        """空字典回滚不崩溃。"""
        result = rollback({}, SESSION_ROLLBACKS, target_version=0)
        assert "schema_version" not in result


# ============================================================================
# Audit 迁移测试
# ============================================================================


class TestAuditMigrations:
    """Audit schema 迁移测试。"""

    def test_v0_to_v1(self) -> None:
        """v0 → v1 迁移添加 schema_version。"""
        v0: dict[str, Any] = {
            "event_type": "tool_call",
            "tool_name": "write_file",
            "timestamp": "2026-06-25T10:00:00Z",
        }
        v1 = migrate(v0, AUDIT_MIGRATIONS, target_version=1)
        assert v1["schema_version"] == 1
        assert v1["event_type"] == "tool_call"

    def test_v1_to_v0(self) -> None:
        """v1 → v0 回滚移除 schema_version。"""
        v1: dict[str, Any] = {
            "event_type": "tool_call",
            "schema_version": 1,
        }
        v0 = rollback(v1, AUDIT_ROLLBACKS, target_version=0)
        assert "schema_version" not in v0
        assert v0["event_type"] == "tool_call"

    def test_roundtrip(self) -> None:
        """往返保留数据。"""
        original: dict[str, Any] = {
            "event_type": "security_blocked",
            "reason": "path escape",
            "timestamp": "2026-06-25T12:00:00Z",
        }
        migrated = migrate(dict(original), AUDIT_MIGRATIONS, target_version=1)
        rolled_back = rollback(dict(migrated), AUDIT_ROLLBACKS, target_version=0)
        for key, value in original.items():
            assert rolled_back[key] == value


# ============================================================================
# Memory 迁移测试
# ============================================================================


class TestMemoryMigrations:
    """Memory schema 迁移测试。"""

    def test_v0_to_v1(self) -> None:
        """v0 → v1 迁移添加 schema_version。"""
        v0: dict[str, Any] = {
            "workspace": ".",
            "text": "This is a Django project",
        }
        v1 = migrate(v0, MEMORY_MIGRATIONS, target_version=1)
        assert v1["schema_version"] == 1
        assert v1["text"] == "This is a Django project"

    def test_v1_to_v0(self) -> None:
        """v1 → v0 回滚移除 schema_version。"""
        v1: dict[str, Any] = {
            "workspace": ".",
            "text": "memory",
            "schema_version": 1,
        }
        v0 = rollback(v1, MEMORY_ROLLBACKS, target_version=0)
        assert "schema_version" not in v0
        assert v0["text"] == "memory"

    def test_roundtrip(self) -> None:
        """往返保留数据。"""
        original: dict[str, Any] = {
            "workspace": "/project",
            "text": "Important note",
            "created_at": "2026-06-25T00:00:00Z",
        }
        migrated = migrate(dict(original), MEMORY_MIGRATIONS, target_version=1)
        rolled_back = rollback(dict(migrated), MEMORY_ROLLBACKS, target_version=0)
        for key, value in original.items():
            assert rolled_back[key] == value


# ============================================================================
# 多版本迁移链测试（为未来版本扩展做准备）
# ============================================================================


class TestMigrationChain:
    """多版本迁移链测试。"""

    def test_migrate_to_higher_target_no_crash(self) -> None:
        """目标版本高于已有迁移函数时不崩溃。"""
        data: dict[str, Any] = {"some_field": "value"}
        # target_version=99 但只有 v0→v1 的迁移函数
        result = migrate(data, SESSION_MIGRATIONS, target_version=99)
        # 应迁移到最高可用版本（1）
        assert result.get("schema_version") == 1

    def test_rollback_to_lower_target_no_crash(self) -> None:
        """目标版本低于已有回滚函数时不崩溃。"""
        data: dict[str, Any] = {"some_field": "value", "schema_version": 1}
        result = rollback(data, SESSION_ROLLBACKS, target_version=-1)
        # 应回滚到最低版本（0）
        assert "schema_version" not in result
