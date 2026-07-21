# ADR-006: Effect v4 Beta 迁移评估

## 状态

Proposed（评估完成，决策为「延后迁移」—— 待 v4 GA 后催生独立实施 spec）

## 上下文

CodePilot CLI 全栈基于 Effect-TS 实现（详见 ADR-004），核心域所有 Service / Schema / Layer / Stream 都构建在 Effect 之上：

- `effect@^3.21.4` / `@effect/platform@^0.96.2` / `@effect/platform-node@^0.107.0` / `@effect/schema@^0.75.5`
- 10 个 `@codepilot/*` 包共约 88k 行 TypeScript 代码，Effect API 调用密度极高

Effect 官方已在 npm 发布 `4.0.0-beta` tag，且官方仓库已公开 `MIGRATION.md` 与 `migration/` 目录下的 11 份专题迁移指南。社区出现「v4 是否可上生产」的讨论。

本 ADR 覆盖：v4 与 v3.21 的 API 差异、迁移成本估算、收益分析、决策（是否/何时迁移）。**仅评估，不实施**。

## 决策

**延后迁移**（Defer）。

- 当前不启动任何 v4 迁移工作
- 等待 Effect v4 正式 GA（脱离 `beta` tag、`latest` tag 切换到 `4.x`）后再重新评估
- 一旦 v4 GA 且生态包（`@effect/platform` / `@effect/ai` / `@effect/sql`）同步发布 v4 稳定版，立即催生独立实施 spec（例如 `effect-v4-migration-v1`）
- 在 v4 GA 前，新增代码继续遵循 ADR-004 的 v3.21 模式（`Context.Tag("Name")<Self, Interface>()` / `Schema.TaggedError` / `Layer.effect` / `Layer.mergeAll`）

## 理由

1. **v4 仍处于活跃 beta，API 尚未冻结**：官方 `MIGRATION.md` 明确写道 APIs may change between beta releases；近 30 天迭代 14 个 beta 版本，平均每 2 天一个。
2. **迁移成本巨大**：100+ 文件需修改，~1,500+ 处 API 调用需重写；`Context.Tag("Name")<Self, Shape>()` → `Context.Service<Self, Shape>()("Name")` 参数顺序反转，需 AST 级 codemod；`Schema.TaggedError` → `TaggedErrorClass`（71 文件 / 151 处）；`Schema.Struct/Union/Tuple/Literal/Record` 变参 → 数组（41 文件 / 337 处）；`Effect.catchAll/catchSome/catchAllCause` 批量重命名（74 文件 / 237 处）；`Runtime<R>` 类型整体移除。
3. **v4 核心收益对 CLI 场景吸引力有限**：v4 卖点为 Fiber 运行时重写与 Bundle size 大幅减小（最小 ~6.3KB）。但 CodePilot 是本地 CLI / Electron 桌面应用，瓶颈在 LLM API 网络延迟，fiber 调度优化收益边际化；Node.js / Electron 运行时无 bundle size 压力。
4. **生态包尚未全部 v4 GA**：`@effect/platform` 等被合并进 `effect/unstable/*`，而 `unstable` 模块**可能在 minor 版本间发生破坏性变更**，等于把项目暴露在持续维护风险下。
5. **v3.21 仍被官方维护**：v3.21.4 仍在 2025-06-18 发布，无 EOL 倒计时，无迫使其必须立即迁移的外部压力。

## 备选方案

- **方案 A：立即迁移到 v4 beta（否决）**：beta API 仍在变动，codemod 一次写完几周内即失效；1500+ 处 API 修改 + 数百个测试用例回归工作量超出"仅评估"预算数倍。
- **方案 B：永不迁移，永久留在 v3.x（否决）**：v3.x 终将进入 EOL；v4 的 fiber 重写与 Schema API 现代化在长期具有不可忽视的维护性收益；失去跟进 Effect 生态演进的窗口。
- **方案 C：延后迁移，待 v4 GA 后重新评估（采纳）**：锁定 v3.21 当前稳定性，避免 beta 期返工；保留长期迁移路径；触发条件客观可验证。

## 影响

**正面**：零迁移成本；v3.21.4 仍是 npm `latest`，社区文档密度最高；测试套件不受冲击；工程资源聚焦本 spec 其他 P0/P1 任务。

**负面**：错过 v4 早期红利（fiber 性能改进、Schema API 现代化）；技术债务累积（v3.x 进入维护模式后新特性需求被迫推迟）；最终迁移成本上升（v4 GA 后代码量可能进一步增长）；`@effect/platform` 与 `effect/unstable/http` 长期可能 bug fix 不同步。

**中性**：ADR-004 的所有架构原则在 v3.21 上继续有效；本 ADR 不修改任何代码，不创建任何兼容 shim。

## 触发条件与后续行动

下列**全部**条件满足时，由架构师发起独立实施 spec（例如 `effect-v4-migration-v1`）：

1. npm `latest` tag 切换到 `4.x`（脱离 `beta` tag）
2. `@effect/platform` / `@effect/platform-node` / `@effect/schema` 发布与 v4 stable 对齐的版本（不再是 `0.x`）
3. `effect/unstable/*` 中 CodePilot 依赖的模块（`http` / `httpapi` / `cli` / `persistence` / `process` / `terminal` 等）至少有一个稳定化为 `effect/*` 顶层模块
4. 官方 `MIGRATION.md` 顶部 *"Effect v4 is currently in beta"* 提示被移除
5. v4 stable 发布至少 3 个月（让社区发现并修复 GA 初期的高 severity bug）

独立实施 spec 应包含：AST 级 codemod 开发；分包迁移顺序（建议从叶子包 `db` / `security` 开始，最后迁移组合根 `cli`）；Layer memoization 行为变更的专项审查清单；全量回归测试计划；回滚策略。

## 参考

- Effect v3 → v4 迁移指南总入口：`https://github.com/Effect-TS/effect/blob/main/MIGRATION.md`
- npm `effect` 版本列表：`https://www.npmjs.com/package/effect?activeTab=versions`
- `docs/adr/004-effect-ts-architecture.md` — ADR-004（Effect-TS 全栈架构原则）
- `docs/adr/008-core-package-split.md` — ADR-008（core 拆分，迁移顺序需与之协调）
- `AGENTS.md` — Tech Stack / Code Conventions / Key Patterns
