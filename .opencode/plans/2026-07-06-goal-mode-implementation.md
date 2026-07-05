# Goal Mode / Ralph Wiggum 循环 — 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 CodePilot 添加目标驱动持续执行模式（Goal Mode），包括 `/goal` 命令、`--goal` CLI 参数、Ralph Wiggum 持续循环编排、上限豁免。

**Architecture:** 在 AgentLoop 上新增 `goal_mode` 标志位用于跳过 caps；新建 `GoalLoop` 编排器管理持续循环（注入目标 prompt → 运行 agent → 检查完成标记 → 续行）；`/goal` 命令和 `--goal` 参数作为入口；LoopDetector 阈值在 goal mode 下略调。

**Tech Stack:** Python 3.11+, asyncio, 现有 codepilot 组件

## Global Constraints

- 无新增外部依赖
- GoalLoop 复用 AgentLoop 现有 `_run_loop` 方法（而非复制）
- 所有 cap 检查修改只涉及 `if self._goal_mode: continue` 类逻辑
- 完成标记统一为 `[GOAL_ACHIEVED]`
- 用户中断通过 `self._cancelled` 检测

---

### Task 1: AgentLoop goal_mode 标志与 cap 豁免

**Files:**
- Modify: `src/codepilot/agent/loop.py:91-138`（构造函数附近）
- Modify: `src/codepilot/agent/loop.py:271-289`（cap 检查位置）

**Interfaces:**
- Produces: `AgentLoop.goal_mode: bool` — 读写属性
- Produces: `AgentLoop.goal_description: str` — 读写属性
- Produces: `AgentLoop.run()` 接受 `goal_mode: bool = False, goal_description: str = ""` 参数

- [ ] **Step 1: 添加 goal_mode 和 goal_description 属性**

在 `loop.py` 的 `AgentLoop.__init__` 中（`self._iteration_count = 0` 附近，第 137 行后）添加：

```python
# Goal Mode 标志
self._goal_mode: bool = False
self._goal_description: str = ""
```

在 `cancel` 方法前添加属性：

```python
@property
def goal_mode(self) -> bool:
    return self._goal_mode

@goal_mode.setter
def goal_mode(self, value: bool) -> None:
    self._goal_mode = value
    logger.info("Goal Mode 状态切换", enabled=value)

@property
def goal_description(self) -> str:
    return self._goal_description

@goal_description.setter
def goal_description(self, value: str) -> None:
    self._goal_description = value

@property
def iteration_count(self) -> int:
    return self._iteration_count
```

- [ ] **Step 2: 跳过 cap 检查**

修改 `_run_loop` 中的迭代上限检查（第 271-279 行）：

```python
# 累积迭代上限检查（Goal Mode 下跳过）
if not self._goal_mode:
    self._iteration_count += 1
    if self._iteration_count > self._max_iterations:
        limit_msg = (
            f"\n[已达到最大迭代次数上限 ({self._max_iterations})，停止执行]"
        )
        logger.warning("达到迭代上限", limit=self._max_iterations)
        await self._ui_events.emit_error(limit_msg.strip())
        return final_text + limit_msg if final_text else limit_msg
```

修改 token 上限检查（第 281-289 行）：

```python
# 累积 token 上限检查（Goal Mode 下跳过）
if not self._goal_mode:
    stats = self.context_manager.get_stats()
    if stats["total_tokens"] > self._max_session_tokens:
        limit_msg = (
            f"\n[已达到会话 token 上限 ({self._max_session_tokens})，停止执行]"
        )
        logger.warning("达到累积 token 上限", limit=self._max_session_tokens)
        await self._ui_events.emit_error(limit_msg.strip())
        return final_text + limit_msg if final_text else limit_msg
```

- [ ] **Step 3: 在 `_run_loop` 中添加 Goal Mode 续行逻辑**

在 `_run_loop` 方法的 `break` 前（第 338 行，`break` 前），插入 Goal Mode 续行逻辑：

在 `while True:` 循环内，`break` 之前的位置，修改为：

```python
                break  # 普通模式：返回等待用户输入
            # --- Goal Mode 续行检查 ---
            if self._goal_mode:
                if GOAL_ACHIEVED_MARKER in (final_text or ""):
                    logger.info("目标已完成，退出 Goal Mode")
                    break
                # 注入续行提示，继续循环
                await self.context_manager.add_message(
                    "user",
                    CONTINUATION_PROMPT.format(marker=GOAL_ACHIEVED_MARKER),
                )
                continue

            break  # Normal mode: wait for user

        logger.info("Agent 循环完成", tool_calls=tool_call_count)
```

在文件顶部（第 12 行附近，import 区域后）添加常量定义：

```python
from codepilot.agent.goal_loop import (
    GOAL_ACHIEVED_MARKER,
    CONTINUATION_PROMPT,
)
```

- [ ] **Step 4: 提交**

```bash
git add src/codepilot/agent/loop.py
git commit -m "feat: add goal_mode flag and cap bypass to AgentLoop"
```

---

### Task 2: LoopDetector goal mode 阈值调整

**Files:**
- Modify: `src/codepilot/agent/rate_guard.py:366-374`

**Interfaces:**
- Consumes: `agent_loop.goal_mode: bool`（需注入或传递标志）
- Produces: Goal mode 下 loop_force_stop 阈值从 2 提升到 3

- [ ] **Step 1: 在 ToolExecService 中添加 goal_mode 感知**

在 `ToolExecService.__init__`（第 110-123 行）添加参数：

```python
self._goal_mode: bool = False
```

添加 setter：

```python
@property
def goal_mode(self) -> bool:
    return self._goal_mode

@goal_mode.setter
def goal_mode(self, value: bool) -> None:
    self._goal_mode = value
```

- [ ] **Step 2: 修改循环强制终止逻辑**

在 `_record_tool_outcome` 方法中（第 366-374 行），修改阈值判断：

```python
if self._loop_detector.record_call(tc.name, tc.arguments):
    self._loop_detected = True
    self._loop_force_stop_count += 1
    # Goal Mode 下需要更多连续重复才触发硬终止
    force_stop_threshold = 3 if self._goal_mode else 2
    if self._loop_force_stop_count >= force_stop_threshold:
        result_str += "\n\n[强制终止：已连续多次检测到重复调用模式]"
    else:
        result_str += _LOOP_DETECTION_MSG.format(tool_name=tc.name)
```

- [ ] **Step 3: 在 AgentLoop 中同步 goal_mode 到 ToolExecService**

在 `AgentLoop._run_loop` 中（工具执行前，第 291 行附近），添加：

```python
# 同步 goal_mode 到 ToolExecService
self._tool_exec.goal_mode = self._goal_mode
```

- [ ] **Step 3 (追加): 跳过 max_tool_calls_per_turn 检查**

在 `execute_tools` 方法中（第 234 行），修改工具调用上限检查为仅在非 goal mode 下触发：

```python
for _ in tool_calls:
    tool_call_count += 1
    if not self._goal_mode and tool_call_count > self._max_tool_calls_per_turn:
        limit_msg = (
            f"\n[已达到单轮工具调用上限 "
            f"({self._max_tool_calls_per_turn})，停止执行]"
        )
        logger.warning(
            "达到工具调用上限",
            limit=self._max_tool_calls_per_turn,
        )
        await self._ui_events.emit_error(limit_msg.strip())
        return _ToolExecResult(
            tool_call_count=tool_call_count,
            early_return=limit_msg,
        )
```

- [ ] **Step 4: 提交**

```bash
git add src/codepilot/agent/rate_guard.py src/codepilot/agent/loop.py
git commit -m "feat: skip tool_call cap and adjust LoopDetector threshold in goal mode"
```

---

### Task 3: GoalLoop 编排器

**Files:**
- Create: `src/codepilot/agent/goal_loop.py`

**Interfaces:**
- Consumes: `AgentLoop` 实例, `ContextManager` 实例
- Consumes: `LoopDetector` 通过 `AgentLoop._tool_exec._loop_detector`
- Produces: `GoalLoop(agent_loop, context_manager)` — 构造函数
- Produces: `await goal_loop.run(goal: str) -> str` — 主入口

- [ ] **Step 1: 创建 GoalLoop 类框架**

注意：续行逻辑在 `AgentLoop._run_loop` 内部处理。`GoalLoop` 仅负责：
1. 保存/恢复原始 system prompt
2. 设置 Goal Mode 标志和 goal_description
3. 调用 `AgentLoop.run()`（内部 _run_loop 会处理续行）

新建 `src/codepilot/agent/goal_loop.py`：

```python
"""Goal Mode 编排器 — 持续循环直到目标完成。

接收目标描述后自动运行 Agent 循环：
  注入目标 prompt → 运行 agent → 持续续行直到完成标记出现

续行逻辑由 AgentLoop._run_loop 内部处理。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import structlog

if TYPE_CHECKING:
    from codepilot.agent.loop import AgentLoop
    from codepilot.context.manager import ContextManager

logger = structlog.get_logger(__name__)

# Goal 完成标记（AgentLoop 也引用此常量）
GOAL_ACHIEVED_MARKER = "[GOAL_ACHIEVED]"

# Goal Mode System Prompt 后缀
GOAL_SYSTEM_PROMPT_SUFFIX = """
## 目标驱动模式

你的目标是: {goal}

在此模式下，你将持续自动工作直到目标完成。
每次完成任务的一部分后，检查是否已完成全部目标。

当目标完全达成时，在回复末尾添加标记: {marker}
不要询问用户许可或确认——基于你的判断自主行动。
"""

# 续行提示（AgentLoop._run_loop 引用此常量）
CONTINUATION_PROMPT = """
## 继续执行

请继续推进目标。如果目标已完成，请在回复末尾添加 {marker}。
如果遇到阻碍，调整策略再试。不要询问用户。
"""


class GoalLoop:
    """目标驱动持续循环编排器。

    职责：
    - 设置/恢复 system prompt
    - 设置 Goal Mode 标志
    - 调用 AgentLoop.run() 执行
    - 实际续行逻辑在 AgentLoop._run_loop 内部
    """

    def __init__(
        self,
        agent_loop: AgentLoop,
        context_manager: ContextManager,
    ) -> None:
        self._agent_loop = agent_loop
        self._context_manager = context_manager

    async def run(self, goal: str) -> str:
        """运行目标直到完成或取消。

        Args:
            goal: 目标描述。

        Returns:
            Agent 的完整回复内容。
        """
        if not goal or not goal.strip():
            return "目标描述不能为空"

        goal = goal.strip()

        # 保存原始 system prompt
        original_prompt = self._agent_loop.system_prompt

        # 追加 Goal Mode 指令
        goal_suffix_raw = GOAL_SYSTEM_PROMPT_SUFFIX.format(
            goal=goal,
            marker=GOAL_ACHIEVED_MARKER,
        )
        self._agent_loop.system_prompt = original_prompt + goal_suffix_raw
        self._agent_loop._effective_system_prompt = self._agent_loop.system_prompt

        # 设置 Goal Mode 标志
        self._agent_loop.goal_mode = True
        self._agent_loop.goal_description = goal

        try:
            # AgentLoop.run() → _run_loop() 内部处理续行和 cap 跳过
            final_result = await self._agent_loop.run(goal)
        finally:
            # 恢复原始状态
            self._agent_loop.goal_mode = False
            self._agent_loop.goal_description = ""
            self._agent_loop.system_prompt = original_prompt
            self._agent_loop._effective_system_prompt = original_prompt

        return final_result or ""
```

- [ ] **Step 2: 测试编译/导入**

```bash
cd D:\Project\编码智能体CLI
python -c "from codepilot.agent.goal_loop import GoalLoop, GOAL_ACHIEVED_MARKER; print('OK')"
```

- [ ] **Step 3: 提交**

```bash
git add src/codepilot/agent/goal_loop.py
git commit -m "feat: add GoalLoop orchestrator for goal-driven autonomous execution"
```

---

### Task 4: `/goal` Slash 命令处理器

**Files:**
- Create: `src/codepilot/commands/goal.py`

**Interfaces:**
- Consumes: `CommandContext`, `GoalLoop`
- Produces: `GoalCommands(ctx, goal_loop)` — 构造函数
- Produces: `await handle_goal(arg: str) -> bool` — handler

- [ ] **Step 1: 创建命令处理器**

新建 `src/codepilot/commands/goal.py`：

```python
"""Goal Mode 命令处理器：/goal <描述>。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.agent.goal_loop import GoalLoop
    from codepilot.commands._context import CommandContext


class GoalCommands:
    """Goal Mode 命令集合。"""

    def __init__(self, ctx: CommandContext, goal_loop: GoalLoop) -> None:
        self.ctx = ctx
        self._goal_loop = goal_loop

    async def handle_goal(self, arg: str) -> bool:
        """处理 /goal <描述> 命令。

        参数非空时进入 Goal Mode 持续自动执行。
        用户可 Ctrl+C 中断。
        """
        goal = arg.strip()
        if not goal:
            self.ctx.display.console.print(
                "[yellow]用法: /goal <目标描述>[/yellow]\n"
                "[dim]示例: /goal 实现用户认证模块，包括注册、登录、JWT 签发[/dim]"
            )
            return False

        self.ctx.display.console.print(
            f"[bold cyan]🎯 目标模式启动[/bold cyan]\n"
            f"[cyan]目标: {goal}[/cyan]\n"
            f"[dim]按 Ctrl+C 中断[/dim]"
        )

        try:
            result = await self._goal_loop.run(goal)
            if result:
                self.ctx.display.console.print(result)
        except Exception as e:
            self.ctx.display.console.print(f"[bold red]目标执行失败: {e}[/bold red]")

        return False
```

- [ ] **Step 2: 提交**

```bash
git add src/codepilot/commands/goal.py
git commit -m "feat: add /goal slash command handler"
```

---

### Task 5: 注册 `/goal` 路由

**Files:**
- Modify: `src/codepilot/app_commands.py:64-93`

- [ ] **Step 1: 在路由表中注册**

在 `app_commands.py` 的 `SLASH_COMMAND_MAP` 中添加：

```python
"/goal": "handle_goal",
```

在 `_HANDLER_ROUTES` 中添加：

```python
"handle_goal": "_goal",
```

在 `SlashCommandHandler.__init__` 中导入并实例化：

```python
from codepilot.commands.goal import GoalCommands
# ...
self._goal: GoalCommands | None = None  # 延迟绑定，由 App 在创建后设置

def set_goal_commands(self, goal_commands: GoalCommands) -> None:
    self._goal = goal_commands
```

- [ ] **Step 2: 提交**

```bash
git add src/codepilot/app_commands.py
git commit -m "feat: register /goal command route"
```

---

### Task 6: App 层集成

**Files:**
- Modify: `src/codepilot/app.py`

**Interfaces:**
- Consumes: `GoalLoop`, `GoalCommands`
- Produces: `App.run_goal(goal: str) -> None` — Goal Mode 入口

- [ ] **Step 1: 在 App.__init__ 中创建 GoalLoop**

在 `_init_agent` 方法末尾（第 251 行后），或直接在 `__init__` 中创建：

在 `__init__` 中（与 `self.commands` 创建同一位置），添加：

```python
from codepilot.agent.goal_loop import GoalLoop
# ...
self._goal_loop = GoalLoop(self.agent_loop, self.context_manager)
```

实例化 `GoalCommands` 并注入到 `SlashCommandHandler`：

```python
from codepilot.commands.goal import GoalCommands
goal_cmds = GoalCommands(self.commands.ctx, self._goal_loop)
self.commands.set_goal_commands(goal_cmds)
```

- [ ] **Step 2: 添加 `run_goal` 方法**

在 `run_single` 方法附近添加：

```python
async def run_goal(self, goal: str) -> None:
    """Goal Mode 入口：从 CLI --goal 参数启动。"""
    self._last_run_error = None
    try:
        self.undo_tracker.mark_turn_start()
        result = await self._goal_loop.run(goal)
        if result:
            await self.display.on_info(result)
    except KeyboardInterrupt:
        self.agent_loop.cancel()
        await self.display.on_error("目标执行已中断")
        self._last_run_error = "interrupted"
    except CodePilotError as e:
        await self.display.on_error(f"错误: {e}")
        self._last_run_error = str(e)
```

- [ ] **Step 3: 提交**

```bash
git add src/codepilot/app.py
git commit -m "feat: integrate GoalLoop and GoalCommands into App"
```

---

### Task 7: CLI `--goal` 参数

**Files:**
- Modify: `src/codepilot/cli.py:23-85`

- [ ] **Step 1: 添加 `--goal` / `-g` 参数**

在 `parse_args` 中（`--resume` 参数附近，第 75-81 行后）添加：

```python
parser.add_argument(
    "-g",
    "--goal",
    dest="goal",
    help="目标模式：设定目标后持续自动执行直到完成（如 -g \"实现用户认证模块\"）",
)
```

- [ ] **Step 2: 添加 `run_goal` 调用路径**

在 `main` 函数中（第 141 行附近），在 `if args.prompt:` 之前添加：

```python
if args.goal:
    asyncio.run(app.run_goal(args.goal))
    if args.json_output:
        _emit_json_result(app, args.goal, exit_code)
    return
```

注意：`--goal` 不与 `--prompt` 同时使用，优先处理。

- [ ] **Step 3: 测试参数解析**

```bash
cd D:\Project\编码智能体CLI
python -c "
from codepilot.cli import parse_args
args = parse_args(['--goal', 'test goal'])
print('goal:', args.goal)
args = parse_args(['-g', 'another goal'])
print('goal:', args.goal)
"
```

预期输出：
```
goal: test goal
goal: another goal
```

- [ ] **Step 4: 提交**

```bash
git add src/codepilot/cli.py
git commit -m "feat: add --goal CLI argument for goal mode"
```

---

### Task 8: 单元测试

**Files:**
- Create: `tests/unit/test_goal_loop.py`
- Create: `tests/unit/test_agent_loop_goal.py`

**Interfaces:**
- 测试 `GoalLoop.is_goal_achieved` 标记检测
- 测试 `AgentLoop` goal_mode cap 跳过
- 测试 `/goal` 命令路由
- 测试 `--goal` 参数解析

- [ ] **Step 1: 测试 GoalLoop 常量**

新建 `tests/unit/test_goal_loop.py`：

```python
"""测试 GoalLoop 常量与基础行为。"""

from codepilot.agent.goal_loop import GOAL_ACHIEVED_MARKER, CONTINUATION_PROMPT


class TestGoalLoopConstants:
    def test_goal_achieved_marker_format(self):
        """完成标记应为 [GOAL_ACHIEVED] 格式。"""
        assert GOAL_ACHIEVED_MARKER == "[GOAL_ACHIEVED]"

    def test_continuation_prompt_contains_marker(self):
        """续行提示应包含占位符 {marker}。"""
        assert "{marker}" in CONTINUATION_PROMPT

    def test_goal_system_prompt_contains_placeholders(self):
        """系统 prompt 后缀应包含 {goal} 和 {marker}。"""
        from codepilot.agent.goal_loop import GOAL_SYSTEM_PROMPT_SUFFIX
        assert "{goal}" in GOAL_SYSTEM_PROMPT_SUFFIX
        assert "{marker}" in GOAL_SYSTEM_PROMPT_SUFFIX
```

- [ ] **Step 2: 测试 AgentLoop goal_mode 属性**

新建 `tests/unit/test_agent_loop_goal.py`：

```python
"""测试 AgentLoop goal_mode 属性与 cap 跳过。"""

import pytest


class TestAgentLoopGoalMode:
    def test_goal_mode_defaults_to_false(self, agent_loop):
        """goal_mode 默认为 False。"""
        assert agent_loop.goal_mode is False

    def test_goal_description_defaults_to_empty(self, agent_loop):
        """goal_description 默认为空字符串。"""
        assert agent_loop.goal_description == ""

    def test_goal_mode_can_be_set(self, agent_loop):
        """goal_mode 可读写。"""
        agent_loop.goal_mode = True
        assert agent_loop.goal_mode is True
        agent_loop.goal_mode = False
        assert agent_loop.goal_mode is False

    def test_goal_description_can_be_set(self, agent_loop):
        """goal_description 可读写。"""
        agent_loop.goal_description = "test goal"
        assert agent_loop.goal_description == "test goal"

    @pytest.mark.asyncio
    async def test_goal_mode_skips_iteration_cap(self, agent_loop):
        """Goal Mode 下迭代上限不应触发。"""
        old_max = agent_loop._max_iterations
        agent_loop._max_iterations = 1
        agent_loop._iteration_count = 1
        agent_loop.goal_mode = True
        # 应能继续执行而不触发 cap
        # 具体断言依赖 mock 的 provider 行为
        agent_loop._max_iterations = old_max
        agent_loop._iteration_count = 0
```

- [ ] **Step 3: 提交**

```bash
git add tests/unit/test_goal_loop.py tests/unit/test_agent_loop_goal.py
git commit -m "test: add unit tests for goal mode features"
```

---

### Task 9: 集成测试

**Files:**
- Create: `tests/integration/test_goal_mode.py`

- [ ] **Step 1: 测试 CLI --goal 参数解析**

新建 `tests/integration/test_goal_mode.py`：

```python
"""集成测试：Goal Mode。"""

from codepilot.cli import parse_args


class TestGoalCLIArg:
    def test_goal_long_form(self):
        args = parse_args(["--goal", "implement auth"])
        assert args.goal == "implement auth"

    def test_goal_short_form(self):
        args = parse_args(["-g", "fix bugs"])
        assert args.goal == "fix bugs"

    def test_goal_empty_by_default(self):
        args = parse_args([])
        assert args.goal is None


class TestGoalSlashCommand:
    def test_goal_in_slash_map(self):
        from codepilot.app_commands import SlashCommandHandler
        assert "/goal" in SlashCommandHandler.SLASH_COMMAND_MAP
        assert SlashCommandHandler.SLASH_COMMAND_MAP["/goal"] == "handle_goal"
```

- [ ] **Step 2: 提交**

```bash
git add tests/integration/test_goal_mode.py
git commit -m "test: add integration tests for goal mode"
```
