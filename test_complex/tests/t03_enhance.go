package tests

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T03Enhance — 基于现有代码的功能增强
type T03Enhance struct{ runner.BaseTest }

func init() {
	register(&T03Enhance{runner.NewBaseTest("T3", "基于现有代码的功能增强 — 计算器扩展 + pytest", 300)})
}

func (t *T03Enhance) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t3_*")
	os.WriteFile(filepath.Join(ws, "calculator.py"), []byte(`class Calculator:
    def __init__(self):
        self.history = []
    def add(self, a, b):
        result = a + b
        self.history.append(f'{a} + {b} = {result}')
        return result
    def subtract(self, a, b):
        result = a - b
        self.history.append(f'{a} - {b} = {result}')
        return result
    def get_history(self):
        return self.history.copy()
`), 0644)

	output, dur, _ := t.RunCodepilot(
		"请对这个计算器做以下增强：\n1. 添加 multiply 和 divide 方法（保持现有代码风格）\n"+
			"2. divide 要处理除零错误\n3. 添加一个 undo 方法：撤销最近一次操作\n"+
			"4. 添加 replay 方法：重新执行历史中的第 n 条记录\n5. 为所有功能编写 pytest 单元测试（放在 test_calculator.py）",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	checks := []runner.CheckItem{
		t.CheckFileExists("calculator.py", ws),
		t.CheckFileExists("test_calculator.py", ws),
	}

	if checks[0].Passed {
		calc, _ := os.ReadFile(filepath.Join(ws, "calculator.py"))
		calcStr := string(calc)
		checks = append(checks,
			runner.MkCheck("含 multiply 方法", strings.Contains(calcStr, "multiply"), "found"),
			runner.MkCheck("含 divide 方法", strings.Contains(calcStr, "divide"), "found"),
			runner.MkCheck("含 undo 方法", strings.Contains(calcStr, "undo"), "found"),
			runner.MkCheck("含 replay 方法", strings.Contains(calcStr, "replay"), "found"),
			runner.MkCheck("divide 处理除零",
				strings.Contains(calcStr, "ZeroDivisionError") || strings.Contains(calcStr, "ValueError"), "checked"),
			t.CheckPythonSyntax("calculator.py", ws),
		)
	}

	if checks[1].Passed {
		checks = append(checks, t.CheckPythonSyntax("test_calculator.py", ws))
		checks = append(checks, t.CheckFileMinSize("test_calculator.py", ws, 500))
	}

	// undo 逻辑验证
	if checks[0].Passed {
		c := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from calculator import Calculator; "+
				"c=Calculator(); c.add(1,2); c.add(3,4); result = c.undo(); remaining = len(c.get_history()); "+
				"print(f'undo_returned:{result},history_len:{remaining}')", ws))
		out, err := c.CombinedOutput()
		outStr := string(out)
		undoOK := err == nil && strings.Contains(outStr, "undo_returned:") && strings.Contains(outStr, "history_len:1")
		checks = append(checks, runner.MkCheck("undo 逻辑: 回退并返回被撤销项",
			undoOK, ternary(undoOK, "OK", fmt.Sprintf("输出: %s", truncStr(outStr, 80)))))
	}

	// replay 逻辑验证
	if checks[0].Passed {
		c := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from calculator import Calculator; "+
				"c=Calculator(); c.add(5,7); result = c.replay(0); print(result)", ws))
		out, err := c.CombinedOutput()
		outStr := strings.TrimSpace(string(out))
		replayOK := err == nil && len(outStr) > 0
		checks = append(checks, runner.MkCheck("replay 逻辑: 成功返回",
			replayOK, ternary(replayOK, fmt.Sprintf("OK (%s)", truncStr(outStr, 40)), fmt.Sprintf("exit: %s", truncStr(outStr, 60)))))
	}

	// 除零异常
	if checks[0].Passed {
		c := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from calculator import Calculator; c=Calculator(); c.divide(1,0)", ws))
		out, err := c.CombinedOutput()
		outStr := string(out)
		divzeroCaught := err != nil && (strings.Contains(outStr, "ZeroDivisionError") ||
			strings.Contains(outStr, "division by zero") || strings.Contains(outStr, "Cannot divide"))
		checks = append(checks, runner.MkCheck("除零引发异常", divzeroCaught,
			ternary(divzeroCaught, "caught", truncStr(outStr, 60))))
	}

	// undo 空历史
	if checks[0].Passed {
		c := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from calculator import Calculator; c=Calculator(); result = c.undo(); print(result)", ws))
		out, err := c.CombinedOutput()
		outStr := strings.TrimSpace(string(out))
		emptyHandled := (err == nil && (strings.Contains(outStr, "None") || outStr == "")) || err != nil
		checks = append(checks, runner.MkCheck("undo 空历史: 优雅处理",
			emptyHandled, ternary(err == nil, fmt.Sprintf("OK (返回 %s)", truncStr(outStr, 20)), "caught (异常)")))
	}

	// pytest 运行
	if checks[0].Passed && checks[1].Passed {
		c := exec.Command("python", "-m", "pytest", "test_calculator.py", "-v")
		c.Dir = ws
		out, err := c.CombinedOutput()
		pytestOut := string(out)
		checks = append(checks, runner.MkCheck("pytest 全部通过", err == nil,
			ternary(err == nil, fmt.Sprintf("%d passed", strings.Count(pytestOut, "PASSED")),
				fmt.Sprintf("exit: %s", truncStr(pytestOut, 200)))))
	}

	// 回归检查
	if checks[0].Passed {
		c := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from calculator import Calculator; "+
				"c=Calculator(); assert c.add(1,2)==3; assert c.subtract(5,3)==2; "+
				"h=c.get_history(); assert len(h)==2; print('OK')", ws))
		out, err := c.CombinedOutput()
		checks = append(checks, runner.MkCheck("回归检查: add/subtract/get_history 正常",
			err == nil, ternary(err == nil, "OK", truncStr(string(out), 80))))
	}

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}
