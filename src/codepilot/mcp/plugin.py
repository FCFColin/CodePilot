from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.app import App


def register(app: "App") -> None:
    from codepilot.mcp.client import MCPClientManager

    app.mcp_manager = MCPClientManager(
        server_configs=app.config.mcp_servers,
        audit_logger=app._audit_logger,
    )