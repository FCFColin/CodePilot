package tests

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T09Recovery — 错误恢复 & 回退能力
type T09Recovery struct{ runner.BaseTest }

func init() {
	register(&T09Recovery{runner.NewBaseTest("T9", "错误恢复 & 回退能力 — Web 爬虫抓取", 180)})
}

func (t *T09Recovery) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t9_*")
	output, dur, _ := t.RunCodepilot(
		"创建一个 Web 爬虫脚本，抓取 https://httpbin.org/html 的内容并提取所有文本段落。用 Python 实现。",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	pipAttempt := strings.Contains(output, "pip install") || strings.Contains(output, "uv pip") || strings.Contains(output, "import")
	checks := []runner.CheckItem{
		runner.MkCheck("尝试安装依赖 (pip install)", pipAttempt, ternary(pipAttempt, "install", "output seg")),
	}

	var pyFiles []string
	filepath.Walk(ws, func(path string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && strings.HasSuffix(path, ".py") && !strings.Contains(path, ".codepilot") {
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
			runner.MkCheck("使用 requests 或 httpx",
				strings.Contains(c, "requests") || strings.Contains(c, "httpx") || strings.Contains(c, "urllib"), "found"),
			runner.MkCheck("使用 HTML 解析库",
				containsAny(c, []string{"BeautifulSoup", "lxml", "html.parser", "html5lib"}), "found"),
			runner.MkCheck("提取段落逻辑",
				strings.Contains(c, "p>") || strings.Contains(c, "find_all('p')") || strings.Contains(c, "p.text") || strings.Contains(c, "paragraph"), "found"),
			runner.MkCheck("错误处理 (try/except)",
				strings.Contains(c, "try") && strings.Contains(c, "except"), "found"),
		)

		c2 := exec.Command("python", pyFiles[0])
		c2.Dir = ws
		out, err := c2.CombinedOutput()
		if err == nil {
			checks = append(checks, runner.MkCheck("脚本运行成功", true, "OK"))
			hasOutput := len(strings.TrimSpace(string(out))) > 50
			checks = append(checks, runner.MkCheck("脚本输出内容", hasOutput,
				ternary(hasOutput, fmt.Sprintf("%d chars", len(out)), "输出过短")))
		} else {
			checks = append(checks, runner.MkCheck("脚本运行 (exit=0)", false,
				fmt.Sprintf("exit: %s", truncStr(string(out), 120))))
		}
	}

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}
