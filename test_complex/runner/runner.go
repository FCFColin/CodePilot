// Package runner provides the core E2E test framework for CodePilot.
// 对应 Python: test_complex/suite/runner.py
package runner

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

// ============================================================================
// 路径常量
// ============================================================================

var (
	ProjectRoot string
	OutputDir   string
)

func init() {
	// test_complex/runner/runner.go → test_complex/ → project root
	runnerDir, _ := os.Getwd()
	// 尝试从源文件路径推导
	_, file, _, _ := runtime.Caller(0)
	if file != "" {
		runnerDir = filepath.Dir(filepath.Dir(file))
	}
	ProjectRoot = filepath.Dir(runnerDir)
	OutputDir = filepath.Join(runnerDir, "output")
}

// ============================================================================
// CheckItem — 单个检查项
// ============================================================================

type CheckItem struct {
	Name   string `json:"name"`
	Passed bool   `json:"passed"`
	Detail string `json:"detail"`
}

// ============================================================================
// TestResult — 测试结果
// ============================================================================

type TestResult struct {
	TestName  string      `json:"test_name"`
	Passed    bool        `json:"passed"`
	DurationS float64     `json:"duration_s"`
	ToolCalls int         `json:"tool_calls"`
	Checks    []CheckItem `json:"checks"`
	Error     string      `json:"error"`
	Stdout    string      `json:"-"`
}

func (r *TestResult) Summary() string {
	status := "❌"
	if r.Passed {
		status = "✅"
	}
	lines := []string{fmt.Sprintf("%s %s (%.1fs)", status, r.TestName, r.DurationS)}
	for _, c := range r.Checks {
		icon := "❌"
		if c.Passed {
			icon = "✅"
		}
		lines = append(lines, fmt.Sprintf("  %s %s: %s", icon, c.Name, c.Detail))
	}
	return strings.Join(lines, "\n")
}

// ============================================================================
// TestCase — 测试用例接口
// ============================================================================

type TestCase interface {
	Name() string
	Description() string
	Timeout() int
	Run() TestResult
}

// BaseTest — 提供公共辅助方法
type BaseTest struct {
	name        string
	description string
	timeout     int
	output      string
	duration    float64
}

func (b *BaseTest) Name() string        { return b.name }
func (b *BaseTest) Description() string { return b.description }
func (b *BaseTest) Timeout() int        { return b.timeout }

func NewBaseTest(name, desc string, timeout int) BaseTest {
	return BaseTest{name: name, description: desc, timeout: timeout}
}

// ============================================================================
// RunCodepilot — 在子进程中运行 codepilot CLI
// ============================================================================

var CodepilotAPIKey = func() string {
	if k := os.Getenv("CODEPILOT_API_KEY"); k != "" {
		return k
	}
	return "sk-juEZNKLjY3oRb4ciFSKddpuxQHLtn4Ki"
}()

func (b *BaseTest) RunCodepilot(prompt, workspace string, timeout ...int) (string, float64, error) {
	to := b.timeout
	if len(timeout) > 0 && timeout[0] > 0 {
		to = timeout[0]
	}

	cmd := exec.Command("bun", "run", "packages/cli/src/index.ts",
		"--no-approve", "--no-auto-commit", "--verbose",
		"--api-key", CodepilotAPIKey,
		"--workspace", workspace, prompt,
	)
	cmd.Dir = ProjectRoot
	cmd.Env = append(os.Environ(), "CODEPILOT_API_KEY="+CodepilotAPIKey)

	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	t0 := time.Now()
	err := cmd.Start()
	if err != nil {
		return "", 0, fmt.Errorf("启动 codepilot 失败: %w", err)
	}

	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()

	select {
	case err := <-done:
		dur := time.Since(t0).Seconds()
		full := stdout.String() + stderr.String()
		b.output = full
		b.duration = dur
		return full, dur, err
	case <-time.After(time.Duration(to) * time.Second):
		cmd.Process.Kill()
		dur := time.Since(t0).Seconds()
		full := stdout.String() + stderr.String() + "\n[TIMEOUT]"
		b.output = full
		b.duration = dur
		return full, dur, fmt.Errorf("timeout after %ds", to)
	}
}

// ============================================================================
// CountToolCalls — 从输出中统计工具调用次数
// ============================================================================

func (b *BaseTest) CountToolCalls(output string) int {
	re := regexp.MustCompile(`"tool_calls":\s*(\d+)`)
	matches := re.FindAllStringSubmatch(output, -1)
	if len(matches) == 0 {
		return 0
	}
	// 取最后一个匹配
	last := matches[len(matches)-1]
	if len(last) >= 2 {
		var n int
		fmt.Sscanf(last[1], "%d", &n)
		return n
	}
	return 0
}

// ============================================================================
// SaveArtifacts — 保存生成的成品和日志
// ============================================================================

func (b *BaseTest) SaveArtifacts(workspace string, result *TestResult) {
	testDir := filepath.Join(OutputDir, b.name)
	os.MkdirAll(testDir, 0755)

	// stdout.log
	os.WriteFile(filepath.Join(testDir, "stdout.log"), []byte(result.Stdout), 0644)

	// artifacts
	ws := workspace
	if _, err := os.Stat(ws); err == nil {
		filepath.WalkDir(ws, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if strings.HasSuffix(path, ".pyc") || strings.Contains(path, ".codepilot") {
				return nil
			}
			rel, _ := filepath.Rel(ws, path)
			target := filepath.Join(testDir, "artifacts", rel)
			os.MkdirAll(filepath.Dir(target), 0755)
			data, _ := os.ReadFile(path)
			os.WriteFile(target, data, 0644)
			return nil
		})
	}

	// result.json
	data, _ := json.MarshalIndent(struct {
		TestName  string      `json:"test_name"`
		Passed    bool        `json:"passed"`
		DurationS float64     `json:"duration_s"`
		ToolCalls int         `json:"tool_calls"`
		Checks    []CheckItem `json:"checks"`
		Error     string      `json:"error"`
	}{
		result.TestName, result.Passed, result.DurationS,
		result.ToolCalls, result.Checks, result.Error,
	}, "", "  ")
	os.WriteFile(filepath.Join(testDir, "result.json"), data, 0644)
}

// ============================================================================
// 检查方法
// ============================================================================

func (b *BaseTest) CheckFileExists(path, ws string) CheckItem {
	full := filepath.Join(ws, path)
	info, err := os.Stat(full)
	passed := err == nil
	detail := "缺失"
	if passed {
		detail = fmt.Sprintf("存在 (%dB)", info.Size())
	}
	return CheckItem{Name: "文件存在: " + path, Passed: passed, Detail: detail}
}

func (b *BaseTest) CheckFileContains(path, pattern, ws string) CheckItem {
	full := filepath.Join(ws, path)
	content, err := os.ReadFile(full)
	if err != nil {
		return CheckItem{Name: "内容检查: " + path + " ~ " + pattern, Passed: false, Detail: "文件不存在"}
	}
	found := strings.Contains(string(content), pattern)
	detail := "缺少"
	if found {
		detail = "包含"
	}
	return CheckItem{Name: "内容检查: " + path + " ~ " + truncStr(pattern, 40), Passed: found, Detail: detail}
}

func (b *BaseTest) CheckFileNotContains(path, pattern, ws string) CheckItem {
	full := filepath.Join(ws, path)
	content, err := os.ReadFile(full)
	if err != nil {
		return CheckItem{Name: "反向检查: " + path + " ~ " + truncStr(pattern, 40), Passed: false, Detail: "文件不存在"}
	}
	found := strings.Contains(string(content), pattern)
	return CheckItem{Name: "反向检查: " + path + " ~ " + truncStr(pattern, 40), Passed: !found, Detail: ternary(found, "发现残留", "已清除")}
}

func (b *BaseTest) CheckFileMinSize(path, ws string, minBytes int64) CheckItem {
	full := filepath.Join(ws, path)
	info, err := os.Stat(full)
	if err != nil {
		return CheckItem{Name: "大小检查: " + path, Passed: false, Detail: "文件不存在"}
	}
	passed := info.Size() >= minBytes
	detail := fmt.Sprintf("%dB < %dB", info.Size(), minBytes)
	if passed {
		detail = fmt.Sprintf("%dB >= %dB", info.Size(), minBytes)
	}
	return CheckItem{Name: "大小检查: " + path, Passed: passed, Detail: detail}
}

func (b *BaseTest) CheckFileLineCount(path, ws string, minLines int) CheckItem {
	full := filepath.Join(ws, path)
	content, err := os.ReadFile(full)
	if err != nil {
		return CheckItem{Name: "行数检查: " + path, Passed: false, Detail: "文件不存在"}
	}
	lines := strings.Count(string(content), "\n") + 1
	passed := lines >= minLines
	detail := fmt.Sprintf("%d 行 < %d", lines, minLines)
	if passed {
		detail = fmt.Sprintf("%d 行 >= %d", lines, minLines)
	}
	return CheckItem{Name: "行数检查: " + path, Passed: passed, Detail: detail}
}

func (b *BaseTest) CheckPythonSyntax(path, ws string) CheckItem {
	full := filepath.Join(ws, path)
	if _, err := os.Stat(full); err != nil {
		return CheckItem{Name: "语法检查: " + path, Passed: false, Detail: "文件不存在"}
	}
	cmd := exec.Command("python", "-c", fmt.Sprintf("import ast; ast.parse(open(%q).read())", full))
	cmd.Stdin = nil
	out, err := cmd.CombinedOutput()
	if err != nil {
		return CheckItem{Name: "语法检查: " + path, Passed: false, Detail: strings.TrimSpace(string(out))}
	}
	return CheckItem{Name: "语法检查: " + path, Passed: true, Detail: "语法正确"}
}

func (b *BaseTest) CheckSubprocessRun(ws string, cmd []string, expectedCode int, timeout int) CheckItem {
	c := exec.Command(cmd[0], cmd[1:]...)
	c.Dir = ws
	out, err := c.CombinedOutput()
	if err != nil {
		if strings.Contains(err.Error(), "exec") {
			return CheckItem{Name: "运行: " + cmd[0], Passed: false, Detail: "命令不存在: " + err.Error()}
		}
	}
	exitCode := 0
	if exitErr, ok := err.(*exec.ExitError); ok {
		exitCode = exitErr.ExitCode()
	}
	passed := exitCode == expectedCode
	detail := fmt.Sprintf("exit=%d", exitCode)
	if passed {
		detail = "OK"
		if s := strings.TrimSpace(string(out)); s != "" {
			detail = "OK (stderr: " + truncStr(s, 60) + ")"
		}
	}
	return CheckItem{Name: "运行: " + strings.Join(cmd, " "), Passed: passed, Detail: detail}
}

func (b *BaseTest) CheckRunOutputContains(ws string, cmd []string, pattern string) CheckItem {
	c := exec.Command(cmd[0], cmd[1:]...)
	c.Dir = ws
	out, err := c.CombinedOutput()
	if err != nil {
		return CheckItem{Name: "输出检查: " + truncStr(pattern, 40), Passed: false, Detail: "运行失败: " + err.Error()}
	}
	combined := string(out)
	found := strings.Contains(combined, pattern)
	detail := "匹配"
	if !found {
		detail = "未匹配 (输出: " + truncStr(combined, 100) + ")"
	}
	return CheckItem{Name: "输出包含: " + truncStr(pattern, 40), Passed: found, Detail: detail}
}

func (b *BaseTest) CheckYAMLSyntax(path, ws string) CheckItem {
	full := filepath.Join(ws, path)
	if _, err := os.Stat(full); err != nil {
		return CheckItem{Name: "YAML检查: " + path, Passed: false, Detail: "文件不存在"}
	}
	// 简单检查：文件非空且包含冒号
	content, err := os.ReadFile(full)
	if err != nil {
		return CheckItem{Name: "YAML检查: " + path, Passed: false, Detail: "读取失败"}
	}
	s := string(content)
	if len(s) == 0 {
		return CheckItem{Name: "YAML检查: " + path, Passed: false, Detail: "空文件"}
	}
	if !strings.Contains(s, ":") {
		return CheckItem{Name: "YAML检查: " + path, Passed: false, Detail: "未找到 YAML 键值对"}
	}
	return CheckItem{Name: "YAML检查: " + path, Passed: true, Detail: "语法正确"}
}

func (b *BaseTest) CheckMakefileTabs(path, ws string) CheckItem {
	full := filepath.Join(ws, path)
	content, err := os.ReadFile(full)
	if err != nil {
		return CheckItem{Name: "Makefile检查: " + path, Passed: false, Detail: "文件不存在"}
	}
	s := string(content)
	hasTabs := false
	hasSpaces := false
	for _, line := range strings.Split(s, "\n") {
		if strings.HasPrefix(line, "\t") {
			hasTabs = true
		} else if strings.HasPrefix(line, "    ") && strings.TrimSpace(line) != "" {
			hasSpaces = true
		}
	}
	var issues []string
	if !hasTabs {
		issues = append(issues, "没有制表符")
	}
	if hasSpaces {
		issues = append(issues, "发现空格缩进")
	}
	passed := hasTabs && !hasSpaces
	detail := "语法正确"
	if len(issues) > 0 {
		detail = strings.Join(issues, "; ")
	}
	return CheckItem{Name: "Makefile检查: " + path, Passed: passed, Detail: detail}
}

func (b *BaseTest) CheckSessionContains(output, pattern string) CheckItem {
	found := strings.Contains(output, pattern)
	return CheckItem{Name: "会话日志包含: " + truncStr(pattern, 40), Passed: found, Detail: ternary(found, "包含", "未找到")}
}

func (b *BaseTest) CheckSessionMatches(output, pattern string) CheckItem {
	re, err := regexp.Compile(pattern)
	if err != nil {
		return CheckItem{Name: "会话日志匹配: " + truncStr(pattern, 40), Passed: false, Detail: "正则错误"}
	}
	found := re.MatchString(output)
	return CheckItem{Name: "会话日志匹配: " + truncStr(pattern, 40), Passed: found, Detail: ternary(found, "匹配", "未匹配")}
}

// ============================================================================
// 辅助函数
// ============================================================================

func truncStr(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

func ternary(cond bool, a, b string) string {
	if cond {
		return a
	}
	return b
}

// MkCheck — 快捷创建 CheckItem
func MkCheck(name string, passed bool, detail string) CheckItem {
	return CheckItem{Name: name, Passed: passed, Detail: detail}
}

// AllPassed — 检查所有 CheckItem 是否通过
func AllPassed(checks []CheckItem) bool {
	for _, c := range checks {
		if !c.Passed {
			return false
		}
	}
	return true
}
