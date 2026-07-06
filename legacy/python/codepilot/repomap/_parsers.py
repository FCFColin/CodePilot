"""RepoMap tree-sitter 解析器。

使用 tree-sitter 解析 Python 源码，提取类与函数符号。
兼容 Python binding 与 C binding 两种 tree-sitter 接口。
"""

from __future__ import annotations

from typing import Any

import structlog

from codepilot.repomap.symbols import Symbol

logger = structlog.get_logger(__name__)

# tree-sitter 节点类型 → 符号 kind 映射
_SYMBOL_NODE_TYPES: dict[str, str] = {
    "class_definition": "class",
    "function_definition": "def",
    "method_definition": "def",
}


def parse_python(source: str) -> list[Symbol]:
    """使用 tree-sitter 解析 Python 源码，提取类与函数符号。

    解析失败时返回空列表（不抛异常）。
    """
    try:
        from tree_sitter_language_pack import get_parser
    except Exception as e:  # pragma: no cover
        logger.debug("tree-sitter 不可用", error=str(e))
        return []

    try:
        parser = get_parser("python")
        try:
            tree = parser.parse(source)
        except TypeError:  # pragma: no cover
            tree = parser.parse(bytes(source, "utf-8"))  # type: ignore[arg-type]
    except Exception as e:
        logger.debug("tree-sitter 解析失败", error=str(e), file_len=len(source))
        return []

    symbols: list[Symbol] = []
    root = _tree_root(tree)
    if root is not None:
        _walk(root, symbols, source)
    return symbols


def _tree_root(tree: Any) -> Any:
    """获取 tree 的根节点（兼容 root_node 属性与方法）。"""
    root = getattr(tree, "root_node", None)
    if root is not None and not callable(root):
        return root
    root_fn = getattr(tree, "root_node", None)
    if callable(root_fn):
        try:
            return root_fn()
        except Exception:
            logger.warning("tree-sitter root_node() 调用失败")
            return None
    return None


def _walk(node: Any, symbols: list[Symbol], source: str) -> None:
    """递归遍历 AST，收集类与函数定义节点。"""
    kind = _node_kind(node)
    if kind in _SYMBOL_NODE_TYPES:
        name_node = _field_child(node, "name")
        if name_node is not None:
            name = _node_text(name_node, source)
            sym_kind = _SYMBOL_NODE_TYPES[kind]
            line = _node_start_row(node) + 1
            signature = _extract_signature(node, source)
            symbols.append(
                Symbol(
                    name=name,
                    kind=sym_kind,
                    line=line,
                    signature=signature,
                )
            )
    for child in _node_children(node):
        _walk(child, symbols, source)


def _extract_signature(node: Any, source: str) -> str:
    """提取符号签名（函数参数列表或类基类列表）。"""
    kind = _node_kind(node)
    try:
        if kind == "function_definition":
            params = _field_child(node, "parameters")
            if params is not None:
                return _node_text(params, source)
        elif kind == "class_definition":
            supers = _field_child(node, "superclasses")
            if supers is not None:
                return _node_text(supers, source)
    except Exception:
        logger.warning("tree-sitter extract_signature 失败")
        return ""
    return ""


# ------------------------------------------------------------------
# tree-sitter 节点兼容层（同时支持 Python binding 与 C binding）
# ------------------------------------------------------------------


def _node_kind(node: Any) -> str:
    """获取节点类型名（兼容 type 属性与 kind() 方法）。"""
    kind = getattr(node, "type", None)
    if isinstance(kind, str):
        return kind
    kind_fn = getattr(node, "kind", None)
    if callable(kind_fn):
        try:
            result = kind_fn()
            if isinstance(result, str):
                return result
        except Exception:
            logger.warning("tree-sitter kind() 调用失败")
            return ""
    return ""


def _field_child(node: Any, field_name: str) -> Any:
    """按字段名获取子节点。"""
    fn = getattr(node, "child_by_field_name", None)
    if not callable(fn):
        return None
    try:
        return fn(field_name)
    except Exception:
            logger.warning("tree-sitter child_by_field_name 调用失败")
            return None


def _node_children(node: Any) -> list[Any]:
    """获取子节点列表（兼容 children 属性与 child(i) 方法）。"""
    children = getattr(node, "children", None)
    if isinstance(children, list):
        return children
    count_fn = getattr(node, "child_count", None)
    child_fn = getattr(node, "child", None)
    if callable(count_fn) and callable(child_fn):
        try:
            count = count_fn()
            return [child_fn(i) for i in range(int(count))]
        except Exception:
            logger.warning("tree-sitter node_children 调用失败")
            return []
    return []


def _node_start_row(node: Any) -> int:
    """获取节点起始行号（0-based）。"""
    sp = getattr(node, "start_point", None)
    if isinstance(sp, tuple) and sp:
        return int(sp[0])
    pos_fn = getattr(node, "start_position", None)
    if callable(pos_fn):
        try:
            pos = pos_fn()
            row = getattr(pos, "row", None)
            if isinstance(row, int):
                return row
            if isinstance(pos, tuple) and pos:
                return int(pos[0])
        except Exception:
            logger.warning("tree-sitter start_position 调用失败")
            return 0
    return 0


def _node_text(node: Any, source: str) -> str:
    """安全提取 tree-sitter 节点文本。"""
    start_fn = getattr(node, "start_byte", None)
    end_fn = getattr(node, "end_byte", None)
    if callable(start_fn) and callable(end_fn):
        try:
            start = int(start_fn())
            end = int(end_fn())
            return source[start:end]
        except (TypeError, ValueError, OSError):  # pragma: no cover
            pass
    text = getattr(node, "text", None)  # pragma: no cover
    if isinstance(text, bytes):  # pragma: no cover
        return text.decode("utf-8", errors="replace")
    if isinstance(text, str):  # pragma: no cover
        return text
    return ""  # pragma: no cover


__all__ = ["parse_python"]
