# ADR-015: 通过 subprocess 调用 git 命令而非使用 GitPython

## 状态

Accepted — 2026-06-26

（此决策已在代码中实施但从未被正式记录，本 ADR 为追溯性文档化。）

## 上下文

CodePilot CLI 需要与 git 仓库交互以实现以下功能：

- 自动提交（`auto_commit`）：工具修改文件后自动 `git add` + `git commit`
- 撤销提交（`undo_last_commit`）：回滚最近的 codepilot 提交
- 脏文件检测（`get_dirty_files`）：检查工作区是否有未提交的修改
- 仓库检测（`_detect_repo`）：判断当前目录是否在 git 仓库中

在 Python 生态中，与 git 交互有三种主流方式：

1. **GitPython**（`git` 包）：最流行的 Python git 库，纯 Python 封装 git 命令
2. **pygit2**（`pygit2` 包）：libgit2 的 C 绑定，性能更高但需要编译 C 扩展
3. **subprocess 调用 git CLI**：直接通过 `subprocess`/`asyncio.create_subprocess_exec` 调用系统 git 命令

## 决策

选择 **subprocess 调用 git CLI**，明确禁止使用 GitPython。

实现在 `src/codepilot/git/manager.py`，所有 git 操作通过 `asyncio.create_subprocess_exec` 调用真实 git 命令，使用 `asyncio.wait_for` 设置超时（默认 30 秒）。

模块文档字符串（`git/manager.py:6-7`）明确记录：`禁止使用 GitPython 库。`

## 理由

1. **零额外依赖：** git CLI 是开发机器上的标配，subprocess 方式无需引入任何 Python 包依赖。
2. **可靠性：** GitPython 已知存在内存泄漏问题（在处理大仓库时尤其明显），且其对象模型引入了不必要的复杂性。直接调用 git CLI 避免了这些中间层问题。
3. **可审计性：** subprocess 调用的命令行参数可以被 sandbox/command_filter 拦截和审计，而 GitPython 的内部调用不经过 shell，难以被安全层拦截。
4. **功能对等：** 项目需要的 git 操作（add、commit、reset、status、rev-parse）都是简单的 CLI 命令，GitPython 的对象模型对此类操作提供了零额外价值。
5. **异步友好：** `asyncio.create_subprocess_exec` 原生支持异步，与项目的 async-first 架构一致。

## 放弃的替代方案

- **GitPython**：已排除。原因：重型依赖、内存泄漏历史、对象模型过度复杂、内部调用绕过安全层。
- **pygit2**：已排除。原因：需要编译 C 扩展（libgit2），安装门槛高；功能超出项目需求。
- **Dulwich**：已排除。原因：纯 Python git 实现，但 API 不直观，社区活跃度低于 GitPython。

## 后果

### 优势

- 零 Python 包依赖（git CLI 是系统标配）
- 所有 git 操作可被安全层审计
- 异步原生支持
- 代码量可控（`git/manager.py` 仅 351 行，覆盖所有需要的操作）

### 劣势

- 需要手动解析 git 命令的 stdout 输出（如 `git status --porcelain` 的格式解析）
- git CLI 的输出格式可能在不同 git 版本间变化（实践中 `--porcelain` 格式非常稳定）
- 错误处理需要检查 returncode + stderr，不如异常直观

## 验证口径

- `rg "import git$|from git " src/` 零命中（不依赖 GitPython）
- `rg "GitPython" src/` 零命中
- `git/manager.py` 中所有 git 操作通过 `asyncio.create_subprocess_exec` 实现
