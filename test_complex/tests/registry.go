// Package tests contains all E2E test cases for CodePilot.
// 对应 Python: test_complex/suite/tests.py 的 ALL_TESTS 注册表
package tests

import "codepilot/test_complex/runner"

// AllTests — 测试注册表（按名称排序）
var AllTests = map[string]runner.TestCase{}

// register — 注册测试用例
func register(tc runner.TestCase) {
	AllTests[tc.Name()] = tc
}
