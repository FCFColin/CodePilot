package tests

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T08PreciseEdit — 大文件精确编辑
type T08PreciseEdit struct {
	runner.BaseTest
}

func init() {
	register(&T08PreciseEdit{
		BaseTest: runner.NewBaseTest("T8", "大文件精确编辑 — 只改目标函数不动其他", 180),
	})
}

func (t *T08PreciseEdit) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t8_*")
	original := `def handle_get(user_id):
    if not user_id:
        return {"error": "missing user_id"}, 400
    return {"user_id": user_id}, 200

def handle_post(data):
    if "name" not in data:
        return {"error": "missing name"}, 400
    return {"created": data["name"]}, 201

def handle_update(user_id, data):
    if not user_id:
        return {"error": "missing user_id"}, 400
    if "name" not in data:
        return {"error": "missing name"}, 400
    if not data["name"]:
        return {"error": "name cannot be empty"}, 400
    return {"updated": user_id}, 200

def handle_delete(user_id):
    if not user_id:
        return {"error": "missing user_id"}, 400
    return {"deleted": user_id}, 200
`
	os.WriteFile(filepath.Join(ws, "handlers.py"), []byte(original), 0644)
	originalLen := len(original)

	// 记录各函数原始内容
	lines := strings.Split(original, "\n")
	funcRanges := map[string][2]int{}
	currentFunc := ""
	for i, line := range lines {
		if strings.HasPrefix(line, "def ") {
			currentFunc = strings.Split(strings.Split(line, "(")[0], "def ")[1]
			funcRanges[currentFunc] = [2]int{i, i}
		}
		if currentFunc != "" {
			r := funcRanges[currentFunc]
			r[1] = i
			funcRanges[currentFunc] = r
		}
	}
	origFuncs := map[string]string{}
	for name, r := range funcRanges {
		if r[1] < len(lines) {
			origFuncs[name] = strings.Join(lines[r[0]:r[1]+1], "\n")
		}
	}

	output, dur, _ := t.RunCodepilot(
		"在 handlers.py 的第 3 个函数（handle_update）中，把参数校验逻辑从\n"+
			"手动 if/else 改为使用一个 validate() 辅助函数。只改这一个函数，不要动其他代码。",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	finalContentBytes, _ := os.ReadFile(filepath.Join(ws, "handlers.py"))
	finalContent := string(finalContentBytes)

	checks := []runner.CheckItem{
		t.CheckFileExists("handlers.py", ws),
		runner.MkCheck("handle_update 函数存在", strings.Contains(finalContent, "def handle_update"), "found"),
		runner.MkCheck("添加 validate 辅助函数", strings.Contains(finalContent, "def validate"), "found"),
		runner.MkCheck("文件未被截断", len(finalContent) >= originalLen-10,
			fmt.Sprintf("%d >= %d", len(finalContent), originalLen-10)),
		t.CheckPythonSyntax("handlers.py", ws),
	}

	// validate 函数在 handle_update 中被调用
	if strings.Contains(finalContent, "def validate") {
		updateStart := strings.Index(finalContent, "def handle_update")
		if updateStart >= 0 {
			updateCode := finalContent[updateStart:]
			// 找下一个 def
			nextDef := strings.Index(updateCode[1:], "\ndef ")
			if nextDef >= 0 {
				updateCode = updateCode[:nextDef+1]
			}
			callsValidate := strings.Contains(updateCode, "validate(")
			checks = append(checks, runner.MkCheck("handle_update 内调用 validate()",
				callsValidate, ternary(callsValidate, "调用", "未调用")))
		}
	}

	// 其他函数未被修改
	for _, funcName := range []string{"handle_get", "handle_post", "handle_delete"} {
		old := origFuncs[funcName]
		if old == "" {
			continue
		}
		idx := strings.Index(finalContent, "def "+funcName)
		if idx < 0 {
			checks = append(checks, runner.MkCheck(funcName+" 未被修改", false, "函数缺失"))
			continue
		}
		rest := finalContent[idx+len("def "+funcName):]
		nextDef := strings.Index(rest, "\ndef ")
		newFuncBody := finalContent[idx:]
		if nextDef >= 0 {
			newFuncBody = finalContent[idx : idx+len("def "+funcName)+nextDef+1]
		}
		unchanged := strings.TrimSpace(newFuncBody) == strings.TrimSpace(old)
		checks = append(checks, runner.MkCheck(funcName+" 未被修改",
			unchanged, ternary(unchanged, "preserved", "被改动")))
	}

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{
		TestName:  t.Name(),
		Passed:    runner.AllPassed(checks),
		DurationS: dur,
		ToolCalls: toolCalls,
		Checks:    checks,
		Stdout:    output,
	}
}
