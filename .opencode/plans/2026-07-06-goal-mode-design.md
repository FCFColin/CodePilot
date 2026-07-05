# Goal Mode / Ralph Wiggum 循环 — 设计文档

## 概述

为 CodePilot 添加 **Goal Mode（目标驱动自动执行模式）**，使 Agent 能接收一个目标描述后持续自主运行，直到目标完成或被用户中断。此功能对标 Claude Code 的 `/goal` 命令，同时融合 Ralph Wiggum 循环思想——Agent 在循环中每次只推进一步，直到目标达成。

## 背景

### 当前状态

- **普通模式**：用户每输入一条消息 → Agent 执行一轮 LLM 调用 + 工具调用 → 回复 → 等待下一次输入
- **已有上限**：`max_iterations: 100`、`max_tool_calls_per_turn: 25`、`max_session_tokens: 500000`
- **已有循环检测**：`LoopDetector`（基于 blake2b 哈希的滚动窗口，防病态循环）
- **缺少**：
  - 在 REPL 或 CLI 中设置目标的机制
  - 持续自动运行直到目标完成的循环编排
  - 上限的 Goal Mode 豁免逻辑

### 需求

1. `/goal <描述>` Slash 命令：设定目标并进入持续执行模式
2. `--goal <描述>` CLI 参数：从命令行启动时直接进入 Goal Mode
3. Goal Mode 下覆盖所有上限（迭代次数、工具调用数、token 用量）
4. Ralph Wiggum 防循环在 Goal Mode 下继续生效，但阈值调整
5. 用户可随时 Ctrl+C 中断

## 架构设计

### 核心概念

Goal Mode 的循环模型：

```
普通模式（每次需用户输入）:
  输入 → 思考 → 工具 → ... → 回复 → [等待用户]

Goal Mode（持续自动）:
  目标 → 思考 → 工具 → ... → 评估进度
       ↻ 未完成 → 继续思考 → 工具 → ... → 评估进度
       ↻ 未完成 → ...
       ✓ 完成 → 返回结果
```

### 组件改动

#### 1. AgentLoop (`src/codepilot/agent/loop.py`)

新增属性：
- `goal_mode: bool` — 是否处于 Goal Mode
- `goal_description: str` — 当前目标描述

修改方法：
- `_run_loop()`: 当 `goal_mode=True` 时跳过三个 cap 检查
- `run()`: 新增 `goal_mode` 参数通路

#### 2. GoalLoop 编排器 (`src/codepilot/agent/goal_loop.py` — 新建)

核心编排逻辑：

```python
class GoalLoop:
    """目标驱动持续循环编排器。"""

    def __init__(self, agent_loop: AgentLoop, context_manager: ContextManager):
        ...

    async def run(self, goal: str) -> str:
        """运行目标直到完成或取消。"""
        1. 设置 agent_loop.goal_mode = True, goal_description = goal
        2. 构造 Goal Mode system prompt（包含目标描述和完成标记指令）
        3. 将目标消息注入上下文
        4. 循环:
           a. 调用 agent_loop._run_loop_inner()（一次 LLM 调用 + 工具执行）
           b. 检查回复中是否含 [GOAL_ACHIEVED] 标记
           c. 若有 → 退出循环
           d. 若无 → 注入续行提示消息 → 继续
        5. 设置 agent_loop.goal_mode = False
        6. 返回完整结果

    def is_goal_achieved(self, text: str) -> bool:
        """检查标记。"""

    def _build_goal_prompt(self, goal: str) -> str:
        """构建 Goal Mode 系统提示后缀。"""

    def _build_continuation_prompt(self) -> str:
        """构建续行提示。"""
```

#### 3. `/goal` 命令处理器 (`src/codepilot/commands/goal.py` — 新建)

```python
class GoalCommands:
    def __init__(self, ctx: CommandContext, goal_loop: GoalLoop):
        ...

    async def handle_goal(self, arg: str) -> bool:
        """
        处理 /goal <描述>:
        1. 验证参数非空
        2. 调用 goal_loop.run(arg)
        3. 显示结果
        """
```

#### 4. CLI 参数 (`src/codepilot/cli.py`)

新增参数：
```python
parser.add_argument(
    "--goal", "-g",
    dest="goal",
    help="目标模式：设定目标后持续自动执行直到完成",
)
```

`--goal` 启动流程：
```
parse_args
  → goal 非空
  → create_app
  → asyncio.run(app.run_goal(args.goal))
  → 完成后退出
```

#### 5. 注册路由 (`src/codepilot/app_commands.py`)

在 `SLASH_COMMAND_MAP` 中新增：
```python
"/goal": "handle_goal",
```

在 `App.__init__` 中创建 `GoalLoop` 实例并传递给命令上下文。

#### 6. App 层 (`src/codepilot/app.py`)

新增方法：
```python
async def run_goal(self, goal: str) -> None:
    """Goal Mode 入口。"""
    self.goal_loop = GoalLoop(self.agent_loop, self.context_manager)
    result = await self.goal_loop.run(goal)
    # 显示结果
```

CLI 入口逻辑调整：
```python
if args.goal:
    asyncio.run(app.run_goal(args.goal))
elif args.prompt:
    ...
```

## 详细行为

### Goal Mode System Prompt 后缀

```
## 目标驱动模式

你的目标是: {goal_description}

在此模式下，你将持续自动工作直到目标完成。
每次完成任务的一部分后，检查是否已完成全部目标。

当目标完全达成时，在回复末尾添加标记: [GOAL_ACHIEVED]
不要询问用户许可——基于你的判断自主行动。
```

### 续行机制

当一轮 LLM 响应结束（不再调用工具）但未检测到 `[GOAL_ACHIEVED]` 时，自动注入续行提示：

```
## 继续执行

请继续推进目标。如果目标已完成，请回复 [GOAL_ACHIEVED]。
如果遇到阻碍，调整策略再试。不要询问用户。
```

### 上限豁免

| 上限 | 普通模式 | Goal Mode |
|------|---------|-----------|
| max_iterations (100) | 生效 | 跳过 |
| max_tool_calls_per_turn (25) | 生效 | 跳过 |
| max_session_tokens (500K) | 生效 | 跳过 |
| LoopDetector 软警告 | 生效 | 生效 |
| LoopDetector 硬终止 | 2 次连续触发 | **3 次**连续触发 |
| Ctrl+C 中断 | 终止本轮 | 终止整个 Goal Loop |

### LoopDetector 调整

Goal Mode 下工具调用更频繁，需要将硬终止阈值从 2 提升到 3（在 `rate_guard.py` 中检查 `goal_mode` 时调整）。

## 错误处理

- **LLM 调用失败**：记录错误，继续循环（最多重试 2 次）
- **工具执行失败**：将错误注入上下文，让 LLM 调整策略
- **连续失败**：由 MistakeTracker（连续错误 3 次）终止
- **用户中断**：Ctrl+C → AgentLoop.cancel() → GoalLoop 检测到取消 → 退出循环

## 测试策略

### 单元测试
- `tests/unit/test_goal_loop.py`:
  - GoalLoop 初始化
  - `is_goal_achieved` 标记检测
  - 系统 prompt 构建
- `tests/unit/test_agent_loop_goal.py`:
  - `goal_mode` 下跳过 caps
  - `goal_mode` 下 LoopDetector 阈值调整

### 集成测试
- `tests/integration/test_goal_mode.py`:
  - `/goal` 命令路由
  - `--goal` CLI 参数解析
  - 完整的 Goal Loop（mock LLM）

## 依赖

- 无新增外部依赖
- 复用现有组件：`AgentLoop`、`LoopDetector`、`ContextManager`、`ToolExecService`

## 未来扩展

- Goal Mode 下的中间进度报告
- 从配置文件加载预设目标
- Goal Mode 下的自动 Git 提交策略
- 多目标队列
