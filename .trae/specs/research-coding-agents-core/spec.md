# 调研：5 个编码智能体项目的非 TUI 核心模块可借鉴性

> 本 spec 是一份**调研执行计划**，不是调研结论。它定义"如何执行调研"，执行 `tasks.md` 后产出的研究笔记与综合报告才是真正的调研结果。
> TUI 维度已由 [../research-tui-clis/spec.md](../research-tui-clis/spec.md) 覆盖，本计划**不重复** TUI 内容。

## Why

CodePilot 当前已实现 13 个核心模块（agent loop / 工具 / 安全 / 上下文 / Provider / 会话 / Hooks / MCP / Git / 记忆 / RepoMap / 费用审计 / 韧性），但通过对 5 个业界编码智能体（kilocode / opencode / continue / langcli / cline）的粗略探查，发现它们普遍具备 **17 个 CodePilot 缺失或薄弱的能力**（Sub-agent 编排、Skills、Plugin/SDK、LSP、Snapshot/Checkpoint、权限策略引擎、Question 流、模型目录、PTY、多模态、Codemode、持久化事件总线、内联补全、运行模式与外部触发、Apply-patch/References、Credential/OAuth/ACP/Workspace、Evals/HTTP 录制/浏览器自动化）。

在决定 CodePilot 是否以及如何引入这些能力之前，需要先深挖这 5 个项目的源码实现，避免凭空设计。本调研的目的是产出**可落地的改进 spec 候选清单**。

## What Changes

本变更**不改动任何业务代码**，只产出调研交付物：

- 新增 1 份**基线文档**（CodePilot 现状锚点）
- 新增 5 份**单项目研究笔记**（每份对应一个参考仓库，按 30 维度对齐作答）
- 新增 1 份**横向对比表**（30 维度 × 5 项目）
- 新增 1 份**CodePilot 适用性评估**（A/B/C 三档推荐 + Python 生态等价路径）
- 新增 1 份**综合调研报告 + 推荐 + 下一步 spec 建议**
- 本地克隆 4 个新仓库到 `docs/research/coding-agents-core/_repos/`（opencode 复用已有 `opencode-temp/repo/`）

调研对象（按用户指定，opencode 去重，新增 cline）：

| 仓库 | 技术栈 | 本地副本 |
|---|---|---|
| https://github.com/kilo-org/kilocode | TypeScript，OpenCode fork | `_repos/kilocode/`（待克隆） |
| https://github.com/anomalyco/opencode | TypeScript + Effect-TS | `opencode-temp/repo/`（已存在） |
| https://github.com/continuedev/continue | TypeScript + Python + Rust，已停止维护 | `_repos/continue/`（待克隆） |
| https://github.com/LangcliTeam/langcli | TypeScript + Bun | `_repos/langcli/`（待克隆） |
| https://github.com/Cline/Cline | TypeScript | `_repos/cline/`（待克隆） |

## Impact

- **Affected specs**: 无（纯调研，不改既有能力 spec）
- **Affected code**: 无代码改动；调研结论可能在未来触发新 spec（如 `introduce-subagent-orchestration`、`introduce-skills-system`、`introduce-permission-policy-engine` 等），那将是独立变更
- **Affected docs**: 调研交付物落在 `docs/research/coding-agents-core/`
- **依赖**: 调研期间需要联网 git clone 4 个仓库；opencode 仓库已本地存在

## ADDED Requirements

### Requirement: 调研执行计划应可重复执行

调研计划 SHALL 以有序、可验证的任务形式给出，使得任意执行者（人或 sub-agent）按 `tasks.md` 顺序执行后，能得到完整、可比、可审计的调研结论。

#### Scenario: 执行者按计划完成调研

- **WHEN** 执行者依次完成 `tasks.md` 中所有任务
- **THEN** `docs/research/coding-agents-core/` 下存在 1 份基线 + 5 份单项目笔记 + 1 份对比表 + 1 份适用性评估 + 1 份综合报告
- **AND** 每份笔记均覆盖 `spec.md` 第 "调研维度" 章节定义的全部 30 个维度（或显式标注"该项目无此维度"）
- **AND** 综合报告包含明确的"推荐改进路线" + "下一步该开哪个 spec"建议

### Requirement: 调研维度对所有项目对齐

为保证可比性，每个项目的调研笔记 MUST 按统一的 30 个维度组织（见下方"调研维度"）。任一维度在该项目不存在时，需写明"不适用 + 原因"，而非留空。

### Requirement: 适用性评估必须锚定 CodePilot 现状

适用性评估 MUST 以 `00-baseline-codepilot.md` 与当前 `src/codepilot/` 实现为锚点，回答：

- 哪些能力能在**不引入新框架**的前提下渐进增强（A 档）
- 哪些能力**必须**引入新依赖或新架构才能实现（B 档）
- 哪些能力对 CodePilot 不适用（如 Go/Effect-TS 特有）或有可移植的设计思想但成本不划算（C 档）
- 每个候选改进点标注：引入难度（无/小/中/大）+ 优先级（高/中/低）+ Python 生态等价实现路径

## 调研维度（30 个，分两组）

> 这是本计划的核心"详"处。每个维度的回答需引用具体源码文件/行号或 commit hash，禁止泛泛而谈。维度标记【主】必答详尽，【次】可简答 1-3 句。

### A 组：CodePilot 已有模块对标改进（13 维，全部【主】）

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

### B 组：CodePilot 缺失/薄弱模块重点调研（17 维）

> 回答要点：该项目**有没有**此能力？实现细节？架构意图？CodePilot 引入的难度（无/小/中/大）？优先级（高/中/低）？

14. **Sub-agent / Multi-Agent 编排**【主】 — agent 注册表、子代理委派、per-agent 权限/步数/prompt、coordinator+specialist 模式、持久团队状态
15. **Skills 系统**【主】 — frontmatter 元数据、多来源（本地/URL/嵌入）、slash 命令、per-agent skill 权限过滤
16. **Plugin / SDK 扩展系统**【主】 — 运行时注册表突变（transform）、lifecycle hooks、第三方插件加载、程序化 Agent API
17. **LSP 集成**【主】 — 完整 LSP 客户端、hover/definition/references/callHierarchy、作为工具暴露给 agent、按文件类型路由 server
18. **Snapshot / Checkpoint 系统**【主】 — 内容寻址快照、按文件选择性 restore、preview、per-edit/per-message 回滚点
19. **权限策略引擎**【主】 — action×resource×effect 矩阵、通配符匹配、持久化 saved rules、级联满足 pending 请求
20. **Question/Clarification 结构化提问**【主】 — ask/reply/reject 三方协议、多问题批量、带选项 Prompt、不可中断、阻塞等待用户结构化回答
21. **模型目录 / Marketplace + 会话内模型切换**【主】 — 动态 provider/model 选择、models.dev 集成、auto small model、policy 过滤、会话内不中断切换模型
22. **PTY 持久终端会话**【次】 — 持久 PTY、attach/replay、多订阅者广播、ticket 化共享、退出会话保留
23. **多模态 / 图像处理**【次】 — 图像归一化（缩放/解码/大小限制）、粘贴截图支持、多模态输入
24. **Codemode / 代码执行沙箱**【次】 — 受限 JS 子集执行、模型编写多步程序编排工具调用、OpenAPI 3.x → 工具子树自动生成、执行限制与诊断
25. **持久化事件总线 + 强类型事件分类法**【次】 — SQLite-backed 事件存储、seq 序号游标、断线重连、IDE/LSP/MCP/VCS/PTY 强类型事件 schema
26. **内联补全 / Autocomplete**【次】 — Tab 补全、内联建议、触发策略、延迟优化
27. **运行模式与外部触发**【主】 — Plan/Act 模式切换、Headless CI/CD（JSON 输出+管道）、定时调度 Agent（cron）、消息平台集成（Slack/Telegram/Discord/WhatsApp/Linear）、Kanban 多 Agent 任务板（每卡片独立 worktree+依赖链）
28. **Apply-patch 工具格式 + References 引用源系统**【次】 — LLM patch 格式（add/delete/update/move hunk）、声明式引用源（本地路径 + 远程 git 仓库缓存物化）
29. **Credential / OAuth 管理 + ACP/IDE 协议 + Workspace 抽象**【次】 — 凭证存储（OAuth/Key/Env）、MCP OAuth 流、ACP 标准（Zed 等 IDE 嵌入）、可插拔 WorkspaceAdapter（local/remote）
30. **Evals 评测框架 + HTTP 录制/重放测试 + 浏览器自动化**【次】 — LLM 评测框架与 CI 集成、HTTP+WebSocket 流量录制重放（cassette）、浏览器自动化能力

**每份单项目笔记末尾追加：**
- **5 条差异化亮点**（该项目最值得 CodePilot 学习的非 TUI 设计点，给依据）
- **1 条反模式**（该项目踩过的坑或不建议借鉴的做法，给依据）

## MODIFIED Requirements

无（本计划不修改既有 spec）。

## REMOVED Requirements

无。
