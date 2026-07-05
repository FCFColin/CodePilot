# Tasks

> 说明：本任务是**调研执行计划**，不是编码任务。每个任务以"产出一份文档/笔记"为可验证标准。所有调研交付物统一放在 `docs/research/coding-agents-core/`。
> 5 个项目全部本地克隆后由 sub-agent 读源码深挖，不依赖 WebFetch。

## Phase 0：仓库准备（前置，必做）

- [ ] Task 0: 克隆 4 个新仓库 + 更新 .gitignore
  - [ ] 0.1 用 `git clone --depth 1` 克隆 kilocode / continue / langcli / cline 到 `docs/research/coding-agents-core/_repos/{项目名}/`
  - [ ] 0.2 把 `docs/research/coding-agents-core/_repos/` 加入项目 `.gitignore`
  - [ ] 0.3 确认 opencode 本地副本 `opencode-temp/repo/` 可读（已存在，不重复克隆）
  - [ ] 0.4 在 `docs/research/coding-agents-core/_repos/README.md` 写明：4 个仓库均为浅克隆临时副本，不纳入版本控制，仅供调研读取

## Phase 1：基线固化（前置，1 个 sub-agent）

- [ ] Task 1: 固化 CodePilot 现状基线文档 `00-baseline-codepilot.md`
  - [ ] 1.1 13 个现有模块逐个摘录当前实现：模块名 + 文件路径 + 关键类/函数 + 行号 + 关键设计
  - [ ] 1.2 17 个缺失/薄弱模块逐个写明：缺失原因 + 期望能力 + 初步引入难度评估
  - [ ] 1.3 列出 5 条具体痛点（引用 src/codepilot/ 具体文件/行号）
  - [ ] 1.4 列出 3 条硬约束（如 Rich+prompt_toolkit 不替换、asyncio 单进程、本地 CLI 边界）

> **sub-agent prompt 模板**（Phase A）：
> 你是 CodePilot 调研基线固化 sub-agent。请读 `d:/Project/编码智能体CLI/src/codepilot/` 各模块源码 + `docs/architecture.md` + 关键 ADR（ADR-008/012/014/016/018/019），产出 `d:/Project/编码智能体CLI/docs/research/coding-agents-core/00-baseline-codepilot.md`。
> 内容必须包含：(1) 13 个现有模块的当前实现摘录（文件路径+类/函数+行号+设计要点）；(2) 17 个缺失模块的"缺失原因+期望能力+引入难度"；(3) 5 条痛点；(4) 3 条硬约束。
> 17 个缺失模块清单：Sub-agent 编排、Skills、Plugin/SDK、LSP、Snapshot/Checkpoint、权限策略引擎、Question 流、模型目录+会话内切换、PTY、多模态、Codemode、持久化事件总线、内联补全、运行模式与外部触发、Apply-patch+References、Credential/OAuth+ACP+Workspace、Evals+HTTP 录制+浏览器自动化。
> 详略：13 现有模块详写，17 缺失模块每项 2-4 句即可。禁止泛泛而谈，必须引用源码路径。

## Phase 2：单项目深挖（5 个项目可并行，每个产出一份笔记）

> 每份笔记路径：`docs/research/coding-agents-core/1X-{项目名}.md`，结构严格按 `spec.md` 的 30 维度组织。每条结论引用源码文件路径 + 行号或 commit hash。

- [ ] Task 2: kilocode 深挖（sub-agent A，读 `_repos/kilocode/`）
  - [ ] 2.1 按 30 维度逐项作答（不适用项写明原因；【次】可简答 1-3 句，【主】必详答）
  - [ ] 2.2 末尾给出"5 借鉴亮点 + 1 反模式"

- [ ] Task 3: opencode 深挖（sub-agent B，读 `opencode-temp/repo/`，重点 `packages/core/src/`、`packages/llm/src/`、`packages/opencode/src/`、`packages/plugin/src/`、`packages/codemode/src/`）
  - [ ] 3.1 按 30 维度逐项作答
  - [ ] 3.2 末尾给出"5 借鉴亮点 + 1 反模式"

- [ ] Task 4: continue 深挖（sub-agent C，读 `_repos/continue/`，重点 `core/`、`extensions/`、`packages/`）
  - [ ] 4.1 按 30 维度逐项作答（该项目已停止维护，重点放在"可借鉴的设计思想"）
  - [ ] 4.2 末尾给出"5 借鉴亮点 + 1 反模式"

- [ ] Task 5: langcli 深挖（sub-agent D，读 `_repos/langcli/`，重点 `packages/`、`src/`）
  - [ ] 5.1 按 30 维度逐项作答（该项目较小，重点放在会话内模型切换与 Claude Code 兼容性）
  - [ ] 5.2 末尾给出"5 借鉴亮点 + 1 反模式"

- [ ] Task 6: cline 深挖（sub-agent E，读 `_repos/cline/`，重点 `sdk/`、`apps/cli/`、`evals/`）
  - [ ] 6.1 按 30 维度逐项作答（重点：Multi-Agent Teams、Scheduled Agents、Plan/Act、Headless、消息平台集成、Kanban、Checkpoints、SDK、Evals）
  - [ ] 6.2 末尾给出"5 借鉴亮点 + 1 反模式"

> **sub-agent prompt 模板**（Phase B，每个 sub-agent 收到）：
> 你是 CodePilot 调研 sub-agent，负责深挖 {项目名} 项目的非 TUI 核心模块设计。
> 数据源：本地仓库 `{本地路径}`（用 Grep/Glob/Read 自由探索，**禁止修改其中任何文件**）。
> 产出文件：`d:/Project/编码智能体CLI/docs/research/coding-agents-core/{1X-项目名}.md`。
> 锚点参考：可读 `d:/Project/编码智能体CLI/docs/research/coding-agents-core/00-baseline-codepilot.md` 了解 CodePilot 现状（若已存在）。
> 要求：
> 1. 按 30 维度逐项作答（维度清单见下方）。每条结论**必须引用具体源码文件路径+行号**，禁止泛泛而谈。不适用项写明"不适用 + 原因"。
> 2. 【主】维度（22 个）必详答：该项目有没有此能力？实现细节？架构意图？比 CodePilot 强/弱在哪？CodePilot 可借鉴什么？
> 3. 【次】维度（8 个）可简答 1-3 句。
> 4. 末尾追加"5 条差异化亮点 + 1 条反模式"，给依据。
> 5. 笔记顶部写明：项目名、技术栈、本地路径、调研日期、调研范围（非 TUI）。
> 30 维度清单：
> A 组（已有模块对标，13 维【主】）：1 Agent Loop / 2 工具系统 / 3 安全沙箱与审批 / 4 上下文管理与压缩 / 5 Provider 抽象与流式 / 6 会话持久化与 resume / 7 Hooks 系统 / 8 MCP 集成 / 9 Git 集成 / 10 记忆系统 / 11 RepoMap/代码理解 / 12 费用/可观测/审计 / 13 错误恢复与韧性
> B 组（缺失/薄弱模块，17 维）：14 Sub-agent/Multi-Agent 编排【主】 / 15 Skills 系统【主】 / 16 Plugin/SDK 扩展【主】 / 17 LSP 集成【主】 / 18 Snapshot/Checkpoint【主】 / 19 权限策略引擎【主】 / 20 Question/Clarification【主】 / 21 模型目录+会话内切换【主】 / 22 PTY 持久会话【次】 / 23 多模态/图像【次】 / 24 Codemode/代码执行沙箱【次】 / 25 持久化事件总线+强类型事件【次】 / 26 内联补全【次】 / 27 运行模式与外部触发（Plan/Act+Headless+定时+消息平台+Kanban）【主】 / 28 Apply-patch+References【次】 / 29 Credential/OAuth+ACP+Workspace【次】 / 30 Evals+HTTP 录制+浏览器自动化【次】

## Phase 3：跨项目横向对比（1 个 sub-agent，依赖 Phase 1+2）

- [ ] Task 7: 产出横向对比表 `20-cross-project-matrix.md`
  - [ ] 7.1 以"30 维度"为行、"5 项目"为列，填表（每格 1-3 句 + 源码引用）
  - [ ] 7.2 单独章节列出：跨项目**共识**（≥3 项目相同做法）、**分歧**（取舍不同）、**反模式重复出现**（≥2 项目踩同一坑）
  - [ ] 7.3 标注哪些维度"CodePilot 当前缺失且业界已有成熟做法"——这是后续推荐的重点候选

## Phase 4：CodePilot 适用性评估（1 个 sub-agent，依赖 Phase 3）

- [ ] Task 8: 产出 `30-codepilot-applicability.md`
  - [ ] 8.1 对 Task 7 标注的每个"候选改进点"，评估在 Python 生态下的等价实现路径（优先复用现有 PyPI 包；次选自研；标注不可移植项如 Effect-TS/Go Bubble Tea 特有）
  - [ ] 8.2 给出三档推荐：A) 渐进增强（不引入新框架）能覆盖哪些；B) 必须引入新依赖/新架构才能覆盖哪些；C) 不建议跟进哪些（成本/收益不划算）
  - [ ] 8.3 每个候选改进点标注：引入难度（无/小/中/大）+ 优先级（高/中/低）+ 预估工作量量级

## Phase 5：综合报告（1 个 sub-agent，依赖 Phase 4）

- [ ] Task 9: 产出综合调研报告 `99-synthesis-report.md`
  - [ ] 9.1 摘要：1 段话回答"CodePilot 应该引入哪些缺失能力、按什么顺序"
  - [ ] 9.2 引用前 7 份文档的关键结论（不复制粘贴，给链接）
  - [ ] 9.3 给出 3 个可选演进路线（如：保持现状只补 Skills+权限引擎 / 中等引入 Sub-agent+LSP+Snapshot / 大幅重构引入 Plugin+Codemode+持久化事件总线），每条标注成本量级（小/中/大）
  - [ ] 9.4 推荐其中一条路线，并给出"如果采纳，下一步该开哪个 spec"的建议（列出 3-5 个候选 spec 名）

# Task Dependencies

- Task 0 是所有后续任务的前置（提供本地仓库）
- Task 1 是 Task 2-6 的参考锚点（可并行，但建议先完成或同时进行）
- Task 2/3/4/5/6 之间无依赖，**可并行**（5 个 sub-agent 单消息并行下发）
- Task 7 依赖 Task 1 + Task 2-6 全部完成
- Task 8 依赖 Task 7
- Task 9 依赖 Task 8

# 验证方式

每个 Task 的"完成"以对应文件存在且内容覆盖要求为准。最终由 `checklist.md` 统一把关。
