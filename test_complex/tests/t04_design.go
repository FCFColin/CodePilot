package tests

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"codepilot/test_complex/runner"
)

// T04Design — 需求理解 → 设计 → 实现
type T04Design struct{ runner.BaseTest }

func init() {
	register(&T04Design{runner.NewBaseTest("T4", "需求理解 → 设计 → 实现 — Markdown 分析工具", 300)})
}

func (t *T04Design) Run() runner.TestResult {
	ws, _ := os.MkdirTemp("", "t4_*")
	output, dur, _ := t.RunCodepilot(
		"我需要一个 Markdown 文件分析工具（Python），功能需求：\n\n"+
			"输入：一个 markdown 文件路径\n输出：分析报告（打印到终端），包含：\n"+
			"  - 文档结构（标题层级树）\n  - 统计信息：总字数、各级标题数量、代码块数量及语言分布、链接数量\n"+
			"  - 质量检查：是否有跳级标题、是否有空链接\n\n"+
			"请先给出设计思路，然后实现，最后用一个示例 markdown 文件做演示。",
		ws,
	)
	toolCalls := t.CountToolCalls(output)

	checks := []runner.CheckItem{}
	designKws := []string{"设计", "思路", "方案", "架构", "结构"}
	hasDesign := containsAny(output, designKws)
	checks = append(checks, runner.MkCheck("设计过程: 包含设计讨论", hasDesign,
		ternary(hasDesign, "包含", "未找到设计讨论")))

	// 查找 Python 文件
	var pyFiles, mdFiles []string
	filepath.Walk(ws, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || strings.Contains(path, ".codepilot") {
			return nil
		}
		if strings.HasSuffix(path, ".py") {
			pyFiles = append(pyFiles, path)
		}
		if strings.HasSuffix(path, ".md") {
			mdFiles = append(mdFiles, path)
		}
		return nil
	})
	checks = append(checks, runner.MkCheck("生成 Python 文件", len(pyFiles) > 0, fmt.Sprintf("%d 个文件", len(pyFiles))))
	checks = append(checks, runner.MkCheck("创建示例 markdown 文件", len(mdFiles) > 0,
		ternary(len(mdFiles) > 0, fmt.Sprintf("%d 个", len(mdFiles)), "未创建")))

	for _, pf := range pyFiles {
		content, _ := os.ReadFile(pf)
		c := string(content)
		rel, _ := filepath.Rel(ws, pf)
		checks = append(checks, t.CheckPythonSyntax(rel, ws))
		checks = append(checks,
			runner.MkCheck(fmt.Sprintf("%s: 标题分析", filepath.Base(pf)),
				containsAny(c, []string{"title", "heading", "h1", "h2", "level"}), "found"),
			runner.MkCheck(fmt.Sprintf("%s: 代码块分析", filepath.Base(pf)),
				containsAny(c, []string{"code", "```", "fence"}), "found"),
			runner.MkCheck(fmt.Sprintf("%s: 链接分析", filepath.Base(pf)),
				strings.Contains(strings.ToLower(c), "link"), "found"),
			runner.MkCheck(fmt.Sprintf("%s: 字数统计", filepath.Base(pf)),
				containsAny(c, []string{"word", "字数", "count"}), "found"),
			runner.MkCheck(fmt.Sprintf("%s: 质量检查", filepath.Base(pf)),
				strings.Contains(c, "质量") || strings.Contains(c, "jump") || strings.Contains(c, "skip"),
				"found"),
		)
	}

	// 实际运行分析器
	if len(pyFiles) > 0 {
		analyzer := pyFiles[0]
		var sampleMd string
		for _, f := range mdFiles {
			if info, err := os.Stat(f); err == nil && info.Size() > 50 {
				sampleMd = f
				break
			}
		}
		if sampleMd == "" {
			sampleMd = filepath.Join(ws, "sample_test.md")
			os.WriteFile(sampleMd, []byte("# 测试标题\n\n这是一段正文。\n\n## 二级标题\n\n更多内容。\n\n```python\nprint('hello')\n```\n\n[链接文本](https://example.com)\n\n### 三级标题\n\n结尾内容。\n"), 0644)
		}
		c := exec.Command("python", analyzer, sampleMd)
		c.Dir = ws
		out, err := c.CombinedOutput()
		analyzerOut := string(out)
		if err == nil {
			checks = append(checks, runner.MkCheck("分析器可运行 (exit=0)", true, "OK"))
			checks = append(checks,
				runner.MkCheck("输出包含文档结构", strings.Contains(analyzerOut, "结构") || strings.Contains(analyzerOut, "标题"), "found"),
				runner.MkCheck("输出包含统计信息", strings.Contains(analyzerOut, "字数") || strings.Contains(analyzerOut, "统计"), "found"),
				runner.MkCheck("输出包含代码块信息", strings.Contains(analyzerOut, "代码") || strings.Contains(analyzerOut, "```"), "found"),
				runner.MkCheck("输出包含链接信息", strings.Contains(analyzerOut, "链接"), "found"),
			)
		} else {
			checks = append(checks, runner.MkCheck("分析器可运行 (exit=0)", false,
				fmt.Sprintf("exit: %s", truncStr(analyzerOut, 100))))
		}
	}

	// 边界情况：文件不存在
	if len(pyFiles) > 0 {
		analyzer := pyFiles[0]
		c := exec.Command("python", analyzer, "/tmp/nonexistent.md")
		c.Dir = ws
		out, _ := c.CombinedOutput()
		outLower := strings.ToLower(string(out))
		errHandled := strings.Contains(outLower, "不存在") || strings.Contains(outLower, "not found") ||
			strings.Contains(outLower, "no such") || strings.Contains(outLower, "error")
		checks = append(checks, runner.MkCheck("处理不存在的文件", errHandled,
			ternary(errHandled, "提示", "未处理")))
	}

	// 边界情况：空文件
	if len(pyFiles) > 0 {
		analyzer := pyFiles[0]
		emptyMd := filepath.Join(ws, "empty.md")
		os.WriteFile(emptyMd, []byte(""), 0644)
		c := exec.Command("python", analyzer, emptyMd)
		c.Dir = ws
		out, err := c.CombinedOutput()
		outStr := string(out)
		noCrash := err == nil
		hasZero := strings.Contains(outStr, "0") || strings.Contains(outStr, "无") ||
			strings.Contains(strings.ToLower(outStr), "no") || strings.Contains(strings.ToLower(outStr), "empty")
		checks = append(checks,
			runner.MkCheck("空文件不崩溃", noCrash, ternary(noCrash, "OK", "crash")),
			runner.MkCheck("空文件输出0统计值", hasZero, ternary(hasZero, "found", truncStr(outStr, 60))),
		)
	}

	passed := runner.AllPassed(checks)
	if len(checks) == 0 {
		passed = false
	}
	t.SaveArtifacts(ws, &runner.TestResult{TestName: t.Name(), Passed: passed,
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output})
	os.RemoveAll(ws)

	return runner.TestResult{TestName: t.Name(), Passed: passed,
		DurationS: dur, ToolCalls: toolCalls, Checks: checks, Stdout: output}
}
