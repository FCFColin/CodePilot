"""RepoMap 引用图构建与排序。

从 file_symbols 构建文件间引用图，运行 PageRank 排序，
并按查询相关性重新排序文件。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import structlog

from codepilot.repomap.symbols import Symbol

logger = structlog.get_logger(__name__)


def rank_files(file_symbols: dict[Path, list[Symbol]]) -> dict[Path, float]:
    """构建文件间引用图并运行 PageRank。

    若文件 A 定义的符号在文件 B 内容中被引用，则添加 A -> B 的边。
    networkx 不可用或图算法失败时回退到均匀分数。
    """
    try:
        import networkx as nx
    except Exception as e:
        logger.debug("networkx 不可用，回退均匀排序", error=str(e))
        count = max(len(file_symbols), 1)
        return {f: 1.0 / count for f in file_symbols}

    graph: Any = nx.DiGraph()
    for f in file_symbols:
        graph.add_node(f)

    # 符号名 → 定义该符号的文件列表
    name_to_files: dict[str, list[Path]] = {}
    for f, syms in file_symbols.items():
        for s in syms:
            name_to_files.setdefault(s.name, []).append(f)

    # 扫描每个文件内容，发现符号引用并建边
    for f in file_symbols:
        try:
            content = f.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for name, def_files in name_to_files.items():
            if name in content:
                for df in def_files:
                    if df != f:
                        graph.add_edge(df, f)

    try:
        scores = nx.pagerank(graph)
        return dict(scores)
    except Exception as e:
        logger.debug("pagerank 失败，回退均匀排序", error=str(e))
        count = max(len(file_symbols), 1)
        return {f: 1.0 / count for f in file_symbols}


def order_for_query(
    file_symbols: dict[Path, list[Symbol]],
    scores: dict[Path, float],
    query: str,
) -> list[Path]:
    """按与 query 的相关性排序文件（相关度高的在前）。

    相关性：文件名匹配 +2，符号名匹配 +1；同相关度按 PageRank 排序。
    """
    query_lower = query.lower()
    keywords = [w for w in query_lower.split() if w]

    def relevance(f: Path) -> tuple[int, float]:
        score = scores.get(f, 0.0)
        rel = 0
        fname = f.name.lower()
        for kw in keywords:
            if kw in fname:
                rel += 2
        for s in file_symbols.get(f, []):
            for kw in keywords:
                if kw in s.name.lower():
                    rel += 1
        return (rel, score)

    return sorted(file_symbols.keys(), key=relevance, reverse=True)


__all__ = ["rank_files", "order_for_query"]
