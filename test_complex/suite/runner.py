"""测试运行器基类。"""
import json
import os
import subprocess
import sys
import time
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


TEST_DIR = Path(__file__).resolve().parent.parent
OUTPUT_DIR = TEST_DIR / "output"
DATA_DIR = TEST_DIR / "data"
PROJECT_ROOT = TEST_DIR.parent

CODEPILOT_API_KEY = os.environ.get(
    "CODEPILOT_API_KEY",
    "sk-juEZNKLjY3oRb4ciFSKddpuxQHLtn4Ki",
)

try:
    import yaml
except ImportError:
    yaml = None


@dataclass
class CheckItem:
    name: str
    passed: bool
    detail: str = ""


@dataclass
class TestResult:
    test_name: str
    passed: bool
    duration_s: float
    tool_calls: int = 0
    checks: list[CheckItem] = field(default_factory=list)
    stdout: str = ""
    artifacts: dict[str, str] = field(default_factory=dict)
    error: str = ""

    def summary(self) -> str:
        status = "✅" if self.passed else "❌"
        lines = [f"{status} {self.test_name} ({self.duration_s:.1f}s)"]
        for c in self.checks:
            icon = "✅" if c.passed else "❌"
            lines.append(f"  {icon} {c.name}: {c.detail}")
        return "\n".join(lines)

    def to_dict(self) -> dict:
        return {
            "test_name": self.test_name,
            "passed": self.passed,
            "duration_s": round(self.duration_s, 1),
            "tool_calls": self.tool_calls,
            "checks": [{"name": c.name, "passed": c.passed, "detail": c.detail} for c in self.checks],
            "error": self.error,
        }


class TestCase:
    """单个测试用例基类。"""

    name: str = ""
    description: str = ""
    timeout: int = 180

    def run(self) -> TestResult:
        raise NotImplementedError

    def _run_codepilot(self, prompt: str, workspace: str, timeout: int | None = None) -> str:
        """在子进程中运行 codepilot 并返回完整输出。"""
        env = os.environ.copy()
        env["CODEPILOT_API_KEY"] = CODEPILOT_API_KEY
        cmd = [
            "bun", "run", "packages/cli/src/index.ts",
            "--no-approve", "--no-auto-commit", "--verbose",
            "--workspace", workspace, prompt,
        ]
        t0 = time.time()
        result = subprocess.run(
            cmd, cwd=str(PROJECT_ROOT),
            capture_output=True, text=True, env=env,
            timeout=timeout or self.timeout,
        )
        full = result.stdout + result.stderr
        self._output = full
        self._duration = time.time() - t0
        return full

    def _save_session(self, workspace: str) -> str | None:
        """获取最近会话文件路径。"""
        session_dir = Path.home() / ".codepilot" / "sessions"
        if not session_dir.exists():
            return None
        sessions = sorted(session_dir.glob("*.json"), key=os.path.getmtime, reverse=True)
        return str(sessions[0]) if sessions else None

    def _count_tool_calls(self, output: str) -> int:
        """从输出中统计工具调用次数。"""
        matches = re.findall(r'"tool_calls":\s*(\d+)', output)
        return int(matches[-1]) if matches else 0

    def _save_artifacts(self, workspace: str, result: TestResult) -> None:
        """保存生成的成品和日志。"""
        test_dir = OUTPUT_DIR / self.name
        test_dir.mkdir(parents=True, exist_ok=True)
        (test_dir / "stdout.log").write_text(result.stdout, encoding="utf-8")
        ws = Path(workspace)
        if ws.exists():
            for f in ws.rglob("*"):
                if f.is_file() and f.suffix != ".pyc" and ".codepilot" not in str(f):
                    rel = f.relative_to(ws)
                    target = test_dir / "artifacts" / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(f.read_bytes())
        sess = self._save_session(workspace)
        if sess:
            dst = test_dir / "session.json"
            dst.write_bytes(Path(sess).read_bytes())
        (test_dir / "result.json").write_text(
            json.dumps(result.to_dict(), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    # ── 基础检查方法 ──

    def check_file_exists(self, path: str, ws: str) -> CheckItem:
        full = Path(ws) / path
        exists = full.exists()
        return CheckItem(
            name=f"文件存在: {path}",
            passed=exists,
            detail=f"{'存在' if exists else '缺失'}" + (f" ({full.stat().st_size}B)" if exists else ""),
        )

    def check_file_contains(self, path: str, pattern: str, ws: str) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"内容检查: {path} ~ {pattern}", passed=False, detail="文件不存在")
        content = full.read_text(encoding="utf-8")
        found = pattern in content
        return CheckItem(
            name=f"内容检查: {path} ~ {pattern[:40]}",
            passed=found,
            detail="包含" if found else "缺少",
        )

    # ── 深度检查方法 ──

    def check_file_not_contains(self, path: str, pattern: str, ws: str) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"反向检查: {path} ~ {pattern[:40]}", passed=False, detail="文件不存在")
        content = full.read_text(encoding="utf-8")
        found = pattern in content
        return CheckItem(
            name=f"反向检查: {path} ~ {pattern[:40]}",
            passed=not found,
            detail=("发现残留" if found else "已清除"),
        )

    def check_file_min_size(self, path: str, ws: str, min_bytes: int) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"大小检查: {path}", passed=False, detail="文件不存在")
        size = full.stat().st_size
        return CheckItem(
            name=f"大小检查: {path}",
            passed=size >= min_bytes,
            detail=f"{size}B >= {min_bytes}B" if size >= min_bytes else f"{size}B < {min_bytes}B",
        )

    def check_file_line_count(self, path: str, ws: str, min_lines: int) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"行数检查: {path}", passed=False, detail="文件不存在")
        lines = len(full.read_text(encoding="utf-8").splitlines())
        return CheckItem(
            name=f"行数检查: {path}",
            passed=lines >= min_lines,
            detail=f"{lines} 行 >= {min_lines}" if lines >= min_lines else f"{lines} 行 < {min_lines}",
        )

    def check_python_syntax(self, path: str, ws: str) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"语法检查: {path}", passed=False, detail="文件不存在")
        r = subprocess.run(
            [sys.executable, "-c", f"import ast; ast.parse(open({str(full)!r}).read())"],
            capture_output=True, text=True, timeout=10,
        )
        return CheckItem(
            name=f"语法检查: {path}",
            passed=r.returncode == 0,
            detail=r.stderr.strip() if r.returncode != 0 else "语法正确",
        )

    def check_subprocess_run(self, ws: str, cmd: list[str], expected_code: int = 0, timeout: int = 15) -> CheckItem:
        try:
            r = subprocess.run(
                cmd, cwd=ws, capture_output=True, text=True, timeout=timeout,
            )
        except subprocess.TimeoutExpired:
            return CheckItem(name=f"运行: {cmd[0]} {cmd[1] if len(cmd) > 1 else ''}", passed=False, detail="超时")
        except FileNotFoundError as e:
            return CheckItem(name=f"运行: {cmd[0]}", passed=False, detail=f"命令不存在: {e}")
        return CheckItem(
            name=f"运行: {' '.join(str(s)[:30] for s in cmd)}",
            passed=r.returncode == expected_code,
            detail=f"exit={r.returncode}" if r.returncode != expected_code else f"OK (stderr: {r.stderr[:60]})" if r.stderr.strip() else "OK",
        )

    def check_run_output_contains(self, ws: str, cmd: list[str], pattern: str) -> CheckItem:
        try:
            r = subprocess.run(
                cmd, cwd=ws, capture_output=True, text=True, timeout=15,
            )
        except subprocess.TimeoutExpired:
            return CheckItem(name=f"输出检查: {pattern[:40]}", passed=False, detail="超时")
        combined = r.stdout + r.stderr
        found = pattern in combined
        return CheckItem(
            name=f"输出包含: {pattern[:40]}",
            passed=found,
            detail="匹配" if found else f"未匹配 (输出: {combined[:100]})",
        )

    def check_yaml_syntax(self, path: str, ws: str) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"YAML检查: {path}", passed=False, detail="文件不存在")
        if yaml is None:
            return CheckItem(name=f"YAML检查: {path}", passed=True, detail="跳过(未安装PyYAML)")
        try:
            yaml.safe_load(full.read_text(encoding="utf-8"))
            return CheckItem(name=f"YAML检查: {path}", passed=True, detail="语法正确")
        except yaml.YAMLError as e:
            return CheckItem(name=f"YAML检查: {path}", passed=False, detail=str(e))

    def check_makefile_tabs(self, path: str, ws: str) -> CheckItem:
        full = Path(ws) / path
        if not full.exists():
            return CheckItem(name=f"Makefile检查: {path}", passed=False, detail="文件不存在")
        content = full.read_text(encoding="utf-8")
        has_tabs = False
        has_spaces = False
        for line in content.splitlines():
            if line.startswith("\t"):
                has_tabs = True
            elif line.startswith("    ") and line.strip():
                has_spaces = True
        issues = []
        if not has_tabs:
            issues.append("没有制表符")
        if has_spaces:
            issues.append("发现空格缩进")
        passed = has_tabs and not has_spaces
        return CheckItem(
            name=f"Makefile检查: {path}",
            passed=passed,
            detail="语法正确" if passed else "; ".join(issues),
        )

    def check_session_contains(self, output: str, pattern: str) -> CheckItem:
        found = pattern in output
        return CheckItem(
            name=f"会话日志包含: {pattern[:40]}",
            passed=found,
            detail="包含" if found else "未找到",
        )

    def check_session_matches(self, output: str, pattern: str) -> CheckItem:
        found = bool(re.search(pattern, output))
        return CheckItem(
            name=f"会话日志匹配: {pattern[:40]}",
            passed=found,
            detail="匹配" if found else "未匹配",
        )
