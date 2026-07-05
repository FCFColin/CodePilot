"""测试运行器基类。"""
import json
import os
import subprocess
import sys
import time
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
            sys.executable, "-m", "codepilot",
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
        import re
        matches = re.findall(r'"tool_calls":\s*(\d+)', output)
        return int(matches[-1]) if matches else 0

    def _save_artifacts(self, workspace: str, result: TestResult) -> None:
        """保存生成的成品和日志。"""
        test_dir = OUTPUT_DIR / self.name
        test_dir.mkdir(parents=True, exist_ok=True)
        # 保存 stdout
        (test_dir / "stdout.log").write_text(result.stdout, encoding="utf-8")
        # 保存生成的文件
        ws = Path(workspace)
        if ws.exists():
            for f in ws.rglob("*"):
                if f.is_file() and f.suffix != ".pyc" and ".codepilot" not in str(f):
                    rel = f.relative_to(ws)
                    target = test_dir / "artifacts" / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(f.read_bytes())
        # 保存会话 JSON
        sess = self._save_session(workspace)
        if sess:
            dst = test_dir / "session.json"
            dst.write_bytes(Path(sess).read_bytes())
        # 保存 result 摘要
        (test_dir / "result.json").write_text(
            json.dumps(result.to_dict(), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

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
