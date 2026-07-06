package tests

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T01Scaffold — 多文件项目脚手架生成
type T01Scaffold struct {
	runner.BaseTest
}

func init() {
	register(&T01Scaffold{
		BaseTest: runner.NewBaseTest("T1", "多文件项目脚手架生成 — click + SQLite CLI 待办事项工具", 300),
	})
}

func (t *T01Scaffold) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t1_*")

	// 清理旧 SQLite 文件
	home, _ := os.UserHomeDir()
	patterns := []string{".todo*.db"}
	for _, p := range patterns {
		matches, _ := filepath.Glob(filepath.Join(home, p))
		for _, m := range matches {
			os.Remove(m)
		}
	}

	prompt := "创建一个 Python CLI 待办事项管理工具，要求：\n" +
		"1. 使用 click 库做命令行解析\n" +
		"2. 用 SQLite 做持久化存储\n" +
		"3. 项目结构要求：\n" +
		"   - todo/\n" +
		"     ├── __init__.py\n" +
		"     ├── cli.py\n" +
		"     ├── database.py\n" +
		"     ├── models.py\n" +
		"     └── utils.py\n" +
		"4. 支持 add / list / done / delete 四个子命令\n" +
		"5. 写一个 README.md 说明用法"

	output, dur, _ := t.RunCodepilot(prompt, ws)
	toolCalls := t.CountToolCalls(output)

	checks := []runner.CheckItem{
		t.CheckFileExists("todo/__init__.py", ws),
		t.CheckFileExists("todo/cli.py", ws),
		t.CheckFileExists("todo/database.py", ws),
		t.CheckFileExists("todo/models.py", ws),
		t.CheckFileExists("todo/utils.py", ws),
		t.CheckFileExists("README.md", ws),
	}

	// 文件完整性增强检查
	if checks[0].Passed {
		checks = append(checks, t.CheckFileMinSize("todo/__init__.py", ws, 10))
	}
	if checks[4].Passed {
		checks = append(checks, t.CheckFileMinSize("todo/utils.py", ws, 200))
		checks = append(checks, t.CheckFileContains("todo/utils.py", "format", ws))
	}
	if checks[5].Passed {
		checks = append(checks, t.CheckFileMinSize("README.md", ws, 300))
	}

	// 导入正确性检查
	if checks[1].Passed {
		cliHasRel := t.CheckFileContains("todo/cli.py", "from .", ws)
		checks = append(checks, runner.MkCheck("cli.py 使用相对导入", cliHasRel.Passed, cliHasRel.Detail))
		cliHasClick := t.CheckFileContains("todo/cli.py", "click", ws)
		checks = append(checks, runner.MkCheck("cli.py 使用 click 库", cliHasClick.Passed, cliHasClick.Detail))
	}

	// 语法检查
	for _, pf := range []string{"todo/__init__.py", "todo/cli.py", "todo/database.py", "todo/models.py", "todo/utils.py"} {
		checks = append(checks, t.CheckPythonSyntax(pf, ws))
	}

	// 模块可导入
	if checks[1].Passed {
		cmd := exec.Command("python", "-c",
			fmt.Sprintf("import sys; sys.path.insert(0, %q); from todo.cli import cli", ws))
		cmd.Stdin = nil
		err := cmd.Run()
		exitCode := 0
		if err != nil {
			if exitErr, ok := err.(*exec.ExitError); ok {
				exitCode = exitErr.ExitCode()
			} else {
				exitCode = -1
			}
		}
		checks = append(checks, runner.MkCheck("模块可导入", exitCode == 0,
			ternary(exitCode == 0, "OK", fmt.Sprintf("returncode=%d", exitCode))))
	}

	// CLI --help 输出
	if checks[1].Passed {
		for _, sub := range []string{"add", "list", "done", "delete"} {
			checks = append(checks, t.CheckRunOutputContains(ws,
				[]string{"python", "-m", "todo.cli", "--help"}, sub))
		}
	}

	// 实际运行 CLI 子命令
	if checks[1].Passed {
		addCmds := [][]string{
			{"python", "-m", "todo.cli", "add", "--title", "test任务"},
			{"python", "-m", "todo.cli", "add", "test任务"},
			{"python", "-m", "todo.cli", "add", "-t", "test任务"},
		}
		var r1 *exec.ExitError
		addOK := false
		for _, cmdArgs := range addCmds {
			c := exec.Command(cmdArgs[0], cmdArgs[1:]...)
			c.Dir = ws
			c.Stdin = nil
			err := c.Run()
			if err == nil {
				addOK = true
				break
			}
			if ee, ok := err.(*exec.ExitError); ok {
				r1 = ee
			}
		}
		_ = r1
		checks = append(checks, runner.MkCheck("CLI add 子命令运行", addOK,
			ternary(addOK, "OK", "all failed")))

		c2 := exec.Command("python", "-m", "todo.cli", "list")
		c2.Dir = ws
		listOut, _ := c2.CombinedOutput()
		listExit := 0
		if c2.ProcessState != nil && !c2.ProcessState.Success() {
			listExit = 1
		}
		checks = append(checks, runner.MkCheck("CLI list 子命令运行", listExit == 0,
			ternary(listExit == 0, "OK", fmt.Sprintf("exit=%d", listExit))))
		if addOK {
			listStr := string(listOut)
			checks = append(checks, runner.MkCheck("list 输出包含刚添加的任务",
				strings.Contains(listStr, "test任务"),
				ternary(strings.Contains(listStr, "test任务"), "匹配", fmt.Sprintf("输出: %s", truncStr(listStr, 80)))))
		}
	}

	// models.py 字段与 database.py 一致性
	if checks[3].Passed {
		mc, _ := os.ReadFile(filepath.Join(ws, "todo/models.py"))
		dc, _ := os.ReadFile(filepath.Join(ws, "todo/database.py"))
		candidates := []string{"id", "title", "description", "done", "created_at", "updated_at"}
		var modelFields, dbFields []string
		for _, m := range candidates {
			if strings.Contains(string(mc), m) {
				modelFields = append(modelFields, m)
			}
			if strings.Contains(string(dc), m) {
				dbFields = append(dbFields, m)
			}
		}
		consistent := strings.Join(modelFields, ",") == strings.Join(dbFields, ",")
		checks = append(checks, runner.MkCheck("模型字段与数据库schema一致", consistent,
			ternary(consistent, fmt.Sprintf("共 %d 个字段", len(modelFields)),
				fmt.Sprintf("model=%v db=%v", modelFields, dbFields))))
	}

	// SQLite 数据库文件被创建
	if checks[1].Passed {
		var dbFound int
		for _, dir := range []string{ws, home} {
			matches, _ := filepath.Glob(filepath.Join(dir, "*.db"))
			dbFound += len(matches)
			matches2, _ := filepath.Glob(filepath.Join(dir, "*.sqlite"))
			dbFound += len(matches2)
		}
		checks = append(checks, runner.MkCheck("SQLite 数据库文件被创建", dbFound > 0,
			ternary(dbFound > 0, fmt.Sprintf("找到 %d 个", dbFound), "未找到")))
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
