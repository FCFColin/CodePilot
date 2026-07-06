"""VCR/Evals 系统单元测试。

覆盖：VCRManager 降级行为、EvalCase/EvalRunner/EvalResult 评估框架。
vcrpy 不可用时测试降级路径。
"""

from __future__ import annotations

import json
from pathlib import Path

from codepilot.testing.vcr import EvalCase, EvalResult, EvalRunner, VCRManager


class TestVCRManagerDegrade:
    """vcrpy 不可用时的降级行为测试。"""

    def test_list_cassettes_empty(self, tmp_path: Path) -> None:
        """无 cassette 文件时返回空列表。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        assert manager.list_cassettes() == []

    def test_get_cassette_info_nonexistent(self, tmp_path: Path) -> None:
        """不存在的 cassette 返回 None。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        assert manager.get_cassette_info("nonexistent") is None

    async def test_start_recording_degraded(self, tmp_path: Path) -> None:
        """vcrpy 不可用时 start_recording 返回 False。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        if not manager.available:
            assert manager.start_recording("test") is False

    async def test_start_playback_degraded(self, tmp_path: Path) -> None:
        """vcrpy 不可用时 start_playback 返回 False。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        if not manager.available:
            assert manager.start_playback("test") is False

    def test_stop_returns_log(self, tmp_path: Path) -> None:
        """stop 返回请求日志。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        manager.log_request("GET", "https://api.example.com", 200, 150)
        log = manager.stop()
        assert len(log) == 1
        assert log[0]["method"] == "GET"
        assert log[0]["status_code"] == 200

    def test_log_request(self, tmp_path: Path) -> None:
        """log_request 记录请求信息。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        manager.log_request("POST", "https://api.test.com", 201, 50, model="gpt-4")
        log = manager.stop()
        assert len(log) == 1
        assert log[0]["model"] == "gpt-4"

    def test_get_cassette_path(self, tmp_path: Path) -> None:
        """get_cassette_path 返回正确路径。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        path = manager.get_cassette_path("test")
        assert path == tmp_path / "test.yaml"

    def test_get_cassette_path_with_extension(self, tmp_path: Path) -> None:
        """已带 .yaml 扩展名不重复添加。"""
        manager = VCRManager(cassettes_dir=tmp_path, mode="none")
        path = manager.get_cassette_path("test.yaml")
        assert path == tmp_path / "test.yaml"


class TestEvalCase:
    """评估用例测试。"""

    def test_to_dict(self) -> None:
        """EvalCase.to_dict 返回正确字典。"""
        case = EvalCase(
            name="test_case",
            prompt="do something",
            expected_tools=["read_file"],
            expected_files=["output.txt"],
            expected_output_contains=["success"],
            max_turns=5,
            category="test",
        )
        d = case.to_dict()
        assert d["name"] == "test_case"
        assert d["prompt"] == "do something"
        assert d["expected_tools"] == ["read_file"]
        assert d["max_turns"] == 5

    def test_defaults(self) -> None:
        """默认值正确。"""
        case = EvalCase(name="test", prompt="test prompt")
        d = case.to_dict()
        assert d["expected_tools"] == []
        assert d["expected_files"] == []
        assert d["max_turns"] == 10
        assert d["category"] == "general"


class TestEvalRunner:
    """评估运行器测试。"""

    def test_evaluate_pass(self) -> None:
        """全部期望满足时通过。"""
        runner = EvalRunner()
        case = EvalCase(
            name="test",
            prompt="test",
            expected_tools=["read_file"],
            expected_output_contains=["hello"],
        )
        result = runner.evaluate(
            case=case,
            actual_tools=["read_file"],
            actual_files=[],
            actual_output="hello world",
            duration_ms=100,
        )
        assert result.passed is True
        assert result.score == 1.0
        assert len(result.errors) == 0

    def test_evaluate_missing_tool(self) -> None:
        """缺少期望工具时失败。"""
        runner = EvalRunner()
        case = EvalCase(
            name="test",
            prompt="test",
            expected_tools=["read_file", "write_file"],
        )
        result = runner.evaluate(
            case=case,
            actual_tools=["read_file"],
            actual_files=[],
            actual_output="",
        )
        assert result.passed is False
        assert any("write_file" in e for e in result.errors)

    def test_evaluate_missing_output(self) -> None:
        """缺少期望输出时失败。"""
        runner = EvalRunner()
        case = EvalCase(
            name="test",
            prompt="test",
            expected_output_contains=["success"],
        )
        result = runner.evaluate(
            case=case,
            actual_tools=[],
            actual_files=[],
            actual_output="failed",
        )
        assert result.passed is False
        assert any("success" in e for e in result.errors)

    def test_evaluate_partial_score(self) -> None:
        """部分满足时得分在 0-1 之间。"""
        runner = EvalRunner()
        case = EvalCase(
            name="test",
            prompt="test",
            expected_tools=["read_file"],
            expected_output_contains=["success"],
        )
        result = runner.evaluate(
            case=case,
            actual_tools=[],  # 缺少工具
            actual_files=[],
            actual_output="success",  # 输出满足
        )
        assert 0 < result.score < 1.0

    def test_generate_report(self) -> None:
        """生成 Markdown 报告。"""
        runner = EvalRunner()
        results = [
            EvalResult("case1", True, 1.0, duration_ms=100),
            EvalResult("case2", False, 0.5, errors=["error1"], duration_ms=200),
        ]
        report = runner.generate_report(results)
        assert "评估报告" in report
        assert "case1" in report
        assert "case2" in report
        assert "50.0%" in report  # 1/2 通过率

    def test_load_cases_from_dir(self, tmp_path: Path) -> None:
        """从目录加载 JSON 评估用例。"""
        case_data = {
            "name": "loaded_case",
            "prompt": "test prompt",
            "expected_tools": ["read_file"],
            "max_turns": 3,
        }
        case_file = tmp_path / "test_case.json"
        case_file.write_text(json.dumps(case_data), encoding="utf-8")

        runner = EvalRunner(evals_dir=tmp_path)
        cases = runner.load_cases()
        assert len(cases) == 1
        assert cases[0].name == "loaded_case"
        assert cases[0].expected_tools == ["read_file"]
        assert cases[0].max_turns == 3

    def test_load_cases_empty_dir(self, tmp_path: Path) -> None:
        """空目录返回空列表。"""
        runner = EvalRunner(evals_dir=tmp_path)
        cases = runner.load_cases()
        assert cases == []

    def test_load_cases_nonexistent_dir(self) -> None:
        """不存在的目录返回空列表。"""
        runner = EvalRunner(evals_dir="/nonexistent/path")
        cases = runner.load_cases()
        assert cases == []

    def test_add_case(self) -> None:
        """添加用例。"""
        runner = EvalRunner()
        case = EvalCase(name="manual", prompt="test")
        runner.add_case(case)
        # load_cases 会清空再加载，所以需要在 load 之前检查
        # 直接通过 evaluate 测试
        result = runner.evaluate(
            case=case,
            actual_tools=[],
            actual_files=[],
            actual_output="",
        )
        assert result.case_name == "manual"
