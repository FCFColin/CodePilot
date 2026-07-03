from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.app import App

def register(app: App) -> None:
    from codepilot.telemetry import init_telemetry
    init_telemetry(app.config)
