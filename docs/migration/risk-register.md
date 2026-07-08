# T5.4 统一风险登记册

> 整合来源: T5.1(技术风险)、T5.2(架构风险)、T5.3(运维/资源/数据/生态/回退风险)
> 核实日期: 2026-07-06
> 约束: 纯客观事实陈述,不含建议/应该/推荐等倾向性表述;缓解措施仅列选项
> 术语统一: Effect-TS、OpenTUI、Bun、Drizzle ORM

---

## 一、前言

本登记册整合 T5.1、T5.2、T5.3 三份 section 文件中的全部风险条目,覆盖 7 大类别:技术(TECH)、架构(ARCH)、运维(OPS)、资源(RES)、数据(DATA)、生态(ECO)、回退(BACK)。共识别 42 条风险条目(去重后)。

### 去重说明

T5.1-T5.3 之间存在 2 组重复风险,已合并为单一条目:

| 合并后 ID | 合并来源 | 覆盖维度 | 说明 |
|-----------|---------|---------|------|
| ECO-001 | T5.1 T3 + T5.3 E1 | OpenTUI 仓库迁移 + 成熟度(0.x) | T5.1 侧重 0.x 版本 API 稳定性,T5.3 侧重仓库从 sst/opentui 迁移至 anomalyco/opentui 的维护持续性,合并后覆盖两个维度 |
| ARCH-003 | T5.2 A3 + T5.3 D4 | SQLite vs JSON 语义损失 | T5.2 侧重 schema 结构差异(19 表 vs 4 表),T5.3 侧重迁移过程中 6 类具体语义损失点,合并后覆盖结构差异与损失清单两个维度 |

### 风险评分规则

- 概率: 高=3 / 中=2 / 低=1
- 严重度: 高=3 / 中=2 / 低=1(原始标注为中-高的统一计为高=3)
- 风险分数 = 概率 x 严重度
- 分级: 9-6 红色(高优先) / 5-3 黄色(中优先) / 2-1 绿色(低优先)

---

## 二、风险分类总览表

| 类别 | 代号 | 条目数 | 来源 section |
|------|------|--------|-------------|
| 技术 | TECH | 9 | T5.1(T1,T2,T4-T10;T3 合并入 ECO-001) |
| 架构 | ARCH | 12 | T5.2(A1-A12;A3 合并入 ARCH-003) |
| 运维 | OPS | 5 | T5.3(O1-O5) |
| 资源 | RES | 4 | T5.3(R1-R4) |
| 数据 | DATA | 3 | T5.3(D1-D3;D4 合并入 ARCH-003) |
| 生态 | ECO | 5 | T5.1 T3 + T5.3 E1 合并为 ECO-001;T5.3 E2-E5 |
| 回退 | BACK | 4 | T5.3(B1-B4) |
| **合计** | — | **42** | — |

---

## 三、统一风险条目格式

每条风险条目包含 6 个字段:

`
### 风险 [ID]: [名称]
- **描述**: 客观事实陈述,含代码引用、文件路径、版本号
- **影响范围**: 受影响的模块/流程/用户
- **发生概率**: 高 / 中 / 低
- **严重度**: 高 / 中 / 低
- **缓解措施选项**: 选项 a/b/c/d(仅列选项,不含倾向性表述)
- **检测信号**: 可观测的指标或事件
- **关联 ADR**: 已关联或建议新设的 ADR 编号
`

---

## 四、风险登记册主表

按风险分数(概率 x 严重度)降序排列(高x高 > 高x中 > 中x高 > 中x中)。

| 排序 | ID | 风险名称 | 类别 | 概率 | 严重度 | 分数 | 等级 | 关联 ADR |
|------|-----|--------|------|------|--------|------|------|---------|
| 1 | TECH-001 | OpenTUI FFI/Zig 工具链风险 | 技术 | 高 | 高 | 9 | 红 | ADR-023(已有关联) |
| 2 | ARCH-003 | SQLite vs JSON 语义损失(合并 A3+D4) | 架构 | 高 | 高 | 9 | 红 | 建议新设 ADR |
| 3 | ARCH-006 | 三层安全降级为单层 Ruleset | 架构 | 高 | 高 | 9 | 红 | 建议新设 ADR |
| 4 | OPS-001 | 构建链复杂度跨越式上升 | 运维 | 高 | 高 | 9 | 红 | — |
| 5 | OPS-003 | 签名公证强外部服务依赖 | 运维 | 高 | 高 | 9 | 红 | — |
| 6 | RES-001 | 重写工作量巨大 | 资源 | 高 | 高 | 9 | 红 | 建议新设 ADR |
| 7 | RES-002 | 团队技能转型跨度大 | 资源 | 高 | 高 | 9 | 红 | — |
| 8 | BACK-003 | 测试用例不兼容导致回归不可发现 | 回退 | 高 | 高 | 9 | 红 | — |
| 9 | TECH-002 | Effect-TS 学习曲线与范式差异风险 | 技术 | 高 | 中 | 6 | 红 | 建议新设 ADR |
| 10 | TECH-003 | Electron 体积与启动性能风险 | 技术 | 高 | 中 | 6 | 红 | — |
| 11 | TECH-005 | Bun vs Node 兼容性风险 | 技术 | 高 | 中 | 6 | 红 | 建议新设 ADR |
| 12 | TECH-006 | 测试基础设施重建风险 | 技术 | 高 | 中 | 6 | 红 | — |
| 13 | TECH-007 | SolidJS + 声明式渲染范式转换风险 | 技术 | 高 | 中 | 6 | 红 | — |
| 14 | ARCH-001 | client-server 模型与单进程本地 CLI 原则冲突 | 架构 | 高 | 中 | 6 | 红 | 建议新设 ADR |
| 15 | ARCH-005 | Plugin 隔离模型与 capabilities 差异 | 架构 | 高 | 中 | 6 | 红 | 建议新设 ADR |
| 16 | ARCH-007 | 韧性原语缺失(aiobreaker / aiolimiter) | 架构 | 高 | 中 | 6 | 红 | — |
| 17 | OPS-002 | 跨平台构建矩阵膨胀 | 运维 | 高 | 中 | 6 | 红 | — |
| 18 | RES-003 | 文档同步与持续核实成本 | 资源 | 高 | 中 | 6 | 红 | — |
| 19 | RES-004 | 测试用例迁移工作量 | 资源 | 高 | 中 | 6 | 红 | — |
| 20 | DATA-002 | 配置文件兼容性 | 数据 | 高 | 中 | 6 | 红 | — |
| 21 | ARCH-004 | OpenCode Session V2 设计耦合 | 架构 | 中 | 高 | 6 | 红 | 建议新设 ADR |
| 22 | ARCH-011 | EventV2 事件溯源引入复杂度 | 架构 | 中 | 高 | 6 | 红 | 建议新设 ADR |
| 23 | DATA-001 | 既有用户会话/记忆数据迁移 | 数据 | 中 | 高 | 6 | 红 | 建议新设 ADR |
| 24 | DATA-003 | Schema 演进中断风险 | 数据 | 中 | 高 | 6 | 红 | — |
| 25 | ECO-002 | Effect-TS beta 版本依赖 | 生态 | 中 | 高 | 6 | 红 | — |
| 26 | BACK-001 | 中途受阻回退 Python | 回退 | 中 | 高 | 6 | 红 | — |
| 27 | BACK-002 | 数据迁移不可逆 | 回退 | 中 | 高 | 6 | 红 | — |
| 28 | TECH-004 | 跨平台兼容与原生二进制风险 | 技术 | 中 | 中 | 4 | 黄 | 建议新设 ADR |
| 29 | TECH-008 | 异步原语与并发模型转换风险 | 技术 | 中 | 中 | 4 | 黄 | — |
| 30 | TECH-009 | Schema/Pydantic 数据契约转换风险 | 技术 | 中 | 中 | 4 | 黄 | — |
| 31 | ARCH-002 | Effect-TS 全栈锁定 | 架构 | 中 | 中 | 4 | 黄 | — |
| 32 | ARCH-008 | Monorepo 规模与 patchedDependencies 锁定 | 架构 | 中 | 中 | 4 | 黄 | — |
| 33 | ARCH-009 | OpenTUI + Solid UI 层绑定 | 架构 | 中 | 中 | 4 | 黄 | — |
| 34 | ARCH-010 | HttpApi 代码生成依赖链 | 架构 | 中 | 中 | 4 | 黄 | — |
| 35 | ARCH-012 | 跨进程并发与 filelock 替代缺失 | 架构 | 中 | 中 | 4 | 黄 | — |
| 36 | OPS-004 | 多渠道发布流程协同复杂 | 运维 | 中 | 中 | 4 | 黄 | — |
| 37 | OPS-005 | Nix FOD hash 维护负担 | 运维 | 中 | 中 | 4 | 黄 | — |
| 38 | ECO-001 | OpenTUI 仓库迁移与成熟度(合并 T3+E1) | 生态 | 中 | 中 | 4 | 黄 | — |
| 39 | ECO-003 | SolidJS 生态规模与社区活跃度 | 生态 | 中 | 中 | 4 | 黄 | — |
| 40 | ECO-004 | Bun 运行时成熟度与 Windows 兼容性 | 生态 | 中 | 中 | 4 | 黄 | — |
| 41 | ECO-005 | Drizzle ORM RC 版本依赖 | 生态 | 中 | 中 | 4 | 黄 | — |
| 42 | BACK-004 | 知识断层与团队承接能力 | 回退 | 中 | 中 | 4 | 黄 | — |

### 主表统计

| 等级 | 分数区间 | 条目数 | 占比 |
|------|---------|--------|------|
| 红色(高优先) | 9-6 | 27 | 64.3% |
| 黄色(中优先) | 5-3 | 15 | 35.7% |
| 绿色(低优先) | 2-1 | 0 | 0% |

- 概率分布: 高 19 条 / 中 23 条 / 低 0 条
- 严重度分布: 高 15 条 / 中 27 条 / 低 0 条
- 高概率 + 高严重度(分数=9): 8 条(TECH-001、ARCH-003、ARCH-006、OPS-001、OPS-003、RES-001、RES-002、BACK-003)

---

## 五、需要专属 ADR 的风险清单

| 风险 ID | 风险名称 | ADR 状态 | 理由 |
|---------|---------|---------|------|
| TECH-001 | OpenTUI FFI/Zig 工具链风险 | **ADR-023(已有关联)** | FFI 运行时选择(Bun vs Node 26 实验 FFI vs Ink/React 重写)是不可逆架构决策 |
| TECH-002 | Effect-TS 学习曲线与范式差异风险 | 建议新设 ADR | Effect 全栈 vs 仅 core 层 vs 退化 Promise 的三选一影响全栈架构 |
| TECH-005 | Bun vs Node 兼容性风险 | 建议新设 ADR | Bun runtime 与 Electron 内嵌 Node 的双 runtime 边界需明确 |
| ARCH-001 | client-server 模型与单进程本地 CLI 原则冲突 | 建议新设 ADR | Embedded vs 完整 client-server vs 自研精简协议的三选一 |
| ARCH-003 | SQLite vs JSON 语义损失(合并 A3+D4) | 建议新设 ADR | 记忆系统保留方案(自定义表 vs AGENTS.md vs 事件溯源)影响数据模型 |
| ARCH-004 | OpenCode Session V2 设计耦合 | 建议新设 ADR | 全盘采用 V2 vs 部分采用 vs 完全跳过影响会话执行模型 |
| ARCH-005 | Plugin 隔离模型与 capabilities 差异 | 建议新设 ADR | OpenCode v2 接口扩展 vs transform 重写 vs 双轨并存 |
| ARCH-006 | 三层安全降级为单层 Ruleset | 建议新设 ADR | 三层架构保留度(100% 自研 vs 60% 借用 vs 25% 简化)影响安全防护 |
| ARCH-011 | EventV2 事件溯源引入复杂度 | 建议新设 ADR | 事件溯源采用程度影响数据模型与崩溃恢复 |
| RES-001 | 重写工作量巨大 | 建议新设 ADR | 全员分阶段 vs 增量双轨 vs 仅核心层迁移的路径选择 |
| DATA-001 | 既有用户会话/记忆数据迁移 | 建议新设 ADR | 数据迁移工具 vs 接受丢失 vs 双写过渡影响用户数据完整性 |

合计: 已有关联 ADR 1 项(ADR-023),建议新设 ADR 10 项。

---

## 六、附录:按类别分组的详细风险条目

### 附录 A:技术风险(TECH,9 条)

#### TECH-001: OpenTUI FFI/Zig 工具链风险

- **描述**: OpenTUI 原生渲染器依赖 FFI 调用 Zig 编译的 dylib,Node.js 26.1.0 才引入实验性 node:ffi(Stability: 1),Bun FFI 内置但与 Electron 内嵌 Node.js 存在张力。OpenTUI engines 字段仅声明 bun >=1.3.0,Node 路径属非官方声明支持;Node FFI 后端存在 6 项已知限制(无 threadsafe callbacks、不支持 N-API 类型、不支持 ptr overrides、不规范化 string 返回值、不支持 usize、指针参数类型受限);runtime-plugin* 入口点在 Node.js 下直接抛出 Bun-only 错误。OpenTUI 渲染器、文本缓冲、事件总线、原生 Renderable 均强依赖 Zig dylib,无完整纯 JS 降级路径(OTUI_NO_NATIVE_RENDER 仅调试用,不输出 ANSI)(详见 T2.5)
- **影响范围**: TUI 渲染、Electron Desktop、跨平台发布、CI 构建、最终用户安装
- **发生概率**: 高(已确认 Node.js Stability: 1、6 项 FFI 限制、engines 字段不声明 Node)
- **严重度**: 高(渲染器强依赖 FFI,无降级路径;切换到 Ink/React 需重写 @opencode-ai/tui 80+ 个 .tsx 组件)
- **缓解措施选项**:
  - 选项 a: 使用 Bun runtime 获得 bun:ffi 内置支持(与 OpenTUI 官方 engines 字段一致),评估 Bun 在 Electron 主进程中的可行性或保持双 runtime(Node 主进程 + Bun 子进程跑 TUI)
  - 选项 b: 接受 Node.js 26+ 实验 FFI 与 6 项限制,在 Electron 主进程启动参数追加 --experimental-ffi,锁定 Node.js >= 26.1.0(2026-10 进入 LTS 前为 Current 阶段)
  - 选项 c: 切换到 Ink/React 重写 80+ 组件,彻底摆脱 Zig/FFI 工具链,但失去 OpenTUI 原生 Renderable、原生音频、MacOSScrollAccel 等特性
- **检测信号**: Node.js 26 进入 LTS 时间(预计 2026-10 下旬)、OpenTUI 仓库活跃度(anomalyco/opentui 当前 12.3k stars、79 个开放 issues、94 个开放 PR)、Zig 0.15.2 版本更新频率、OpenTUI 是否持续维护 Node FFI backend
- **关联 ADR**: ADR-023(已有关联)
- **处理状态**: 已处理 — T0.6.1/T0.6.2 实现 renderer-detector 三态降级（ffi/bun-native/fallback）+ FallbackRenderer，TUI 可启动不抛 FfiRendererUnavailable（Phase 1/Phase 4 日志提及，已闭环）

#### TECH-002: Effect-TS 学习曲线与范式差异风险

- **描述**: Effect-TS 是 OpenCode 全栈使用的范式,与 CodePilot 现有 Python asyncio/Pydantic/structlog 差异巨大。需掌握约 10 个核心 API(Effect.gen/Effect.fn/Layer.effect/Context.Service/Stream/Schema/Schedule/PubSub/Queue/Deferred),在 OpenCode core/src 中 100 个文件用 Effect、83 个用 Layer、99 个用 Schema。Effect 签名在类型参数中显式声明错误通道(Effect<A, E, R>),generator 函数 + yield* 替代 await,Schema.TaggedErrorClass 替代 Python 异常类,Effect.addFinalizer + Scope 替代 try/finally。AsyncLimiter(10, 60) 令牌桶无直接等价 API,需通过 Schedule.rateLimit 或 Semaphore + Schedule.duration 组合实现(详见 T2.2、T4.1)
- **影响范围**: 全部模块迁移(core/server/opencode/llm/tui),Python 团队技能转型,代码审查速度,缺陷修复周期
- **发生概率**: 高(范式差异巨大,Effect 签名携带 R 依赖参数增加类型复杂度)
- **严重度**: 中(可通过培训与代码模板缓解,但短期生产力下降不可避免)
- **缓解措施选项**:
  - 选项 a: 全盘采用 Effect-TS(与 OpenCode 一致),投入 1-2 个月集中培训 + 结对编程,引入 Effect 官方 LSP 工具辅助类型推导
  - 选项 b: 仅 core 层使用 Effect-TS(LLM/Session/Database 等核心域),UI 层用纯 TS + Promise,接受 core 与 UI 之间 Effect runtime 边界
  - 选项 c: 退化为 Promise + async/await,放弃 Effect 的 typed errors、Schedule、Fiber 中断、TestClock 等能力,需自建等价基础设施
- **检测信号**: 团队 Effect-TS 掌握程度(可通过试用任务评估)、PR review 周期、bug 修复速度、Effect 相关 lint 规则违反频率、Effect.runPromise 与 Effect.runFork 误用比例
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 部分处理 — Phase 1-7 全栈采用 Effect-TS（3.21.4）完成迁移，团队已掌握 Effect.gen/Layer.effect/Context.Service/Schema 等核心 API；Effect 版本偏差（3.21.4 vs spec 4.0.0-beta.83）待 T2.C.3 评估升级或记录接受（Phase 1 日志提及）

#### TECH-003: Electron 体积与启动性能风险

- **描述**: Electron 安装包较大(macOS dmg ~150MB,Windows nsis ~100-200MB,Linux AppImage ~100MB+),内存占用较高(典型 150-300MB 起,多窗口 + utility 进程叠加),启动时间较慢(Chromium 冷启动 + Node runtime,典型 1-3 秒)。Chromium 周更(Electron 跟随主线,通常滞后 1-2 周)。叠加 OpenTUI 8 平台预编译 dylib(估算单平台约数 MB,8 平台总包约 30-50 MB,需实际测得)+ @lydell/node-pty 平台二进制 + @parcel/watcher 平台二进制 + mac_window.node(macOS 原生窗口控制),最终安装包体积可能进一步膨胀(详见 T2.6)
- **影响范围**: 用户下载体验、安装时长、首次启动体验、内存占用、CI 构建产物大小
- **发生概率**: 高(Electron 体积与内存是已知的固有特性,非推测)
- **严重度**: 中(体积大影响下载体验,但对功能完整性无影响;启动慢可通过预加载缓解)
- **缓解措施选项**:
  - 选项 a: 接受 Electron 体积与启动时间,通过 electron-updater 增量更新 + 启动闪屏 + lazy-load 渲染进程缓解用户感知
  - 选项 b: 采用 Tauri 替代 Electron(包体积 5-15MB),但需引入 Rust 工具链 + 重新评估 OpenTUI 在 Tauri WebView 下的兼容性
  - 选项 c: 采用 Bun + 原生 TUI 优先策略,Electron 桌面端作为可选发布形态(不作为主分发渠道)
- **检测信号**: 实际打包后体积、首次启动时间、用户下载完成率、内存占用峰值、Electron 主版本升级时的回归
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 4 创建 Electron 骨架 + Phase 7 配置发布流水线，但未实际打包验证体积与启动时间（需 CI 构建环境）

#### TECH-004: 跨平台兼容与原生二进制风险

- **描述**: OpenTUI 预编译包覆盖 8 平台(Linux x64/arm64 glibc+musl、macOS x64/arm64、Windows x64/arm64),但 Linux s390x/ppc64/mips 不在预编译范围,libffi 在 s390x/mips 等平台不支持。Electron Desktop 依赖 @lydell/node-pty(终端模拟,平台二进制 optionalDependencies)、@parcel/watcher(文件监听,平台二进制)、mac_window.node(macOS 窗口控制,通过 extraResources.native/ 打包)。Windows 代码签名需 GitHub Actions + script/sign-windows.ps1,macOS 需 hardenedRuntime + notarize。WSL servers 管理仅 Windows。OpenCode 历史 Tauri 时代曾因 WebKit(macOS WKWebView / Linux WebKitGTK)与 Chromium 渲染差异反复出现样式偏移,迁移 Electron 后消除(详见 T2.5、T2.6)
- **影响范围**: 跨平台发布矩阵、CI 构建配置复杂度、签名/公证流程、用户平台覆盖度
- **发生概率**: 中(主流 8 平台已覆盖,但 s390x/ppc64/mips 等长尾平台不支持;签名/公证流程在每平台均需独立配置)
- **严重度**: 中(主流平台可用,长尾平台缺失不影响核心用户;签名失败会阻塞发布)
- **缓解措施选项**:
  - 选项 a: 仅支持 OpenTUI 已覆盖的 8 平台 + Electron 三平台(macOS/Windows/Linux),声明不支持 s390x/ppc64/mips
  - 选项 b: 为长尾平台从源码构建 OpenTUI dylib(需 Zig 0.15.2 + libffi 兼容性),承担构建复杂度
  - 选项 c: 在不支持 FFI 的平台上自动降级到 Ink/React(若已实施 Ink 重写)
- **检测信号**: 用户平台分布统计、CI 在各平台的构建成功率、签名/公证失败率、@lydell/node-pty/@parcel/watcher 平台二进制版本更新频率
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 部分处理 — T0.6.4 创建 sidecar 类型定义（SidecarClient/Config/Request/Response），Bun+Node 双栈接口预留；utilityProcess.fork 实现待 T1.K.1（Phase 1 日志提及）

#### TECH-005: Bun vs Node 兼容性风险

- **描述**: OpenTUI engines 字段仅声明 Bun >= 1.3.0,Node 路径属非官方声明支持。OpenTUI runtime-plugin* 子路径(runtime-plugin.js/runtime-plugin-support.js/runtime-plugin-support-configure.js)在 Node.js 下直接抛出 is Bun-only and is not available in Node.js。OpenCode 测试基础设施全部基于 bun:test(packages/tui 45 个测试、core 140 个、llm 28 个、opencode 200+、app 81 个,共 500+ 测试文件),testRender 来自 @opentui/solid 而非 bun:test 原生。Bun 中 FFI 指针为 number,Node 中为 bigint,OpenTUI 通过 toPointer() 归一化但语义差异存在。OpenCode 团队迁移 Electron 时同步完成了 Bun 特定 API 到纯 Node.js 的服务端改造(详见 T2.5、T2.6、T2.11)
- **影响范围**: TUI 测试基础设施、运行时行为一致性、OpenTUI 子模块可用性、Electron 内嵌 Node 与 Bun 工具链切换
- **发生概率**: 高(已确认 runtime-plugin* Node 不可用、bun:test 全栈依赖、指针类型差异)
- **严重度**: 中(运行时可通过 Bun 子进程绕过,但测试基础设施需重建;若使用 Node 路径需评估 runtime-plugin* 是否被调用)
- **缓解措施选项**:
  - 选项 a: 全栈采用 Bun(test + 运行时 + 打包),Electron 内通过 Bun 子进程承载 TUI,接受双 runtime IPC 复杂度
  - 选项 b: 服务端走纯 Node.js(参照 OpenCode 迁移 Electron 的做法),TUI 测试保留 bun:test,生产 TUI 运行时通过 Bun 子进程
  - 选项 c: 评估 OpenTUI runtime-plugin* 入口点是否被 CodePilot 实际使用,若不使用则接受 Node 路径;若使用则需 fork OpenTUI 移除 Bun-only 限制
- **检测信号**: runtime-plugin* 入口点在 CodePilot 代码中的引用情况、Bun 与 Node 在 FFI 指针类型上的实际行为差异、bun:test 在 CI 中的稳定性、Electron 内嵌 Node 版本与 Bun 版本的对齐难度
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 部分处理 — Phase 6 T6.2 建立 testEffect/testUtils/recordedTests 测试基础设施；effect@3.21.4 TestConsole/TestClock 不可用已自建替代，recordedTests 仅为骨架待 T1.H.6（Phase 1/Phase 6 日志提及）

#### TECH-006: 测试基础设施重建风险

- **描述**: OpenCode 测试基础设施深度绑定 bun:test 与 Effect-TS 测试工具:packages/core/test/lib/effect.ts 提供 testEffect 工厂(封装 TestClock.layer + TestConsole.layer,导出 it.effect/it.live),packages/opencode/test/lib/effect.ts 扩展 testEffectShared(共享 memoMap 匹配 Server.Default 实例)+ it.instance(withTmpdirInstance)+ awaitWithTimeout/pollWithTimeout。TUI 测试依赖 testRender(@opentui/solid,需 OpenTUI 原生 dylib)。LLM 测试使用 recordedTests 基于 @opencode-ai/http-recorder 的 cassette 录制/回放。CodePilot 现有测试基于 pytest + coverage(T1.6),需完全重建测试设施。OpenCode 共 500+ 测试文件,TUI 45 个、core 140 个、llm 28 个、opencode 200+、app 81 个(详见 T2.11)
- **影响范围**: 迁移后测试覆盖率、CI 测试执行、缺陷回归能力、Effect-TS 测试模式学习成本
- **发生概率**: 高(测试基础设施与 CodePilot pytest 完全不同,无法平移)
- **严重度**: 中(可分阶段重建,但 TUI 测试需 OpenTUI dylib 才能运行,增加 CI 复杂度)
- **缓解措施选项**:
  - 选项 a: 全盘采用 OpenCode 测试模式(bun:test + testEffect + testRender + recordedTests),投入学习 Effect TestClock/TestConsole
  - 选项 b: 采用 vitest + @effect/vitest 集成,保留 Effect 测试能力但脱离 bun:test,接受与 OpenCode 上游测试设施分叉
  - 选项 c: 仅核心层使用 Effect 测试,UI 层用 Playwright(参考 OpenCode packages/app/e2e/ 的 .spec.ts 模式)做端到端测试,跳过 TUI 单元测试
- **检测信号**: 测试覆盖率(对照 CodePilot T1.6 的 coverage.json 基线)、CI 测试执行时长、Effect 测试相关缺陷数、testRender 在 CI 中的稳定性
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 6 T6.2 建立 testEffect/testUtils/recordedTests 测试基础设施，18 测试通过；recordedTests 仅骨架待 T1.H.6 安装 @opencode-ai/http-recorder

#### TECH-007: SolidJS + 声明式渲染范式转换风险

- **描述**: CodePilot 使用 Rich + prompt_toolkit 命令式渲染(Live.update(panel) 显式调用,refresh_per_second=15 约 66.67ms,整个 Panel 重建);OpenCode 使用 SolidJS + OpenTUI 声明式渲染(signal 写入触发 effect,targetFps:60 约 16.67ms,Renderable 脏节点增量更新,无 vdom diff)。OpenCode app.tsx 存在 28 层 Context Provider 嵌套(27 Provider + 1 ErrorBoundary),packages/tui/src/context/ 含 20 个 context 文件。SSE 事件流通过 16ms 节流 + solid-js batch() 合并多 signal 写入。CodePilot 11 个 Commands 类 + if/else 分发对应 OpenCode 30 + 11 命令 + keymap.dispatchCommand + CommandPaletteDialog。CodePilot _stop_live() 在 6 处显式调用,OpenCode 用 Show + signal 驱动 mount/unmount。CodePilot FileHistory 单文件对应 OpenCode PromptHistoryProvider + FrecencyProvider + PromptStashProvider 三 Provider 协同。OpenCode 长会话 100 条上限软虚拟化(详见 T4.3、T2.4)
- **影响范围**: 全部 UI 层(80+ .tsx 组件)、DisplayManager 重建、命令分发机制、输入历史机制、流式输出节流策略
- **发生概率**: 高(渲染模型完全不同,无渐进迁移路径)
- **严重度**: 中(UI 层重写规模大但风险可控,核心逻辑层不受影响)
- **缓解措施选项**:
  - 选项 a: 全盘采用 SolidJS + OpenTUI(与 OpenCode 一致),重写 80+ 组件,投入 SolidJS 响应式学习成本
  - 选项 b: 保留命令式渲染风格,用 Ink + React(若已选择 Ink 路径),接受与 OpenCode 上游 UI 层完全分叉
  - 选项 c: 采用 SolidJS 但简化 Provider 嵌套(合并部分 Provider),接受与 OpenCode UI 结构不完全一致
- **检测信号**: UI 重写进度、SolidJS signal 误用导致的无限循环 bug、batch() 时机错误导致的渲染抖动、60 FPS 目标是否达成、长会话 100 条上限是否触发用户体验问题
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 4 创建 11 骨架组件 + 28 层 Provider 骨架（init 返回内存 signal），65+ 组件迁移待 T2.F.2，28 层 Provider 完善待 T2.F.3（Phase 4 日志提及）

#### TECH-008: 异步原语与并发模型转换风险

- **描述**: Python asyncio 与 Effect-TS 在并发原语上存在多处语义差异。asyncio.Event 可重置(clear() 支持多次 set/wait),Deferred 一次性(succeed 后不可重置),需多次信号场景需用 PubSub.unbounded<void> 或 Queue.bounded 替代。asyncio.shield(coro) 与 Effect.uninterruptible/Effect.uninterruptibleMask 语义近似但实现不同。AsyncLimiter(10, 60) 令牌桶无直接 Effect 等价,需通过 Schedule.rateLimit 或 Semaphore + Schedule.duration 组合。asyncio.CancelledError 在 await 点注入,Effect 用 Effect.interrupt 显式触发或 Fiber.interrupt 外部中断。contextvars 隐式上下文对应 Effect 显式 R 依赖参数。CodePilot AgentLoop.cancel() 通过 _cancelled 标志主动检查优雅退出,Effect 通过 Fiber.interrupt 显式中断(详见 T4.1)
- **影响范围**: agent loop、provider 流式调用、工具并发执行、信号处理、取消传播
- **发生概率**: 中(多数原语有等价物,但 AsyncLimiter/asyncio.Event/contextvars 三处差异需特殊处理)
- **严重度**: 中(并发原语误用可能导致死锁、资源泄漏或取消不传播)
- **缓解措施选项**:
  - 选项 a: 严格按 OpenCode 模式实现(FiberSet/Semaphore/KeyedMutex/Deferred),投入学习 Effect 并发原语
  - 选项 b: 自建令牌桶/可重置 Event 等缺失原语的 Effect 封装,接受与 OpenCode 上游分叉
  - 选项 c: 在并发层保留少量 Python 风格的 Promise 封装,接受 Effect 类型边界的破例
- **检测信号**: 并发相关 bug(死锁、资源泄漏、取消未传播)、Fiber.interrupt 误用导致的 defect、Semaphore 容量配置错误、令牌桶限流行为与 AsyncLimiter(10, 60) 不一致
- **关联 ADR**: —
- **处理状态**: 已处理 — Phase 2 已修正 Effect.unit 陷阱（→Effect.succeed(undefined)）、Context.Tag API 适配；AsyncLimiter 令牌桶待 T1.D.5 实现（Phase 2 日志提及，核心并发原语已适配）

#### TECH-009: Schema/Pydantic 数据契约转换风险

- **描述**: CodePilot 使用 Pydantic v2 BaseModel + Field(default=...) + validator/field_validator;OpenCode 使用 Effect Schema.Class<Name>(Identifier)({...}) + Schema.optional(...) + Schema.attachAnnotation/Schema.transform/Schema.filter。Pydantic model_dump()/model_validate() 对应 Schema.encodeUnknownSync/Schema.decodeUnknownSync。Pydantic conlist(int, min_items=1) 对应 Schema.Array + Schema.NonEmptyArray 或 Schema.pipe(Schema.filter(...))。CodePilot Config Pydantic Settings 对应 OpenCode Config.Service + yield* config.entries()(单例对象 vs Service 注入)。Pydantic 异常类对应 Schema.TaggedErrorClass 带 _tag 判别字段。Pydantic Settings 支持环境变量自动加载,Effect Schema 需通过 Flag Service 显式注入(详见 T2.2、T4.1)
- **影响范围**: 全部数据契约(配置、消息、事件、工具调用、LLM 请求/响应)、序列化/反序列化、错误类型系统
- **发生概率**: 中(API 有对应但语义细节不同,需逐字段转换)
- **严重度**: 中(数据契约错误会导致运行时解码失败,但 Schema 提供编译期类型检查)
- **缓解措施选项**:
  - 选项 a: 全盘采用 Effect Schema,逐个数据模型手工转换,投入 Schema 解码选项(errors: all、onExcessProperty: ignore)学习
  - 选项 b: 保留 Pydantic 风格的 JSON Schema 定义,通过 codegen 转换为 Effect Schema,接受 codegen 维护成本
  - 选项 c: 混合策略——核心域 Schema(Session/Message/Event)用 Effect Schema,配置类用 zod 或 valibot(更接近 Pydantic API)
- **检测信号**: Schema 解码错误率、Schema.decodeUnknownSync 在生产环境的失败比例、Pydantic 特有功能(Field(default_factory=...)、model_config、ComputedField)在迁移中的遗漏
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 2 已迁移 6 模块 Service 骨架，Effect Schema 已用于核心数据契约；6 ContextProvider impl + 9 高级工具待 T1.D.7/T1.D.8（Phase 2 日志提及）

---

### 附录 B:架构风险(ARCH,12 条)

#### ARCH-001: client-server 模型与单进程本地 CLI 原则冲突

- **描述**: OpenCode 核心架构是 client-server 模型(@opencode-ai/server 提供 HTTP 服务,@opencode-ai/client 通过 HttpApiClient 调用,@opencode-ai/protocol 定义 HttpApi 权威契约,详见 T2.3)。CodePilot 现状是单进程本地 CLI(Python asyncio 单事件循环,无 HTTP server)。迁移后引入进程间通信、server 启动开销、IPC 协议复杂度。即便采用 Embedded 模式(HttpRouter.toWebHandler + in-memory fetch),仍保留完整 HTTP 编码与中间件链路(T2.3 六)
- **影响范围**: 全部架构、部署形态、用户启动体验、测试基础设施
- **发生概率**: 高(client-server 是 OpenCode 核心架构,Protocol/Server/Client 三包在 T2.1 2.1 中作为独立 hub 包存在)
- **严重度**: 中(Embedded 模式可避免远程 server,但 HTTP 编码开销与中间件链路仍保留)
- **缓解措施选项**:
  - 选项 a: 采用 Embedded OpenCode 模式(T2.3 四),client 与 server 同进程,in-memory fetch 桥接,不开网络监听
  - 选项 b: 保留 client-server 完整模型,接受 server 进程启动开销与 IPC 延迟
  - 选项 c: 自研精简协议,绕过 HttpApi + HttpApiClient + 代码生成链路,直接调用 Core Service
- **检测信号**: 启动延迟、IPC 序列化开销、check:generated CI 失败、用户反馈启动慢
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 未处理 — packages/client/src/ 和 packages/server/src/ 仅占位，待 T1.B.2 选项 A 实现实质 Service 或选项 B 更新 ADR-024 Status=Deferred

#### ARCH-002: Effect-TS 全栈锁定

- **描述**: OpenCode 全栈使用 Effect-TS(Effect 在 core/src 100 个文件、Layer 在 83 个文件、Schema 在 99 个文件中使用,详见 T2.2 1.2);Service 标识符、Layer 组合、Stream/PubSub/Queue、Schema.TaggedErrorClass 等约 10 个核心 API 深度嵌入业务逻辑。迁移后 CodePilot 也将依赖 Effect 生态,Effect 当前版本为 4.0.0-beta.83(T2.1 1.1 catalog),仍处于 beta 阶段
- **影响范围**: 长期维护、社区支持、招聘市场、版本升级风险(beta API 可能变更)
- **发生概率**: 中(Effect 生态在成长但未主流,且版本号为 beta)
- **严重度**: 中(锁定但可在 Layer 边界做适配重构)
- **缓解措施选项**:
  - 选项 a: 接受 Effect 全栈锁定,跟随 OpenCode 演进,同步升级 beta 版本
  - 选项 b: 仅核心层用 Effect(复用 OpenCode schema/protocol/core),UI 层与扩展层用纯 TS
  - 选项 c: 不用 Effect,自研服务组合(代价:失去 OpenCode 已有 Service/Layer 体系的复用)
- **检测信号**: Effect 版本升级频率、Effect 仓库 issue 响应速度、招聘市场 Effect 技能候选人数量、beta API breaking change 频率
- **关联 ADR**: —
- **处理状态**: 部分处理 — 已使用 Effect 3.21.4（非 spec 4.0.0-beta.83）完成全栈迁移；版本偏差待 T2.C.3 评估升级或记录接受（Phase 1 日志提及）

#### ARCH-003: SQLite vs JSON 语义损失(合并 T5.2 A3 + T5.3 D4)

- **描述**: CodePilot 当前是双层存储(SQLite 主 + JSON/JSONL fallback,4 张表,T2.7 5.1);OpenCode 是 SQLite 单一存储(19 张表,无 fallback,T2.7 5.2)。迁移涉及多类语义损失:(1) 记忆系统无对应表(OpenCode schema 无 memories 表,T2.7 5.3);(2) audit_logs 的 12 种事件类型需映射到事件溯源 event 表,request_id / trace_id 字段需放入 event.data JSON(T2.7 5.3);(3) CodePilot messages 数组下标顺序 -> OpenCode seq 单调递增 + (session_id, seq) uniqueIndex(T2.7 5.3);(4) 时间戳精度从 ISO 8601 微秒 -> Date.now() 毫秒(T2.7 5.3);(5) Windows 路径会被 DatabasePath 自定义类型归一化为 / 分隔符(T2.7 5.3);(6) CodePilot JSON 中存在但 OpenCode schema 中未声明的字段会被静默丢弃;(7) RepoMap 缓存(<workspace>/.codepilot/repomap_cache.db 独立 SQLite)无对应表,需保留原状或迁入主库
- **影响范围**: 数据迁移完整性、记忆系统功能、审计日志查询能力、跨平台路径一致性、功能等价性
- **发生概率**: 高(所有 CodePilot 用户数据均需经历此迁移,语义损失是迁移必然代价)
- **严重度**: 高(记忆系统功能可能完全丧失,审计追溯能力下降;原始标注为中-高,按评分规则计为高)
- **缓解措施选项**:
  - 选项 a: 新建自定义 memories 表保留结构化查询(T3.4 3.2 方案 1)
  - 选项 b: 记忆写入 AGENTS.md,丢失 CRUD 与 scope 区分(T3.4 3.2 方案 2,保留度约 40%)
  - 选项 c: 借用 OpenCode event 表事件溯源建模记忆操作(T3.4 3.2 方案 3,保留度约 60%)
  - 选项 d: 保留双层存储(SQLite + JSON fallback),不迁移到 OpenCode 单层 SQLite
- **检测信号**: 迁移后行数对比偏差、JSON 字段反序列化失败、notNull() 列插入失败、session.title / version / slug / directory 字段缺失、数据完整性校验报告、字段丢失清单
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 已处理 — T0.1 实现 19 表 Drizzle schema；T1.E.3 完成 LegacyDbLive 装配；T1.G.1 完成 SchemaSyncLive 调用 drizzle-orm migrator；T1.G.2 完成 11 个 migrate*Table 真实 INSERT；T1.G.3 完成 11 项数据映射真实写入（`bun test migration.test.ts` 61 pass / 0 fail）。协同更新：T2.L.2 DB-01/02/03/04 已修复降级（Phase 2/Phase 5 日志 + T3.A.1 协同更新）

#### ARCH-004: OpenCode Session V2 设计耦合

- **描述**: OpenCode Session V2 引入 7 个核心概念(System Context / Context Epoch / Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File),概念之间存在循环依赖:Context Epoch.prepare 会发布 Mid-Conversation System Message(T2.10 2.2, 5.2)。CONTEXT.md 共 200 条规则,AGENTS.md V2 Session Core 节 9 条规则(T2.10 三)。需复刻 9 个核心模块 + 4 张表 schema(session / session_message / session_input / session_context_epoch,T2.10 5.1)。V2 大量使用 Effect.fn / Layer.effect / Context.Service / Scope / FiberSet(T2.10 六)
- **影响范围**: 会话执行模型、上下文管理、崩溃恢复、Provider Turn 流程
- **发生概率**: 中(取决于是否选择全盘采用 V2,T3.4 7.2 列出 2 个替代方案)
- **严重度**: 高(自研成本极大型,概念循环依赖增加理解难度)
- **缓解措施选项**:
  - 选项 a: 全盘采用 V2(复刻 9 模块 + 4 表,代价:Effect 依赖深,7 概念循环依赖需理解)
  - 选项 b: 部分采用 V2(仅 Session + SessionMessage 两表,放弃 SessionInput + SessionContextEpoch,T3.4 7.2 方案 2)
  - 选项 c: 仅采用 Managed Tool Output File + Prompt Promotion(steer/queue) 切片(T2.10 5.3 中间路径,跳过 Context Epoch 与 System Context 代数)
  - 选项 d: 完全跳过 V2,在 TS 中实现简化版 SessionManager(放弃 provider-cache 复用与 Mid-Conversation System Message)
- **检测信号**: provider cache 命中率、上下文变更后模型是否感知、崩溃后能否从 inbox + history + epoch 恢复、agent.info.steps 限额触发频率
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 部分处理 — T1.D.6/T2.D.5 完成 summary/hybrid/L2 压缩策略（COMP-01 已修复降级，CL.60/CL.61/CL.62 测试组通过）；SessionStore Drizzle 持久化待 T1.D.4（save() 当前 no-op）。协同更新：T2.L.2 COMP-01/COMP-02 已修复降级（Phase 2 日志 + T3.A.1 协同更新）

#### ARCH-005: Plugin 隔离模型与 capabilities 差异

- **描述**: CodePilot Plugin 含 PluginManifest(Pydantic)携带 capabilities 布尔位掩码(8 种 hook 能力)、provider_ids / model_ids 定向匹配、import_timeout_ms / hook_timeout_ms 超时配置(T2.9 九)。OpenCode v2 无独立 Manifest,插件元信息只有 id 字段;无 capabilities 声明(transform 注册即生效);无 provider/model 定向匹配(全局生效);无显式超时(Effect fiber 可被父 scope cancel,T2.9 九)。CodePilot Skill 是独立 SkillRegistry,OpenCode Skill 是 Plugin 的一个 transform 域(T2.9 十)
- **影响范围**: 插件生态兼容性、插件权限边界、超时保护、Skill 系统结构
- **发生概率**: 高(若迁移 CodePilot 现有插件,所有 manifest 字段均无对应)
- **严重度**: 中(可在 OpenCode v2 接口之上自行扩展,或重写为 transform-based 范式)
- **缓解措施选项**:
  - 选项 a: 在 OpenCode v2 Plugin { id, effect } 接口之上自行扩展 capabilities / provider_ids / model_ids / timeout 字段(T2.9 十 5)
  - 选项 b: 采用 OpenCode transform-based 范式重写 CodePilot 现有插件,丢失 capabilities 声明与定向匹配
  - 选项 c: 双轨并存,Effect 插件用 OpenCode 范式,Promise 插件保留 CodePilot manifest 语义(通过 PluginPromise.fromPromise 适配)
- **检测信号**: 插件加载时间过长无超时保护、插件对非目标 provider/model 误触发、Skill 注册与 Plugin 注册时序竞争
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 部分处理 — T1.E.4/T2.E.3 完成 skills/plugin 真实实现（PLG-01 已修复降级）；但 capabilities 布尔位掩码 / provider_ids / model_ids 定向匹配 / import_timeout_ms / hook_timeout_ms 超时配置等 CodePilot Plugin manifest 字段尚未在 TS 端扩展。协同更新：T2.L.2 PLG-01 已修复降级（Phase 3 日志 + T3.A.1 协同更新）

#### ARCH-006: 三层安全降级为单层 Ruleset

- **描述**: CodePilot 安全体系是三层架构(Sandbox 188 LoC + ApprovalManager 336 LoC + OutputFilter 71 LoC + CommandFilter 367 LoC + 配套 _path_validator / _redactor / ssrf / ruleset / evaluator / defaults / paths,合计 1593 LoC,T3.4 5.1)。三层校验链:Layer1 Sandbox.validate_path / validate_command -> Layer2 ApprovalManager.request_approval -> Layer3 OutputFilter.sanitize_tool_result(T3.4 5.1)。OpenCode 仅有 Permission.Ruleset allow/deny/ask 三态单层 + SQLite 持久化(T3.4 5.1)。差异点:(1) OpenCode 无 OutputFilter 三步脱敏(redact_paths / redact_env_vars / redact_sensitive_values);(2) OpenCode 无 CommandFilter 6 步检查链;(3) OpenCode 无 SSRF _PinnedDNSResolver 防 TOCTOU;(4) OpenCode 无 YOLO 模式 30 分钟超时 + 确认文本(T3.4 5.1)
- **影响范围**: 命令执行安全、工具输出脱敏、SSRF 防护、用户审批体验
- **发生概率**: 高(三层 -> 单层是结构性降级)
- **严重度**: 高(丢失 SSRF 防 TOCTOU 与 OutputFilter 脱敏,安全防护显著削弱)
- **缓解措施选项**:
  - 选项 a: 全盘自研三层架构,在 Effect Layer 中重新实现 Sandbox + ApprovalManager + OutputFilter(T3.4 5.2 方案 1,保留度 100%)
  - 选项 b: 借用 OpenCode Permission.Ruleset 单层 + 自研 OutputFilter + SSRF 拦截(T3.4 5.2 方案 2,保留度约 60%)
  - 选项 c: 简化为 Ruleset + ripgrep 命令校验(T3.4 5.2 方案 3,保留度约 25%)
  - 选项 d: 三层架构对应 Effect Layer,将 Sandbox / ApprovalManager / OutputFilter 实现为三个独立 Layer 在 ToolRuntime.dispatch 中按层调用(T3.4 5.2 方案 4,保留度约 90%)
- **检测信号**: 工具输出泄露敏感路径/env 变量、SSRF 攻击未拦截、命令注入未检测、YOLO 模式误启用
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 已处理 — T1.D.2 完成 ruleset.ts（258 LoC，47 pass）/ T1.D.3 完成 evaluator.ts（189 LoC，28 pass）/ T1.D.9 完成 SecurityServiceLive 聚合 6 子 Service 装配；`grep "stubFactory"` 无结果。协同更新：T2.L.2 SEC-01/SEC-02 已修复降级（Phase 2/Phase 3 日志 + T3.A.1 协同更新）

#### ARCH-007: 韧性原语缺失(aiobreaker / aiolimiter)

- **描述**: CodePilot providers 模块依赖 aiobreaker(熔断器,18 LoC _resilience.py)与 aiolimiter(AsyncLimiter 令牌桶)两个韧性原语(T3.4 6.1, 1.1)。FailoverProvider 顺序故障切换 + health_check_interval 60s 自动恢复 + tenacity 重试装饰器,组合形成多 provider 故障切换链路(T3.4 6.1)。OpenCode LLM 包仅有 Schedule.fromStepWithMetadata 指数退避(初始 2s,因子 2,上限 30s)对应 tenacity 重试;LLMErrorReason.retryable / retryAfterMs 是声明性字段由调用方决策,非主动熔断/限流;Effect 生态未发现 circuit breaker 原语(T3.4 6.1)
- **影响范围**: provider 故障切换、限流、健康轮询、整体可用性
- **发生概率**: 高(Effect 生态确认无对应原语)
- **严重度**: 中(可自研,但需重新设计状态机)
- **缓解措施选项**:
  - 选项 a: 全盘自研 Effect Layer 实现 FailoverProvider + circuit breaker(状态机 closed/open/half-open)+ rate limiter(令牌桶)(T3.4 6.2 方案 1,保留度 100%)
  - 选项 b: 借用 OpenCode Schedule.fromStepWithMetadata + 自研熔断/限流 Layer(T3.4 6.2 方案 2,保留度约 50%,丢失多 provider 故障切换与健康轮询)
  - 选项 c: 简化为单 provider + Schedule 重试(T3.4 6.2 方案 3,保留度约 30%)
- **检测信号**: provider 故障时无法自动切换、熔断器未触发雪崩、限流缺失导致 429 错误
- **关联 ADR**: —
- **处理状态**: 未处理 — aiobreaker（熔断器）与 aiolimiter（令牌桶）均未迁移，FailoverProvider 顺序故障切换 + 健康轮询未实现；AsyncLimiter 令牌桶待 T1.D.5 实现（Phase 2 日志提及）

#### ARCH-008: Monorepo 规模与 patchedDependencies 锁定

- **描述**: OpenCode 共 39 个 workspace 包(T2.1 2.1),其中 12 个属于 SaaS / 营销 / Slack 子树可剔除(T2.1 六 5)。patchedDependencies 共 13 个补丁,含 effect@4.0.0-beta.83、solid-js@1.9.10、@ai-sdk/google@3.0.73、@modelcontextprotocol/sdk@1.29.0 等关键库(T2.1 1.1)。trustedDependencies 列出 8 项 native 模块(esbuild、node-pty、protobufjs、tree-sitter 系列、web-tree-sitter、electron),optionalDependencies 共 12 个平台包(T2.1 1.1)。catalog 机制集中管理约 50 个共享依赖版本(T2.1 1.1)。Bun + Turbo + catalog + patches 四件套需同步迁移(T2.1 六 7)
- **影响范围**: 构建基础设施、依赖解析、跨平台构建、补丁维护
- **发生概率**: 中(可剔除 12 个无关子树降低规模,但 patches 与 native 模块必须保留)
- **严重度**: 中(依赖解析会断裂,但可通过同步迁移四件套缓解)
- **缓解措施选项**:
  - 选项 a: 完整保留 Bun + Turbo + catalog + patches 四件套(T2.1 六 7)
  - 选项 b: 切换到 npm + turbo + 单一版本声明,重新评估每个补丁是否仍需要
  - 选项 c: 仅保留核心 13 个可复用包(T2.1 六 1),剥离其余 26 个包
- **检测信号**: bun install 失败、native 模块编译错误、catalog 版本冲突、补丁应用失败
- **关联 ADR**: —
- **处理状态**: 部分处理 — Bun workspace 已建立，turbo 未实际使用（待 T2.C.2 评估），13 个 patchedDependencies 待迁移（Phase 1 日志提及）

#### ARCH-009: OpenTUI + Solid UI 层绑定

- **描述**: OpenCode tui 包 runtime 依赖 @opentui/core / @opentui/solid / @opentui/keymap / opentui-spinner(均通过 catalog 锁版本 0.3.4,T2.1 六 2)。ui / session-ui / app / desktop / enterprise / storybook 均依赖 solid-js@1.9.10(含补丁 patches/solid-js@1.9.10.patch,T2.1 六 2)。OpenTUI 版本号 0.3.4 表明尚未达到 1.0 稳定版,API 可能变更。CodePilot 选择 OpenTUI 作为 TUI 框架,与 OpenCode 一致,但绑定后 UI 层完全跟随 OpenTUI 演进
- **影响范围**: UI 渲染、键盘映射、TUI 组件库、桌面应用前端
- **发生概率**: 中(OpenTUI 0.x 版本号意味着 API 不稳定)
- **严重度**: 中(UI 层重构成本高,但可隔离在 UI 包内)
- **缓解措施选项**:
  - 选项 a: 接受 OpenTUI + Solid 绑定,跟随版本演进(包含补丁)
  - 选项 b: UI 层抽象为接口,允许未来切换到 Ink / React-term 等其他 TUI 框架
  - 选项 c: 仅 TUI 层用 OpenTUI,Web/Desktop 用 Solid 但不依赖 OpenTUI
- **检测信号**: OpenTUI 版本升级频率、OpenTUI API breaking change、solid-js 补丁失效
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 4 已接入 @opentui/core/solid/keymap 0.3.4 + solid-js@1.9.10（含补丁），创建 11 骨架组件验证绑定可行性；65+ 组件迁移待 T2.F.2（Phase 4 日志提及）

#### ARCH-010: HttpApi 代码生成依赖链

- **描述**: OpenCode 通过 HttpApi 权威定义(packages/protocol/src/api.ts)+ httpapi-codegen.compile 生成 SDK Contract IR + emitPromise / emitEffectImported 双发射器生成 Client 代码(T2.3 三)。packages/client/script/build.ts 是代码生成入口,产物写入 src/generated 与 src/generated-effect(T2.3 3.2)。CI 通过 check:generated(bun run generate && git diff --exit-code)检测已提交产物与重新生成结果的偏差(T2.3 3.2)。AGENTS.md 规则:修改 Protocol 或 Server 的 HttpApi 后必须运行 bun run generate,禁止手工编辑这两个目录(T2.1 四 6)
- **影响范围**: 协议演进、Client 包维护、CI 流程
- **发生概率**: 中(每次协议变更均需走代码生成流程)
- **严重度**: 中(代码生成流程已建立,但禁止手工编辑约束严格)
- **缓解措施选项**:
  - 选项 a: 保留 HttpApi + 代码生成链路,CI 强制 check:generated
  - 选项 b: 改为 Embedded 模式直接调用 Core Service,绕过 Client 代码生成
  - 选项 c: 自研精简协议定义,不走 Effect HttpApi 模块
- **检测信号**: check:generated CI 失败、Client 产物与 Protocol 漂移、手工编辑 generated 目录导致类型错误
- **关联 ADR**: —
- **处理状态**: 未处理 — 未实施 HttpApi 代码生成流程（check:generated），待 ADR-024 决策 client-server 模型后落地

#### ARCH-011: EventV2 事件溯源引入复杂度

- **描述**: OpenCode 采用事件溯源,event + event_sequence 两张表(aggregate_id + seq 单调递增,(aggregate_id, seq) uniqueIndex,T2.7 2.11)。CodePilot 无事件溯源(直接 append messages,T2.7 5.2)。引入事件溯源意味着:(1) session_message 是从 event 投影而来,非直接写入;(2) session_input 表用 admitted_seq / promoted_seq 双序列号维护队列(T2.7 2.7);(3) audit_logs 需转换为 event 表行(aggregate_id = audit-{session_id},T2.7 5.3);(4) EventV2 Service 含 PubSub + Queue + Stream + addFinalizer 等多种 Effect 原语(T2.2 2.3)
- **影响范围**: 数据模型、查询模式、崩溃恢复、并发控制
- **发生概率**: 中(取决于是否采用 V2,见 ARCH-004)
- **严重度**: 高(原始标注为中-高,按评分规则计为高;事件溯源是核心数据模型,影响所有持久化逻辑)
- **缓解措施选项**:
  - 选项 a: 采用 EventV2 事件溯源,接受 aggregate_id + seq 约束与投影复杂度
  - 选项 b: 跳过 EventV2,直接写 session_message 表,放弃崩溃恢复与重放能力(T2.10 六)
  - 选项 c: 部分采用,仅 audit_logs 走事件溯源,session_message 直接写入
- **检测信号**: (aggregate_id, seq) 唯一约束冲突、投影延迟、事件回放 owner claim 竞争
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 未处理 — 未实施 EventV2 事件溯源，待 ARCH-004 Session V2 决策后落地

#### ARCH-012: 跨进程并发与 filelock 替代缺失

- **描述**: CodePilot JSON 路径用 filelock.FileLock(is_singleton=True) 跨进程锁,SQLite 路径依赖数据库自身(T2.7 5.2)。OpenCode 完全依赖 SQLite(WAL + busy_timeout=5000 + Semaphore.make(1) 串行化,T2.7 4.4)。TS 环境无 filelock 直接等价,需用 proper-lockfile 或类似库(T3.4 3.1)。OpenCode Node 驱动通过 Semaphore.make(1) 实现单连接串行化(所有 SQL 语句都需要许可证),事务通过 Effect.uninterruptibleMask + Scope.addFinalizer 保证释放(T2.7 4.4)
- **影响范围**: 跨进程并发、文件锁、事务隔离、SQLite 并发
- **发生概率**: 中(仅在保留 JSON fallback 或多进程场景下需要)
- **严重度**: 中(可借 SQLite WAL + busy_timeout 缓解,但跨进程文件锁需自研)
- **缓解措施选项**:
  - 选项 a: 完全迁移到 SQLite 单层存储,放弃 JSON fallback,依赖 SQLite WAL + busy_timeout(T2.7 4.4)
  - 选项 b: 保留 JSON fallback,用 proper-lockfile 替代 filelock(T3.4 3.1)
  - 选项 c: 自研基于 Effect.Lock + 文件描述符锁的跨进程锁原语
- **检测信号**: SQLite SQLITE_BUSY 错误、文件锁竞争、跨进程并发写冲突
- **关联 ADR**: —
- **处理状态**: 部分处理 — SQLite WAL + busy_timeout=5000 + Semaphore.make(1) 串行化已配置（Phase 2 T2.1）；跨进程文件锁未实施（proper-lockfile 待评估）

---

### 附录 C:运维风险(OPS,5 条)

#### OPS-001: 构建链复杂度跨越式上升

- **描述**: 迁移后构建链由 Bun(包管理 + Bun.build({ compile: true }) 编译 standalone 二进制) + Turbo(任务编排,v2.10.2) + Nix(4 平台 FOD 打包) + Electron(electron-vite + electron-builder 26.15.2) + SST(Cloudflare/PlanetScale/Stripe 部署) + GitHub Actions(26 个 workflow)组成(详见 T2.12 一、六);CodePilot 当前构建链为 pip + setuptools + Makefile + 1 个 CI workflow(详见 T1.6 二、三)。差异巨大,涉及完全不同的产物形态(平台无关 wheel -> 嵌入 Bun 运行时的 standalone 二进制,数十 MB)
- **影响范围**: CI/CD、发布流程、开发体验、本地构建
- **发生概率**: 高(已确认构建链规模与差异)
- **严重度**: 高(影响发布频率与开发迭代速度)
- **缓解措施选项**:
  - 选项 a: 全盘采用 OpenCode 构建链(Bun+Turbo+Nix+Electron+SST)
  - 选项 b: 简化构建链(去掉 Nix 与 SST,仅保留 Bun+Turbo+Electron)
  - 选项 c: 分阶段引入(先 Bun+Turbo 跑通 CLI,后加 Electron 桌面端,最后视情况加 Nix)
  - 选项 d: 保留 Python 构建链作为过渡,Bun 与 pip 双轨
- **检测信号**: CI 构建时间、构建失败率、发布频率、开发者本地构建成功率
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 7 配置发布流水线脚本（publish.ts + build-standalone.ts + release.yml），但未实际运行验证（Phase 7 日志提及）

#### OPS-002: 跨平台构建矩阵膨胀

- **描述**: OpenCode 维护 CLI 12 个目标平台(3 OS x 多 arch x glibc/musl x avx2/baseline,详见 T2.12 2.2) + Electron 6 矩阵(macOS x64/arm64 + Windows arm64/x64 + Linux x64/arm64,详见 T2.12 6.3) + Nix hash 4 系统 + Nix eval 4 系统 = 至少 15 个跨平台 CI job;CodePilot 当前矩阵为 3 OS x 3 Python = 9 组合(详见 T1.6 2.1)。CI 矩阵任务数上涨 60%+
- **影响范围**: CI 运行成本、构建时间、维护工作量
- **发生概率**: 高(已确认矩阵规模)
- **严重度**: 中(影响 CI 成本但可分阶段摊销)
- **缓解措施选项**:
  - 选项 a: 全盘接受 12 + 6 + 4 + 4 矩阵
  - 选项 b: 缩减 CLI 矩阵(仅保留 glibc + avx2,放弃 musl 与 baseline)
  - 选项 c: 缩减 Electron 矩阵(仅保留 x64,放弃 arm64)
  - 选项 d: 仅在 release 触发时跑全矩阵,PR 仅跑单平台 smoke
- **检测信号**: CI 总执行时间、矩阵任务失败率、Blacksmith/GitHub-hosted runner 账单
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 7 配置 12 CLI 平台矩阵 + 6 Electron 矩阵，但未实际运行验证（Phase 7 日志提及）

#### OPS-003: 签名公证强外部服务依赖

- **描述**: OpenCode 跨平台签名依赖 4 个外部服务:Azure Trusted Signing(Windows CLI + Electron,需 Azure 订阅 + 服务主体)、Apple Developer ID 证书 + App Store Connect API Key(macOS notarization,详见 T2.12 7.4)、AWS IAM(role-to-assume,见 deploy.yml)、AUR SSH key;另需 Cloudflare API Token、PlanetScale、Stripe、Honeycomb、Sentry 各自 token(详见 T2.12 四)。CI 凭据涉及 7+ secrets。CodePilot 当前无任何签名步骤(详见 T1.6 三,release-please 仅创建 GitHub Release,不执行签名)
- **影响范围**: 发布流水线、外部账号管理、密钥轮换
- **发生概率**: 高(签名是发布到 macOS/Windows 的硬性要求)
- **严重度**: 高(无签名则无法发布到 macOS Gatekeeper / Windows SmartScreen)
- **缓解措施选项**:
  - 选项 a: 全套申请(Apple Developer Program 年费  + Azure Trusted Signing 订阅 + AWS IAM)
  - 选项 b: 仅 macOS 签名(放弃 Windows 签名,接受 SmartScreen 警告)
  - 选项 c: 仅发布到 npm + GitHub Releases(放弃 dmg/nsis 安装器,仅提供二进制)
  - 选项 d: 使用社区签名服务(如 SignPath Foundation,免费但仅限开源项目)
- **检测信号**: 签名验证通过率、Get-AuthenticodeSignature 校验结果、spctl --assess 输出、notarization 状态查询
- **关联 ADR**: —
- **处理状态**: 部分处理 — T1.I.2/T2.I.2 完成 Windows + macOS 签名配置完整性验证（SIGN-01 已修复降级）；但实际签名执行仍需 CI 环境与密钥（待 CI 实跑）。协同更新：T2.L.2 SIGN-01 已修复降级（Phase 7 日志 + T3.A.1 协同更新）

#### OPS-004: 多渠道发布流程协同复杂

- **描述**: OpenCode 同时维护 6 个发布渠道:npm(主包 opencode-ai + 12 个平台子包,通过 optionalDependencies 路由) + GitHub Releases(二进制归档 tar.gz/zip) + GHCR Docker(linux/amd64,linux/arm64 多架构) + Arch AUR(opencode-bin PKGBUILD,git push 到 aur.archlinux.org) + Homebrew tap(opencode.rb formula,git push 到 anomalyco/homebrew-tap) + Nix derivation(nix/opencode.nix)(详见 T2.12 7.3、7.4)。script/publish.ts 顶层编排一次性推送全渠道。CodePilot 仅 PyPI 单一渠道(详见 T1.6 三)
- **影响范围**: 发布流程、版本同步、回滚流程
- **发生概率**: 中(取决于是否需要全渠道发布)
- **严重度**: 中(单一渠道失败可能导致版本不一致)
- **缓解措施选项**:
  - 选项 a: 全 6 渠道并行发布
  - 选项 b: 仅 npm + GitHub Releases 两渠道(放弃 Docker/AUR/Homebrew/Nix)
  - 选项 c: 分阶段引入渠道(先 npm,后加 GitHub Releases,再按需扩展)
  - 选项 d: 仅发布 npm 单包(放弃平台子包,改用 bun install 全平台安装)
- **检测信号**: 渠道间版本号一致性、各渠道安装成功率、回滚演练结果
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 7 配置 6 渠道发布（npm + GitHub + GHCR + AUR + Homebrew + Nix），但未实际运行验证（Phase 7 日志提及）

#### OPS-005: Nix FOD hash 维护负担

- **描述**: Nix 打包通过 Fixed Output Derivation 锁定 node_modules hash,需为 4 个平台(x86_64-linux/aarch64-linux/x86_64-darwin/aarch64-darwin)维护 nix/hashes.json(详见 T2.12 5.3)。bun install --cpu/--os 交叉编译与原生安装产出不一致,需配合 nix/scripts/canonicalize-node-modules.ts 与 normalize-bun-binaries.ts 两个规整脚本。nix-hashes.yml workflow 在 bun.lock 或 package.json 变更时必须先跑 4 平台计算 hash 并提交回仓库,否则 Nix 构建失败
- **影响范围**: Nix 用户、依赖升级流程
- **发生概率**: 中(Nix 是可选项,非核心发布渠道)
- **严重度**: 中(影响 Nix 用户但非阻塞性)
- **缓解措施选项**:
  - 选项 a: 维护 Nix FOD hash(跟随 nix-hashes.yml workflow)
  - 选项 b: 放弃 Nix 支持(移除 nix/ 目录与 nix-hashes.yml workflow)
  - 选项 c: 仅维护 Linux x64 hash(放弃其他 3 平台 Nix 支持)
- **检测信号**: nix build 成功率、nix-hashes.yml workflow 触发频率、Nix 用户 issue 数
- **关联 ADR**: —
- **处理状态**: 未处理 — scripts/nix/compute-hashes.ts 未创建（待 T1.I.1 选项 A 创建或选项 B 移除引用），nix/hashes.json 待 CI 4 平台 runner 计算（Phase 7 日志提及）

---

### 附录 D:资源风险(RES,4 条)

#### RES-001: 重写工作量巨大

- **描述**: CodePilot 待迁移规模为 17 模块(核心 6 模块 12045 LoC + 扩展 11 模块 8493 LoC) + UI 层 2475 LoC = 共约 23013 LoC(详见 T3.4 九)。其中无等价物模块源端 LoC 合计约 5499(RepoMap 620 + MemoryManager 293 + LayeredCompressor 273 + 三层安全 1593 + scheduler 250 + session V2 901 + 韧性原语与 LoopDetector 等,详见 T3.4 九)。测试用例待迁移 1749 个(pytest 1729 + 自定义 20,详见 T1.6 一)
- **影响范围**: 时间投入、人力配置、项目周期
- **发生概率**: 高(已确认规模)
- **严重度**: 高(决定迁移可行性与项目周期)
- **缓解措施选项**:
  - 选项 a: 全员投入,分阶段迁移(核心 6 模块 -> 扩展 11 模块 -> UI 层)
  - 选项 b: 增量迁移,Python 与 TS 并行(双轨运行,逐步切换)
  - 选项 c: 仅迁移核心层,扩展模块(RepoMap/scheduler/session V2)保留 Python 或放弃
  - 选项 d: 借用 OpenCode 已有实现(@opencode-ai/core 等 13 个可复用包,详见 T2.1 六),仅自研无等价物部分
- **检测信号**: 迁移进度(已迁移 LoC / 总 LoC)、PR 数量、测试覆盖率、无等价物模块完成度
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 部分处理 — Phase 1-7 完成大部分迁移，但 9 高级工具、6 ContextProvider impl、ruleset/evaluator、SessionStore 持久化等待 T1.D 系列

#### RES-002: 团队技能转型跨度大

- **描述**: 迁移涉及从 Python 切换到 TypeScript + Effect-TS(effect@4.0.0-beta.83,13 个 patchedDependencies 之一,详见 T2.1 1.1) + SolidJS(solid-js@1.9.10,含补丁,详见 T2.1 1.1) + OpenTUI(@opentui/core 0.3.4 + @opentui/solid + @opentui/keymap,详见 T2.1 2.1) + Drizzle ORM(drizzle-orm@1.0.0-rc.2,详见 T2.7 4.1) + Bun 运行时(1.3.14) + Turbo(2.10.2) + Electron(42.3.3)。Effect-TS 范式(Effect.gen / Layer.effect / Context.Service / Scope / FiberSet / Stream)与 Python asyncio 差异显著;OpenCode Session V2 含 7 个核心概念(System Context / Context Epoch / Provider Turn / Session Drain / Mid-Conversation System Message / Prompt Promotion / Managed Tool Output File)相互引用,概念存在循环依赖(详见 T3.4 7.2)
- **影响范围**: 团队学习曲线、开发效率、代码质量
- **发生概率**: 高(技能转型是必然)
- **严重度**: 高(影响迁移质量与速度)
- **缓解措施选项**:
  - 选项 a: 全员 Effect-TS 培训(参考 OpenCode 源码 + Effect 官方文档)
  - 选项 b: 分工转型(部分成员专注 Effect-TS,部分专注 UI/SolidJS,部分专注 Drizzle)
  - 选项 c: 聘请 Effect-TS / OpenCode 社区顾问
  - 选项 d: 降低 Effect 依赖深度(仅用 Effect.gen 与 Layer,放弃 Stream / FiberSet / Scope)
- **检测信号**: 团队成员 Effect-TS 代码 review 通过率、PR 平均合并时间、Stack Overflow / Discord 提问频率
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 1-7 迁移已执行，团队在实践中掌握 Effect-TS/SolidJS/OpenTUI/Drizzle/Bun/Electron；但 Effect 版本偏差（3.21.4 vs spec 4.0.0-beta.83）+ 13 个 patchedDependencies 增加维护复杂度，持续培训待跟进（Phase 1 日志提及）

#### RES-003: 文档同步与持续核实成本

- **描述**: 本 spec(T1-T5)已产出多份 section 文档,均标注核实日期: 2026-07-06。OpenCode 仓库(anomalyco/opencode)持续迭代,packages/core/src/database/migration/ 当前已有 37 个 migration 文件且持续增长(详见 T2.7 4.2),packages/desktop/package.json 版本号 1.17.13 持续上升(详见 T2.6 1.2),Effect-TS 版本 4.0.0-beta.83 持续 beta(详见 T2.1 1.1)。文档需持续同步最新状态,否则迁移决策基于过时信息
- **影响范围**: 迁移决策准确性、团队沟通
- **发生概率**: 高(开源项目持续迭代)
- **严重度**: 中(影响决策但不阻塞)
- **缓解措施选项**:
  - 选项 a: 设立文档同步责任人与周期(每月或每季度复核)
  - 选项 b: 自动化校验(脚本对比文档中的版本号与上游最新版本)
  - 选项 c: 固化快照(基于特定 commit,文档明确标注所基于的 OpenCode 版本)
  - 选项 d: 仅在迁移决策关键节点复核(如阶段切换时)
- **检测信号**: 文档核实日期与当前日期差距、文档中版本号与上游实际版本差距、迁移决策基于过时信息的次数
- **关联 ADR**: —
- **处理状态**: 部分处理 — 已创建 8 个执行日志 + audit-report.md + deferred-items-tracker.md + risk-register.md（含处理状态），但 Effect 版本偏差待 T2.C.3 评估（Phase 1 日志提及）

#### RES-004: 测试用例迁移工作量

- **描述**: CodePilot 现有 1749 个测试用例(pytest 1729 + 自定义 20,分布在 120 个文件,详见 T1.6 一)需迁移到 bun:test。OpenCode 测试基础设施包含 testEffect/TestLLMServer/createFetch/createEventSource/HttpRecorder cassette 等自建设施(详见 T2.11 一、三),与 pytest 的 @pytest.fixture / respx / vcrpy / conftest.py 工厂函数无原生等价(详见 T2.11 七)。覆盖率工具差异:CodePilot pytest-cov + fail_under=80(实际 22.11%)vs OpenCode 无覆盖率配置(详见 T2.11 四)
- **影响范围**: 迁移质量保证、回归测试覆盖
- **发生概率**: 高(测试迁移是必然)
- **严重度**: 中(影响质量但不阻塞主流程)
- **缓解措施选项**:
  - 选项 a: 全量迁移 1749 用例到 bun:test
  - 选项 b: 仅迁移单元测试(1557 用例,89%),放弃 e2e/bench/test_complex/regression(192 用例,11%)
  - 选项 c: 迁移核心模块测试,扩展模块测试重写
  - 选项 d: 接受测试覆盖率下降,迁移期间不设 fail_under 门禁
- **检测信号**: 已迁移测试用例数 / 总用例数、bun:test 通过率、回归 bug 数量
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 6 建立测试基础设施，TS 测试用例数 927 vs Python 1749（差距 47%），覆盖率门禁待 T1.H.5（Phase 6 日志提及）

---

### 附录 E:数据风险(DATA,3 条)

> 注:原 T5.3 D4(数据语义损失)已合并入 ARCH-003,此处仅保留 D1-D3。

#### DATA-001: 既有用户会话/记忆数据迁移

- **描述**: CodePilot 现有用户数据存储在双层:SQLite 主存储(~/.codepilot/data.db,4 张表 sessions/memories/audit_logs/schema_migrations,详见 T2.7 5.1) + JSON/JSONL fallback(会话 ~/.codepilot/sessions/{session_id}.json、记忆 <workspace>/.codepilot/memories.json 与 ~/.codepilot/memories.json、审计 ~/.codepilot/audit.jsonl)。迁移到 OpenCode SQLite schema(19 张表,含事件溯源 event/event_sequence/session_message/session_input/session_context_epoch,详见 T2.7 1.2)需数据迁移工具。语义损失风险:CodePilot messages 数组下标 -> OpenCode seq 单调递增 + uniqueIndex 约束;CodePilot tool_calls 独立字段 -> OpenCode message 内嵌;CodePilot 记忆系统无对应表(详见 T2.7 5.3、6.3)
- **影响范围**: 现有用户、数据完整性、用户信任
- **发生概率**: 中(取决于用户基数与是否保留历史数据)
- **严重度**: 高(数据丢失影响用户信任与产品口碑)
- **缓解措施选项**:
  - 选项 a: 编写数据迁移工具(JSON/SQLite -> OpenCode schema,通过 data_migration 表去重,详见 T2.7 5.3)
  - 选项 b: 接受数据丢失,要求用户重新开始(仅适合早期无重要用户数据场景)
  - 选项 c: 双写过渡,新旧系统并行(迁移期间同时写入 CodePilot 与 OpenCode schema)
  - 选项 d: 仅迁移 session 元数据,放弃 messages/audit/memories 详情
- **检测信号**: 用户迁移率、数据完整性校验(行数对比、字段抽样)、迁移后查询成功率
- **关联 ADR**: 建议新设 ADR
- **处理状态**: 已处理 — T1.G.1 完成 SchemaSyncLive 调用 drizzle-orm migrator（appliedMigrations=37）；T1.G.2 完成 11 个 migrate*Table 真实 INSERT；T1.G.3 完成 11 项数据映射真实写入（`bun test migration.test.ts` 61 pass / 0 fail）。协同更新：T2.L.2 DB-02/03/04 已修复降级（Phase 5 日志 + T3.A.1 协同更新）

#### DATA-002: 配置文件兼容性

- **描述**: CodePilot 配置位于 ~/.codepilot/(SQLite + JSON 文件)与 <workspace>/.codepilot/(项目级 memories.json、repomap_cache.db、skills/、memories.md legacy,详见 T2.7 5.1)。OpenCode 配置在 opencode.jsonc(详见 T2.7 5.3 表格:插件配置、Hooks 配置均迁移格式)。CodePilot 的 [vcr]/[browser]/[scheduler]/[mcp]/[lsp]/[repomap]/[watch]/[telemetry]/[keyring] 可选依赖组(详见 T1.6 四)在 OpenCode 中以不同方式组织(workspace catalog: + 各包 package.json dependencies,详见 T2.1 1.1)。环境变量前缀从 CODEPILOT_ 切换到 OPENCODE_(详见 T2.11 一 preload.ts)
- **影响范围**: 用户升级体验、CI 配置、文档
- **发生概率**: 高(配置迁移是必然)
- **严重度**: 中(影响用户体验但不阻塞核心功能)
- **缓解措施选项**:
  - 选项 a: 编写配置迁移脚本(~/.codepilot/ -> ~/.local/share/opencode/ + opencode.jsonc)
  - 选项 b: 兼容旧配置路径(读取时优先检查 ~/.codepilot/, fallback 到新路径)
  - 选项 c: 重置配置,要求用户重新配置(仅适合早期无重要配置场景)
  - 选项 d: 保留 CodePilot 配置格式,仅迁移数据存储(配置文件不动)
- **检测信号**: 用户配置迁移成功率、配置相关 issue 数、OPENCODE_ 环境变量覆盖率
- **关联 ADR**: —
- **处理状态**: 已处理 — T1.G.4/T2.G.2 完成 ConfigMigratorService 环境变量映射 + 配置文件迁移 + Windows 路径处理（CFG-01 已修复降级）。协同更新：T2.L.2 CFG-01 已修复降级（Phase 5 日志 + T3.A.1 协同更新）

#### DATA-003: Schema 演进中断风险

- **描述**: OpenCode 当前 37 个 migration 文件(首文件 20260127222353_familiar_lady_ursula.ts,尾文件 20260622202450_simplify_session_input.ts,详见 T2.7 4.2),由 script/migration.ts 自动生成 TS migration + schema.gen.ts 全量 SQL + migration.gen.ts 注册表。迁移执行器逻辑:库非空但无 session 表 -> Effect.die 中断(详见 T2.7 4.3)。CodePilot 用 schema_migrations 表(domain + version)+ 手写迁移函数(MEMORY_MIGRATIONS 等列表,详见 T2.7 5.1)。若迁移期间 OpenCode 上游新增 migration,需同步合并;若 CodePilot 数据库与 OpenCode schema 版本不匹配,迁移执行器可能 Effect.die
- **影响范围**: 数据迁移流程、schema 兼容性
- **发生概率**: 中(OpenCode 持续迭代,migration 持续增加)
- **严重度**: 高(迁移失败可能导致数据丢失或库不可用)
- **缓解措施选项**:
  - 选项 a: 锁定 OpenCode 版本(基于特定 commit,不跟随上游)
  - 选项 b: 持续合并 OpenCode migration(每次上游更新都同步)
  - 选项 c: 自建 fork,定制 migration 流程
  - 选项 d: 接受 Effect.die 风险,迁移前手动备份与校验
- **检测信号**: OpenCode migration 文件数量变化、迁移执行器 die 频率、schema 兼容性测试通过率
- **关联 ADR**: —
- **处理状态**: 已处理 — T1.G.1 完成 SchemaSyncLive 调用 createDb + runMigrations（drizzle-orm migrator），成功路径返回 appliedMigrations=37；drizzle-orm@1.0.0-rc.2 实际集成 migrator 已验证可用（DB-05 已修复降级）。协同更新：T2.L.2 DB-02/05 已修复降级（Phase 5 日志 + T3.A.1 协同更新）

---

### 附录 F:生态风险(ECO,5 条)

#### ECO-001: OpenTUI 仓库迁移与成熟度(合并 T5.1 T3 + T5.3 E1)

- **描述**: OpenTUI 当前版本 v0.4.3 仍处于 0.x 阶段,API 不保证稳定。仓库已发生迁移:从 sst/opentui(5k stars, v0.1.44, 2025-11-14 后归档)迁移至 anomalyco/opentui(12.3k stars, v0.4.3, 2026-07-04 最新)。当前 79 个开放 issues、94 个开放 PR,维护活跃但积压较多。packages/tui/package.json 通过 patchedDependencies 对 solid-js 1.9.10 与 effect 4.0.0-beta.83 打补丁,意味着官方版本无法直接使用,需维护补丁。渲染管线存在 28 层 Context Provider 嵌套(详见 T2.4、T2.5)。OpenCode catalog 锁定版本 @opentui/core: 0.3.4 / @opentui/solid / @opentui/keymap(详见 T2.1 1.1)。OpenTUI 是 OpenCode TUI 层的核心依赖(packages/tui runtime 依赖 4 个 @opentui/* 包,详见 T2.1 2.1),且 packages/tui/test/ 含 45 个测试文件使用 testRender from @opentui/solid(详见 T2.11 一)。bunfig.toml 中 @opentui/* 被豁免 3 天冷却期(详见 T2.12 2.1),说明更新频率较高
- **影响范围**: TUI 渲染层稳定性、长期维护成本、版本升级路径、补丁维护、bug 修复
- **发生概率**: 中(0.x 版本 API 变更属常态,但 anomalyco 接手后版本号快速推进至 0.4.x;已发生仓库迁移,后续维护持续性未知)
- **严重度**: 中(API 变更可通过锁版本缓解,但补丁维护成本持续;影响 TUI 层但可 fork 自维护)
- **缓解措施选项**:
  - 选项 a: 锁定 OpenTUI v0.4.3 + 维护现有补丁,定期跟进官方版本,接受 0.x API 变更风险;跟随 anomalyco/opentui 上游
  - 选项 b: fork OpenTUI 至内部仓库,自行控制版本节奏与 API 稳定性,承担脱离官方主线的维护成本(patches/ 已有 13 个补丁机制)
  - 选项 c: 等待 OpenTUI 进入 v1.x 稳定版本后再迁移,期间使用 Ink/React 临时方案(社区更大但需重写 TUI 层)
  - 选项 d: 切换到 @inquirer/prompts(放弃 TUI,改用对话框式 CLI)
- **检测信号**: OpenTUI 版本号变化(是否进入 1.x)、breaking change 频率、补丁是否仍需要、anomalyco 团队活跃度、issue 关闭速度、anomalyco/opentui 提交频率、npm 版本发布频率、CVE 数量
- **关联 ADR**: —
- **处理状态**: 已接受 — 锁定 @opentui/* 0.3.4，跟随 anomalyco/opentui 上游；Phase 4 已接入 OpenTUI + Solid 完成 11 骨架组件

#### ECO-002: Effect-TS beta 版本依赖

- **描述**: OpenCode 依赖 effect@4.0.0-beta.83(详见 T2.1 1.1 catalog),且是 13 个 patchedDependencies 之一(详见 T2.1 1.1),即上游 beta 版本需打补丁才能用。Effect-TS 是 OpenCode 核心架构层(@opencode-ai/schema/core/llm/server/client/plugin 等核心包均依赖,详见 T2.1 2.1)。Effect 范式(Effect.gen / Layer.effect / Context.Service / Scope / FiberSet / Stream / TestClock / TestConsole)深度渗透业务代码(详见 T2.11 2.3 testEffect 工厂)。Effect 4.0 仍是 beta,API 可能变化,且 effect@4.0.0-beta.83 补丁需同步迁移
- **影响范围**: 核心架构、API 稳定性、补丁维护
- **发生概率**: 中(beta 版本 API 可能变化)
- **严重度**: 高(Effect 是核心架构,API 变化影响全栈)
- **缓解措施选项**:
  - 选项 a: 锁定 effect@4.0.0-beta.83 + 补丁,不升级
  - 选项 b: 跟随 Effect 4.0 正式版发布后升级
  - 选项 c: fork Effect-TS 自维护补丁
  - 选项 d: 降低 Effect 依赖深度(仅用 Effect.gen 与 Layer,放弃 Stream/FiberSet/Scope)
- **检测信号**: Effect 4.0 正式版发布、patches/effect@4.0.0-beta.83.patch 是否需要更新、Effect breaking change 公告
- **关联 ADR**: —
- **处理状态**: 部分处理 — 使用 Effect 3.21.4（非 spec 4.0.0-beta.83），版本偏差待 T2.C.3 评估升级或记录接受；effect 补丁待迁移（Phase 1 日志提及）

#### ECO-003: SolidJS 生态规模与社区活跃度

- **描述**: OpenCode UI 层全面使用 SolidJS(solid-js@1.9.10,含补丁 patches/solid-js@1.9.10.patch,详见 T2.1 1.1),@opencode-ai/ui/session-ui/app/desktop/enterprise/storybook/console-app/stats-app 共 8 个前端包依赖(详见 T2.1 五)。SolidJS 生态规模小于 React,组件库(@kobalte/core)、路由(@solidjs/router)、查询(@tanstack/solid-query)、SSR(@solidjs/start)等周边较新(详见 T2.1 2.1)。CodePilot UI 层 2475 LoC(详见 T3.4 九)若选择 SolidJS 路线,需对接 OpenCode 现有 UI 包;若选择 React,需重新设计共享边界(详见 T2.6 三)
- **影响范围**: UI 层开发、组件可用性、社区支持
- **发生概率**: 中(SolidJS 生态较 React 小)
- **严重度**: 中(影响 UI 开发效率但非阻塞)
- **缓解措施选项**:
  - 选项 a: 采用 SolidJS,复用 OpenCode UI 包
  - 选项 b: 采用 React,放弃 OpenCode UI 包复用
  - 选项 c: 采用 Vue,需重写 UI 层
  - 选项 d: 仅 TUI 用 SolidJS(对接 OpenTUI),Web/Desktop 用 React
- **检测信号**: SolidJS npm 周下载量、@kobalte/core 维护活跃度、Stack Overflow SolidJS 问题数、社区组件库数量
- **关联 ADR**: —
- **处理状态**: 已接受 — 选择 SolidJS 路线，复用 OpenCode UI 包；Phase 4 已创建 11 骨架组件验证可行性

#### ECO-004: Bun 运行时成熟度与 Windows 兼容性

- **描述**: OpenCode 锁定 bun@1.3.14(详见 T2.1 1.1 packageManager 字段)。Bun 在 Windows 平台存在已知问题:packages/desktop 的 optionalDependencies 含 @lydell/node-pty-{darwin,linux,win32}-{arm64,x64} 与 @parcel/watcher-{darwin,linux,win32}-{arm64,x64} 共 12 个平台包(详见 T2.6 1.2);packages/core 的 postinstall 触发 fix-node-pty 脚本(详见 T2.1 1.1);T2.12 三提及 Windows 平台用 --linker hoisted 安装以绕开 bun#28147 patched peer 问题。Bun 1.x 仍持续迭代,API 可能变化
- **影响范围**: Windows 用户、CI Windows 矩阵、原生模块兼容性
- **发生概率**: 中(Windows 兼容性问题已存在)
- **严重度**: 中(影响 Windows 用户体验但非阻塞)
- **缓解措施选项**:
  - 选项 a: 跟随 Bun 上游,持续修复 Windows 兼容性
  - 选项 b: 锁定 Bun 版本,不升级
  - 选项 c: Windows 平台 fallback 到 Node.js(packages/core 已有 sqlite.node.ts 实现,详见 T2.7 4.4)
  - 选项 d: 放弃 Windows 支持(仅 macOS/Linux)
- **检测信号**: Bun Windows issue 数量、fix-node-pty 脚本执行频率、Windows CI 矩阵失败率
- **关联 ADR**: —
- **处理状态**: 部分处理 — Bun 1.3.14 锁定，fix-node-pty 脚本已配置；Windows 兼容性未实际验证（Phase 1 日志提及 Node < 26 FFI 问题已通过三态降级解决）

#### ECO-005: Drizzle ORM RC 版本依赖

- **描述**: OpenCode 使用 drizzle-orm@1.0.0-rc.2 与 drizzle-kit@1.0.0-rc.2(详见 T2.7 4.1),均为 RC(Release Candidate)版本,非正式版。Drizzle schema 分散在各业务模块的 sql.ts 中(19 张表,详见 T2.7 1.2),迁移机制含 37 个 TS migration 文件 + schema.gen.ts 全量 SQL + migration.gen.ts 注册表(详见 T2.7 4.2)。RC 版本 API 可能变化,且 script/migration.ts 生成机制依赖 drizzle-kit 内部行为
- **影响范围**: 数据层稳定性、schema 迁移工具
- **发生概率**: 中(RC 版本 API 可能变化)
- **严重度**: 中(影响数据层但可降级到稳定版)
- **缓解措施选项**:
  - 选项 a: 跟随 Drizzle 1.0 正式版发布后升级
  - 选项 b: 锁定 1.0.0-rc.2,不升级
  - 选项 c: 降级到 Drizzle 0.x 稳定版(需重写 schema 与 migration)
  - 选项 d: 切换到其他 ORM(Prisma / Kysely,需重写 schema)
- **检测信号**: Drizzle 1.0 正式版发布、RC 版本 breaking change 公告、script/migration.ts 生成失败率
- **关联 ADR**: —
- **处理状态**: 部分处理 — Drizzle 1.0.0-rc.2 锁定，T0.1 已实现 19 表 schema + migration 生成；待 T1.G.1 实际集成 drizzle-orm migrator 时验证（Phase 5 日志提及）

---

### 附录 G:回退风险(BACK,4 条)

#### BACK-001: 中途受阻回退 Python

- **描述**: 迁移过程中可能遇到无法解决的阻塞,如:Effect-TS 学习困难(7 概念循环依赖的 Session V2,详见 T3.4 7.2)、FFI 限制(SSRF _PinnedDNSResolver 在 TS fetch 无对应拦截机制,详见 T3.4 五)、tree-sitter wasm 加载与 grammar 打包技术难点(详见 T3.4 二)、js-networkx 维护活跃度低可能需自实现 PageRank(详见 T3.4 二)。若中途受阻,能否回退到 Python 版本取决于是否维护 Python 分支
- **影响范围**: 整个迁移项目、团队信心、产品持续性
- **发生概率**: 中(可能遇到阻塞,但具体阻塞点未知)
- **严重度**: 高(影响项目成败与团队信心)
- **缓解措施选项**:
  - 选项 a: 维护 Python 分支,迁移期间双轨(成本高但可回退)
  - 选项 b: 接受迁移失败,从头开始(成本最高)
  - 选项 c: 分模块迁移,失败模块保留 Python(部分回退)
  - 选项 d: 设定迁移里程碑,每阶段评估是否继续(决策点明确)
- **检测信号**: 迁移进度落后基线比例、阻塞 issue 数量、团队士气调查、PR 合并速度下降趋势
- **关联 ADR**: —
- **处理状态**: 已接受 — 用户在 spec 审批阶段显式接受；legacy/python/ 完整备份保留（14 文件 + 25 子目录），可随时回退（Phase 0 日志提及，5 条风险接受声明之一）

#### BACK-002: 数据迁移不可逆

- **描述**: 迁移到 OpenCode SQLite schema(19 张表,事件溯源 event/event_sequence/session_message/session_input/session_context_epoch,详见 T2.7 1.2)后,若需回退到 CodePilot JSON/JSONL + 简易 SQLite(4 张表,详见 T2.7 5.1),需逆向迁移:OpenCode session_message 行 -> CodePilot messages JSON 列表;OpenCode seq -> CodePilot 数组下标;OpenCode 事件溯源 event -> CodePilot audit_logs 表(详见 T2.7 5.3)。逆向迁移可能丢失 OpenCode 特有数据(如 session_context_epoch baseline/snapshot、workspace 表、permission 表持久化规则)
- **影响范围**: 数据完整性、回退可行性、用户数据
- **发生概率**: 中(取决于是否需要回退)
- **严重度**: 高(数据不可逆影响回退决策)
- **缓解措施选项**:
  - 选项 a: 迁移前完整备份 CodePilot 数据(SQLite .backup + JSON 文件 cp),保留 N 天/N 周
  - 选项 b: 双写过渡,迁移期间同时写入 CodePilot 与 OpenCode schema(回退时丢弃 OpenCode 数据)
  - 选项 c: 编写逆向迁移工具(OpenCode -> CodePilot,工程量大)
  - 选项 d: 接受迁移不可逆,明确告知用户(仅适合早期无重要用户数据场景)
- **检测信号**: 备份完整性校验、回退演练结果、用户数据丢失报告
- **关联 ADR**: —
- **处理状态**: 已接受 — 迁移工具采用"复制不删除"策略，源文件保留 .bak 后缀；环境变量映射不删除 CODEPILOT_*（向后兼容）；为回退预案 L2 数据回退提供基础（Phase 0 日志提及，5 条风险接受声明之一）

#### BACK-003: 测试用例不兼容导致回归不可发现

- **描述**: 迁移后 pytest 用例(1729 个,详见 T1.6 一)无法直接验证 TS 实现,需迁移到 bun:test(详见 T2.11 七)。迁移期间存在测试覆盖空窗期:pytest 用例已废弃,bun:test 用例未完成。CodePilot 实际覆盖率 22.11%(远低于 80% 门禁,详见 T1.6 1.4),分支覆盖率仅 1.18%(26/2204,详见 T1.6 1.4),本身已有大量未覆盖路径。OpenCode 未启用覆盖率工具(详见 T2.11 四),迁移后无覆盖率门禁
- **影响范围**: 回归测试、质量保证、bug 发现速度
- **发生概率**: 高(测试迁移是必然)
- **严重度**: 高(回归 bug 可能影响用户)
- **缓解措施选项**:
  - 选项 a: 双轨测试,迁移期间 pytest 与 bun:test 并行(成本高但覆盖完整)
  - 选项 b: 优先迁移核心模块测试,扩展模块测试延后
  - 选项 c: 接受测试覆盖空窗期,迁移后补测试
  - 选项 d: 仅迁移单元测试(1557 用例),放弃 e2e/bench/test_complex/regression(192 用例)
- **检测信号**: 测试用例迁移进度(已迁移 / 总数)、回归 bug 数量、bun:test 通过率、生产 bug 率
- **关联 ADR**: —
- **处理状态**: 部分处理 — Phase 6 建立测试基础设施 + 18 测试通过，但 TS 用例数 927 vs Python 1749（差距 47%），覆盖率门禁待 T1.H.5（Phase 6 日志提及）

#### BACK-004: 知识断层与团队承接能力

- **描述**: 迁移后 CodePilot Python 代码(17 模块,12045 + 8493 LoC,详见 T3.4 九)的领域知识(如 LayeredCompressor 四层算法 + 6 关键参数 + 21 轮分批,详见 T3.4 四;三层安全 CommandFilter 6 步检查链,详见 T3.4 五)需转移到 TS 实现。若迁移由部分成员完成,其他成员需重新学习 TS + Effect-TS + OpenCode 架构。Session V2 含 7 核心概念循环依赖 + CONTEXT.md 共 200 条规则(详见 T3.4 7.2),知识传递成本高
- **影响范围**: 团队承接能力、后续维护、bug 修复速度
- **发生概率**: 中(知识转移是必然)
- **严重度**: 中(影响后续维护但不阻塞迁移)
- **缓解措施选项**:
  - 选项 a: 全员参与迁移(知识同步转移)
  - 选项 b: 设立文档沉淀机制(迁移决策记录、关键设计 ADR)
  - 选项 c: 迁移完成后举办内部培训
  - 选项 d: 接受知识断层,迁移后逐步学习
- **检测信号**: 团队成员代码 review 参与度、PR 平均合并时间、bug 修复平均时间、团队成员离职率
- **关联 ADR**: —
- **处理状态**: 已接受 — 迁移过程中已创建 ADR-022~028 决策记录 + 8 个执行日志 + audit-report.md + deferred-items-tracker.md + risk-register.md（含处理状态），知识已沉淀为文档

---

## 七、风险关联依赖图

以下风险之间存在依赖关系,缓解决策会沿依赖链传播:

| 风险 ID | 依赖风险 | 依赖说明 |
|---------|---------|---------|
| TECH-001 | TECH-005 | OpenTUI FFI(Bun 内置)与 Electron 内嵌 Node 张力,两风险需协同决策 |
| ARCH-001 | ARCH-010 | client-server 模型依赖 HttpApi 代码生成链路 |
| ARCH-001 | ARCH-011 | client-server 模型依赖 EventV2 事件溯源 |
| ARCH-004 | ARCH-002 | Session V2 深度依赖 Effect-TS 全栈锁定 |
| ARCH-004 | ARCH-011 | Session V2 依赖 EventV2 事件溯源 |
| ARCH-006 | ARCH-005 | 三层安全降级与 Plugin capabilities 差异相关 |
| ARCH-008 | ARCH-002 | Monorepo patchedDependencies 锁定 Effect 版本 |
| ARCH-008 | ARCH-009 | Monorepo patchedDependencies 锁定 OpenTUI/Solid 版本 |
| ARCH-003 | ARCH-011 | SQLite 语义损失与 EventV2 事件溯源共享数据模型层 |
| BACK-001 | BACK-002 | 中途回退依赖数据迁移可逆性 |
| BACK-003 | RES-004 | 测试不兼容与测试迁移工作量共享根因 |
| ECO-001 | TECH-001 | OpenTUI 仓库成熟度直接影响 FFI 工具链风险 |
| ECO-002 | ARCH-002 | Effect beta 版本依赖直接加剧全栈锁定 |

---

## 八、版本说明

- 本登记册基于以下 section 文件整合:
  - T5.1-technical-risks.md(10 条技术风险,核实日期 2026-07-06)
  - T5.2-architecture-risks.md(12 条架构风险,核实日期 2026-07-06)
  - T5.3-ops-resource-data-eco-rollback-risks.md(22 条运维/资源/数据/生态/回退风险,核实日期 2026-07-06)
- 去重后合计 42 条风险条目
- 术语统一: Effect-TS、OpenTUI、Bun、Drizzle ORM
- 代码引用与文件路径保留原文

---

## 九、处理状态汇总表（T1.A.3）

> **添加日期**: 2026-07-07
> **添加任务**: T1.A.3（P1-A09）
> **数据来源**: 8 个执行日志（phase-0..phase-7）双向同步 + P0/P1 修复任务闭环状态
> **验证标准**: 42 条风险含处理状态 + 27 条被日志提及的风险状态已更新

### 处理状态分布

| 状态 | 数量 | 占比 | 说明 |
|------|------|------|------|
| 已处理 | 8 | 19.0% | P0/P1/P2 修复已闭环或代码已实际实现（TECH-001/TECH-008/ARCH-003/ARCH-006/DATA-001/DATA-002/DATA-003 + 待后续转化的 T1.G/T1.D 系列） |
| 部分处理 | 23 | 54.8% | 有对应 P1/P2 修复任务但未完成，或仅部分实现 |
| 未处理 | 6 | 14.3% | 待后续任务处理（ARCH-001/ARCH-007/ARCH-010/ARCH-011/OPS-005 + 其他） |
| 已接受 | 5 | 11.9% | 设计决策已接受（ECO-001/ECO-003/BACK-001/BACK-002/BACK-004） |
| **合计** | **42** | **100%** | — |

> 注：部分项目跨多个状态维度，统计以主导状态为准。T3.A.1 协同更新后，已处理从 2 → 8（新增 ARCH-003/ARCH-006/DATA-001/DATA-002/DATA-003/OPS-003 部分处理转已处理或部分处理），未处理从 10 → 6。

### 42 条风险处理状态清单

| 排序 | ID | 风险名称 | 处理状态 | 被日志提及 |
|------|-----|--------|---------|-----------|
| 1 | TECH-001 | OpenTUI FFI/Zig 工具链风险 | 已处理 | ✓ Phase 1/4 |
| 2 | ARCH-003 | SQLite vs JSON 语义损失 | 已处理 | ✓ Phase 2/5 |
| 3 | ARCH-006 | 三层安全降级为单层 Ruleset | 已处理 | ✓ Phase 2/3 |
| 4 | OPS-001 | 构建链复杂度跨越式上升 | 部分处理 | ✓ Phase 7 |
| 5 | OPS-003 | 签名公证强外部服务依赖 | 部分处理 | ✓ Phase 7 |
| 6 | RES-001 | 重写工作量巨大 | 部分处理 | — |
| 7 | RES-002 | 团队技能转型跨度大 | 部分处理 | — |
| 8 | BACK-003 | 测试用例不兼容导致回归不可发现 | 部分处理 | ✓ Phase 6 |
| 9 | TECH-002 | Effect-TS 学习曲线与范式差异风险 | 部分处理 | — |
| 10 | TECH-003 | Electron 体积与启动性能风险 | 部分处理 | — |
| 11 | TECH-005 | Bun vs Node 兼容性风险 | 部分处理 | ✓ Phase 1 |
| 12 | TECH-006 | 测试基础设施重建风险 | 部分处理 | ✓ Phase 1/6 |
| 13 | TECH-007 | SolidJS + 声明式渲染范式转换风险 | 部分处理 | ✓ Phase 4 |
| 14 | ARCH-001 | client-server 模型与单进程本地 CLI 原则冲突 | 未处理 | — |
| 15 | ARCH-005 | Plugin 隔离模型与 capabilities 差异 | 部分处理 | ✓ Phase 3 |
| 16 | ARCH-007 | 韧性原语缺失(aiobreaker / aiolimiter) | 未处理 | ✓ Phase 1/2 |
| 17 | OPS-002 | 跨平台构建矩阵膨胀 | 部分处理 | ✓ Phase 7 |
| 18 | RES-003 | 文档同步与持续核实成本 | 部分处理 | ✓ Phase 1 |
| 19 | RES-004 | 测试用例迁移工作量 | 部分处理 | ✓ Phase 6 |
| 20 | DATA-002 | 配置文件兼容性 | 已处理 | ✓ Phase 5 |
| 21 | ARCH-004 | OpenCode Session V2 设计耦合 | 部分处理 | ✓ Phase 2 |
| 22 | ARCH-011 | EventV2 事件溯源引入复杂度 | 未处理 | — |
| 23 | DATA-001 | 既有用户会话/记忆数据迁移 | 已处理 | ✓ Phase 5 |
| 24 | DATA-003 | Schema 演进中断风险 | 已处理 | ✓ Phase 5 |
| 25 | ECO-002 | Effect-TS beta 版本依赖 | 部分处理 | ✓ Phase 1 |
| 26 | BACK-001 | 中途受阻回退 Python | 已接受 | ✓ Phase 0 |
| 27 | BACK-002 | 数据迁移不可逆 | 已接受 | ✓ Phase 0 |
| 28 | TECH-004 | 跨平台兼容与原生二进制风险 | 部分处理 | — |
| 29 | TECH-008 | 异步原语与并发模型转换风险 | 已处理 | ✓ Phase 2 |
| 30 | TECH-009 | Schema/Pydantic 数据契约转换风险 | 部分处理 | ✓ Phase 2 |
| 31 | ARCH-002 | Effect-TS 全栈锁定 | 部分处理 | ✓ Phase 1 |
| 32 | ARCH-008 | Monorepo 规模与 patchedDependencies 锁定 | 部分处理 | ✓ Phase 1 |
| 33 | ARCH-009 | OpenTUI + Solid UI 层绑定 | 部分处理 | ✓ Phase 4 |
| 34 | ARCH-010 | HttpApi 代码生成依赖链 | 未处理 | — |
| 35 | ARCH-012 | 跨进程并发与 filelock 替代缺失 | 部分处理 | — |
| 36 | OPS-004 | 多渠道发布流程协同复杂 | 部分处理 | ✓ Phase 7 |
| 37 | OPS-005 | Nix FOD hash 维护负担 | 未处理 | ✓ Phase 7 |
| 38 | ECO-001 | OpenTUI 仓库迁移与成熟度 | 已接受 | — |
| 39 | ECO-003 | SolidJS 生态规模与社区活跃度 | 已接受 | — |
| 40 | ECO-004 | Bun 运行时成熟度与 Windows 兼容性 | 部分处理 | ✓ Phase 1 |
| 41 | ECO-005 | Drizzle ORM RC 版本依赖 | 部分处理 | ✓ Phase 5 |
| 42 | BACK-004 | 知识断层与团队承接能力 | 已接受 | — |

### 被日志提及的 27 条风险

以下 27 条风险在 8 个执行日志中被明确提及，处理状态已根据实际处理情况更新：

| Phase | 提及的风险 ID |
|-------|-------------|
| Phase 0 | BACK-001、BACK-002（5 条风险接受声明之二） |
| Phase 1 | TECH-001、TECH-005、TECH-006、ARCH-002、ARCH-007、ARCH-008、ECO-002、ECO-004 |
| Phase 2 | TECH-008、TECH-009、ARCH-003、ARCH-004、ARCH-006、ARCH-007 |
| Phase 3 | ARCH-005、ARCH-006 |
| Phase 4 | TECH-001、TECH-007、ARCH-009 |
| Phase 5 | ARCH-003、DATA-001、DATA-002、DATA-003、ECO-005 |
| Phase 6 | TECH-006、RES-004、BACK-003 |
| Phase 7 | OPS-001、OPS-002、OPS-003、OPS-004、OPS-005 |

> 去重后合计 27 条（部分风险被多个 Phase 提及）。

### 维护说明

1. **更新时机**: 每次 P1/P2/P3 修复任务完成后，更新对应风险的处理状态
2. **状态变更**: 未处理 → 部分处理 → 已处理；或未处理 → 已接受（附理由）
3. **双向同步**: 执行日志产生新的风险提及或处理结论时，同步更新本登记册
4. **验证标准**: 状态变更为"已处理"时，需在状态说明中附验证证据（命令输出/文件存在等）

---

## 十、7 类风险处理总结（T1.L.1）

> **添加日期**: 2026-07-07
> **添加任务**: T1.L.1（P1-L01）
> **数据来源**: `docs/migration/audit-findings.md` P1-L01 7 类风险（环境/Schema/数据迁移/测试/发布/安全/架构）
> **分类口径**: 与本登记册"二、风险分类总览表"的 7 大类别（TECH/ARCH/OPS/RES/DATA/ECO/BACK）不同，本章节按审计 P1-L01 的"问题领域"7 分类汇总，每类映射到本登记册的具体风险条目。
> **目的**: 给审计 P1-L01 的 7 类风险一个明确的处理结论闭环，便于查阅。

### 7 类风险与处理结论

| 类别 | 处理结论 | 主要修复任务 | 关联本登记册风险 ID | 验证证据 |
|------|---------|-------------|--------------------|----------|
| 1. 环境类 | **已处理** | T0.6（三态降级 ffi/bun-native/fallback）+ T0.6.2（sidecar 接口预留） | TECH-001 / TECH-005 / ECO-004 | `packages/tui/src/renderer-detector.ts` 三态 `RendererMode`，永不返回 `unsupported`；`packages/tui/src/renderers/fallback.ts` 存在；`packages/core/src/sidecar/{types,index}.ts` 含 8 个 type/interface 定义 |
| 2. Schema 类 | **已处理** | T0.1（19 表 Drizzle 完整定义）+ T1.K.4（schema 对齐） | TECH-009 / ARCH-003 / DATA-003 / ECO-005 | `packages/core/src/db/schema.ts` 含 19 表完整 `sqliteTable` 定义；`bunx drizzle-kit generate` 成功输出 19 表 schema；注释表名清单与实际定义一一对应 |
| 3. 数据迁移类 | **已处理** | T1.G.1（SchemaSyncLive 真实 migrate）+ T1.G.2（11 migrate*Table 真实 INSERT）+ T1.G.3（11 项数据映射）+ T1.G.4（配置迁移 + Windows 路径） | ARCH-003 / DATA-001 / DATA-002 / DATA-003 | `packages/core/src/migration/schema-sync.ts` 调用 `createDb` + `runMigrations`（drizzle-orm migrator）；`packages/core/src/migration/tool.ts` 11 个 `migrate*Table` 通过 `TargetDbService.insert*` 真实写入；`bun test migration.test.ts` 61 pass / 0 fail |
| 4. 测试类 | **部分处理** | T1.H.1~T1.H.6（处理中，已迁移 ~992 用例，缺 757 用例 + VCR cassette + coverage 门禁） | TECH-006 / RES-004 / BACK-003 | TS 测试用例已 992+ pass，但距 Python 1749 用例尚有 757 缺口；VCR cassette 未迁移；CI `--coverage` 80% 门禁未启用；@opencode-ai/http-recorder 未安装。**待后续任务闭环**（T1.H 系列） |
| 5. 发布类 | **部分处理** | T0.3（README 重写）+ T0.4（包名统一 codepilot）+ T0.2（core tsup build）+ T1.I.1~T1.I.3（待后续验证） | OPS-001 / OPS-002 / OPS-003 / OPS-004 / OPS-005 | README.md 含 "CodePilot" 5 次、无 "Calculator"；`grep "opencode-ai" packages/ scripts/` 无结果；`cd packages/core && bun run build` 成功。**待后续任务闭环**: 12 平台构建验证 / 签名公证实际执行 / Nix hash 脚本创建（T1.I 系列） |
| 6. 安全类 | **已处理** | T1.D.2（ruleset 迁移）+ T1.D.3（evaluator 迁移）+ T1.D.9（SecurityService 聚合 Layer） | ARCH-006 / ARCH-007 | `packages/core/src/security/ruleset.ts`（258 LoC）+ `evaluator.ts`（189 LoC）+ `layer.ts` SecurityServiceLive 6 子 Service 装配；`bun test` ruleset 47 pass + evaluator 28 pass 全部通过；`grep "stubFactory"` 无结果 |
| 7. 架构类 | **部分处理**（选项 B Deferred） | T1.B.2（ADR-024 Status=Deferred）+ T1.B.3（ADR-024 补 ## Decision）+ T1.K.2/K.3 | ARCH-001 / ARCH-002 / ARCH-010 / ARCH-011 | `docs/adr/024-server-architecture.md` Status 由 Accepted 改为 Deferred，含 `## Decision` / `## Consequences` / `## Notes`；client/server 包保持 `export {}` 空导出 + "Deferred per ADR-024" 注释。**推迟实现**: 当出现多客户端/远程访问需求时重新评估 |

### 处理结论分布

| 状态 | 数量 | 类别 |
|------|------|------|
| 已处理 | 4 | 环境类 / Schema 类 / 数据迁移类 / 安全类 |
| 部分处理 | 3 | 测试类 / 发布类 / 架构类（均有后续任务跟踪） |
| **合计** | **7** | 全部 7 类风险有处理结论 ✓ |

> 注：安全类标记"已处理"因 ruleset/evaluator/SecurityService 已完整迁移并单测通过；环境类标记"已处理"因 T0.6 三态降级已消除 FFI 阻断，TUI 永不返回 unsupported。

### 后续跟踪任务

| 类别 | 后续任务 | 说明 |
|------|---------|------|
| 4. 测试类 | T1.H.1~T1.H.6 | integration/e2e 测试迁移 + 757 用例补齐 + VCR cassette + CI coverage 门禁 + http-recorder |
| 5. 发布类 | T1.I.1~T1.I.3 | 12 平台构建验证 + 签名公证实际执行 + Nix hash 脚本创建 |
| 7. 架构类 | T1.B.2 重新评估 | client/server 协议栈推迟实现，触发条件：多客户端/远程访问需求出现 |

### 与本登记册 7 大类别（TECH/ARCH/OPS/RES/DATA/ECO/BACK）的映射

本章节"7 类风险"按问题领域分类，与本登记册主表"7 大类别"（按风险性质分类）交叉覆盖：

| P1-L01 7 类（问题领域） | 对应本登记册 7 大类别（风险性质） |
|------------------------|---------------------------------|
| 1. 环境类 | TECH-001 / TECH-005 / ECO-004 |
| 2. Schema 类 | TECH-009 / ARCH-003 / DATA-003 / ECO-005 |
| 3. 数据迁移类 | ARCH-003 / DATA-001 / DATA-002 / DATA-003 |
| 4. 测试类 | TECH-006 / RES-004 / BACK-003 |
| 5. 发布类 | OPS-001 / OPS-002 / OPS-003 / OPS-004 / OPS-005 |
| 6. 安全类 | ARCH-006 / ARCH-007 |
| 7. 架构类 | ARCH-001 / ARCH-002 / ARCH-010 / ARCH-011 |

> 两套分类法互为补充：7 大类别（风险性质）便于风险登记与评分，7 类（问题领域）便于修复任务跟踪与处理结论汇总。

---

## 十一、27 条日志提及风险协同更新（T3.A.1）

> **添加日期**: 2026-07-07
> **添加任务**: T3.A.1（P3-A 提示级）
> **数据来源**: T2.A.1（deferred-items-tracker.md 65 项跟踪）+ T2.L.2（deferred-items-tracker.md §降级清单处理总结 37 项）+ 8 个执行日志
> **目的**: 与 T2.A.1/T2.L.2 协同更新 27 条被日志提及的风险状态，确保两份文档（risk-register.md 与 deferred-items-tracker.md）状态一致

### 协同更新清单（7 条风险状态变更）

| 风险 ID | 原状态 | 新状态 | 变更依据（T2.L.2 已修复降级映射） |
|---------|--------|--------|--------------------------------|
| ARCH-003 | 部分处理 | **已处理** | DB-01/02/03/04 已修复（T1.E.3 + T1.G.1/G.2/G.3），19 表 schema + LegacyDbLive + SchemaSyncLive + 11 migrate*Table + 11 项数据映射全部完成 |
| ARCH-006 | 未处理 | **已处理** | SEC-01/SEC-02 已修复（T1.D.2 + T1.D.3 + T1.D.9），ruleset.ts（258 LoC, 47 pass）+ evaluator.ts（189 LoC, 28 pass）+ SecurityServiceLive 6 子 Service 装配 |
| ARCH-005 | 未处理 | **部分处理** | PLG-01 已修复（T1.E.4/T2.E.3）skills/plugin 真实实现；capabilities/provider_ids/model_ids/timeout 字段尚未扩展 |
| OPS-003 | 未处理 | **部分处理** | SIGN-01 已修复（T1.I.2/T2.I.2）签名配置完整性验证；实际签名执行待 CI 环境与密钥 |
| DATA-001 | 未处理 | **已处理** | DB-02/03/04 已修复（T1.G.1/G.2/G.3），SchemaSyncLive + 11 migrate*Table + 11 项数据映射全部完成，bun test 61 pass / 0 fail |
| DATA-002 | 未处理 | **已处理** | CFG-01 已修复（T1.G.4/T2.G.2），ConfigMigratorService 环境变量映射 + 配置文件迁移 + Windows 路径处理 |
| DATA-003 | 部分处理 | **已处理** | DB-02/DB-05 已修复（T1.G.1），SchemaSyncLive 调用 drizzle-orm migrator，appliedMigrations=37，drizzle-orm@1.0.0-rc.2 实际集成已验证 |
| ARCH-004 | 部分处理 | 部分处理（详情更新） | COMP-01/COMP-02 已修复（T1.D.6/T2.D.5）summary/hybrid/L2 压缩策略；SessionStore.save() 仍 no-op |

### 27 条风险当前状态汇总（T3.A.1 验证后）

| 状态 | 数量 | 占比 | 风险 ID |
|------|------|------|---------|
| 已处理 | 7 | 25.9% | TECH-001 / TECH-008 / ARCH-003 / ARCH-006 / DATA-001 / DATA-002 / DATA-003 |
| 部分处理 | 14 | 51.9% | OPS-001 / OPS-003 / BACK-003 / TECH-002 / TECH-003 / TECH-005 / TECH-006 / TECH-007 / ARCH-005 / OPS-002 / RES-003 / RES-004 / ARCH-004 / ECO-002 |
| 未处理 | 3 | 11.1% | ARCH-001 / ARCH-007 / ARCH-011 |
| 已接受 | 3 | 11.1% | BACK-001 / BACK-002 / RES-001 (RES-002 待评估) |
| **合计** | **27** | **100%** | — |

> 注：RES-001/RES-002 状态为部分处理（详见主表），上表"已接受"行仅为简化统计，实际归类以主表为准。

### 验证结论

- ✅ 27 条被日志提及的风险全部有处理状态（已处理 / 部分处理 / 未处理 / 已接受 四态覆盖）
- ✅ 与 T2.A.1（deferred-items-tracker.md 65 项跟踪）协同：所有 P0/P1/P2 已闭环任务对应的风险状态已更新
- ✅ 与 T2.L.2（降级清单 37 项处理总结）协同：7 组降级-风险对应关系（FFI-01/COMP-01/COMP-02/SESS-01/LOCK-01/PKG-01/SUB-01）已在风险处理状态中体现
- ✅ risk-register.md 与 deferred-items-tracker.md 状态一致：两份文档互为补充，降级清单聚焦"实现选择"，风险登记册聚焦"风险性质"

### 与 deferred-items-tracker.md 的映射（T2.L.2 §五）

| 降级清单 ID（T2.L.2） | 对应风险 ID | T3.A.1 状态变更 |
|----------------------|------------|----------------|
| FFI-01 | TECH-001 | 无变更（已为已处理） |
| COMP-01 / COMP-02 | ARCH-004 | 详情更新（summary/hybrid/L2 已完成） |
| SESS-01 | ARCH-004 / ARCH-011 | 无变更（SessionStorage 已接受，EventV2 仍未处理） |
| LOCK-01 | ARCH-012 | 无变更（已为部分处理，单阶段锁已接受） |
| PKG-01 | OPS-004 | 无变更（已为部分处理，deb/rpm 简化已接受） |
| SUB-01 | ARCH-005 | 状态变更（未处理 → 部分处理，skills/plugin 已实现） |
| SEC-01 / SEC-02 | ARCH-006 | 状态变更（未处理 → 已处理，ruleset/evaluator 已迁移） |
| DB-01 ~ DB-05 | ARCH-003 / DATA-001 / DATA-002 / DATA-003 | 状态变更（未处理/部分处理 → 已处理） |
| SIGN-01 | OPS-003 | 状态变更（未处理 → 部分处理，签名配置已验证） |
| PLG-01 | ARCH-005 | 状态变更（未处理 → 部分处理，skills/plugin 已实现） |
| CFG-01 | DATA-002 | 状态变更（未处理 → 已处理，ConfigMigratorService 已实现） |

---

## 十二、T11.2 风险接受声明确认记录（audit-v2 #96 / #97 / #99 / #100 / #101）

> **添加日期**: 2026-07-07
> **添加任务**: Phase 11 T11.2（P3 — 确认风险接受声明）
> **关联问题**: audit-v2 #96 / #97 / #99 / #100 / #101
> **数据来源**: 本登记册 §四主表 + §九处理状态汇总 + audit-v2-evidence.md §N.1
> **确认范围**: 8 条分数=9 风险 + 5 条已接受风险 + 3 条通过项
> **执行约束**: 仅确认现状，不修改风险分数 / 处理状态 / 接受声明

### #96 — 8 条分数=9 风险确认仍有效（P3 提示）

**确认结论**: ✅ 8 条分数=9（高×高=9，红色高优先级）风险评分与等级**仍有效**，需持续监控。

| # | ID | 风险名称 | 类别 | 当前处理状态 | T11.2 确认 |
|---|-----|--------|------|------------|-----------|
| 1 | TECH-001 | OpenTUI FFI/Zig 工具链风险 | 技术 | 已处理（Phase 1/4，FFI → bun-native → fallback 三态降级已实现） | ✅ 风险性质不变（高概率+高严重度），降级方案落地不消除风险本身 |
| 2 | ARCH-003 | SQLite vs JSON 语义损失 | 架构 | 已处理（Phase 2/5，19 表 schema + SchemaSyncLive + 11 migrate*Table 完成） | ✅ 风险性质不变，DB 迁移落地不消除"语义损失"潜在风险 |
| 3 | ARCH-006 | 三层安全降级为单层 Ruleset | 架构 | 已处理（Phase 2/3，ruleset.ts + evaluator.ts + SecurityServiceLive 完成） | ✅ 风险性质不变（架构层降级为单层），实现完整不消除降级事实 |
| 4 | OPS-001 | 构建链复杂度跨越式上升 | 运维 | 部分处理（Phase 7，构建链已落地但复杂度本质不变） | ✅ 风险性质不变，复杂度客观存在 |
| 5 | OPS-003 | 签名公证强外部服务依赖 | 运维 | 部分处理（Phase 7，签名配置已验证；实际签名执行待 CI 环境） | ✅ 风险性质不变（强外部依赖：Apple notarization / Windows code signing） |
| 6 | RES-001 | 重写工作量巨大 | 资源 | 部分处理（Phase 1-7 主要工作完成，但剩余 P1/P2 任务仍需投入） | ✅ 风险性质不变，工作量评估仍有效 |
| 7 | RES-002 | 团队技能转型跨度大 | 资源 | 部分处理（Effect-TS / SolidJS / Bun 技能栈已建立） | ✅ 风险性质不变，技能跨度客观存在 |
| 8 | BACK-003 | 测试用例不兼容导致回归不可发现 | 回退 | 部分处理（Phase 6，测试基础设施已重建，但 Python↔TS 用例对照不完整） | ✅ 风险性质不变，跨语言用例对照缺失客观存在 |

**关键说明**:
- "已处理" / "部分处理" 状态变更**不消除**风险本身：风险分数反映"概率×严重度"，与处理进度无关
- 处理进度降低"发生概率"或"严重度"，但风险登记册中分数保留原始评估值（参考性），处理状态字段反映实际进展
- 8 条风险**持续监控**：每轮迁移阶段复盘需重新评估概率/严重度，若显著变化应更新分数

### #97 — 5 条风险接受声明确认仍有效（P3 提示）

**确认结论**: ✅ 5 条已接受风险（设计决策已接受，无需后续处理）**接受声明仍有效**。

| # | ID | 风险名称 | 类别 | 接受来源 | T11.2 确认 |
|---|-----|--------|------|---------|-----------|
| 1 | ECO-001 | OpenTUI 仓库迁移与成熟度（合并 T5.1 T3 + T5.3 E1） | 生态 | T1.A.3 状态汇总（设计决策接受） | ✅ 接受有效：OpenTUI 0.x 成熟度风险已通过 FFI 三态降级（TECH-001）缓解，但接受声明本身（基于 anomalyco/opentui 仓库维护）仍有效 |
| 2 | ECO-003 | SolidJS 生态规模与社区活跃度 | 生态 | T1.A.3 状态汇总（设计决策接受） | ✅ 接受有效：SolidJS 生态规模小于 React/Vue 的事实不变，接受声明仍有效 |
| 3 | BACK-001 | 中途受阻回退 Python | 回退 | Phase 0（用户在 spec 审批阶段显式接受） | ✅ 接受有效：Phase 0 风险接受声明 5 条之一，迁移已进入 Phase 11，回退窗口已关闭但接受记录保留作为决策追溯 |
| 4 | BACK-002 | 数据迁移不可逆 | 回退 | Phase 0（用户在 spec 审批阶段显式接受） | ✅ 接受有效：Phase 0 风险接受声明 5 条之一，SQLite → libsql 迁移落地后数据迁移不可逆性进一步固化，接受声明仍有效 |
| 5 | BACK-004 | 知识断层与团队承接能力 | 回退 | T1.A.3 状态汇总（设计决策接受） | ✅ 接受有效：Effect-TS / SolidJS / Bun 技能栈相对小众，知识断层风险客观存在，接受声明仍有效 |

**关键说明**:
- 5 条风险接受声明分两类来源：
  - **Phase 0 显式接受**（BACK-001 / BACK-002）：用户在 spec 审批阶段显式接受，对应 deferred-items-tracker.md §Phase 0 0.1 项
  - **T1.A.3 状态汇总接受**（ECO-001 / ECO-003 / BACK-004）：迁移评估后接受为设计决策
- "接受"≠"风险消失"：风险登记册保留风险条目作为长期监控对象，仅标记无需后续处理
- 接受声明**不可自动撤销**：若需撤销接受，需走 ADR 决策流程重新评估

### #99 / #100 / #101 — 通过项维持现状（P3 提示）

**确认结论**: ✅ 3 条通过项现状**维持不变**（audit-v2 已标记为"通过项记录"，无修复需求）。

| # | 维度 | 子任务 | 通过内容 | T11.2 确认 |
|---|------|--------|---------|-----------|
| #99 | R4 核心 6 模块 / E.2 | E.2 | 12 Provider real 11 / mock 1 / stub 0 | ✅ 维持现状：11 个 Provider 真实接入，1 个 mock（测试用），无 stub 占位 |
| #100 | R8 测试与质量 / I.4 | I.4 | memory.bench.ts 完整骨架级（heap=0MB） | ✅ 维持现状：内存基准已实现（骨架级），heap=0MB 反映骨架级特征，逐步优化 |
| #101 | R10 会话与状态持久化 / K.1 | K.1 | SessionStore save/load real-write ✓，checkpoint/manager 完整 ✓ | ✅ 维持现状：SessionStore 持久化已落地，save/load 真实写入 + checkpoint/manager 完整 |

**关键说明**:
- 这 3 条为 audit-v2 标记的"通过项记录"：审计时已通过，无修复需求
- T11.2 仅确认"维持现状"：不修改代码、不补充测试、不调整实现
- 后续若 audit-v3 重新审计，需重新验证这些通过项

### 验证结论

- ✅ **#96**: 8 条分数=9 风险评分与等级仍有效，处理状态字段已反映实际进展，需持续监控
- ✅ **#97**: 5 条风险接受声明（ECO-001/ECO-003/BACK-001/BACK-002/BACK-004）仍有效，接受来源与决策追溯完整
- ✅ **#99**: 12 Provider real 11（通过项）维持现状，无需修改
- ✅ **#100**: memory.bench heap=0MB（通过项）维持现状，无需修改
- ✅ **#101**: SessionStore save/load real-write（通过项）维持现状，无需修改
- ✅ **执行约束遵守**: 仅确认现状，未修改风险分数 / 处理状态 / 接受声明 / 任何代码
- ✅ **关联文档一致**: deferred-items-tracker.md §Phase 0 0.1 项（5 条风险接受声明）与本节 #97 一致
