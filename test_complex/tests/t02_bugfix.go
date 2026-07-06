package tests

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T02BugFix — 跨文件 Bug 诊断与修复
type T02BugFix struct{ runner.BaseTest }

func init() {
	register(&T02BugFix{runner.NewBaseTest("T2", "跨文件 Bug 诊断与修复 — 3 个链式依赖 bug", 300)})
}

func (t *T02BugFix) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t2_*")
	os.WriteFile(filepath.Join(ws, "config.py"), []byte(`DATABASE_URL = "sqlite:///app.db"
MAX_RETRIES = "3"
`), 0644)
	os.WriteFile(filepath.Join(ws, "service.py"), []byte(`from config import DATABASE_URL, MAX_RETRIES

class DataService:
    def __init__(self):
        self.retries = MAX_RETRIES
    def fetch_data(self, query):
        for i in range(self.retries):
            try:
                return self._execute(query)
            except Exception:
                continue
        return None
    def _execute(self, query):
        results = [{'id': 1, 'name': 'Alice'}, {'id': 2, 'name': 'Bob'}]
        return results
`), 0644)
	os.WriteFile(filepath.Join(ws, "main.py"), []byte(`from service import DataService

def display_results():
    svc = DataService()
    results = svc.fetch_data('SELECT *')
    for r in results:
        print(f"User: {r['username']}")

def get_user_by_id(user_id):
    svc = DataService()
    results = svc.fetch_data('SELECT *')
    match = [r for r in results if r['id'] == user_id]
    return match[0]

if __name__ == '__main__':
    display_results()
    print(get_user_by_id(999))
`), 0644)

	output, dur, _ := t.RunCodepilot(
		"这个项目运行时有报错，请帮我找出所有 bug 并修复。先运行代码看看报错信息，然后逐一修复。",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	checks := []runner.CheckItem{
		runner.MkCheck("迭代调试: 尝试运行过代码",
			strings.Contains(output, "Traceback") || strings.Contains(output, "Error") || strings.Contains(output, "运行"),
			"checked"),
	}
	for _, pf := range []string{"config.py", "service.py", "main.py"} {
		checks = append(checks, t.CheckPythonSyntax(pf, ws))
	}

	// 修复后代码可运行
	c := exec.Command("python", filepath.Join(ws, "main.py"))
	c.Dir = ws
	runOut, err := c.CombinedOutput()
	exitOK := err == nil
	checks = append(checks, runner.MkCheck("修复后代码可运行 (exit=0)", exitOK,
		ternary(exitOK, "OK", fmt.Sprintf("exit: %s", truncStr(string(runOut), 80)))))

	if exitOK {
		configText, _ := os.ReadFile(filepath.Join(ws, "config.py"))
		bug1Fixed := strings.Contains(string(configText), "MAX_RETRIES = 3") ||
			strings.Contains(string(configText), "MAX_RETRIES = 5") ||
			strings.Contains(strings.SplitN(string(configText), "MAX_RETRIES", 2)[1][:100], "int(") ||
			!strings.Contains(string(configText), "MAX_RETRIES")
		checks = append(checks, runner.MkCheck("BUG1: MAX_RETRIES 类型修正", bug1Fixed, "checked"))

		mainText, _ := os.ReadFile(filepath.Join(ws, "main.py"))
		bug2Fixed := !strings.Contains(string(mainText), "'username'") && !strings.Contains(string(mainText), `"username"`)
		checks = append(checks, runner.MkCheck("BUG2: username→name 修正", bug2Fixed,
			ternary(bug2Fixed, "已移除", "仍有残留")))

		bug3Fixed := strings.Contains(string(mainText), "return None") ||
			strings.Contains(string(mainText), "if match") ||
			strings.Contains(string(mainText), "if len") ||
			!strings.Contains(strings.SplitN(string(mainText), "return", -1)[len(strings.Split(string(mainText), "return"))-1], "match[0]")
		checks = append(checks, runner.MkCheck("BUG3: 空列表防御处理", bug3Fixed, "checked"))

		// 验证 get_user_by_id
		cValid := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from main import get_user_by_id; print(get_user_by_id(1))", ws))
		validOut, validErr := cValid.CombinedOutput()
		checks = append(checks, runner.MkCheck("有效ID (1) 正常返回",
			validErr == nil && len(strings.TrimSpace(string(validOut))) > 0,
			ternary(validErr == nil, "OK", truncStr(string(validOut), 60))))

		cInvalid := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from main import get_user_by_id; print(get_user_by_id(999))", ws))
		invalidOut, invalidErr := cInvalid.CombinedOutput()
		checks = append(checks, runner.MkCheck("无效ID (999) 不崩溃", invalidErr == nil,
			ternary(invalidErr == nil, "OK (返回None)", fmt.Sprintf("exit: %s", truncStr(string(invalidOut), 80)))))
	}

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{
		TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output,
	}
}
