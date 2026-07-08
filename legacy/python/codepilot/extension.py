"""
[已废弃] 本模块已废弃,不再维护。本文件为占位实现。

废弃原因: TS 端已通过 plugin 模块重新实现扩展注册与加载机制
废弃时间: 2026-07-07
替代实现: packages/core/src/plugin/ (registry.ts / manifest.ts / service.ts / validation.ts)
关联文档: docs/migration/deferred-items-tracker.md
关联 spec: .trae/specs/resolve-recorded-tech-debt (Phase 9: Python 端遗留技术债清理)
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from codepilot.app import App

ExtensionFactory = Callable[["App"], Any]


@dataclass
class ExtensionRegistry:
    _extensions: dict[str, ExtensionFactory] = field(default_factory=dict)

    def register(self, name: str, factory: ExtensionFactory) -> None:
        self._extensions[name] = factory

    def load(self, app: App) -> dict[str, Any]:
        from importlib.metadata import entry_points
        results: dict[str, Any] = {}
        eps = entry_points(group="codepilot.extensions")
        for ep in eps:
            factory = ep.load()
            results[ep.name] = factory(app)
        for name, factory in self._extensions.items():
            if name not in results:
                results[name] = factory(app)
        return results
