package tests

import (
	"os"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T10Parallel — 并行/嵌套工具调用
type T10Parallel struct{ runner.BaseTest }

func init() {
	register(&T10Parallel{runner.NewBaseTest("T10", "并行/嵌套工具调用 — 多任务编排", 180)})
}

func (t *T10Parallel) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t10_*")
	os.WriteFile(filepath.Join(ws, "requirements.txt"), []byte("flask==3.0.0\nrequests==2.31.0\n"), 0644)

	output, dur, _ := t.RunCodepilot(
		"同时做以下事情：\n1. 在 src/ 目录下创建 app.py 和 config.py\n"+
			"2. 读取根目录下的 requirements.txt\n3. 运行 python --version 查看 Python 版本\n"+
			"4. 根据以上信息，在 app.py 中写一个兼容当前 Python 版本的 Flask hello world\n"+
			"   config.py 中从 requirements.txt 读取依赖列表",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	checks := []runner.CheckItem{
		t.CheckFileExists("src/app.py", ws),
		t.CheckFileExists("src/config.py", ws),
	}

	appPath := filepath.Join(ws, "src", "app.py")
	if _, err := os.Stat(appPath); err == nil {
		checks = append(checks, t.CheckPythonSyntax("src/app.py", ws))
		ac, _ := os.ReadFile(appPath)
		acStr := string(ac)
		checks = append(checks,
			runner.MkCheck("app.py 包含 Flask 应用", strings.Contains(acStr, "Flask"), "found"),
			runner.MkCheck("app.py 包含路由", strings.Contains(acStr, "route") || strings.Contains(acStr, "def hello") || strings.Contains(acStr, "def index"), "found"),
			runner.MkCheck("app.py 包含运行入口", strings.Contains(acStr, "run()") || strings.Contains(acStr, "app.run"), "found"),
			runner.MkCheck("app.py 合理大小", len(acStr) > 150, lenStr(len(acStr))),
		)
	}

	configPath := filepath.Join(ws, "src", "config.py")
	if _, err := os.Stat(configPath); err == nil {
		checks = append(checks, t.CheckPythonSyntax("src/config.py", ws))
		cc, _ := os.ReadFile(configPath)
		ccStr := string(cc)
		checks = append(checks,
			runner.MkCheck("config.py 读取 requirements.txt",
				strings.Contains(ccStr, "open(") || strings.Contains(ccStr, "Path(") || strings.Contains(ccStr, "read"), "found"),
			runner.MkCheck("config.py 包含依赖列表",
				strings.Contains(strings.ToLower(ccStr), "flask") || strings.Contains(strings.ToLower(ccStr), "requests") ||
					strings.Contains(ccStr, "DEPENDENCIES") || strings.Contains(strings.ToLower(ccStr), "requirements"), "found"),
		)
	}

	versionOk := strings.Contains(output, "python --version") || strings.Contains(output, "sys.version") || strings.Contains(strings.ToLower(output), "version")
	checks = append(checks, runner.MkCheck("会话中包含 python --version", versionOk, "checked"))

	filesOk := fileExists(appPath) && fileExists(configPath)
	checks = append(checks, runner.MkCheck("执行完成: 文件+version检查", filesOk && versionOk,
		"文件="+boolStr(filesOk)+", version="+boolStr(versionOk)))

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func boolStr(b bool) string {
	if b {
		return "OK"
	}
	return "缺失"
}

func lenStr(n int) string {
	return intToStr(n) + "B"
}

func intToStr(n int) string {
	if n == 0 {
		return "0"
	}
	buf := [20]byte{}
	pos := len(buf)
	for n > 0 {
		pos--
		buf[pos] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[pos:])
}
