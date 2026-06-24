"""数据 schema 迁移注册表。"""

from __future__ import annotations

from typing import Any

# Session migrations
SESSION_MIGRATIONS: dict[int, callable] = {
    # v0 → v1: add schema_version field
    0: lambda record: {**record, "schema_version": 1},
}

# Audit migrations
AUDIT_MIGRATIONS: dict[int, callable] = {
    0: lambda record: {**record, "schema_version": 1},
}

# Memory migrations
MEMORY_MIGRATIONS: dict[int, callable] = {
    0: lambda entry: {**entry, "schema_version": 1},
}


def migrate(
    data: dict[str, Any],
    migrations: dict[int, callable],
    target_version: int = 1,
) -> dict[str, Any]:
    """Apply migration chain to bring data to target version."""
    current_version = data.get("schema_version", 0)
    while current_version < target_version:
        migrator = migrations.get(current_version)
        if migrator is None:
            break
        data = migrator(data)
        current_version = data.get("schema_version", current_version + 1)
    return data
