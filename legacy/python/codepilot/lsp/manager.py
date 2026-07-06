"""LSP 管理器。

使用 multilspy 作为多语言 LSP 客户端，支持 Python/JS/TS/Go/Rust 等。
multilspy 不可用时所有操作返回错误提示，降级到 diagnose 工具。

参考：langcli（完整 LSP 子系统）、cline（VSCode 诊断集成）。
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import structlog

logger = structlog.get_logger(__name__)

# multilspy 可选依赖
_MULTILSPY_AVAILABLE = False
try:
    from multilspy import LanguageServer, SyncLanguageServer
    from multilspy.multilspy_config import LanguageServerConfig
    from multilspy.lsp_protocol_handler.lsp_types import (
        Position as LSPPosition,
    )

    _MULTILSPY_AVAILABLE = True
except Exception as e:  # pragma: no cover
    logger.debug("multilspy 不可用，LSP 功能将降级", error=str(e))


# 语言到 multilspy 语言名的映射
_LANGUAGE_MAP: dict[str, str] = {
    ".py": "python",
    ".js": "javascript",
    ".ts": "typescript",
    ".jsx": "typescript",
    ".tsx": "typescript",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".c": "c",
    ".cpp": "cpp",
    ".cs": "csharp",
    ".rb": "ruby",
}

# 请求超时（秒）
_REQUEST_TIMEOUT = 30


class LSPDiagnostic:
    """LSP 诊断信息。"""

    __slots__ = ("file_path", "line", "column", "severity", "source", "message")

    def __init__(
        self,
        file_path: str,
        line: int,
        column: int,
        severity: str,
        source: str,
        message: str,
    ) -> None:
        self.file_path = file_path
        self.line = line
        self.column = column
        self.severity = severity
        self.source = source
        self.message = message

    def __repr__(self) -> str:
        return (
            f"LSPDiagnostic({self.file_path}:{self.line}:{self.column} "
            f"[{self.severity}] {self.source}: {self.message})"
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "file_path": self.file_path,
            "line": self.line,
            "column": self.column,
            "severity": self.severity,
            "source": self.source,
            "message": self.message,
        }


class LSPLocation:
    """LSP 位置信息（用于 goto_definition / references 结果）。"""

    __slots__ = ("file_path", "line", "column", "end_line", "end_column")

    def __init__(
        self,
        file_path: str,
        line: int,
        column: int,
        end_line: int = 0,
        end_column: int = 0,
    ) -> None:
        self.file_path = file_path
        self.line = line
        self.column = column
        self.end_line = end_line
        self.end_column = end_column

    def __repr__(self) -> str:
        return f"LSPLocation({self.file_path}:{self.line}:{self.column})"

    def to_dict(self) -> dict[str, Any]:
        return {
            "file_path": self.file_path,
            "line": self.line,
            "column": self.column,
            "end_line": self.end_line,
            "end_column": self.end_column,
        }


class LSPManager:
    """多语言 LSP 管理器。

    管理多语言 LSP server 生命周期，按文件扩展名自动选择对应 server。
    使用 multilspy 作为底层 LSP 客户端，支持 Python/JS/TS/Go/Rust 等。

    multilspy 不可用时，所有操作返回 None 并记录警告。
    """

    def __init__(self, workspace_root: str | Path) -> None:
        """初始化 LSPManager。

        Args:
            workspace_root: 工作区根目录。
        """
        self.workspace_root = str(Path(workspace_root).resolve())
        self._servers: dict[str, Any] = {}
        self._diagnostics: dict[str, list[LSPDiagnostic]] = {}
        self._lock = asyncio.Lock()
        self._available = _MULTILSPY_AVAILABLE
        if not self._available:
            logger.info(
                "LSPManager 初始化：multilspy 不可用，LSP 功能将降级",
            )

    @property
    def available(self) -> bool:
        """返回 LSP 功能是否可用。"""
        return self._available

    @staticmethod
    def get_language(file_path: str) -> str | None:
        """根据文件扩展名返回语言名。

        Args:
            file_path: 文件路径。

        Returns:
            语言名（如 "python"），不支持时返回 None。
        """
        suffix = Path(file_path).suffix.lower()
        return _LANGUAGE_MAP.get(suffix)

    def _get_or_create_server(self, language: str) -> Any | None:
        """获取或创建指定语言的 LSP server（同步接口）。

        multilspy 的 SyncLanguageServer 在 start() 时阻塞，
        因此通过 run_in_executor 避免阻塞事件循环。

        Returns:
            LanguageServer 实例，不可用时返回 None。
        """
        if not self._available:
            return None
        if language in self._servers:
            return self._servers[language]
        try:
            config = LanguageServerConfig(
                code_lsp_engine=False,
            )
            server = SyncLanguageServer(config, language, self.workspace_root)
            server.start()
            self._servers[language] = server
            logger.info("LSP server 已启动", language=language)
            return server
        except Exception as e:
            logger.warning("LSP server 启动失败", language=language, error=str(e))
            return None

    async def _with_server(
        self, file_path: str, operation: str, func: Any
    ) -> Any | None:
        """在 executor 中执行 LSP 操作。

        multilspy 的 SyncLanguageServer 是同步的，需通过 executor 执行。
        """
        language = self.get_language(file_path)
        if language is None:
            return None

        loop = asyncio.get_event_loop()

        def _do() -> Any:
            server = self._get_or_create_server(language)
            if server is None:
                return None
            try:
                abs_path = str(Path(file_path).resolve())
                return func(server, abs_path)
            except Exception as e:
                logger.warning(
                    "LSP 操作失败",
                    operation=operation,
                    file=file_path,
                    error=str(e),
                )
                return None

        try:
            return await asyncio.wait_for(
                loop.run_in_executor(None, _do),
                timeout=_REQUEST_TIMEOUT,
            )
        except TimeoutError:
            logger.warning("LSP 操作超时", operation=operation, file=file_path)
            return None

    async def goto_definition(
        self, file_path: str, line: int, column: int
    ) -> list[LSPLocation]:
        """跳转到定义。

        Args:
            file_path: 文件路径。
            line: 行号（0-based）。
            column: 列号（0-based）。

        Returns:
            定义位置列表，不可用时返回空列表。
        """
        if not self._available:
            return []

        def _op(server: Any, abs_path: str) -> list[LSPLocation]:
            result = server.request_definition(line, column, abs_path)
            locations: list[LSPLocation] = []
            if isinstance(result, list):
                for loc in result:
                    locations.append(
                        LSPLocation(
                            file_path=loc.get("uri", "").replace("file://", ""),
                            line=loc.get("range", {}).get("start", {}).get("line", 0),
                            column=loc.get("range", {}).get("start", {}).get("character", 0),
                            end_line=loc.get("range", {}).get("end", {}).get("line", 0),
                            end_column=loc.get("range", {}).get("end", {}).get("character", 0),
                        )
                    )
            return locations

        result = await self._with_server(file_path, "goto_definition", _op)
        return result or []

    async def hover(
        self, file_path: str, line: int, column: int
    ) -> str | None:
        """获取悬停信息。

        Args:
            file_path: 文件路径。
            line: 行号（0-based）。
            column: 列号（0-based）。

        Returns:
            悬停信息文本，不可用时返回 None。
        """
        if not self._available:
            return None

        def _op(server: Any, abs_path: str) -> str | None:
            result = server.request_hover(line, column, abs_path)
            if result is None:
                return None
            # Hover 可能包含 markdown 或纯文本
            contents = result.get("contents", {})
            if isinstance(contents, dict):
                return contents.get("value", "")
            if isinstance(contents, list):
                parts: list[str] = []
                for c in contents:
                    if isinstance(c, dict):
                        parts.append(c.get("value", ""))
                    elif isinstance(c, str):
                        parts.append(c)
                return "\n".join(parts)
            if isinstance(contents, str):
                return contents
            return str(contents) if contents else None

        return await self._with_server(file_path, "hover", _op)

    async def find_references(
        self, file_path: str, line: int, column: int
    ) -> list[LSPLocation]:
        """查找引用。

        Args:
            file_path: 文件路径。
            line: 行号（0-based）。
            column: 列号（0-based）。

        Returns:
            引用位置列表，不可用时返回空列表。
        """
        if not self._available:
            return []

        def _op(server: Any, abs_path: str) -> list[LSPLocation]:
            result = server.request_references(line, column, abs_path)
            locations: list[LSPLocation] = []
            if isinstance(result, list):
                for loc in result:
                    locations.append(
                        LSPLocation(
                            file_path=loc.get("uri", "").replace("file://", ""),
                            line=loc.get("range", {}).get("start", {}).get("line", 0),
                            column=loc.get("range", {}).get("start", {}).get("character", 0),
                            end_line=loc.get("range", {}).get("end", {}).get("line", 0),
                            end_column=loc.get("range", {}).get("end", {}).get("character", 0),
                        )
                    )
            return locations

        result = await self._with_server(file_path, "find_references", _op)
        return result or []

    async def workspace_symbols(self, query: str) -> list[dict[str, Any]]:
        """工作区符号搜索。

        Args:
            query: 搜索查询字符串。

        Returns:
            符号信息列表，不可用时返回空列表。
        """
        if not self._available:
            return []

        # workspace_symbols 需要一个 server（任一已启动的即可）
        # 优先使用 Python server
        language = "python"

        loop = asyncio.get_event_loop()

        def _do() -> list[dict[str, Any]]:
            server = self._get_or_create_server(language)
            if server is None:
                return []
            try:
                result = server.request_workspace_symbol(query)
                if isinstance(result, list):
                    symbols: list[dict[str, Any]] = []
                    for sym in result:
                        symbols.append(
                            {
                                "name": sym.get("name", ""),
                                "kind": sym.get("kind", 0),
                                "file_path": sym.get("location", {})
                                .get("uri", "")
                                .replace("file://", ""),
                                "line": sym.get("location", {})
                                .get("range", {})
                                .get("start", {})
                                .get("line", 0),
                                "column": sym.get("location", {})
                                .get("range", {})
                                .get("start", {})
                                .get("character", 0),
                            }
                        )
                    return symbols
                return []
            except Exception as e:
                logger.warning(
                    "LSP workspace_symbols 失败",
                    query=query,
                    error=str(e),
                )
                return []

        try:
            result = await asyncio.wait_for(
                loop.run_in_executor(None, _do),
                timeout=_REQUEST_TIMEOUT,
            )
            return result or []
        except TimeoutError:
            logger.warning("LSP workspace_symbols 超时", query=query)
            return []

    def get_diagnostics(self, file_path: str | None = None) -> list[LSPDiagnostic]:
        """获取诊断信息。

        Args:
            file_path: 指定文件路径，None 时返回所有诊断。

        Returns:
            诊断列表。
        """
        if file_path is not None:
            return self._diagnostics.get(file_path, [])
        all_diags: list[LSPDiagnostic] = []
        for diags in self._diagnostics.values():
            all_diags.extend(diags)
        return all_diags

    def update_diagnostics(
        self, file_path: str, diagnostics: list[LSPDiagnostic]
    ) -> None:
        """更新文件诊断信息。

        Args:
            file_path: 文件路径。
            diagnostics: 诊断列表。
        """
        self._diagnostics[file_path] = diagnostics
        logger.debug(
            "诊断已更新",
            file=file_path,
            count=len(diagnostics),
        )

    def get_new_diagnostics(
        self, file_path: str, new_diags: list[LSPDiagnostic]
    ) -> list[LSPDiagnostic]:
        """对比新旧诊断，返回新增的诊断（cline 的增量诊断模式）。

        Args:
            file_path: 文件路径。
            new_diags: 新诊断列表。

        Returns:
            新增的诊断列表（新有但旧无的）。
        """
        old_diags = self._diagnostics.get(file_path, [])
        old_keys = {
            (d.line, d.column, d.message) for d in old_diags
        }
        new_keys = [
            d for d in new_diags
            if (d.line, d.column, d.message) not in old_keys
        ]
        return new_keys

    async def shutdown(self) -> None:
        """关闭所有 LSP server。"""
        async with self._lock:
            for language, server in self._servers.items():
                try:
                    server.stop()
                    logger.info("LSP server 已关闭", language=language)
                except Exception as e:
                    logger.warning(
                        "LSP server 关闭失败",
                        language=language,
                        error=str(e),
                    )
            self._servers.clear()


__all__ = [
    "LSPDiagnostic",
    "LSPLocation",
    "LSPManager",
]
