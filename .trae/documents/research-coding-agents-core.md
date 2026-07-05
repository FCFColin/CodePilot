# 调研：5 个编码智能体项目的非 TUI 核心模块可借鉴性

> 本文件是 **Plan Mode 产出物**，描述"如何执行调研"。执行后产出的 spec 三件套 + 研究笔记才是真正的交付物。
> TUI 维度已由 [.trae/specs/research-tui-clis/](file:///d:/Project/编码智能体CLI/.trae/specs/research-tui-clis/spec.md) 覆盖，本计划**不重复** TUI 内容。

---

## Summary

对 5 个开源编码智能体（kilocode / opencode / continue / langcli / cline）进行**并行调研**，聚焦**非 TUI 的核心模块设计**。调研覆盖 **30 个维度**：13 个 CodePilot 已有模块（对标改进）+ 17 个 CodePilot 缺失/薄弱模块（重点学习）。**5 个项目全部本地克隆**后由 5 个独立 sub-agent 并行深挖源码，最后由综合 sub-agent 汇总产出对比表 + 适用性评估 + 综合报告。

---

## Current State Analysis

### CodePilot 现状（v0.2.0，调研锚点）

通过 [ARCHITECTURE.md](file:///d:/Project/编码智能体CLI/ARCHITECTURE.md) + [docs/architecture.md](file:///d:/Project/编码智能体CLI/docs/architecture.md) + [src/codepilot/](file:///d:/Project/编码智能体CLI/src/codepilot/) 确认，本项目已实现 13 个核心模块（对标维度 1-13）。**已确认缺失或薄弱的能力**（通过对 5 个项目粗略探查后归纳）包括：Sub-agent 编排、Skills 系统、Plugin/SDK 扩展、LSP 集成、Snapshot/Checkpoint、权限策略引擎、Question/Clarification 流、模型目录/Marketplace、PTY 持久会话、多模态、Codemode 代码执行沙箱、持久化事件总线、内联补全、Plan/Act+Headless+定时+消息平台+Kanban、Apply-patch、References、Credential/OAuth、ACP/IDE 协议、Evals、HTTP 录制重放、浏览器自动化、会话内模型切换。

### 5 个调研对象的技术栈与亮点（粗略探查结论）

| 项目 | 技术栈 | 本地副本 | 关键非 TUI 亮点（待深挖） |
|---|---|---|---|
| **opencode** | TypeScript + Effect-TS，monorepo | `opencode-temp/repo/`（已存在） | 20 个 CodePilot 缺失维度：snapshot/permission/question/sub-agent/LSP/ACP/PTY/image/references/workspace/repository/credential/catalog/http-recorder/plugin-host/codemode/durable-event-bus/event-taxonomy/skills。Effect-TS 架构本身也是亮点。 |
| **kilocode** | TypeScript，OpenCode fork，20k+ commits | 待克隆 | Multi-mode（Plan/Coder/Debugger/Architect/自定义）、Inline Autocomplete、MCP Server Marketplace、`--auto` CI/CD 模式、浏览器自动化、AgentManagerApp（worktree）、Tree-sitter query、`.kilocode/skills/`。 |
| **continue** | TypeScript + Python + Rust，21k+ commits，已停止维护（2.0.0 final） | 待克隆 | `.continue` 项目配置 + `.continueignore` + `.continuerules`、`eval/` 评测框架、`sync/`、autocomplete 传承、`core/` + `binary/` 分层、多 IDE（VS Code + JetBrains）。 |
| **langcli** | TypeScript + Bun，基于 CCB，较小 | 待克隆 | 100% Claude Code 兼容（复用 `.claude/skills`）、**会话内模型切换**（LangRouter，不中断上下文）、支持 Claude/Deepseek/GLM/Kimi/Minimax 等多模型路由。 |
| **cline** | TypeScript 97.5%，6k+ commits | 待克隆 | **Multi-Agent Teams**（coordinator+specialist+persistent state）、**Scheduled Agents**（cron）、**Plan/Act 模式**、**Headless CLI**（JSON 输出+管道）、**消息平台集成**（Slack/Telegram/Discord/WhatsApp/Linear）、**Kanban**（web 多 Agent 任务板，每卡片独立 worktree+auto-commit+依赖链）、**per-edit Checkpoints**、**SDK**、**Evals**、`.clinerules`+`.cline/skills/`。 |

### 现有调研资产

- [.trae/specs/research-tui-clis/](file:///d:/Project/编码智能体CLI/.trae/specs/research-tui-clis/spec.md) 已覆盖 4 个项目（kilocode/opencode/continue/langcli）的 TUI 12 维度。本计划复用其执行结构，但维度全部切换到非 TUI，且新增 cline。
- **opencode 仓库已本地克隆**在 [opencode-temp/repo/](file:///d:/Project/编码智能体CLI/opencode-temp/repo/)，可直接读源码（`packages/core/src/`、`packages/llm/src/`、`packages/opencode/src/` 等）。
- 用户输入中 opencode 重复，按 5 个唯一项目处理。

### 用户偏好约束

- 多固化文档，不依赖上下文记忆
- 主次分明，详略得当
- 最小化独立开发，复用现有项目
- 优先官方/可靠数据源
- TUI 不调研（另一项目在进行）
- **本次反馈**：5 个项目全部本地克隆（不只 opencode）；维度必须覆盖 CodePilot 缺失/薄弱的能力，不能只看已有模块

---

## Proposed Changes

本变更**不改动任何业务代码**，只产出 spec 三件套 + 调研交付物 + 4 个新本地克隆。

### 交付物 1：新建 spec 文件夹 `.trae/specs/research-coding-agents-core/`

| 文件 | 内容 | 详略 |
|---|---|---|
| `spec.md` | Why / What / Impact / ADDED Requirements / **30 调研维度**（每维度写明"要回答什么"+ 主/次标记） | 详 |
| `tasks.md` | Phase 0-5 有序任务 + 依赖关系 + 验证方式 + sub-agent prompt 模板 | 详 |
| `checklist.md` | 9 份交付物 + 5 个克隆的验收清单 | 略 |

### 交付物 2：本地克隆 4 个新仓库到 `docs/research/coding-agents-core/_repos/`

> 用 `git clone --depth 1` 浅克隆节省磁盘与时间。该目录加入 `.gitignore`。opencode 复用已有 `opencode-temp/repo/`，不重复克隆。

| 仓库 | 克隆目标 | 备注 |
|---|---|---|
| kilocode | `docs/research/coding-agents-core/_repos/kilocode/` | `--depth 1` |
| continue | `docs/research/coding-agents-core/_repos/continue/` | `--depth 1` |
| langcli | `docs/research/coding-agents-core/_repos/langcli/` | `--depth 1` |
| cline | `docs/research/coding-agents-core/_repos/cline/` | `--depth 1` |

### 交付物 3：调研笔记落在 `docs/research/coding-agents-core/`

| 文件 | 产出方式 | 详略 |
|---|---|---|
| `00-baseline-codepilot.md` | 基线 sub-agent，锚定 src/codepilot/ 实际实现 + 痛点 + 硬约束 | 中 |
| `10-kilocode.md` | 并行 sub-agent A，**读本地** `_repos/kilocode/` | 详（30 维度 + 亮点） |
| `11-opencode.md` | 并行 sub-agent B，**读本地** `opencode-temp/repo/` | 详（30 维度 + 亮点） |
| `12-continue.md` | 并行 sub-agent C，**读本地** `_repos/continue/` | 详（30 维度 + 亮点） |
| `13-langcli.md` | 并行 sub-agent D，**读本地** `_repos/langcli/` | 详（30 维度 + 亮点） |
| `14-cline.md` | 并行 sub-agent E，**读本地** `_repos/cline/` | 详（30 维度 + 亮点） |
| `20-cross-project-matrix.md` | 综合 sub-agent，30 维度 × 5 项目对比表 + 共识/分歧/反模式 | 详 |
| `30-codepilot-applicability.md` | 综合 sub-agent，A/B/C 三档推荐（渐进增强 / 必须新框架 / 不建议） | 详 |
| `99-synthesis-report.md` | 综合 sub-agent，3 改进路线 + 推荐 + 下一步 spec 建议 | 中 |

### 调研维度（30 个，分两组）

> 每个维度的回答**必须引用具体源码文件路径/行号或 commit hash**，禁止泛泛而谈。不适用项写明"不适用 + 原因"。维度标记【主】必答详尽，【次】可简答 1-3 句。

#### A 组：CodePilot 已有模块对标改进（13 维，全部【主】）

> 回答要点：该项目**有没有**此模块？怎么做？比 CodePilot 强/弱在哪？CodePilot 可借鉴什么？

1. **Agent Loop 架构**【主】 — tool-use 循环实现、单轮工具调用上限、循环检测、错误恢复
2. **工具系统**【主】 — 工具注册/抽象、参数校验、输出截断、工具种类与命名、工具调用上限
3. **安全沙箱与审批流程**【主】 — 路径校验、命令过滤、审批流程（Y/N/A/YOLO 等价物）、符号链接逃逸、SSRF 防护
4. **上下文管理与压缩**【主】 — token 计数方式、压缩策略、阈值、preserve_recent、滑动窗口
5. **Provider 抽象与流式**【主】 — 多 LLM 后端、统一事件类型、流式接口、重试/熔断、限流、thinking 处理
6. **会话持久化与 resume**【主】 — 存储格式、resume 机制、敏感字段脱敏、导出
7. **Hooks 系统**【主】 — 事件类型、注册机制、重试、内置 hook、用户自定义 hook
8. **MCP 集成**【主】 — 传输模式、工具适配、生命周期、sandbox 隔离、OAuth
9. **Git 集成**【主】 — 自动提交、消息生成、撤销、分支策略、worktree
10. **记忆系统**【主】 — 跨会话、项目级/用户级、注入策略、检索方式
11. **RepoMap / 代码理解**【主】 — tree-sitter、PageRank/排序、缓存、token 预算、静态符号提取
12. **费用追踪 / 可观测性 / 审计**【主】 — token 计费、结构化日志、metrics、审计留痕
13. **错误恢复与韧性**【主】 — 重试策略、熔断、限流、降级、超时

#### B 组：CodePilot 缺失/薄弱模块重点调研（17 维）

> 回答要点：该项目**有没有**此能力？实现细节？架构意图？CodePilot 引入的难度（无/小/中/大）？优先级（高/中/低）？

14. **Sub-agent / Multi-Agent 编排**【主】 — agent 注册表、子代理委派、per-agent 权限/步数/prompt、coordinator+specialist 模式、持久团队状态（opencode agent registry + cline teams + kilocode modes）
15. **Skills 系统**【主】 — frontmatter 元数据、多来源（本地/URL/嵌入）、slash 命令、per-agent skill 权限过滤（4 项目都有，CodePilot 仅 memory）
16. **Plugin / SDK 扩展系统**【主】 — 运行时注册表突变（transform）、lifecycle hooks、第三方插件加载、程序化 Agent API（cline SDK + opencode plugin host + continue extensions）
17. **LSP 集成**【主】 — 完整 LSP 客户端、hover/definition/references/callHierarchy、作为工具暴露给 agent、按文件类型路由 server（opencode，对比 CodePilot 仅 tree-sitter）
18. **Snapshot / Checkpoint 系统**【主】 — 内容寻址快照、按文件选择性 restore、preview、per-edit/per-message 回滚点（opencode snapshot + cline checkpoints，对比 CodePilot 仅 git auto-commit+undo）
19. **权限策略引擎**【主】 — action×resource×effect 矩阵、通配符匹配、持久化 saved rules、级联满足 pending 请求（opencode permission/policy，对比 CodePilot Y/N/A/YOLO 四态按钮）
20. **Question/Clarification 结构化提问**【主】 — ask/reply/reject 三方协议、多问题批量、带选项 Prompt、不可中断、阻塞等待用户结构化回答（opencode，CodePilot 完全没有）
21. **模型目录 / Marketplace + 会话内模型切换**【主】 — 动态 provider/model 选择、models.dev 集成、auto small model、policy 过滤、**会话内不中断切换模型**（opencode catalog + kilocode 500+ models + cline multi-provider + langcli LangRouter）
22. **PTY 持久终端会话**【次】 — 持久 PTY、attach/replay、多订阅者广播、ticket 化共享、退出会话保留（opencode，对比 CodePilot 一次性 shell_exec）
23. **多模态 / 图像处理**【次】 — 图像归一化（缩放/解码/大小限制）、粘贴截图支持、多模态输入（opencode image，CodePilot 无）
24. **Codemode / 代码执行沙箱**【次】 — 受限 JS 子集执行、模型编写多步程序编排工具调用、OpenAPI 3.x → 工具子树自动生成、执行限制与诊断（opencode，CodePilot 完全无代码执行沙箱）
25. **持久化事件总线 + 强类型事件分类法**【次】 — SQLite-backed 事件存储、seq 序号游标、断线重连、IDE/LSP/MCP/VCS/PTY 强类型事件 schema（opencode，对比 CodePilot 内存 hooks + 字符串事件名）
26. **内联补全 / Autocomplete**【次】 — Tab 补全、内联建议、触发策略、延迟优化（kilocode + continue，CodePilot 完全没有）
27. **运行模式与外部触发**【主】 — Plan/Act 模式切换、Headless CI/CD（JSON 输出+管道）、定时调度 Agent（cron）、消息平台集成（Slack/Telegram/Discord/WhatsApp/Linear）、Kanban 多 Agent 任务板（每卡片独立 worktree+依赖链）（cline 全部有 + kilocode --auto）
28. **Apply-patch 工具格式 + References 引用源系统**【次】 — LLM patch 格式（add/delete/update/move hunk）、声明式引用源（本地路径 + 远程 git 仓库缓存物化）（opencode，对比 CodePilot 仅 edit old/new string）
29. **Credential / OAuth 管理 + ACP/IDE 协议 + Workspace 抽象**【次】 — 凭证存储（OAuth/Key/Env）、MCP OAuth 流、ACP 标准（Zed 等 IDE 嵌入）、可插拔 WorkspaceAdapter（local/remote）（opencode，对比 CodePilot 仅环境变量+本地文件系统）
30. **Evals 评测框架 + HTTP 录制/重放测试 + 浏览器自动化**【次】 — LLM 评测框架与 CI 集成、HTTP+WebSocket 流量录制重放（cassette）、浏览器自动化能力（cline evals + continue eval + opencode http-recorder + kilocode browser）

**每份单项目笔记末尾追加：**
- **5 条差异化亮点**（该项目最值得 CodePilot 学习的非 TUI 设计点，给依据）
- **1 条反模式**（该项目踩过的坑或不建议借鉴的做法，给依据）

---

## Execution Strategy（执行阶段使用，Plan Mode 不执行）

> 执行时使用 `Task` 工具下发 sub-agent。**Phase B 的 5 个 sub-agent 必须在一条消息中并行下发**，不得串行。所有 sub-agent 用 `subagent_type=general_purpose_task`（需要 Read/Grep/Glob/Write 综合能力）。

### Phase 0：仓库准备（前置，1 个 sub-agent 或直接执行）

- 克隆 4 个新仓库到 `docs/research/coding-agents-core/_repos/`（`git clone --depth 1`）
- 把 `_repos/` 加入 `.gitignore`
- 确认 opencode 本地副本 `opencode-temp/repo/` 可读
- 产出：4 个本地仓库目录 + .gitignore 更新

### Phase A：基线固化（1 个 sub-agent）

- **sub-agent 任务**：读 [src/codepilot/](file:///d:/Project/编码智能体CLI/src/codepilot/) 各模块 + [docs/architecture.md](file:///d:/Project/编码智能体CLI/docs/architecture.md) + 关键 ADR，产出 `00-baseline-codepilot.md`
- **内容**：13 个现有模块逐个摘录当前实现（文件路径 + 关键类/函数 + 行号）+ 17 个缺失模块的"缺失原因 + 期望能力"+ 5 条痛点 + 3 条硬约束
- **目的**：作为后续 5 份单项目笔记的"对比锚点"

### Phase B：并行深挖（5 个 sub-agent 并行，每个产出 1 份笔记）

> 在**同一条消息**中下发 5 个 Task 工具调用。每个 sub-agent 收到：本地仓库路径 + 30 维度模板 + 基线文档路径 + 产出文件路径。

| sub-agent | 项目 | 本地路径 | 产出文件 |
|---|---|---|---|
| A | kilocode | `docs/research/coding-agents-core/_repos/kilocode/` | `10-kilocode.md` |
| B | opencode | `opencode-temp/repo/`（重点 `packages/core/src/`、`packages/llm/src/`、`packages/opencode/src/`、`packages/plugin/src/`、`packages/codemode/src/`） | `11-opencode.md` |
| C | continue | `docs/research/coding-agents-core/_repos/continue/`（重点 `core/`、`extensions/`、`packages/`） | `12-continue.md` |
| D | langcli | `docs/research/coding-agents-core/_repos/langcli/`（重点 `packages/`、`src/`） | `13-langcli.md` |
| E | cline | `docs/research/coding-agents-core/_repos/cline/`（重点 `sdk/`、`apps/cli/`、`evals/`） | `14-cline.md` |

- 每个 sub-agent 用 Grep/Glob/Read 自由探索本地仓库源码
- 单 sub-agent 失败不阻塞其他；失败项在综合报告中标注"调研未完成"
- 【次】维度可简答，【主】维度必须详答并引用源码

### Phase C：综合（1 个 sub-agent，依赖 Phase A + B 完成）

- **sub-agent 任务**：读取 `00-baseline-codepilot.md` + 5 份单项目笔记，产出 3 份文档
  - `20-cross-project-matrix.md`：30 维度 × 5 项目对比表 + 共识/分歧/反模式重复
  - `30-codepilot-applicability.md`：对每个"候选改进点"给出 A 渐进增强 / B 必须新框架 / C 不建议 三档推荐 + Python 生态等价实现路径
  - `99-synthesis-report.md`：3 改进路线 + 推荐 + 下一步该开哪个 spec 的建议

---

## Assumptions & Decisions

1. **opencode 去重**：用户输入中 opencode 重复，按 5 个唯一项目处理
2. **Cline 新增**：现有 TUI spec 只列 4 个，本次补 Cline
3. **5 个项目全部本地克隆**（用户反馈）：opencode 复用 `opencode-temp/repo/`，其余 4 个浅克隆到 `docs/research/coding-agents-core/_repos/`，加入 .gitignore
4. **维度扩展到 30 个**（用户反馈）：13 个现有模块对标 + 17 个 CodePilot 缺失/薄弱模块重点调研；缺失模块清单来源于对 5 个项目源码的粗略探查（opencode 20 项 + cline multi-agent/schedule/kanban/messaging + kilocode autocomplete/browser/modes + continue eval/config + langcli 会话内切换）
5. **不重复 TUI**：30 维度全部非 TUI；若某项目 TUI 与核心模块耦合（如 opencode plugin 槽位），仅在"差异化亮点"章节简述并指向 TUI 调研报告
6. **维度主次标记**：【主】22 个必答详尽，【次】8 个可简答 1-3 句，避免篇幅失控
7. **opencode 本地副本**：`opencode-temp/repo/` 是临时副本，调研笔记中需明确标注"非版本控制资产"，不修改其中任何文件
8. **失败容忍**：克隆可能因网络/权限失败，sub-agent 需在笔记顶部标注"调研受限原因"，不强制全部维度作答
9. **浅克隆**：用 `git clone --depth 1` 节省磁盘与时间（kilocode/continue 都是 20k+ commits 全克隆过大）
10. **sub-agent 类型**：Phase 0/A/B/C 全部用 `subagent_type=general_purpose_task`

---

## Verification Steps

1. `ls .trae/specs/research-coding-agents-core/` 存在 `spec.md` + `tasks.md` + `checklist.md`
2. `ls docs/research/coding-agents-core/_repos/` 存在 kilocode/continue/langcli/cline 4 个目录
3. `ls docs/research/coding-agents-core/` 存在 `00` + `10-14` + `20` + `30` + `99` 共 **9 份** markdown
4. 每份单项目笔记覆盖 30 维度（【次】可简答，【主】必详答，不适用项标注原因）+ 5 条差异化亮点 + 1 反模式
5. 横向对比表有 30 行 × 5 列，每格 1-3 句 + 源码引用
6. 适用性评估对每个"候选改进点"给出 A/B/C 档归属 + Python 生态等价实现路径 + 引入难度 + 优先级
7. 综合报告包含明确的"推荐改进路线" + "下一步该开哪个 spec"的建议
8. `checklist.md` 全部勾选完成
9. `.gitignore` 包含 `docs/research/coding-agents-core/_repos/`

---

## 下一步（用户批准后执行）

1. 创建 `.trae/specs/research-coding-agents-core/` 三件套（spec.md / tasks.md / checklist.md）
2. 用 TodoWrite 跟踪 Phase 0 / A / B（5 并行）/ C
3. Phase 0：克隆 4 个仓库 + 更新 .gitignore
4. Phase A：基线 sub-agent
5. Phase B：5 个 sub-agent 并行深挖（**单消息并行下发**）
6. Phase C：综合 sub-agent
7. 回填 `checklist.md`，向用户汇报综合报告关键结论
