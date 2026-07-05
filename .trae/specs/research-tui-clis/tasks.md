# Tasks

> 说明：本任务是**调研执行计划**，不是编码任务。每个任务以"产出一份文档/笔记"为可验证标准。所有调研交付物统一放在 `docs/research/tui-clis/`。

## Phase 0：基线固化（必做，前置）

- [x] Task 0: 固化 CodePilot 当前 UI 基线文档
  - [x] 0.1 在 `docs/research/tui-clis/00-baseline-codepilot.md` 写明：当前 UI 架构（Rich + prompt_toolkit）、`src/codepilot/ui/` 各文件职责、`_repl.py` 输入循环、ADR-008 的取舍理由
  - [x] 0.2 列出当前 UI 的 5 条具体痛点（引用具体文件/行号或 issue），作为后续对比的"待解决项"
  - [x] 0.3 列出当前 UI 的 3 条不可放弃的能力（如流式 Markdown 渲染、斜杠命令补全），作为后续推荐方案的"硬约束"

## Phase 1：仓库准备与 TUI 入口定位（4 个项目可并行）

- [x] Task 1: 克隆并索引 4 个参考仓库，建立 TUI 文件清单
  - [x] 1.1 本地克隆 kilocode / opencode / continue / langcli 到 `docs/research/tui-clis/_repos/`（或临时目录，加入 .gitignore）
  - [x] 1.2 对每个仓库：通过 `README` / `package.json` / `go.mod` / `pyproject.toml` 确认主语言与 TUI 框架依赖
  - [x] 1.3 对每个仓库：用 grep 找出 TUI 入口文件（关键词：`tui`、`bubbletea`、`textual`、`ink`、`blessed`、`prompt_toolkit`、`render`、`component`），在 `docs/research/tui-clis/01-repo-inventory.md` 汇总成表（仓库 × 入口文件路径 × 框架 × 行数估算）
  - [x] 1.4 在 inventory 中标注：哪些仓库**实际没有 TUI**（如纯 VSCode 扩展），对这类仓库明确缩小后续深挖范围到"UI 设计思想"层面，不强行套 12 维度

## Phase 2：单项目深挖（4 个项目可并行，每个产出一份笔记）

> 每份笔记路径：`docs/research/tui-clis/10-{项目名}.md`，结构严格按 `spec.md` 的 12 维度组织。每条结论引用源码文件路径 + 行号或 commit hash。

- [ ] Task 2: kilocode 深挖
  - [ ] 2.1 按 12 维度逐项作答（不适用项写明原因）
  - [ ] 2.2 末尾给出"3 借鉴 + 1 反模式"

- [ ] Task 3: opencode 深挖
  - [ ] 3.1 按 12 维度逐项作答
  - [ ] 3.2 末尾给出"3 借鉴 + 1 反模式"

- [ ] Task 4: continue 深挖
  - [ ] 4.1 按 12 维度逐项作答（若为扩展形态，重点放在"UI 设计思想可移植性"）
  - [ ] 4.2 末尾给出"3 借鉴 + 1 反模式"

- [ ] Task 5: langcli 深挖
  - [ ] 5.1 按 12 维度逐项作答
  - [ ] 5.2 末尾给出"3 借鉴 + 1 反模式"

## Phase 3：跨项目横向对比

- [ ] Task 6: 产出横向对比表 `docs/research/tui-clis/20-cross-project-matrix.md`
  - [ ] 6.1 以"12 维度"为行、"4 项目"为列，填表（每格 1-3 句 + 源码引用）
  - [ ] 6.2 单独章节列出：跨项目**共识**（≥3 项目相同做法）、**分歧**（取舍不同）、**反模式重复出现**（≥2 项目踩同一坑）
  - [ ] 6.3 标注哪些维度"CodePilot 当前缺失且业界已有成熟做法"——这是后续推荐的重点候选

## Phase 4：CodePilot 适用性评估

- [ ] Task 7: 产出 `docs/research/tui-clis/30-codepilot-applicability.md`
  - [ ] 7.1 对 Task 6 标注的每个"候选改进点"，评估在 Python 生态下的等价实现路径（优先 Rich+prompt_toolkit 增量；次选 textual；标注不可移植项）
  - [ ] 7.2 给出三档推荐：A) 渐进增强（不引入 textual）能覆盖哪些；B) 必须引入 textual 才能覆盖哪些；C) 不建议跟进哪些（成本/收益不划算）
  - [ ] 7.3 对"是否引入 textual"给出倾向性结论（引入 / 不引入 / 部分引入），并列出 3 条最强理由 + 3 条最大风险

## Phase 5：综合报告与 ADR 草案

- [ ] Task 8: 产出综合调研报告 `docs/research/tui-clis/99-synthesis-report.md`
  - [ ] 8.1 摘要：1 段话回答"CodePilot 该不该做 TUI、做到什么程度"
  - [ ] 8.2 引用前 5 份文档的关键结论（不复制粘贴，给链接）
  - [ ] 8.3 给出 3 个可选演进路线（如：保持现状 / Rich 增强 / 引入 textual 重构 UI 层），每条标注成本量级（小/中/大）与时间量级
  - [ ] 8.4 推荐其中一条路线，并给出"如果采纳，下一步该开哪个 spec"的建议

- [ ] Task 9: 若综合报告支持"演进 TUI"，起草 ADR `docs/adr/021-tui-evolution.md`（草案状态，标 Pending）
  - [ ] 9.1 包含：上下文、选项、决策（草案）、理由、后果
  - [ ] 9.2 引用调研报告作为决策依据
  - [ ] 9.3 若综合报告不支持演进，本任务改为写一份"为何暂不演进"的简短备忘录，路径同上

# Task Dependencies

- Task 0 是所有后续任务的前置（提供对比基线）
- Task 1 是 Task 2/3/4/5 的前置（提供入口清单）
- Task 2/3/4/5 之间无依赖，**可并行**
- Task 6 依赖 Task 2/3/4/5 全部完成
- Task 7 依赖 Task 6
- Task 8 依赖 Task 7
- Task 9 依赖 Task 8

# 验证方式

每个 Task 的"完成"以对应文件存在且内容覆盖要求为准。最终由 `checklist.md` 统一把关。
