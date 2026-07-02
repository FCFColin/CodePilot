"""RepoMap 生成器。

基于 tree-sitter 解析工作区源文件，提取类与函数符号，用 networkx
构建文件间引用图并运行 PageRank 排序，生成紧凑的仓库结构摘要文本。

设计要点：
- 可选依赖：tree-sitter-language-pack 与 networkx 为可选依赖。
  is_available() 检测 tree-sitter 是否可导入；不可用时 build() 直接
  返回空字符串，不触发后续导入，不抛异常。
- SQLite 缓存：以「文件路径 + mtime」为键缓存解析结果，避免重复解析。
- token 预算：使用 TokenCounter 估算累计 token，超出 max_tokens 时停止追加。
- 异常静默：所有解析/图算法异常被捕获，返回已生成部分或空字符串。
"""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

import structlog

from codepilot.context.token_counter import TokenCounter
from codepilot.repomap._cache import RepoCache
from codepilot.repomap._parsers import parse_python
from codepilot.repomap._ranking import order_for_query, rank_files
from codepilot.repomap.symbols import Symbol

logger = structlog.get_logger(__name__)

# 遍历时忽略的目录名
_IGNORED_DIRS: frozenset[str] = frozenset(
    {".git", "__pycache__", ".venv", "node_modules", "dist", ".codepilot"}
)

_GIT_PATH: str | None = None


def _get_git_path() -> str:
    global _GIT_PATH
    if _GIT_PATH is None:
        _GIT_PATH = shutil.which("git") or "git"
    return _GIT_PATH


class RepoMapper:
    """仓库结构摘要生成器。

    依赖注入：所有外部依赖通过构造函数传入；不依赖全局状态。
    可选依赖缺失时降级为空输出，不抛异常。
    """

    def __init__(
        self,
        workspace_root: Path,
        max_tokens: int = 1024,
        cache_db: Path | None = None,
    ) -> None:
        """初始化 RepoMapper。"""
        self.workspace_root = workspace_root
        self.max_tokens = max_tokens
        if cache_db is None:
            cache_db = workspace_root / ".codepilot" / "repomap_cache.db"
        self._token_counter = TokenCounter()
        self._cache = RepoCache(cache_db)
        # 测试钩子：强制标记为不可用（不触发真实导入）
        self._force_unavailable: bool = False
        # 解析调用计数（用于测试验证缓存命中）
        self._parse_call_count: int = 0
        # 工作区级增量缓存（M05）：缓存 file_symbols + scores
        self._cached_signature: str | None = None
        self._cached_file_symbols: dict[Path, list[Symbol]] | None = None
        self._cached_scores: dict[Path, float] | None = None

    # ------------------------------------------------------------------
    # 可用性检测
    # ------------------------------------------------------------------

    def is_available(self) -> bool:
        """检测 tree-sitter-language-pack 是否可导入。"""
        if self._force_unavailable:
            return False
        try:
            import tree_sitter_language_pack  # noqa: F401
        except Exception:  # pragma: no cover
            return False
        return True

    # ------------------------------------------------------------------
    # 公共构建 API
    # ------------------------------------------------------------------

    def build(self, relevant_files: list[Path] | None = None) -> str:
        """生成仓库结构摘要。"""
        if not self.is_available():
            return ""
        try:
            return self._build_impl(relevant_files, query=None)
        except Exception as e:
            logger.warning("repomap build 失败", error=str(e))
            return ""

    def build_for_query(self, query: str) -> str:
        """生成与查询相关的仓库结构摘要。"""
        if not self.is_available():
            return ""
        try:
            return self._build_impl(None, query=query)
        except Exception as e:
            logger.warning("repomap build_for_query 失败", error=str(e))
            return ""

    # ------------------------------------------------------------------
    # 内部构建实现
    # ------------------------------------------------------------------

    def _compute_workspace_signature(self) -> str:
        """计算工作区状态签名（用于增量缓存）。"""
        git_path = _get_git_path()
        try:
            result = subprocess.run(
                [git_path, "rev-parse", "HEAD"],
                cwd=self.workspace_root,
                capture_output=True,
                text=True,
                timeout=5,
            )
            if result.returncode == 0:
                head_hash = result.stdout.strip()
                result2 = subprocess.run(
                    [git_path, "status", "--porcelain"],
                    cwd=self.workspace_root,
                    capture_output=True,
                    text=True,
                    timeout=5,
                )
                dirty = result2.stdout.strip() if result2.returncode == 0 else ""
                dirty_hash = hashlib.sha256(dirty.encode()).hexdigest()[:16]
                return f"git:{head_hash}:{dirty_hash}"
        except (OSError, subprocess.TimeoutExpired):
            pass
        h = hashlib.sha256()
        files = self._discover_files()
        for f in sorted(files):
            try:
                mtime = f.stat().st_mtime
                h.update(f"{f}|{mtime}".encode())
            except OSError:
                pass
        return f"files:{h.hexdigest()[:16]}"

    def _build_impl(
        self,
        relevant_files: list[Path] | None,
        query: str | None,
    ) -> str:
        """实际构建逻辑。"""
        if relevant_files is not None:
            files = [f for f in relevant_files if f.suffix == ".py" and f.exists()]
            file_symbols: dict[Path, list[Symbol]] = {}
            for f in files:
                syms = self._get_symbols(f)
                if syms is not None:
                    file_symbols[f] = syms
            if not file_symbols:
                return ""
            scores = rank_files(file_symbols)
        else:
            sig = self._compute_workspace_signature()
            if (
                sig == self._cached_signature
                and self._cached_file_symbols is not None
                and self._cached_scores is not None
            ):
                file_symbols = self._cached_file_symbols
                scores = self._cached_scores
                logger.debug("RepoMap 缓存命中", signature=sig)
            else:
                files = self._discover_files()
                file_symbols = {}
                for f in files:
                    syms = self._get_symbols(f)
                    if syms is not None:
                        file_symbols[f] = syms
                if not file_symbols:
                    return ""
                scores = rank_files(file_symbols)
                self._cached_signature = sig
                self._cached_file_symbols = file_symbols
                self._cached_scores = scores
                logger.debug("RepoMap 缓存重建", signature=sig, files=len(files))

        if query:
            ordered = order_for_query(file_symbols, scores, query)
        else:
            ordered = sorted(
                file_symbols.keys(),
                key=lambda p: scores.get(p, 0.0),
                reverse=True,
            )

        return self._render(ordered, file_symbols)

    def _discover_files(self) -> list[Path]:
        """遍历 workspace_root 下所有 .py 文件，忽略指定目录。"""
        files: list[Path] = []
        for root, dirs, filenames in os.walk(self.workspace_root):
            dirs[:] = [d for d in dirs if d not in _IGNORED_DIRS]
            for fn in filenames:
                if fn.endswith(".py"):
                    files.append(Path(root) / fn)
        return files

    # ------------------------------------------------------------------
    # 符号提取与缓存
    # ------------------------------------------------------------------

    def _get_symbols(self, file_path: Path) -> list[Symbol] | None:
        """获取文件符号列表（带 SQLite 缓存）。"""
        try:
            mtime = str(file_path.stat().st_mtime)
        except OSError:
            return None

        key = f"{file_path}|{mtime}"
        cached = self._cache.get(key)
        if cached is not None:
            return cached

        self._parse_call_count += 1
        try:
            source = file_path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None

        symbols = parse_python(source)
        self._cache.put(key, symbols)
        return symbols

    # ------------------------------------------------------------------
    # 文本渲染
    # ------------------------------------------------------------------

    def _render(
        self,
        ordered: list[Path],
        file_symbols: dict[Path, list[Symbol]],
    ) -> str:
        """按顺序生成紧凑文本，受 max_tokens 预算约束。"""
        lines: list[str] = []
        current_tokens = 0

        for f in ordered:
            syms = file_symbols.get(f, [])
            try:
                rel = f.relative_to(self.workspace_root)
                path_str = str(rel)
            except ValueError:
                path_str = str(f)

            entry_lines = [path_str]
            for s in syms:
                entry_lines.append(f"  {s.kind} {s.name}{s.signature}: ...")
            entry = "\n".join(entry_lines) + "\n"

            entry_tokens = self._token_counter.count_text(entry)
            if lines and current_tokens + entry_tokens > self.max_tokens:
                break
            lines.append(entry)
            current_tokens += entry_tokens

        return "".join(lines)

    def close(self) -> None:
        """关闭缓存连接。"""
        self._cache.close()

    # ------------------------------------------------------------------
    # 向后兼容：委托到 _ranking 模块（供测试使用）
    # ------------------------------------------------------------------

    def _rank_files(self, file_symbols: dict[Path, list[Symbol]]) -> dict[Path, float]:
        return rank_files(file_symbols)

    def _order_for_query(
        self,
        file_symbols: dict[Path, list[Symbol]],
        scores: dict[Path, float],
        query: str,
    ) -> list[Path]:
        return order_for_query(file_symbols, scores, query)

    # ------------------------------------------------------------------
    # 向后兼容：委托到 _parsers 模块（供测试使用）
    # ------------------------------------------------------------------

    @staticmethod
    def _node_kind(node: Any) -> str:
        from codepilot.repomap._parsers import _node_kind

        return _node_kind(node)

    @staticmethod
    def _field_child(node: Any, field_name: str) -> Any:
        from codepilot.repomap._parsers import _field_child

        return _field_child(node, field_name)

    @staticmethod
    def _node_children(node: Any) -> list[Any]:
        from codepilot.repomap._parsers import _node_children

        return _node_children(node)

    @staticmethod
    def _node_start_row(node: Any) -> int:
        from codepilot.repomap._parsers import _node_start_row

        return _node_start_row(node)

    @staticmethod
    def _node_text(node: Any, source: str) -> str:
        from codepilot.repomap._parsers import _node_text

        return _node_text(node, source)

    @staticmethod
    def _tree_root(tree: Any) -> Any:
        from codepilot.repomap._parsers import _tree_root

        return _tree_root(tree)

    def _walk(self, node: Any, symbols: list[Symbol], source: str) -> None:
        from codepilot.repomap._parsers import _walk

        _walk(node, symbols, source)

    def _extract_signature(self, node: Any, source: str) -> str:
        from codepilot.repomap._parsers import _extract_signature

        return _extract_signature(node, source)

    def __enter__(self) -> RepoMapper:
        return self

    def __exit__(self, *args: Any) -> None:
        self.close()


__all__ = ["RepoMapper", "Symbol"]
