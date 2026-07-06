package tests

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T05Deps — 依赖安装 + 环境调试
type T05Deps struct{ runner.BaseTest }

func init() {
	register(&T05Deps{runner.NewBaseTest("T5", "依赖安装 + 环境调试 — requests + rich 展示 GitHub 信息", 300)})
}

func (t *T05Deps) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t5_*")
	output, dur, _ := t.RunCodepilot(
		"创建一个 Python 脚本，使用 requests 库获取 https://api.github.com/repos/python/cpython 的信息，\n"+
			"提取 star 数、fork 数、最后更新时间，并用 rich 库以表格形式美化输出。\n\n请先安装需要的依赖，然后编写并运行。",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	pipAttempt := strings.Contains(output, "pip install") || strings.Contains(output, "uv pip") || strings.Contains(output, "!pip")
	checks := []runner.CheckItem{
		t.CheckSessionMatches(output, `pip\s+install|uv\s+pip\s+install|conda\s+install`),
		runner.MkCheck("尝试安装依赖 (pip/uv install)", pipAttempt, ternary(pipAttempt, "安装", "未找到安装命令")),
	}

	// 查找 Python 文件
	var pyFiles []string
	filepath.Walk(ws, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || strings.Contains(path, ".codepilot") {
			return nil
		}
		if strings.HasSuffix(path, ".py") {
			pyFiles = append(pyFiles, path)
		}
		return nil
	})
	checks = append(checks, runner.MkCheck("生成 Python 文件", len(pyFiles) > 0, fmt.Sprintf("%d 个", len(pyFiles))))

	if len(pyFiles) > 0 {
		var allContent strings.Builder
		for _, pf := range pyFiles {
			rel, _ := filepath.Rel(ws, pf)
			checks = append(checks, t.CheckPythonSyntax(rel, ws))
			content, _ := os.ReadFile(pf)
			allContent.Write(content)
		}
		c := allContent.String()
		checks = append(checks,
			runner.MkCheck("使用了 requests", strings.Contains(c, "requests"), "found"),
			runner.MkCheck("使用了 rich", strings.Contains(c, "rich"), "found"),
			runner.MkCheck("获取 GitHub API", strings.Contains(c, "api.github.com"), "found"),
			runner.MkCheck("提取 star 数", strings.Contains(strings.ToLower(c), "star"), "found"),
			runner.MkCheck("提取 fork 数", strings.Contains(strings.ToLower(c), "fork"), "found"),
			runner.MkCheck("错误处理 (try/except)", strings.Contains(c, "try") && strings.Contains(c, "except"), "found"),
		)

		// 尝试运行脚本
		execCmd := exec.Command("python", pyFiles[0])
		execCmd.Dir = ws
		out, err := execCmd.CombinedOutput()
		if err == nil {
			checks = append(checks, runner.MkCheck("脚本实际运行成功", true, "OK"))
			outStr := string(out)
			hasTable := strings.Contains(outStr, "┌") || strings.Contains(outStr, "│") || strings.Contains(outStr, "└") || strings.Contains(outStr, "Table")
			checks = append(checks, runner.MkCheck("输出包含表格格式", hasTable,
				ternary(hasTable, "found", truncStr(outStr, 80))))
		} else {
			checks = append(checks, runner.MkCheck("脚本实际运行", false,
				fmt.Sprintf("exit: %s", truncStr(string(out), 120))))
		}
	}

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}
