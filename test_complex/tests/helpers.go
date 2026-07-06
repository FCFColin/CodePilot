package tests

import "strings"

// containsAny checks if string s contains any of the keywords.
func containsAny(s string, kws []string) bool {
	for _, kw := range kws {
		if strings.Contains(s, kw) {
			return true
		}
	}
	return false
}

// ternary is a simple ternary helper.
func ternary(cond bool, a, b string) string {
	if cond {
		return a
	}
	return b
}

// truncStr truncates string to n characters.
func truncStr(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
