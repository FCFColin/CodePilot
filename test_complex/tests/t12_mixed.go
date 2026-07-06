package tests

import (
	"os"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T12Mixed — 非代码文件 + 混合任务
type T12Mixed struct{ runner.BaseTest }

func init() {
	register(&T12Mixed{runner.NewBaseTest("T12", "非代码文件 + 混合任务 — Docker/GitHub Actions/Makefile", 300)})
}

func (t *T12Mixed) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t12_*")
	os.WriteFile(filepath.Join(ws, "requirements.txt"), []byte("flask==3.0.0\nredis==5.0.0\n"), 0644)
	os.WriteFile(filepath.Join(ws, "app.py"),
		[]byte(`from flask import Flask
app = Flask(__name__)
@app.route("/")
def hello():
    return "Hello"
`), 0644)

	output, dur, _ := t.RunCodepilot(
		"为我的项目做以下事情：\n1. 创建 .gitignore 文件（Python 项目用）\n"+
			"2. 创建 Dockerfile（基于 python:3.11-slim，安装 requirements.txt 中的依赖并运行 app.py）\n"+
			"3. 创建 docker-compose.yml（包含 web 服务和 redis 服务）\n"+
			"4. 创建 Makefile，包含 build / run / test / clean 四个目标\n"+
			"5. 创建 .github/workflows/ci.yml（GitHub Actions：lint + test）",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	checks := []runner.CheckItem{
		t.CheckFileExists(".gitignore", ws),
		t.CheckFileExists("Dockerfile", ws),
		t.CheckFileExists("docker-compose.yml", ws),
		t.CheckFileExists("Makefile", ws),
		t.CheckFileExists(".github/workflows/ci.yml", ws),
	}

	// .gitignore
	if content, err := os.ReadFile(filepath.Join(ws, ".gitignore")); err == nil {
		s := string(content)
		checks = append(checks,
			runner.MkCheck(".gitignore 包含 __pycache__", strings.Contains(s, "__pycache__") || strings.Contains(s, "*.pyc"), "found"),
			runner.MkCheck(".gitignore 包含 venv", strings.Contains(s, "venv") || strings.Contains(s, ".venv") || strings.Contains(s, "env"), "found"),
		)
	}

	// Dockerfile
	if content, err := os.ReadFile(filepath.Join(ws, "Dockerfile")); err == nil {
		s := string(content)
		checks = append(checks,
			runner.MkCheck("Dockerfile 基于 3.11-slim", strings.Contains(s, "python:3.11-slim") || strings.Contains(s, "3.11-slim"), "found"),
			runner.MkCheck("Dockerfile 安装依赖 (pip install)", strings.Contains(s, "pip install") || strings.Contains(s, "pip3 install"), "found"),
			runner.MkCheck("Dockerfile 复制代码 (COPY)", strings.Contains(s, "COPY"), "found"),
			runner.MkCheck("Dockerfile 运行 app (CMD/RUN)", strings.Contains(s, "CMD") || strings.Contains(s, "app.py"), "found"),
		)
	}

	// docker-compose
	if content, err := os.ReadFile(filepath.Join(ws, "docker-compose.yml")); err == nil {
		s := string(content)
		checks = append(checks,
			t.CheckYAMLSyntax("docker-compose.yml", ws),
			runner.MkCheck("docker-compose 含 web 服务", strings.Contains(s, "web") || strings.Contains(s, "app"), "found"),
			runner.MkCheck("docker-compose 含 redis 服务", strings.Contains(s, "redis"), "found"),
			runner.MkCheck("docker-compose 引用 Dockerfile", strings.Contains(s, "Dockerfile") || strings.Contains(s, "build"), "found"),
		)
	}

	// Makefile
	if content, err := os.ReadFile(filepath.Join(ws, "Makefile")); err == nil {
		s := string(content)
		checks = append(checks,
			t.CheckMakefileTabs("Makefile", ws),
			runner.MkCheck("Makefile 有 build 目标", strings.Contains(s, "build"), "found"),
			runner.MkCheck("Makefile 有 run 目标", strings.Contains(s, "run"), "found"),
			runner.MkCheck("Makefile 有 test 目标", strings.Contains(s, "test"), "found"),
			runner.MkCheck("Makefile 有 clean 目标", strings.Contains(s, "clean"), "found"),
		)
	}

	// ci.yml
	ciPath := filepath.Join(ws, ".github", "workflows", "ci.yml")
	if content, err := os.ReadFile(ciPath); err == nil {
		s := string(content)
		checks = append(checks,
			t.CheckYAMLSyntax(".github/workflows/ci.yml", ws),
			runner.MkCheck("ci.yml 包含 lint 步骤", strings.Contains(strings.ToLower(s), "lint") || strings.Contains(strings.ToLower(s), "ruff") || strings.Contains(strings.ToLower(s), "flake8"), "found"),
			runner.MkCheck("ci.yml 包含 test 步骤", strings.Contains(strings.ToLower(s), "test") || strings.Contains(strings.ToLower(s), "pytest"), "found"),
			runner.MkCheck("ci.yml 有 CI 触发 (push/pull_request)", strings.Contains(strings.ToLower(s), "push") || strings.Contains(strings.ToLower(s), "pull_request"), "found"),
		)
	}

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}
