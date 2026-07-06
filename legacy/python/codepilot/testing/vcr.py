"""VCR 录制回放管理器。

使用 vcrpy 录制和回放 HTTP 请求（主要是 LLM API 请求）。
vcrpy 不可用时降级为直通模式（不录制不回放）。

参考：cline（Provider VCR + gRPC 录制）、opencode（VCR HTTP 录制）。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal

import structlog

logger = structlog.get_logger(__name__)

# vcrpy 可选依赖
_VCRPY_AVAILABLE = False
try:
    import vcr

    _VCRPY_AVAILABLE = True
except Exception as e:  # pragma: no cover
    logger.debug("vcrpy 不可用，VCR 功能将降级", error=str(e))


# Cassette 模式
CassetteMode = Literal["record", "playback", "none"]


class VCRManager:
    """VCR 录制回放管理器。

    使用 vcrpy 录制 LLM API 请求/响应到 cassette 文件，
    支持回放以实现确定性测试。

    vcrpy 不可用时降级为直通模式（mode="none"）。

    Attributes:
        cassettes_dir: cassette 文件存储目录。
        mode: 当前录制模式。
    """

    def __init__(
        self,
        cassettes_dir: str | Path = "cassettes",
        mode: CassetteMode = "none",
    ) -> None:
        """初始化 VCRManager。

        Args:
            cassettes_dir: cassette 文件存储目录。
            mode: 录制模式 — "record"（录制新 cassette）、
                  "playback"（回放已有 cassette）、
                  "none"（直通，不录制不回放）。
        """
        self.cassettes_dir = Path(cassettes_dir)
        self.mode: CassetteMode = mode
        self._available = _VCRPY_AVAILABLE
        self._current_cassette: Any | None = None
        self._request_log: list[dict[str, Any]] = []

        if not self._available:
            logger.info(
                "VCRManager 初始化：vcrpy 不可用，VCR 功能将降级",
                mode=mode,
            )

    @property
    def available(self) -> bool:
        """返回 VCR 功能是否可用。"""
        return self._available

    def get_cassette_path(self, name: str) -> Path:
        """获取 cassette 文件路径。

        Args:
            name: cassette 名称。

        Returns:
            cassette 文件路径。
        """
        if not name.endswith(".yaml"):
            name = f"{name}.yaml"
        return self.cassettes_dir / name

    def start_recording(self, cassette_name: str) -> bool:
        """开始录制 HTTP 请求。

        Args:
            cassette_name: cassette 名称。

        Returns:
            是否成功开始录制。
        """
        if not self._available:
            logger.warning("vcrpy 不可用，无法录制")
            return False

        self.cassettes_dir.mkdir(parents=True, exist_ok=True)
        cassette_path = self.get_cassette_path(cassette_name)

        try:
            self._current_cassette = vcr.use_cassette(
                str(cassette_path),
                record_mode="new_episodes",
                filter_headers=["authorization", "x-api-key"],
            )
            self._current_cassette.__enter__()
            self.mode = "record"
            self._request_log.clear()
            logger.info("开始录制", cassette=cassette_name)
            return True
        except Exception as e:
            logger.warning("开始录制失败", cassette=cassette_name, error=str(e))
            return False

    def start_playback(self, cassette_name: str) -> bool:
        """开始回放 HTTP 请求。

        Args:
            cassette_name: cassette 名称。

        Returns:
            是否成功开始回放。
        """
        if not self._available:
            logger.warning("vcrpy 不可用，无法回放")
            return False

        cassette_path = self.get_cassette_path(cassette_name)
        if not cassette_path.exists():
            logger.warning("cassette 文件不存在", cassette=cassette_name)
            return False

        try:
            self._current_cassette = vcr.use_cassette(
                str(cassette_path),
                record_mode="none",  # 只回放，不录制
                filter_headers=["authorization", "x-api-key"],
            )
            self._current_cassette.__enter__()
            self.mode = "playback"
            logger.info("开始回放", cassette=cassette_name)
            return True
        except Exception as e:
            logger.warning("开始回放失败", cassette=cassette_name, error=str(e))
            return False

    def stop(self) -> list[dict[str, Any]]:
        """停止录制/回放。

        Returns:
            录制的请求日志（仅 record 模式有内容）。
        """
        if self._current_cassette is not None:
            try:
                self._current_cassette.__exit__(None, None, None)
            except Exception as e:
                logger.warning("停止 cassette 失败", error=str(e))
            self._current_cassette = None

        log = list(self._request_log)
        self.mode = "none"
        logger.info("VCR 已停止", requests=len(log))
        return log

    def log_request(
        self,
        method: str,
        url: str,
        status_code: int = 0,
        duration_ms: float = 0,
        **extra: Any,
    ) -> None:
        """记录请求信息（用于评估和调试）。

        Args:
            method: HTTP 方法。
            url: 请求 URL。
            status_code: 响应状态码。
            duration_ms: 请求耗时（毫秒）。
            **extra: 额外信息。
        """
        entry: dict[str, Any] = {
            "method": method,
            "url": url[:200],
            "status_code": status_code,
            "duration_ms": duration_ms,
        }
        entry.update(extra)
        self._request_log.append(entry)

    def list_cassettes(self) -> list[str]:
        """列出所有可用的 cassette。"""
        if not self.cassettes_dir.exists():
            return []
        return sorted(
            f.stem for f in self.cassettes_dir.glob("*.yaml")
        )

    def get_cassette_info(self, cassette_name: str) -> dict[str, Any] | None:
        """获取 cassette 信息。

        Args:
            cassette_name: cassette 名称。

        Returns:
            包含请求数等信息的字典，不存在返回 None。
        """
        cassette_path = self.get_cassette_path(cassette_name)
        if not cassette_path.exists():
            return None
        try:
            import yaml

            with open(cassette_path, encoding="utf-8") as f:
                data = yaml.safe_load(f)
            interactions = data.get("interactions", []) if data else []
            return {
                "name": cassette_name,
                "path": str(cassette_path),
                "request_count": len(interactions),
                "size_bytes": cassette_path.stat().st_size,
            }
        except Exception as e:
            logger.warning("读取 cassette 信息失败", cassette=cassette_name, error=str(e))
            return None


class EvalCase:
    """评估测试用例。

    定义一个 Agent 评估场景，包括输入 prompt、期望行为和评分标准。
    """

    __slots__ = (
        "name", "prompt", "expected_tools", "expected_files",
        "expected_output_contains", "max_turns", "category",
    )

    def __init__(
        self,
        name: str,
        prompt: str,
        expected_tools: list[str] | None = None,
        expected_files: list[str] | None = None,
        expected_output_contains: list[str] | None = None,
        max_turns: int = 10,
        category: str = "general",
    ) -> None:
        """初始化评估用例。

        Args:
            name: 用例名称。
            prompt: 输入 prompt。
            expected_tools: 期望调用的工具列表。
            expected_files: 期望修改的文件列表。
            expected_output_contains: 期望输出包含的文本列表。
            max_turns: 最大 Agent 循环轮数。
            category: 用例分类。
        """
        self.name = name
        self.prompt = prompt
        self.expected_tools = expected_tools or []
        self.expected_files = expected_files or []
        self.expected_output_contains = expected_output_contains or []
        self.max_turns = max_turns
        self.category = category

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "prompt": self.prompt,
            "expected_tools": self.expected_tools,
            "expected_files": self.expected_files,
            "expected_output_contains": self.expected_output_contains,
            "max_turns": self.max_turns,
            "category": self.category,
        }


class EvalResult:
    """评估结果。"""

    __slots__ = (
        "case_name", "passed", "score", "actual_tools",
        "actual_files", "actual_output", "errors", "duration_ms",
    )

    def __init__(
        self,
        case_name: str,
        passed: bool,
        score: float = 0.0,
        actual_tools: list[str] | None = None,
        actual_files: list[str] | None = None,
        actual_output: str = "",
        errors: list[str] | None = None,
        duration_ms: float = 0,
    ) -> None:
        self.case_name = case_name
        self.passed = passed
        self.score = score
        self.actual_tools = actual_tools or []
        self.actual_files = actual_files or []
        self.actual_output = actual_output
        self.errors = errors or []
        self.duration_ms = duration_ms

    def to_dict(self) -> dict[str, Any]:
        return {
            "case_name": self.case_name,
            "passed": self.passed,
            "score": self.score,
            "actual_tools": self.actual_tools,
            "actual_files": self.actual_files,
            "actual_output": self.actual_output[:500],
            "errors": self.errors,
            "duration_ms": self.duration_ms,
        }


class EvalRunner:
    """评估运行器。

    运行 Agent 对评估用例，检查工具调用序列、文件变更、输出内容。
    """

    def __init__(self, evals_dir: str | Path = "evals") -> None:
        """初始化评估运行器。

        Args:
            evals_dir: 评估用例目录。
        """
        self.evals_dir = Path(evals_dir)
        self._cases: list[EvalCase] = []

    def load_cases(self) -> list[EvalCase]:
        """从 evals/ 目录加载评估用例。

        用例文件为 JSON 格式，包含 name、prompt、expected_tools 等字段。
        """
        self._cases.clear()
        if not self.evals_dir.exists():
            return []

        for case_file in sorted(self.evals_dir.glob("*.json")):
            try:
                data = json.loads(case_file.read_text(encoding="utf-8"))
                case = EvalCase(
                    name=data["name"],
                    prompt=data["prompt"],
                    expected_tools=data.get("expected_tools", []),
                    expected_files=data.get("expected_files", []),
                    expected_output_contains=data.get("expected_output_contains", []),
                    max_turns=data.get("max_turns", 10),
                    category=data.get("category", "general"),
                )
                self._cases.append(case)
            except Exception as e:
                logger.warning("加载评估用例失败", file=str(case_file), error=str(e))

        logger.info("评估用例已加载", count=len(self._cases))
        return self._cases

    def add_case(self, case: EvalCase) -> None:
        """添加评估用例。"""
        self._cases.append(case)

    def evaluate(
        self,
        case: EvalCase,
        actual_tools: list[str],
        actual_files: list[str],
        actual_output: str,
        duration_ms: float = 0,
    ) -> EvalResult:
        """评估单个用例的结果。

        Args:
            case: 评估用例。
            actual_tools: 实际调用的工具列表。
            actual_files: 实际修改的文件列表。
            actual_output: 实际输出文本。
            duration_ms: 执行耗时（毫秒）。

        Returns:
            评估结果。
        """
        errors: list[str] = []
        score = 1.0

        # 检查期望工具
        if case.expected_tools:
            missing_tools = [
                t for t in case.expected_tools if t not in actual_tools
            ]
            if missing_tools:
                errors.append(f"缺少期望工具调用: {missing_tools}")
                score -= 0.3

        # 检查期望文件
        if case.expected_files:
            missing_files = [
                f for f in case.expected_files if f not in actual_files
            ]
            if missing_files:
                errors.append(f"缺少期望文件变更: {missing_files}")
                score -= 0.3

        # 检查期望输出
        if case.expected_output_contains:
            output_lower = actual_output.lower()
            for expected in case.expected_output_contains:
                if expected.lower() not in output_lower:
                    errors.append(f"输出缺少期望内容: {expected}")
                    score -= 0.2

        score = max(0.0, score)
        passed = score >= 0.7 and not errors

        return EvalResult(
            case_name=case.name,
            passed=passed,
            score=score,
            actual_tools=actual_tools,
            actual_files=actual_files,
            actual_output=actual_output,
            errors=errors,
            duration_ms=duration_ms,
        )

    def generate_report(self, results: list[EvalResult]) -> str:
        """生成评估报告。

        Args:
            results: 评估结果列表。

        Returns:
            Markdown 格式的评估报告。
        """
        total = len(results)
        passed = sum(1 for r in results if r.passed)
        avg_score = sum(r.score for r in results) / total if total else 0
        total_duration = sum(r.duration_ms for r in results)

        lines = [
            "# 评估报告",
            "",
            f"- 总用例数: {total}",
            f"- 通过: {passed}",
            f"- 失败: {total - passed}",
            f"- 通过率: {passed / total * 100:.1f}%" if total else "- 通过率: N/A",
            f"- 平均得分: {avg_score:.2f}",
            f"- 总耗时: {total_duration:.0f}ms",
            "",
            "## 详细结果",
            "",
            "| 用例 | 通过 | 得分 | 耗时 | 错误 |",
            "|------|------|------|------|------|",
        ]
        for r in results:
            status = "✅" if r.passed else "❌"
            errors = "; ".join(r.errors) if r.errors else "-"
            lines.append(
                f"| {r.case_name} | {status} | {r.score:.2f} | "
                f"{r.duration_ms:.0f}ms | {errors} |"
            )
        return "\n".join(lines)


__all__ = [
    "CassetteMode",
    "EvalCase",
    "EvalResult",
    "EvalRunner",
    "VCRManager",
]
