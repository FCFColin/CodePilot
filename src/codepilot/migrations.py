"""数据 schema 迁移注册表。

企业理由：数据库迁移是软件演进的核心能力。每个 schema 版本变更都需要：
1. 向前迁移（Up）：将数据从旧版本升级到新版本
2. 回滚迁移（Down）：将数据从新版本回退到旧版本（修复有问题的迁移）

回滚能力是企业级数据库工程的标配——当迁移引入 bug 时，
能快速回退到上一版本，而非在生产环境手动修复数据。
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

# Session migrations: 向前迁移函数
SESSION_MIGRATIONS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {
    # v0 → v1: add schema_version field
    0: lambda record: {**record, "schema_version": 1},
}

# Session migrations: 回滚函数
SESSION_ROLLBACKS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {
    # v1 → v0: remove schema_version field
    1: lambda record: {k: v for k, v in record.items() if k != "schema_version"},
}

# Audit migrations
AUDIT_MIGRATIONS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {
    0: lambda record: {**record, "schema_version": 1},
}

AUDIT_ROLLBACKS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {
    1: lambda record: {k: v for k, v in record.items() if k != "schema_version"},
}

# Memory migrations
MEMORY_MIGRATIONS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {
    0: lambda entry: {**entry, "schema_version": 1},
}

MEMORY_ROLLBACKS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {
    1: lambda entry: {k: v for k, v in entry.items() if k != "schema_version"},
}


def migrate(
    data: dict[str, Any],
    migrations: dict[int, Callable[[dict[str, Any]], dict[str, Any]]],
    target_version: int = 1,
) -> dict[str, Any]:
    """Apply migration chain to bring data to target version.

    企业理由：向前迁移链式应用，每个版本迁移函数接收上一版本的数据，
    返回新版本的数据。版本号通过 schema_version 字段追踪。
    """
    current_version = data.get("schema_version", 0)
    while current_version < target_version:
        migrator = migrations.get(current_version)
        if migrator is None:
            break
        data = migrator(data)
        current_version = data.get("schema_version", current_version + 1)
    return data


def rollback(
    data: dict[str, Any],
    rollbacks: dict[int, Callable[[dict[str, Any]], dict[str, Any]]],
    target_version: int = 0,
) -> dict[str, Any]:
    """Apply rollback chain to bring data to target version (Down migration).

    企业理由：回滚能力是数据库迁移的安全网。当迁移引入 bug 时，
    能快速回退到上一版本。每个版本有对应的回滚函数，
    反向应用迁移链。

    Args:
        data: 当前版本的数据。
        rollbacks: 版本号到回滚函数的映射。
        target_version: 目标回退版本（默认 0）。

    Returns:
        回滚后的数据。
    """
    current_version = data.get("schema_version", 1)
    while current_version > target_version:
        rollback_fn = rollbacks.get(current_version)
        if rollback_fn is None:
            break
        data = rollback_fn(data)
        current_version = data.get("schema_version", current_version - 1)
    return data


__all__ = [
    "SESSION_MIGRATIONS",
    "SESSION_ROLLBACKS",
    "AUDIT_MIGRATIONS",
    "AUDIT_ROLLBACKS",
    "MEMORY_MIGRATIONS",
    "MEMORY_ROLLBACKS",
    "migrate",
    "rollback",
]
