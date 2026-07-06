# Tasks — 执行 TS+OpenTUI+Electron 桌面架构迁移

> 本 spec 为执行型,任务产出代码、配置与文档。
> 任务顺序按阶段依赖关系组织,阶段间存在显式依赖,阶段内任务可并行。
> 每个 Task 标注 [D] 表示可委派给 sub-agent,[M] 表示必须主 agent 整合。
> 用户允许超出常规 spec 长度与 sub-agent 并发数限制。

---

## Phase 0: ADR 决策与预研收尾 [M]

> 目标: 用户在 spec 审批时对 7 条 ADR 做出决策,更新 ADR 状态
> 依赖: prepare-ts-opentui-migration(预研 spec)已完成
> 可并行: 不可并行,必须用户决策

- [x] **T0.1** 用户决策 7 条 ADR [M]
  - 用户在 spec 审批时对 ADR-022~028 做出选择
  - 决策结果记录
  - Verify: 7 条 ADR 均有用户选择

- [x] **T0.2** 更新 ADR 状态 Proposed → Accepted [M]
  - 修改 docs/adr/022-runtime-selection.md 至 028-testing-infrastructure.md
  - Status: Proposed → Accepted
  - Decision 字段填充用户选择
  - Verify: 7 条 ADR 的 Status 字段为 Accepted,Decision 字段非空

- [x] **T0.3** 创建执行日志目录 [M]
  - 创建 docs/migration/execution-log/ 目录
  - 创建 docs/migration/execution-log/phase-0-adr-decisions.md 记录决策结果
  - Verify: 目录与文件存在

---

## Phase 1: 基础设施搭建 [D]

> 目标: 建立 monorepo 骨架、构建链、CI、Effect 框架、Drizzle schema、OpenTUI 工具链
> 依赖: Phase 0 完成(ADR 决策结果决定具体路径)
> 可并行: T1.1-T1.5 部分可并行,T1.6 独立

- [x] **T1.1** Monorepo 骨架 [D]
  - 创建根 package.json(Bun workspace)
  - 创建 packages/ 目录,13 个核心包子目录(core/opencode/cli/client/server/schema/sdk/llm/plugin/tui/ui/desktop/web)
  - 每个 packages/* 创建基础 package.json + src/index.ts
  - 创建 tsconfig.json + tsconfig.base.json
  - Verify: bun install 成功

- [x] **T1.2** 构建链配置 [D]
  - 创建 bunfig.toml
  - 创建 turbo.json(build/test/lint/dev 任务编排)
  - 配置 tsup(库打包)
  - Verify: bun build 通过

- [x] **T1.3** CI 矩阵 [D]
  - 创建 .github/workflows/ci.yml
  - 矩阵:Linux/macOS/Windows × Bun 版本
  - 步骤:install → build → test → lint
  - Verify: CI 配置语法正确

- [x] **T1.4** Effect-TS 服务框架 [D]
  - 安装 effect 包
  - 创建 packages/core/src/layers/ 基础 Layer 框架
  - 创建 Service 装配骨架(参考 OpenCode packages/core/src/)
  - 创建示例 Effect Service + Layer + 测试
  - Verify: Effect.runPromise 可执行

- [x] **T1.5** Drizzle Schema 骨架 [D]
  - 安装 drizzle-orm + drizzle-kit
  - 创建 packages/core/src/db/sql.ts(Drizzle schema 入口)
  - 创建 drizzle.config.ts
  - 参考 OpenCode 19 表结构,创建骨架 schema
  - Verify: drizzle-kit generate 生成迁移文件

- [x] **T1.6** OpenTUI 工具链验证 [D]
  - 安装 @opentui/core + @opentui/solid(若可用)
  - 若 ADR-023 选 FFI:验证 Node 26+ node:ffi、安装 Zig 0.15.2
  - 若 ADR-023 选纯 JS:验证降级模式
  - 创建测试 Renderable
  - Verify: OpenTUI 渲染器可启动

- [x] **T1.7** Python 代码迁移至 legacy/ [D]
  - 创建 legacy/python/ 目录
  - 复制 src/codepilot/ 至 legacy/python/codepilot/
  - 更新 .gitignore
  - Verify: legacy/python/codepilot/ 存在且完整

- [ ] **T1.8** 阶段 1 退出验证 [M]
  - 验证 bun install/build/test 全通过
  - 验证 CI 矩阵配置
  - 验证 Effect 框架
  - 验证 Drizzle schema
  - 验证 OpenTUI 工具链
  - 验证 legacy/python/ 完整
  - 创建执行日志 docs/migration/execution-log/phase-1-infrastructure.md
  - Verify: 全部退出条件满足

---

## Phase 2: 核心模块迁移(6 模块) [D]

> 目标: 迁移 6 核心模块(12045 LoC)
> 依赖: Phase 1 完成
> 可并行: T2.1 config 可先行,T2.2-T2.5 可分组并行,T2.6 context 需在 T2.2/T2.3 后

- [ ] **T2.1** config 模块迁移(🟢 439 LoC) [D]
  - 源:src/codepilot/config/ → 目标:packages/core/src/config/
  - Pydantic BaseSettings → Effect Schema + Config.Service
  - 环境变量加载、配置文件读取、SecretStr → Schema.brand
  - 单测迁移
  - 删除 src/codepilot/config/
  - Verify: 单测通过,Python 代码已删除

- [ ] **T2.2** providers 模块迁移(🟡 1569 LoC) [D]
  - 源:src/codepilot/providers/ → 目标:packages/llm/src/ + packages/core/src/provider/
  - BaseProvider + asyncio → Effect LLM 抽象 + Stream
  - FailoverProvider(自研)、SSE 解析、12 Provider 适配
  - DP-10 决策(韧性原语)
  - 单测迁移
  - 删除 src/codepilot/providers/
  - Verify: 单测通过,DP-10 决策记录

- [ ] **T2.3** agent 模块迁移(🟡 2481 LoC) [D]
  - 源:src/codepilot/agent/ → 目标:packages/core/src/agent/
  - AgentLoop + AgentPipeline → Effect Stream + Session V2
  - 修复双循环并存技术债、loop.py 未导入符号
  - 单测迁移
  - 删除 src/codepilot/agent/
  - Verify: 单测通过

- [ ] **T2.4** tools 模块迁移(🟡 3788 LoC) [D]
  - 源:src/codepilot/tools/ → 目标:packages/core/src/tool/
  - Tool ABC → Effect Tool Service
  - 工具注册、权限校验、参数校验
  - 单测迁移
  - 删除 src/codepilot/tools/
  - Verify: 单测通过

- [ ] **T2.5** security 模块迁移(🟡 1593 LoC,含 DP-08) [D]
  - 源:src/codepilot/security/ → 目标:packages/core/src/security/
  - 三层安全(Sandbox + ApprovalManager + OutputFilter)→ Effect Security Layer
  - DP-08 决策(三层安全降级策略)
  - CommandFilter、ApprovalManager(Y/N/A/! + YOLO)、OutputFilter、SSRF _PinnedDNSResolver
  - 单测迁移
  - 删除 src/codepilot/security/
  - Verify: 单测通过,DP-08 决策记录

- [ ] **T2.6** context 模块迁移(🔴 2175 LoC,自研) [D]
  - 源:src/codepilot/context/ → 目标:packages/core/src/context/
  - LayeredCompressor(四层渐进 40%/60%/75%/88%)→ Effect Context Service + 自研压缩
  - critical_threshold 时 preserve_recent_turns 减半
  - 单测迁移
  - 删除 src/codepilot/context/
  - Verify: 单测通过

- [ ] **T2.7** 阶段 2 退出验证 [M]
  - 验证 6 模块 Effect Service 接口稳定
  - 验证 Effect Layer 装配
  - 验证单测覆盖率达标
  - 验证 DP-08/DP-10 决策完成
  - 验证对应 Python 模块已删除
  - 创建执行日志 docs/migration/execution-log/phase-2-core-modules.md
  - Verify: 全部退出条件满足

---

## Phase 3: 扩展模块迁移(17 模块) [D]

> 目标: 迁移 17 扩展模块(8493 LoC),按难度分三组并行
> 依赖: Phase 2 完成
> 可并行: 三组可并行推进

- [ ] **T3.1** 绿色先行组(🟢 4 模块) [D]
  - mcp(551 LoC)→ packages/core/src/mcp/
  - git(459 LoC)→ packages/core/src/git/
  - skills → packages/core/src/skill/
  - plugin → packages/plugin/
  - 单测迁移
  - 删除对应 Python 模块
  - Verify: 4 模块单测通过

- [ ] **T3.2** 黄色中组(🟡 6+ 模块) [D]
  - memory(293 LoC)→ packages/core/src/memory/
  - hooks(591 LoC)→ packages/core/src/hook/
  - subagent(330 LoC)→ packages/core/src/subagent/
  - lsp → packages/core/src/lsp/
  - browser → packages/core/src/browser/
  - vcr/watch/telemetry/keyring/doctor → 对应包
  - 单测迁移
  - 删除对应 Python 模块
  - Verify: 全部模块单测通过

- [ ] **T3.3** 红色后组(🔴 3 模块,含 DP-09) [D]
  - repomap(620 LoC)→ packages/core/src/repomap/(tree-sitter + PageRank 自研)
  - session(901 LoC)→ packages/core/src/session/(DP-09 决策 Session V2)
  - scheduler(250 LoC)→ packages/core/src/scheduler/(无等价物自研)
  - 单测迁移
  - 删除对应 Python 模块
  - Verify: 3 模块单测通过,DP-09 决策记录

- [ ] **T3.4** 阶段 3 退出验证 [M]
  - 验证 17 模块与核心集成通过
  - 验证 DP-09 决策完成
  - 验证对应 Python 模块已删除
  - 创建执行日志 docs/migration/execution-log/phase-3-extensions.md
  - Verify: 全部退出条件满足

---

## Phase 4: UI 层迁移 [D]

> 目标: 迁移 UI 层(OpenTUI/SolidJS TUI + Electron 桌面)
> 依赖: Phase 2 + Phase 3 完成(可与 Phase 5 并行)
> 可并行: T4.1-T4.4 部分可并行

- [ ] **T4.1** OpenTUI/SolidJS TUI [D]
  - 源:src/codepilot/ui/、commands/、app.py、_repl.py、cli.py → packages/tui/src/
  - Rich Live → OpenTUI renderer(声明式 JSX)
  - prompt_toolkit → OpenTUI textarea
  - 28 层 Provider 嵌套、SSE 16ms flush、工具分流(14+1)
  - 80+ 组件迁移
  - Verify: TUI 渲染通过

- [ ] **T4.2** Electron 桌面(若 ADR-026 选 Electron) [D]
  - 目标:packages/desktop/
  - 参考 OpenCode @opencode-ai/desktop v1.17.13 + Electron 42.3.3
  - sidecar:utilityProcess.fork 内嵌
  - 通信:HTTP + Basic Auth
  - 打包:virtual:opencode-server vite 虚拟模块
  - Verify: Electron 应用可启动

- [ ] **T4.3** 命令分发系统 [D]
  - 源:src/codepilot/commands/ → packages/core/src/command/ + packages/tui/src/commands/
  - if/else 分发 → dispatchCommand + CommandPaletteDialog
  - Verify: 命令分发通过

- [ ] **T4.4** 键位映射 [D]
  - CodePilot 键位 → OpenTUI 键位系统
  - 键位冲突检测、用户自定义
  - Verify: 键位映射通过

- [ ] **T4.5** 阶段 4 退出验证 [M]
  - 验证 TUI 渲染(FFI 或纯 JS)
  - 验证 Electron 打包(若选)
  - 验证跨平台测试(Linux/macOS/Windows)
  - 创建执行日志 docs/migration/execution-log/phase-4-ui.md
  - Verify: 全部退出条件满足

---

## Phase 5: 数据迁移与兼容 [D]

> 目标: JSON→SQLite 迁移工具、配置兼容、Schema 同步
> 依赖: Phase 2 + Phase 3 完成(可与 Phase 4 并行)
> 可并行: T5.1-T5.3 部分可并行

- [ ] **T5.1** JSON→SQLite 迁移工具 [D]
  - 实现 packages/core/src/db/migrate-from-python.ts
  - 11 项数据映射(详见 ADR-027)
  - 数据完整性校验(行数对账、字段非空率、顺序完整性、时间戳单调性、路径归一化)
  - Verify: 既有 JSON 数据可迁移

- [ ] **T5.2** 配置文件兼容 [D]
  - ~/.codepilot/ → ~/.opencode/
  - 格式转换(Python TOML/JSON → TS JSON)
  - 路径归一化(Windows \ → /)
  - Verify: 配置文件向前兼容

- [ ] **T5.3** Schema 同步 [D]
  - Drizzle schema 与 OpenCode 19 表对齐
  - 迁移文件管理(参考 OpenCode 37 个迁移)
  - schema.gen.ts 首次启动建表
  - Verify: Schema 演进策略就位

- [ ] **T5.4** 阶段 5 退出验证 [M]
  - 验证数据迁移工具
  - 验证配置兼容
  - 验证 Schema 同步
  - 创建执行日志 docs/migration/execution-log/phase-5-data.md
  - Verify: 全部退出条件满足

---

## Phase 6: 测试与质量 [D]

> 目标: 测试迁移、性能基准、用户验收
> 依赖: Phase 2-5 完成
> 可并行: T6.1-T6.3 部分可并行

- [ ] **T6.1** 测试基础设施 [D]
  - 安装 bun:test(若 ADR-028 选)
  - 创建 testRender(OpenTUI 渲染测试)
  - 创建 Mock 设施(createFetch/createEventSource/Effect HttpClient Layer/TestLLMServer/mock.module/setSystemTime/Effect TestClock.layer)
  - VCR 对应物(@opencode-ai/http-recorder JSON)
  - Verify: 测试基础设施可用

- [ ] **T6.2** pytest 用例迁移 [D]
  - 1749 用例迁移至 bun:test
  - 89% 单元测试优先
  - 11% 集成测试适配
  - VCR cassette 迁移(YAML → JSON)
  - Verify: 用例迁移完成

- [ ] **T6.3** 性能基准 [D]
  - 创建 perf/ 目录
  - 基准:启动时间、LLM 流式首 token、TUI 渲染帧率、内存占用
  - 与 Python 版本对比
  - Verify: 性能基准符合预期

- [ ] **T6.4** 用户验收 [D]
  - 端到端测试场景
  - 用户文档验证
  - 已知问题清单
  - Verify: 用户验收通过

- [ ] **T6.5** 阶段 6 退出验证 [M]
  - 验证测试覆盖率达标
  - 验证性能基准
  - 验证用户验收
  - 创建执行日志 docs/migration/execution-log/phase-6-testing.md
  - Verify: 全部退出条件满足

---

## Phase 7: 发布与切换 [D]

> 目标: 多渠道发布、文档同步、Python 弃用
> 依赖: Phase 6 完成
> 可并行: T7.1-T7.3 部分可并行

- [ ] **T7.1** 打包 [D]
  - Bun compile(standalone 二进制,12 目标平台)
  - Electron 打包(若 ADR-026 选 Electron)
  - 跨平台签名(macOS notarization、Windows code signing)
  - Verify: 打包成功

- [ ] **T7.2** 分发渠道 [D]
  - npm(@opencode-ai/* 包)
  - GitHub Releases
  - GHCR Docker
  - AUR(Arch Linux)
  - Homebrew(macOS/Linux)
  - Nix(NixOS,FOD)
  - Verify: 分发渠道就位

- [ ] **T7.3** 文档同步 [D]
  - 更新 README.md
  - 更新 docs/(迁移至新架构文档)
  - 创建迁移指南(给既有 Python 用户)
  - Verify: 文档同步完成

- [ ] **T7.4** Python 版本弃用策略 [D]
  - legacy/python/ 进入维护模式
  - 发布 EOL 时间表
  - 提供迁移工具(阶段 5 产出)
  - Verify: 弃用策略就位

- [ ] **T7.5** 最终发布 [M]
  - 执行发布流水线
  - 验证用户可平滑切换
  - 创建执行日志 docs/migration/execution-log/phase-7-release.md
  - Verify: 最终发布成功

---

## Task Dependencies

```
Phase 0 (ADR 决策) ──> Phase 1 (基础设施)
                          │
                          ├──> Phase 2 (核心模块)
                          │       │
                          │       ├──> Phase 3 (扩展模块)
                          │       │       │
                          │       │       ├──> Phase 4 (UI) ──┐
                          │       │       └──> Phase 5 (数据) ──┤
                          │       │                           ├──> Phase 6 (测试) ──> Phase 7 (发布)
                          │       └───────────────────────────┘
                          │
                          └──(Phase 4/5 依赖 Phase 2/3)
```

- Phase 0 → Phase 1: ADR 决策结果决定基础设施路径
- Phase 1 → Phase 2: 基础设施就位后才能迁移核心模块
- Phase 2 → Phase 3: 扩展模块依赖核心模块 Service 接口
- Phase 2+3 → Phase 4: UI 层依赖核心+扩展域 Service
- Phase 2+3 → Phase 5: 数据迁移依赖 session/memory schema
- Phase 2-5 → Phase 6: 测试需全部模块就位
- Phase 6 → Phase 7: 发布需测试通过

---

## 并行执行建议

用户允许超出 5 个 sub-agent 限制,建议:

1. 第一波: Phase 0(主 agent 整合,不可委派)
2. 第二波: Phase 1 全部(T1.1-T1.7 共 7 个 sub-agent 并行)
3. 第三波: Phase 2(T2.1 先行,T2.2-T2.5 并行,T2.6 后行)
4. 第四波: Phase 3(T3.1/T3.2/T3.3 三组并行)
5. 第五波: Phase 4 ∥ Phase 5(两个阶段并行)
6. 第六波: Phase 6(T6.1-T6.4 并行)
7. 第七波: Phase 7(T7.1-T7.4 并行)
