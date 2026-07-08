> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-003: 使用 Protocol 替代 ABC 做依赖注入

## 状态

已采纳

## 上下文

CodePilot 的 AgentLoop 需要与多个组件交互：Sandbox（路径/命令校验）、ApprovalManager（用户审批）、UICallback（UI 回调）。这些组件由 App 组合根注入到 AgentLoop，需要定义接口契约。

可选方案：

1. **ABC（抽象基类）** — 显式继承，`@abstractmethod` 强制实现
2. **Protocol（结构子类型）** — 鸭子类型兼容，`@runtime_checkable` 可选运行时检查
3. **回调函数** — 直接传入函数引用，无接口约束

## 决策

选择 **Protocol** 定义依赖注入接口，具体为 `SandboxProtocol`、`ApprovalProtocol`、`UICallback` 三个 Protocol 类。

## 理由

1. **结构子类型（Structural Subtyping）**：Sandbox 和 ApprovalManager 无需显式继承 Protocol，只要方法签名匹配即可。这避免了 ABC 的"菱形继承"问题和脆弱基类问题。

2. **实现自由度**：`Sandbox` 类（`security/sandbox.py`）和 `ApprovalManager` 类（`security/approval.py`）各自独立演化，无需关心 Protocol 定义。如果未来添加新的沙箱实现（如远程沙箱），只需方法签名匹配即可注入。

3. **可选依赖**：AgentLoop 构造函数中 `sandbox: SandboxProtocol | None = None`，传入 `None` 时跳过校验。Protocol 天然支持这种可选注入模式。

4. **`@runtime_checkable`**：`SandboxProtocol` 和 `ApprovalProtocol` 标记为 `@runtime_checkable`，支持 `isinstance(obj, SandboxProtocol)` 运行时检查，便于调试和防御性编程。

5. **UICallback Protocol**：`UICallback` 定义了 7 个异步方法（`on_text_delta`、`on_tool_call` 等），由 `DisplayManager` 实现。Protocol 使得 UI 层可独立替换（如 Web UI、API Server），无需修改 AgentLoop。

6. **与 ABC 的共存**：`BaseProvider` 和 `BaseTool` 仍使用 ABC，因为它们需要 `@abstractmethod` 强制子类实现，且继承层次固定（OpenAI/Anthropic 两种 Provider，10+ 种 Tool）。Protocol 用于"横切关注点"的依赖注入，ABC 用于"纵向继承"的抽象。详细理由参见 ADR-020（工具系统保留 ABC）。

## 后果

### 优势

- 组件解耦：Sandbox/ApprovalManager 不依赖 AgentLoop 的接口定义
- 可测试性：Mock 对象无需继承 ABC，只需方法签名匹配
- 灵活替换：UI 层可独立替换为 Web/API 实现
- 类型安全：mypy 支持 Protocol 的结构子类型检查

### 劣势

- Protocol 不强制实现方显式声明（"隐式接口"），可能导致方法签名不匹配时才发现错误
- `@runtime_checkable` 仅检查方法是否存在，不检查签名（mypy 静态检查弥补此缺陷）
- 团队需理解结构子类型 vs 名义子类型的区别

