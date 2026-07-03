"""migrations 扩展测试 - 覆盖遗漏的迁移路径与边界。"""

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


class TestMigrationNonDictEdgeCases:
    """migrate/rollback 边界输入。"""

    def test_migrate_already_at_target(self) -> None:
        data: dict[str, Any] = {"key": "val", "schema_version": 1}
        result = migrate(data, SESSION_MIGRATIONS, target_version=1)
        assert result == data

    def test_migrate_no_migration_for_version(self) -> None:
        data: dict[str, Any] = {"key": "val"}
        result = migrate(data, {}, target_version=5)
        assert result == {"key": "val"}

    def test_rollback_already_at_target(self) -> None:
        data: dict[str, Any] = {"key": "val"}
        result = rollback(data, SESSION_ROLLBACKS, target_version=0)
        assert result == data

    def test_rollback_no_rollback_for_version(self) -> None:
        data: dict[str, Any] = {"key": "val", "schema_version": 5}
        result = rollback(data, {}, target_version=0)
        assert result == {"key": "val", "schema_version": 5}

    def test_migrate_unknown_current_version(self) -> None:
        data: dict[str, Any] = {"key": "val", "schema_version": 99}
        result = migrate(data, SESSION_MIGRATIONS, target_version=100)
        assert result["schema_version"] == 99

    def test_rollback_to_version_above_current(self) -> None:
        data: dict[str, Any] = {"key": "val", "schema_version": 0}
        result = rollback(data, SESSION_ROLLBACKS, target_version=5)
        assert result["schema_version"] == 0

    def test_migrate_missing_migration_breaks_loop(self) -> None:
        partial_migrations = {0: lambda r: {**r, "schema_version": 1}}
        data: dict[str, Any] = {"key": "val"}
        result = migrate(data, partial_migrations, target_version=2)
        assert result["schema_version"] == 1


class TestMigrationsDataPreservation:
    """验证所有迁移类型的数据完整性。"""

    def test_session_audit_memory_independent(self) -> None:
        session_data: dict[str, Any] = {"session_id": "s1"}
        audit_data: dict[str, Any] = {"event_type": "test"}
        memory_data: dict[str, Any] = {"workspace": "."}

        s = migrate(session_data, SESSION_MIGRATIONS)
        a = migrate(audit_data, AUDIT_MIGRATIONS)
        m = migrate(memory_data, MEMORY_MIGRATIONS)

        assert s["schema_version"] == 1
        assert a["schema_version"] == 1
        assert m["schema_version"] == 1

        sr = rollback(s, SESSION_ROLLBACKS)
        ar = rollback(a, AUDIT_ROLLBACKS)
        mr = rollback(m, MEMORY_ROLLBACKS)

        assert "schema_version" not in sr
        assert "schema_version" not in ar
        assert "schema_version" not in mr

    def test_all_rollbacks_preserve_other_fields(self) -> None:
        for name, mig, roll in [
            ("session", SESSION_MIGRATIONS, SESSION_ROLLBACKS),
            ("audit", AUDIT_MIGRATIONS, AUDIT_ROLLBACKS),
            ("memory", MEMORY_MIGRATIONS, MEMORY_ROLLBACKS),
        ]:
            original: dict[str, Any] = {"field_a": "value_a", "field_b": 42}
            migrated = migrate(dict(original), mig)
            rolled = rollback(dict(migrated), roll)
            for k, v in original.items():
                assert rolled[k] == v, f"{name}: {k} not preserved"