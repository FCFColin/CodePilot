# Task 0.1 Report: 创建共享 Protocols 包

**Status:** DONE

**Commit:** f0eed7c - feat: add shared protocols package for cross-layer interfaces

**Files created:**
- `src/codepilot/protocols/__init__.py`
- `src/codepilot/protocols/_core.py` (TextDelta, ThinkingDelta, ToolCall, Usage, Done, AgentEvent, Message, ToolCallResult)
- `src/codepilot/protocols/_provider.py` (ProviderProtocol)
- `src/codepilot/protocols/_tool.py` (ToolResult, SandboxProtocol, ApprovalProtocol)
- `src/codepilot/protocols/_security.py` (SandboxInterface, ApprovalInterface)

**Verification:**
- Import test: `from codepilot.protocols._core import *; from codepilot.protocols._provider import *; from codepilot.protocols._tool import *; from codepilot.protocols._security import *` → OK
- Ruff lint: All checks passed (6 auto-fixed: trailing newlines + unused import)

**Concerns:** None.