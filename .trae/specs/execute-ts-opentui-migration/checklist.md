# Checklist — 执行 TS+OpenTUI+Electron 桌面架构迁移

> 本 checklist 用于验证执行型 spec 的实施产出是否满足 spec.md 的全部 Requirement。
> 验证方式: 检查相关代码、配置、文档是否存在且符合要求。
> 完成验证后,在 [ ] 中打 [x]。

---

## 一、Phase 0: ADR 决策与预研收尾

- [ ] **C0.1** 7 条 ADR(ADR-022~028)的 Decision 字段非空
- [ ] **C0.2** 7 条 ADR 的 Status 字段为 Accepted
- [ ] **C0.3** docs/migration/execution-log/ 目录存在
- [ ] **C0.4** docs/migration/execution-log/phase-0-adr-decisions.md 记录决策结果

---

## 二、Phase 1: 基础设施搭建

### Monorepo 骨架
- [ ] **C1.1** 根目录 package.json 存在(Bun workspace 配置)
- [ ] **C1.2** packages/ 目录存在,含至少 13 个核心包子目录
- [ ] **C1.3** tsconfig.json + tsconfig.base.json 存在
- [ ] **C1.4** bunfig.toml 存在

### 构建链
- [ ] **C1.5** turbo.json 存在(build/test/lint/dev 任务编排)
- [ ] **C1.6** `bun install` 成功执行
- [ ] **C1.7** `bun build` 成功执行

### CI 矩阵
- [ ] **C1.8** .github/workflows/ci.yml 存在
- [ ] **C1.9** CI 矩阵覆盖 Linux/macOS/Windows

### Effect-TS 服务框架
- [ ] **C1.10** effect 包已安装
- [ ] **C1.11** packages/core/src/layers/ 目录存在
- [ ] **C1.12** Effect Layer 组合通过(可执行 Effect.runPromise)

### Drizzle Schema
- [ ] **C1.13** drizzle-orm + drizzle-kit 已安装
- [ ] **C1.14** packages/core/src/db/sql.ts 存在
- [ ] **C1.15** drizzle.config.ts 存在
- [ ] **C1.16** `drizzle-kit generate` 生成迁移文件

### OpenTUI 工具链
- [ ] **C1.17** @opentui/core 已安装
- [ ] **C1.18** OpenTUI 渲染器可启动(FFI 或纯 JS 路径)
- [ ] **C1.19** 若选 FFI:Node 26+ node:ffi 可用、Zig 0.15.2 已安装

### Python 代码迁移
- [ ] **C1.20** legacy/python/ 目录存在
- [ ] **C1.21** legacy/python/codepilot/ 包含完整 Python 代码

### 阶段退出
- [ ] **C1.22** docs/migration/execution-log/phase-1-infrastructure.md 存在

---

## 三、Phase 2: 核心模块迁移(6 模块)

### config 模块(🟢 439 LoC)
- [ ] **C2.1** packages/core/src/config/ 存在
- [ ] **C2.2** Effect Schema + Config.Service 实现完成
- [ ] **C2.3** src/codepilot/config/ 已删除
- [ ] **C2.4** 单测通过

### providers 模块(🟡 1569 LoC)
- [ ] **C2.5** packages/llm/src/ + packages/core/src/provider/ 存在
- [ ] **C2.6** Effect LLM 抽象 + Stream 实现完成
- [ ] **C2.7** FailoverProvider 自研完成
- [ ] **C2.8** 12 Provider 适配完成
- [ ] **C2.9** DP-10 决策记录(韧性原语策略)
- [ ] **C2.10** src/codepilot/providers/ 已删除
- [ ] **C2.11** 单测通过

### agent 模块(🟡 2481 LoC)
- [ ] **C2.12** packages/core/src/agent/ 存在
- [ ] **C2.13** Effect Stream + Session V2 实现完成
- [ ] **C2.14** 双循环并存技术债已修复
- [ ] **C2.15** src/codepilot/agent/ 已删除
- [ ] **C2.16** 单测通过

### tools 模块(🟡 3788 LoC)
- [ ] **C2.17** packages/core/src/tool/ 存在
- [ ] **C2.18** Effect Tool Service 实现完成
- [ ] **C2.19** src/codepilot/tools/ 已删除
- [ ] **C2.20** 单测通过

### security 模块(🟡 1593 LoC,含 DP-08)
- [ ] **C2.21** packages/core/src/security/ 存在
- [ ] **C2.22** DP-08 决策记录(三层安全降级策略)
- [ ] **C2.23** 三层安全(Sandbox + ApprovalManager + OutputFilter)或降级实现完成
- [ ] **C2.24** src/codepilot/security/ 已删除
- [ ] **C2.25** 单测通过

### context 模块(🔴 2175 LoC,自研)
- [ ] **C2.26** packages/core/src/context/ 存在
- [ ] **C2.27** LayeredCompressor 四层渐进(40%/60%/75%/88%)自研完成
- [ ] **C2.28** critical_threshold 时 preserve_recent_turns 减半实现
- [ ] **C2.29** src/codepilot/context/ 已删除
- [ ] **C2.30** 单测通过

### 阶段退出
- [ ] **C2.31** Effect Layer 装配完成(packages/core/src/layers/)
- [ ] **C2.32** 单测覆盖率达标(≥ 门禁值)
- [ ] **C2.33** docs/migration/execution-log/phase-2-core-modules.md 存在

---

## 四、Phase 3: 扩展模块迁移(17 模块)

### 绿色先行组(🟢 4 模块)
- [ ] **C3.1** packages/core/src/mcp/ 存在,单测通过
- [ ] **C3.2** packages/core/src/git/ 存在,单测通过
- [ ] **C3.3** packages/core/src/skill/ 存在,单测通过
- [ ] **C3.4** packages/plugin/ 存在,单测通过

### 黄色中组(🟡 6+ 模块)
- [ ] **C3.5** packages/core/src/memory/ 存在,单测通过
- [ ] **C3.6** packages/core/src/hook/ 存在,单测通过
- [ ] **C3.7** packages/core/src/subagent/ 存在,单测通过
- [ ] **C3.8** packages/core/src/lsp/ 存在(若实现)
- [ ] **C3.9** packages/core/src/browser/ 存在(若实现)
- [ ] **C3.10** vcr/watch/telemetry/keyring/doctor 模块迁移完成

### 红色后组(🔴 3 模块,含 DP-09)
- [ ] **C3.11** packages/core/src/repomap/ 存在,tree-sitter + PageRank 自研完成
- [ ] **C3.12** DP-09 决策记录(Session V2 设计策略)
- [ ] **C3.13** packages/core/src/session/ 存在,Session V2 实现完成
- [ ] **C3.14** packages/core/src/scheduler/ 存在,自研完成

### Python 代码删除
- [ ] **C3.15** 17 模块对应的 src/codepilot/ 子目录已删除

### 阶段退出
- [ ] **C3.16** 17 模块与核心集成通过
- [ ] **C3.17** docs/migration/execution-log/phase-3-extensions.md 存在

---

## 五、Phase 4: UI 层迁移

### OpenTUI/SolidJS TUI
- [ ] **C4.1** packages/tui/src/ 存在
- [ ] **C4.2** OpenTUI renderer(声明式 JSX)实现完成
- [ ] **C4.3** 28 层 Provider 嵌套实现
- [ ] **C4.4** SSE 16ms flush 实现
- [ ] **C4.5** 80+ 组件迁移完成
- [ ] **C4.6** TUI 渲染通过

### Electron 桌面(若 ADR-026 选 Electron)
- [ ] **C4.7** packages/desktop/ 存在
- [ ] **C4.8** Electron 应用可启动
- [ ] **C4.9** sidecar(utilityProcess.fork)集成完成
- [ ] **C4.10** HTTP + Basic Auth 通信实现

### 命令分发与键位
- [ ] **C4.11** packages/core/src/command/ + packages/tui/src/commands/ 存在
- [ ] **C4.12** dispatchCommand + CommandPaletteDialog 实现
- [ ] **C4.13** 键位映射迁移完成

### 阶段退出
- [ ] **C4.14** 跨平台测试通过(Linux/macOS/Windows)
- [ ] **C4.15** docs/migration/execution-log/phase-4-ui.md 存在

---

## 六、Phase 5: 数据迁移与兼容

### JSON→SQLite 迁移工具
- [ ] **C5.1** packages/core/src/db/migrate-from-python.ts 存在
- [ ] **C5.2** 11 项数据映射实现完成
- [ ] **C5.3** 数据完整性校验实现(行数对账、字段非空率、顺序完整性、时间戳单调性、路径归一化)
- [ ] **C5.4** 既有 JSON 数据可批量迁移

### 配置文件兼容
- [ ] **C5.5** ~/.codepilot/ → ~/.opencode/ 兼容实现
- [ ] **C5.6** 配置文件格式转换完成
- [ ] **C5.7** 路径归一化(Windows \ → /)实现

### Schema 同步
- [ ] **C5.8** Drizzle schema 与 OpenCode 19 表对齐
- [ ] **C5.9** 迁移文件管理完成
- [ ] **C5.10** schema.gen.ts 首次启动建表实现

### 阶段退出
- [ ] **C5.11** docs/migration/execution-log/phase-5-data.md 存在

---

## 七、Phase 6: 测试与质量

### 测试基础设施
- [ ] **C6.1** bun:test 已安装(若 ADR-028 选)
- [ ] **C6.2** testRender(OpenTUI 渲染测试)创建
- [ ] **C6.3** Mock 设施(createFetch/createEventSource/Effect HttpClient Layer/TestLLMServer/mock.module/setSystemTime/Effect TestClock.layer)创建
- [ ] **C6.4** VCR 对应物(@opencode-ai/http-recorder)配置

### 用例迁移
- [ ] **C6.5** 1749 用例迁移完成
- [ ] **C6.6** VCR cassette 迁移(YAML → JSON)完成

### 性能基准
- [ ] **C6.7** perf/ 目录存在
- [ ] **C6.8** 基准(启动时间、LLM 流式首 token、TUI 渲染帧率、内存占用)建立
- [ ] **C6.9** 与 Python 版本对比完成

### 用户验收
- [ ] **C6.10** 端到端测试场景通过
- [ ] **C6.11** 用户文档验证完成
- [ ] **C6.12** 已知问题清单创建

### 阶段退出
- [ ] **C6.13** 测试覆盖率达标(≥ fail_under)
- [ ] **C6.14** docs/migration/execution-log/phase-6-testing.md 存在

---

## 八、Phase 7: 发布与切换

### 打包
- [ ] **C7.1** Bun compile(standalone 二进制)配置完成
- [ ] **C7.2** Electron 打包完成(若 ADR-026 选 Electron)
- [ ] **C7.3** 跨平台签名完成(macOS notarization、Windows code signing)

### 分发渠道
- [ ] **C7.4** npm 发布配置完成
- [ ] **C7.5** GitHub Releases 配置完成
- [ ] **C7.6** GHCR Docker 配置完成
- [ ] **C7.7** AUR 配置完成(若支持)
- [ ] **C7.8** Homebrew 配置完成(若支持)
- [ ] **C7.9** Nix 配置完成(若支持)

### 文档同步
- [ ] **C7.10** README.md 更新
- [ ] **C7.11** docs/ 迁移至新架构文档
- [ ] **C7.12** 迁移指南创建(给既有 Python 用户)

### Python 弃用
- [ ] **C7.13** legacy/python/ 进入维护模式声明
- [ ] **C7.14** EOL 时间表发布
- [ ] **C7.15** 迁移工具提供

### 阶段退出
- [ ] **C7.16** 发布流水线就位
- [ ] **C7.17** 用户可平滑切换
- [ ] **C7.18** docs/migration/execution-log/phase-7-release.md 存在

---

## 九、Spec 边界遵守

- [ ] **C9.1** 未修改预研 spec(prepare-ts-opentui-migration)的任何产出
- [ ] **C9.2** 未修改迁移计划主文档(除非发现事实错误)
- [ ] **C9.3** 未修改既有 docs/research/
- [ ] **C9.4** 未修改 opencode-temp/repo/
- [ ] **C9.5** 未修改 PRD.md/ARCHITECTURE.md/docs/roadmap.md
- [ ] **C9.6** 未给出 Go/No-Go 建议(用户已决策)
- [ ] **C9.7** 未给出具体工时/人月估算
- [ ] **C9.8** 未研究 Python+TS 双轨长期共存

---

## 十、最终交付物

- [ ] **C10.1** 7 条 ADR 状态为 Accepted
- [ ] **C10.2** Monorepo 骨架完整(13+ 包)
- [ ] **C10.3** 6 核心模块迁移完成
- [ ] **C10.4** 17 扩展模块迁移完成
- [ ] **C10.5** UI 层迁移完成(TUI + Electron)
- [ ] **C10.6** 数据迁移工具完成
- [ ] **C10.7** 测试迁移完成
- [ ] **C10.8** 发布流水线就位
- [ ] **C10.9** Python 版本进入维护模式
- [ ] **C10.10** 8 个执行日志文件存在(phase-0 至 phase-7)
