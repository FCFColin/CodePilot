"""LSP 代码导航工具集。

提供 goto_definition、hover、find_references、workspace_symbols 四个工具。
依赖 LSPManager（multilspy 可选依赖），不可用时返回降级提示。

参考：langcli（完整 LSP 子系统）、cline（VSCode 诊断集成）。
"""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

import structlog
from pydantic import BaseModel, Field

from codepilot_tools._base import BaseTool
from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools.registry import ToolResult

logger = structlog.get_logger(__name__)


@runtime_checkable
class LSPManagerProtocol(Protocol):
    """LSP 管理器协议，LSPManager 实现此协议。"""

    @property
    def available(self) -> bool: ...

    async def goto_definition(
        self, file_path: str, line: int, column: int
    ) -> list[Any]: ...

    async def hover(
        self, file_path: str, line: int, column: int
    ) -> str | None: ...

    async def find_references(
        self, file_path: str, line: int, column: int
    ) -> list[Any]: ...

    async def workspace_symbols(self, query: str) -> list[dict[str, Any]]: ...


class LSPBaseTool(BaseTool):
    """LSP 工具基类，封装公共的 LSP 可用性检查。"""

    readonly = True
    idempotent = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    _LSP_UNAVAILABLE_MSG = (
        "LSP 功能不可用（multilspy 未安装）。"
        "请安装 multilspy: pip install multilspy"
    )

    def __init__(self, lsp_manager: LSPManagerProtocol | None = None) -> None:
        self._lsp = lsp_manager

    def _check_lsp(self) -> ToolResult | None:
        if self._lsp is None or not self._lsp.available:
            return ToolResult.fail(self._LSP_UNAVAILABLE_MSG)
        return None


# ============================================================================
# goto_definition 工具
# ============================================================================


class GotoDefinitionParams(BaseModel):
    """goto_definition 工具参数。"""

    file_path: str = Field(description="文件路径")
    line: int = Field(ge=0, description="行号（0-based）")
    column: int = Field(ge=0, description="列号（0-based）")


class GotoDefinitionTool(LSPBaseTool):
    """跳转到符号定义位置。"""

    name = "goto_definition"
    params_model = GotoDefinitionParams
    description = (
        "跳转到指定文件中某个符号的定义位置。"
        "需要提供文件路径、行号和列号（均为 0-based）。"
        "返回定义所在文件和位置。"
    )

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        lsp_err = self._check_lsp()
        if lsp_err:
            return lsp_err

        file_path = arguments["file_path"]
        line = arguments["line"]
        column = arguments["column"]

        locations = await self._lsp.goto_definition(file_path, line, column)
        if not locations:
            return ToolResult.ok("未找到定义位置")

        lines: list[str] = [f"找到 {len(locations)} 个定义位置:"]
        for i, loc in enumerate(locations, 1):
            d = loc.to_dict() if hasattr(loc, "to_dict") else loc
            lines.append(
                f"  {i}. {d['file_path']}:{d['line']}:{d['column']}"
            )
        return ToolResult.ok("\n".join(lines))


# ============================================================================
# hover 工具
# ============================================================================


class HoverParams(BaseModel):
    """hover 工具参数。"""

    file_path: str = Field(description="文件路径")
    line: int = Field(ge=0, description="行号（0-based）")
    column: int = Field(ge=0, description="列号（0-based）")


class HoverTool(BaseTool):
    """获取符号的悬停信息（类型、文档等）。"""

    name = "hover"
    params_model = HoverParams
    readonly = True
    idempotent = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "获取指定文件中某个位置的悬停信息，"
        "包括类型签名、文档字符串等。"
        "需要提供文件路径、行号和列号（均为 0-based）。"
    )

    def __init__(self, lsp_manager: LSPManagerProtocol | None = None) -> None:
        self._lsp = lsp_manager

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        if self._lsp is None or not self._lsp.available:
            return ToolResult.fail(
                "LSP 功能不可用（multilspy 未安装）。"
                "请安装 multilspy: pip install multilspy"
            )

        file_path = arguments["file_path"]
        line = arguments["line"]
        column = arguments["column"]

        info = await self._lsp.hover(file_path, line, column)
        if info is None:
            return ToolResult.ok("该位置无悬停信息")
        return ToolResult.ok(info)


# ============================================================================
# find_references 工具
# ============================================================================


class FindReferencesParams(BaseModel):
    """find_references 工具参数。"""

    file_path: str = Field(description="文件路径")
    line: int = Field(ge=0, description="行号（0-based）")
    column: int = Field(ge=0, description="列号（0-based）")


class FindReferencesTool(BaseTool):
    """查找符号的所有引用位置。"""

    name = "find_references"
    params_model = FindReferencesParams
    readonly = True
    idempotent = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "查找指定文件中某个符号在整个工作区的所有引用位置。"
        "需要提供文件路径、行号和列号（均为 0-based）。"
    )

    def __init__(self, lsp_manager: LSPManagerProtocol | None = None) -> None:
        self._lsp = lsp_manager

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        if self._lsp is None or not self._lsp.available:
            return ToolResult.fail(
                "LSP 功能不可用（multilspy 未安装）。"
                "请安装 multilspy: pip install multilspy"
            )

        file_path = arguments["file_path"]
        line = arguments["line"]
        column = arguments["column"]

        locations = await self._lsp.find_references(file_path, line, column)
        if not locations:
            return ToolResult.ok("未找到引用")

        lines: list[str] = [f"找到 {len(locations)} 个引用:"]
        for i, loc in enumerate(locations, 1):
            d = loc.to_dict() if hasattr(loc, "to_dict") else loc
            lines.append(
                f"  {i}. {d['file_path']}:{d['line']}:{d['column']}"
            )
        return ToolResult.ok("\n".join(lines))


# ============================================================================
# workspace_symbols 工具
# ============================================================================


class WorkspaceSymbolsParams(BaseModel):
    """workspace_symbols 工具参数。"""

    query: str = Field(description="符号搜索查询字符串")


class WorkspaceSymbolsTool(BaseTool):
    """搜索工作区中的符号。"""

    name = "workspace_symbols"
    params_model = WorkspaceSymbolsParams
    readonly = True
    idempotent = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "在整个工作区中搜索符号（函数、类、变量等）。"
        "支持模糊匹配。返回符号名称、类型和位置。"
    )

    def __init__(self, lsp_manager: LSPManagerProtocol | None = None) -> None:
        self._lsp = lsp_manager

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        if self._lsp is None or not self._lsp.available:
            return ToolResult.fail(
                "LSP 功能不可用（multilspy 未安装）。"
                "请安装 multilspy: pip install multilspy"
            )

        query = arguments["query"]
        if not query or not query.strip():
            return ToolResult.fail("query 参数不能为空")

        symbols = await self._lsp.workspace_symbols(query)
        if not symbols:
            return ToolResult.ok("未找到匹配的符号")

        # 符号 kind 映射（LSP SymbolKind 枚举）
        _kind_names: dict[int, str] = {
            1: "File", 2: "Module", 3: "Namespace", 4: "Package",
            5: "Class", 6: "Method", 7: "Property", 8: "Field",
            9: "Constructor", 10: "Enum", 11: "Interface", 12: "Function",
            13: "Variable", 14: "Constant", 15: "String", 16: "Number",
            17: "Boolean", 18: "Array", 19: "Object", 20: "Key",
            21: "Null", 22: "EnumMember", 23: "Struct", 24: "Event",
            25: "Operator", 26: "TypeParameter",
        }

        lines: list[str] = [f"找到 {len(symbols)} 个符号:"]
        for i, sym in enumerate(symbols[:50], 1):
            kind = _kind_names.get(sym.get("kind", 0), "Unknown")
            lines.append(
                f"  {i}. [{kind}] {sym['name']} "
                f"({sym.get('file_path', '?')}:{sym.get('line', 0)})"
            )
        if len(symbols) > 50:
            lines.append(f"  ... 还有 {len(symbols) - 50} 个结果")
        return ToolResult.ok("\n".join(lines))


__all__ = [
    "GotoDefinitionTool",
    "HoverTool",
    "FindReferencesTool",
    "WorkspaceSymbolsTool",
]
