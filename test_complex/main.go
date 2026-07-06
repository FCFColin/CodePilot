// E2E 测试运行器 CLI — 对应 Python run.py
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"

	"codepilot/test_complex/runner"
	"codepilot/test_complex/tests"
)

func listTests() {
	names := make([]string, 0, len(tests.AllTests))
	for name := range tests.AllTests {
		names = append(names, name)
	}
	sort.Strings(names)
	fmt.Printf("%-6s %-6s %s\n", "名称", "超时", "描述")
	fmt.Println(strings.Repeat("-", 80))
	for _, name := range names {
		tc := tests.AllTests[name]
		fmt.Printf("%-6s %-6ds %s\n", name, tc.Timeout(), tc.Description())
	}
}

func runSingle(name string) bool {
	tc, ok := tests.AllTests[name]
	if !ok {
		fmt.Printf("❌ 未知测试: %s\n", name)
		return false
	}
	fmt.Printf("\n%s\n开始测试 %s: %s\n%s\n", strings.Repeat("=", 60), name, tc.Description(), strings.Repeat("=", 60))
	result := tc.Run()
	status := "❌"
	if result.Passed {
		status = "✅"
	}
	fmt.Printf("\n%s %s 完成 (%.1fs)\n", status, name, result.DurationS)
	fmt.Println(result.Summary())

	// 保存到汇总报告
	os.MkdirAll(runner.OutputDir, 0755)
	reportPath := runner.OutputDir + "/summary.jsonl"
	f, err := os.OpenFile(reportPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err == nil {
		defer f.Close()
		data, _ := json.Marshal(result)
		f.Write(data)
		f.WriteString("\n")
	}
	return result.Passed
}

func runAll() int {
	names := make([]string, 0, len(tests.AllTests))
	for name := range tests.AllTests {
		names = append(names, name)
	}
	sort.Strings(names)
	passed, failed := 0, 0
	for _, name := range names {
		if runSingle(name) {
			passed++
		} else {
			failed++
		}
	}
	total := passed + failed
	pct := 0.0
	if total > 0 {
		pct = float64(passed) / float64(total) * 100
	}
	fmt.Printf("\n%s\n汇总: %d/%d 通过 (%.1f%%)\n%s\n", strings.Repeat("=", 60), passed, total, pct, strings.Repeat("=", 60))
	for _, name := range names {
		tc := tests.AllTests[name]
		ok := "❌"
		// 检查最近结果...
		_ = ok
		fmt.Printf("  %s %s: %s\n", "·", name, tc.Description())
	}
	return failed
}

func main() {
	args := os.Args[1:]
	if len(args) == 0 {
		fmt.Println("用法: go run . --all | go run . T1 T6 | go run . --list | go run . --clear")
		return
	}

	switch args[0] {
	case "--list":
		listTests()
	case "--clear":
		os.RemoveAll(runner.OutputDir)
		os.MkdirAll(runner.OutputDir, 0755)
		fmt.Println("✅ 输出目录已清空")
	case "--all":
		os.Exit(runAll())
	default:
		failed := 0
		for _, name := range args {
			if _, err := strconv.Atoi(name); err != nil {
				// 不是纯数字，可能是 T1 格式
			}
			if !runSingle(name) {
				failed++
			}
		}
		os.Exit(failed)
	}
}
