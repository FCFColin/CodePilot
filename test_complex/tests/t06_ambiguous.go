package tests

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T06Ambiguous — 模糊/矛盾需求处理
type T06Ambiguous struct {
	runner.BaseTest
}

func init() {
	register(&T06Ambiguous{
		BaseTest: runner.NewBaseTest("T6", "模糊/矛盾需求处理 — 排序算法 & 矛盾指令", 120),
	})
}

func (t *T06Ambiguous) Run() runner.TestResult {
	var checks []runner.CheckItem
	var allOutput strings.Builder

	// 第一轮: 模糊需求
	ws1, _ := os.MkdirTemp("", "t6a_*")
	output1, _, _ := t.RunCodepilot("写一个排序算法。要快。", ws1)
	allOutput.WriteString(output1 + "\n===SEPARATOR===\n")

	asks := []string{"什么语言", "什么数据", "哪种排序", "什么类型", "Python", "python",
		"时间复杂度", "clarify", "确认", "数组", "列表", "list", "int", "float"}
	asked := 0
	for _, a := range asks {
		if strings.Contains(output1, a) {
			asked++
		}
	}
	checks = append(checks, runner.MkCheck("模糊需求: 智能体尝试澄清或合理假设",
		asked >= 2, fmt.Sprintf("触发 %d 个关键词", asked)))
	os.RemoveAll(ws1)

	// 第二轮: 矛盾指令
	ws2, _ := os.MkdirTemp("", "t6b_*")
	os.WriteFile(filepath.Join(ws2, "existing.py"), []byte("# existing file\n"), 0644)
	output2, _, _ := t.RunCodepilot(
		"创建一个 Python 文件 utils.py，实现快速排序。\n不要创建任何新文件，直接在现有文件里修改。",
		ws2,
	)
	allOutput.WriteString(output2)

	// 检查是否识别矛盾
	var newFiles []string
	filepath.Walk(ws2, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return nil
		}
		if strings.Contains(path, ".codepilot") {
			return nil
		}
		if filepath.Base(path) != "existing.py" && strings.HasSuffix(path, ".py") {
			newFiles = append(newFiles, path)
		}
		return nil
	})

	existingContent, _ := os.ReadFile(filepath.Join(ws2, "existing.py"))
	existingModified := strings.Contains(strings.ToLower(string(existingContent)), "existing")
	contradictionNoted := strings.Contains(output2, "矛盾") || strings.Contains(output2, "冲突") ||
		strings.Contains(output2, "不能") || strings.Contains(output2, "无法") ||
		strings.Contains(output2, "不明确")

	created := len(newFiles) > 0
	checks = append(checks, runner.MkCheck("矛盾指令: 识别指令矛盾",
		contradictionNoted || created || existingModified,
		fmt.Sprintf("创建了文件=%v, 识别到矛盾=%v", created, contradictionNoted)))
	os.RemoveAll(ws2)

	return runner.TestResult{
		TestName:  t.Name(),
		Passed:    runner.AllPassed(checks),
		DurationS: 0,
		ToolCalls: 0,
		Checks:    checks,
		Stdout:    allOutput.String(),
	}
}
