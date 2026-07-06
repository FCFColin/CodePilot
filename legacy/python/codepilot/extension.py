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
