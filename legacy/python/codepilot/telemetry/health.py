"""健康检查端点。通过 unix socket 提供 /health 和 /ready 端点。"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Any

import structlog

logger = structlog.get_logger(__name__)

# 默认 socket 路径
_HEALTH_SOCKET_PATH = "/tmp/codepilot-health.sock"  # Windows 上会 fallback 到 TCP


async def _handle_health(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """处理健康检查请求。"""
    try:
        data = await asyncio.wait_for(reader.read(1024), timeout=5.0)
        path = data.decode("utf-8", errors="replace").split(" ")[1] if data else "/"

        status = 200
        body: dict[str, Any] = {"status": "ok", "service": "codepilot-cli"}

        if path == "/ready":
            body["ready"] = True

        response = json.dumps(body, ensure_ascii=False)
        writer.write(f"HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {len(response)}\r\n\r\n{response}".encode())
    except Exception as e:
        logger.warning("Health check error", error=str(e))
    finally:
        writer.close()


async def start_health_server(socket_path: str | None = None) -> None:
    """启动健康检查 HTTP 服务器。

    优先使用 unix socket (Linux/macOS)，回退到 TCP localhost:9199 (Windows)。
    仅监听 localhost。
    """
    path = socket_path or _HEALTH_SOCKET_PATH

    # 清理残留 socket 文件
    if os.name != "nt":  # Unix
        try:
            if os.path.exists(path):
                os.unlink(path)
            server = await asyncio.start_unix_server(_handle_health, path)
            logger.info("Health check Unix socket 已启动", path=path)
        except OSError:
            server = await asyncio.start_server(_handle_health, "127.0.0.1", 9199)
            logger.info("Health check TCP 已启动（回退）", port=9199)
    else:  # Windows
        server = await asyncio.start_server(_handle_health, "127.0.0.1", 9199)
        logger.info("Health check TCP 已启动", port=9199)

    async with server:
        await server.serve_forever()
