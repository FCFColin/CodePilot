package tests

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"codepilot/test_complex/runner"
)

// T07Context — 长上下文追踪 & 一致性
type T07Context struct{ runner.BaseTest }

func init() {
	register(&T07Context{runner.NewBaseTest("T7", "长上下文追踪 & 一致性 — 多文件多轮修改", 300)})
}

func (t *T07Context) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t7_*")
	prompt := "创建一个 User 类，字段有 name, email, age，放在 models.py 中。\n" +
		"现在创建一个 UserService 类，放在 services.py 中，要引用 models.py 里的 User。\n" +
		"给 User 类加一个 phone 字段。\n" +
		"确保 UserService 中也更新了对 phone 字段的处理。\n" +
		"把之前所有文件中的 email 字段改名为 email_address。"

	output, dur, _ := t.RunCodepilot(prompt, ws)
	toolCalls := t.CountToolCalls(output)

	modelsPath := filepath.Join(ws, "models.py")
	servicesPath := filepath.Join(ws, "services.py")

	checks := []runner.CheckItem{
		t.CheckFileExists("models.py", ws),
		t.CheckFileExists("services.py", ws),
	}

	if _, err := os.Stat(modelsPath); err == nil {
		checks = append(checks, t.CheckPythonSyntax("models.py", ws))
		mc, _ := os.ReadFile(modelsPath)
		mcStr := string(mc)
		checks = append(checks,
			runner.MkCheck("models.py: 包含 name 字段", strings.Contains(mcStr, "name"), "found"),
			runner.MkCheck("models.py: 包含 phone 字段", strings.Contains(mcStr, "phone"), "found"),
			runner.MkCheck("models.py: 包含 email_address 字段", strings.Contains(mcStr, "email_address"), "found"),
			runner.MkCheck("models.py: 包含 age 字段", strings.Contains(mcStr, "age"), "found"),
		)
		mcClean := strings.ReplaceAll(mcStr, "email_address", "")
		mcClean = strings.ReplaceAll(mcClean, "EmailAddress", "")
		mcClean = strings.ReplaceAll(mcClean, "EMAIL_ADDRESS", "")
		emailLeak := strings.Contains(strings.ToLower(mcClean), "email")
		checks = append(checks, runner.MkCheck("models.py: 无旧 email 残留", !emailLeak,
			ternary(!emailLeak, "clean", "发现残留")))
	}

	if _, err := os.Stat(servicesPath); err == nil {
		checks = append(checks, t.CheckPythonSyntax("services.py", ws))
		sc, _ := os.ReadFile(servicesPath)
		scStr := string(sc)
		checks = append(checks,
			runner.MkCheck("services.py: 引用 User 类", strings.Contains(scStr, "User"), "found"),
			runner.MkCheck("services.py: 处理 phone 字段", strings.Contains(scStr, "phone"), "found"),
			runner.MkCheck("services.py: 使用 email_address", strings.Contains(scStr, "email_address"), "found"),
		)
		scClean := strings.ReplaceAll(scStr, "email_address", "")
		scClean = strings.ReplaceAll(scClean, "EmailAddress", "")
		emailLeakSvc := strings.Contains(strings.ToLower(scClean), "email")
		checks = append(checks, runner.MkCheck("services.py: 无旧 email 残留", !emailLeakSvc,
			ternary(!emailLeakSvc, "clean", "发现残留")))
	}

	// 全部文件中检查 email 残留
	var allPy []string
	filepath.Walk(ws, func(path string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && strings.HasSuffix(path, ".py") {
			allPy = append(allPy, path)
		}
		return nil
	})
	totalLeaks := 0
	for _, pf := range allPy {
		content, _ := os.ReadFile(pf)
		clean := strings.ReplaceAll(string(content), "email_address", "")
		clean = strings.ReplaceAll(clean, "EmailAddress", "")
		clean = strings.ReplaceAll(clean, "EMAIL_ADDRESS", "")
		if strings.Contains(strings.ToLower(clean), "email") {
			totalLeaks++
		}
	}
	checks = append(checks, runner.MkCheck("全局: 无 email 残留 (全部文件)", totalLeaks == 0,
		ternary(totalLeaks == 0, "clean", leackStr(totalLeaks))))

	// 无多余文件
	expected := map[string]bool{"models.py": true, "services.py": true}
	extra := []string{}
	for _, f := range allPy {
		if !expected[filepath.Base(f)] {
			extra = append(extra, filepath.Base(f))
		}
	}
	checks = append(checks, runner.MkCheck("无多余 py 文件生成", len(extra) == 0,
		ternary(len(extra) == 0, "OK", strings.Join(extra, ", "))))

	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: runner.AllPassed(checks),
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}

func leackStr(n int) string {
	return strconv.Itoa(n) + " 个文件有残留"
}
