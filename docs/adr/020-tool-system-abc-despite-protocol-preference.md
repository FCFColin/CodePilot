# ADR-020: 工具系统保留 ABC 尽管项目优先选择 Protocol

## 状态

Accepted — 2026-06-26

> ⚠️ **审计备注：** 本 ADR 与 ADR-003（Protocol vs ABC）存在表面冲突，需在此说明为何 Tool 层是例外。

## 上下文

ADR-003 决定项目优先使用 `Protocol`（结构化子类型）而非 `ABC`（名义子类型），理由是 Protocol 支持鸭子类型、无需继承、更灵活。

然而，工具系统（`tools/registry.py` 中的 `BaseTool`）仍然使用 `ABC`（抽象基类）：

```python
class BaseTool(ABC):
    """工具基类。"""
    
    name: str
    description: str
    parameters: dict[str, Any]
    idempotent: bool = True
    
    @abstractmethod
    def execute(self, **kwargs: Any) -> ToolResult:
        ...
```

项目中的 Protocol 使用情况：
- `SandboxProtocol`（`tools/registry.py:67`）— 沙箱接口
- `ApprovalProtocol`（`tools/registry.py`）— 审批接口
- `UICallback`（`agent/loop.py:85`）— UI 回调接口
- `BaseProvider`（`providers/base.py`）— Provider 接口

Tool 层的 ABC 使用情况：
- `BaseTool(ABC)`（`tools/registry.py`）— 所有工具的基类

## 决策

工具系统保留 `ABC`，不迁移到 `Protocol`。ADR-003 的 Protocol 优先原则适用于**接口定义**（无状态的协议契约），而工具系统是**基类继承**（有共享状态和模板方法）。

## 理由

1. **共享状态：** `BaseTool` 定义了实例属性（`name`、`description`、`parameters`、`idempotent`），所有工具子类共享这些属性的定义。Protocol 不支持定义实例属性（只能定义方法签名），迁移到 Protocol 后每个工具需要重复定义这些属性。

2. **模板方法模式：** `BaseTool` 可能包含非抽象方法（如工具执行的前置/后置处理），Protocol 不支持提供方法实现。

3. **注册时类型检查：** `ToolRegistry.register()` 需要确保注册的对象是 `BaseTool` 子类（通过 `isinstance` 检查）。Protocol 的 `isinstance` 检查需要 `@runtime_checkable`，且只检查方法签名存在性，不检查属性值。

4. **有限子类集：** 工具是封闭集合（约 10 个内置工具），不需要鸭子类型的开放性。Protocol 的核心优势——"任何满足接口的对象都能用"——在工具系统中无价值。

5. **Pydantic 集成：** 工具的 `parameters` 字段是 JSON Schema dict，与 Pydantic `BaseModel` 有潜在的集成需求。ABC + Pydantic 的组合比 Protocol 更自然。

## 与 ADR-003 的关系

ADR-003 的 Protocol 优先原则适用于以下场景：
- 接口消费者（如 `AgentLoop`）不应强制依赖接口提供者的具体类型
- 接口实现可能是开放的（第三方可提供新实现）
- 接口是无状态的（只定义方法签名）

Tool 系统不满足上述条件：
- `ToolRegistry` 是唯一的工具消费者
- 工具集是封闭的（内置工具 + MCP 工具包装器）
- 工具有共享状态（`name`、`description` 等属性）

因此，Tool 系统保留 ABC 是对 ADR-003 原则的合理例外，而非违反。

## 放弃的替代方案

- **迁移到 Protocol：** 已排除。原因：Protocol 不支持实例属性定义，每个工具需要重复声明 `name`/`description`/`parameters`/`idempotent`，增加样板代码且无法通过基类强制约束。
- **Protocol + Mixin 组合：** 定义 `ToolProtocol`（方法签名）+ `ToolMixin`（共享属性），工具继承 Mixin 并满足 Protocol。已排除。原因：引入两个概念解决一个简单问题，过度设计。
- **函数式工具注册：** 工具注册为 `(name, description, parameters, callable)` 元组。已排除。原因：失去面向对象的封装性，`idempotent` 等属性无处挂载。

## 后果

### 优势

- 工具子类自动继承 `name`/`description`/`parameters`/`idempotent` 属性定义
- `@abstractmethod` 在实例化时强制实现 `execute()`
- `isinstance(tool, BaseTool)` 提供可靠的类型检查
- 代码直观，新工具开发者只需继承 `BaseTool` 并实现 `execute()`

### 劣势

- 与 ADR-003 的 Protocol 优先原则表面不一致，需要本 ADR 解释例外
- 工具必须继承 `BaseTool`，不支持鸭子类型注册

## 验证口径

- `tools/registry.py` 中 `BaseTool` 继承 `ABC`
- 所有内置工具（`tools/*.py`）继承 `BaseTool`
- `ToolRegistry.register()` 通过 `isinstance` 检查工具类型
- `SandboxProtocol`、`ApprovalProtocol`、`UICallback` 使用 `Protocol`（与 ADR-003 一致）
