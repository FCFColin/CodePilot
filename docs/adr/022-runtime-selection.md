# ADR-022: 运行时选型(Bun vs Node.js vs 双栈)

> **Status**: Accepted
> **Date**: 2026-07-06

## Context

本 ADR 处理 CodePilot 从 Python 单进程 CLI 迁移至 TS 全栈架构过程中的运行时选型决策。本 ADR 是 ADR-023(OpenTUI 原生渲染器依赖策略)的上游决策——ADR-023 在 Option 1/2 中显式标注"详见 ADR-022"以承接 Bun 与 Electron Node.js 张力问题。

### 1. 现状

CodePilot 当前是 Python 3.11+ 单进程 CLI(详见 ADR-008 Rich + prompt_toolkit 选型)。迁移目标为 OpenCode 风格架构:TypeScript 全栈 + Monorepo + OpenTUI 渲染 + Electron 桌面端。OpenCode 主仓库以 Bun 为运行时基础(详见 T2.1 §一.1:`packageManager: bun@1.3.14`;T2.12 §二:`Bun.build({ compile })` 产出 standalone 二进制;T2.12 §三:Turbo 任务编排基于 `bun run`)。

### 2. 约束

- **OpenCode 主仓库使用 Bun**(详见 T2.1/T2.12):Bun 兼具 JavaScript runtime + 包管理器 + 构建器三重角色。根 `package.json` 通过 `packageManager: "bun@1.3.14"` 字段锁定版本,T2.12 §二.3 描述 CI 通过 `oven-sh/setup-bun` action 按 `package.json` 字段提取版本号安装。
- **OpenTUI 原生渲染器需要 FFI**(详见 T2.5 §一/§二):OpenTUI `platform/ffi.ts` 通过 runtime 检测同时支持两条路径——Bun 使用 `bun:ffi` 内置模块无 flag;Node.js 使用 `node:ffi` 实验性模块需 `--experimental-ffi` flag(Added in v26.1.0,Stability: 1 - Experimental)。`@opentui/core` v0.4.3 的 `package.json` `engines` 字段仅声明 `"bun": ">=1.3.0"`,未声明 Node 版本(详见 T2.5 §三.5)。
- **Electron 内嵌 Node.js**(详见 T2.6):Electron 主进程与 `utilityProcess` 是 Node.js 环境,不内嵌 Bun。T2.12 §六.3 显示 `build-electron` job 矩阵通过 `electron-builder` 产出 dmg/nsis/AppImage/deb/rpm,Electron 与 Node.js 原生兼容。
- **Tauri 时代已反向迁移到 Electron**(详见 T2.6):OpenCode 桌面端选择 Electron 已验证,T2.5 §四.4 评估 Tauri+Rust 方案后用户倾向 Electron,理由为"全部代码已是 TS,Rust 层无性能优势"。

### 3. 张力点

- **Bun 与 Node.js 在 FFI 实现上存在差异**(T2.5 §一/§二.3):
  - Bun FFI 内置无 flag,`bun:ffi` 为 GA(详见 T2.5 §一.2)。
  - Node.js `node:ffi` 需 `--experimental-ffi` flag,`Stability: 1 - Experimental`,Added in v26.1.0,API 可能变更或移除(详见 T2.5 §一.2/§一.4)。
  - OpenTUI 在 Node.js 下有 6 项功能限制(T2.5 §二.3 / §五.2,源码 `platform/ffi.ts` 第 129-141 行显式列出):无 threadsafe callbacks、不支持 N-API FFI 类型、不支持 ptr overrides、不规范化 string 返回值(标注 "yet")、不支持 usize(标注 "yet")、指针参数类型受限。
  - OpenTUI `runtime-plugin*` 入口点在 Node.js 下直接抛出 "is Bun-only and is not available in Node.js" 错误(T2.5 §五.2)。
- **Node.js 26 在 2026-07 仍处于 Current 阶段,未进入 LTS**(T2.5 §一.1):LTS 晋升通常在每年 10 月下旬。当前生产 LTS 为 Node.js 22/24 系列。采用 Node.js 26 接受其 Current 阶段无 LTS 兼容性保证的风险。
- **Electron 内嵌 Node.js,与 Bun 不原生兼容**:Electron 主进程是 Node.js 环境,若 TUI 与 Desktop 共享 server 代码,运行时统一性问题突出。Bun 不被 Electron 原生支持,需通过 sidecar 子进程模式引入 Bun 编译产物。
- **OpenCode 构建链对 Bun 强依赖**(T2.12 §二.2):`Bun.build({ compile: { target: bun-${os}-${arch} } })` 产出嵌入 Bun 运行时的 standalone 二进制;`packages/opencode/script/build.ts` 覆盖 12 个目标平台(3 OS × 多 arch × glibc/musl × avx2/baseline)。`bunfig.toml` 的 `minimumReleaseAge = 259200`(3 天冷却)与 `exact = true` 等 Bun 专属配置无法直接迁移到 npm/pnpm。

## Options

### Option 1: 仅 Bun(主进程 + TUI)+ Electron Node.js sidecar

- **主进程**:Bun runtime(`Bun.build({ compile })` 产出 standalone 二进制)。
- **TUI**:Bun + OpenTUI(`bun:ffi` 路径,无 flag)。
- **Desktop**:Electron(内嵌 Node.js 主进程)+ Node.js sidecar 进程承载 Bun 编译的 server 二进制。

**优势**:
- 与 OpenCode 主仓库完全一致(T2.1 §一.1:`packageManager: bun@1.3.14`;T2.12 §二.2:`Bun.build({ compile })` 构建链)。
- Bun 构建速度快,`compile` 模式产出无运行时依赖的 standalone 二进制(T2.12 §二.2)。
- Bun FFI 内置无 flag,无 `Stability: 1` 实验性风险(T2.5 §一.2)。
- 无 Node FFI 后端的 6 项功能限制与 `runtime-plugin*` Bun-only 错误(T2.5 §五.2)。
- 与 ADR-023 Option 1(Bun 路径)天然契合。

**劣势**:
- Electron 主进程是 Node.js,需 Node.js sidecar 启动 Bun 编译的 server,进程间通信复杂度上升(IPC 序列化开销、生命周期管理)。
- Bun sidecar 在 Electron 打包中需额外配置(electron-builder 需包含 Bun 二进制作为资源)。
- Bun 与 Node.js 双 runtime 共存,构建链需同时维护 Bun compile 矩阵(12 目标,详见 T2.12 §二.2)与 Electron 矩阵(6 目标,详见 T2.12 §六.3)。
- Bun 在某些企业环境受限(企业策略禁用 Bun,仅允许 Node.js LTS)。

### Option 2: 仅 Node.js 26+(主进程 + TUI + Desktop)

- **主进程**:Node.js 26+(`--experimental-ffi` flag 启用 `node:ffi`)。
- **TUI**:Node.js + OpenTUI(`node:ffi` 实验性路径)。
- **Desktop**:Electron + 内嵌 Node.js(无需 sidecar,主进程直接加载 server)。

**优势**:
- 单一 runtime,无 sidecar 复杂度,无 IPC 序列化开销。
- Electron 与 Node.js 原生兼容,主进程直接 `require` server 代码。
- Node.js LTS 支持(待 2026-10 Node.js 26 进入 LTS 后;当前为 Current 阶段,详见 T2.5 §一.1)。
- 企业环境无 Bun 受限问题。

**劣势**:
- OpenTUI 在 Node.js 下有 6 项功能限制(T2.5 §二.3 / §五.2):无 threadsafe callbacks、不支持 N-API FFI 类型、不支持 ptr overrides、不规范化 string 返回值、不支持 usize、指针参数类型受限。
- `node:ffi` 是 `Stability: 1 - Experimental`,API 可能变化或移除,无向后兼容性保证(T2.5 §一.2/§一.4)。
- Node.js 26 在 2026-07 仍 Current,未进入 LTS(LTS 晋升通常 2026-10 下旬,详见 T2.5 §一.1),生产环境接受无 LTS 兼容性保证风险。
- `runtime-plugin*` 入口点在 Node.js 下直接抛出 Bun-only 错误(T2.5 §五.2),若 CodePilot 使用这些入口点则 Node 路径不可行。
- 与 OpenCode 主仓库 Bun 不一致:无法复用 `Bun.build({ compile })` standalone 二进制构建链(T2.12 §二.2),需改用 Node.js 的 esbuild/rollup 等打包工具,丢失 Bun compile 的 standalone 特性。
- OpenTUI `engines` 字段仅声明 Bun ≥ 1.3.0(T2.5 §三.5),Node 路径属非官方声明支持路径,后续版本可能不再维护 Node FFI backend。

### Option 3: Bun + Node.js 双栈(Bun 主进程 + Node.js Desktop)

- **主进程**:Bun(运行 server + TUI,`bun:ffi` 路径)。
- **TUI**:Bun + OpenTUI(完整功能,无 6 项限制)。
- **Desktop**:Electron + Node.js 主进程 + Bun sidecar(与 Option 1 的 Desktop 部分相同)。

**优势**:
- TUI 与 OpenCode 主仓库一致(Bun),无 Node FFI 6 项限制与 `runtime-plugin*` 错误(T2.5 §五.2)。
- Desktop 沿用 Electron 已有架构(T2.6 已验证 Electron 选型),无需引入新桌面框架。
- 与 OpenCode 主仓库 Bun + sidecar 模式接近(OpenCode 桌面端同样通过 Electron + Bun 编译产物 sidecar 实现,详见 T2.12 §六.3 `build-electron` job)。

**劣势**:
- 双 runtime 共存,构建链复杂:需同时维护 Bun compile 12 目标矩阵(T2.12 §二.2)与 Electron 6 目标矩阵(T2.12 §六.3),CI 矩阵任务数上涨。
- Bun sidecar 在 Electron 中的部署复杂:需通过 `electron-builder` 的 `extraResources` 或类似机制打包 Bun 二进制,跨平台签名验证需覆盖 Bun 产物(T2.12 §七.4 已有 Windows/macOS 签名流程)。
- 与 OpenCode 主仓库 Bun + sidecar 模式接近但非完全一致:OpenCode 桌面端 sidecar 加载的是 Bun compile 产物,CodePilot 需自行验证 sidecar 通信协议(stdin/stdout pipe vs IPC vs HTTP socket)。
- 双栈技术债长期存在:团队需同时维护 Bun 与 Node.js 两套运行时知识,依赖锁文件需处理 Bun `bun.lock` 与 Node `package-lock.json` 的兼容性。

### Option 4: 等待 Bun 支持 FFI 兼容或 OpenTUI 移除 Node.js 依赖

- 暂缓 TUI 迁移,先迁移 server 层(无 OpenTUI 依赖的部分)。
- 等 OpenTUI 提供 Bun-only 路径稳定声明,或 Bun 实现 Node.js FFI 兼容层,或 Node.js 26 进入 LTS(2026-10 后)。

**优势**:
- 最终目标为单 runtime,无双栈技术债。
- 避免 2026-07 当前 Node.js 26 Current 阶段的风险(T2.5 §一.1)。
- 避免 `node:ffi` Stability: 1 实验性 API 的兼容性风险(T2.5 §一.2)。

**劣势**:
- 阻塞 TUI 迁移:TUI 是 CodePilot 用户反馈的核心痛点(详见 ADR-021 上下文),暂缓迁移与用户诉求冲突。
- 无路线图承诺:T2.5 §四.3 明确"本次调研未在 OpenTUI 仓库 README、issues、roadmap 中发现移除 FFI 依赖的规划",OpenTUI 核心定位是"native terminal UI core written in Zig",移除 FFI 与项目目标相反。
- 反向趋势:T2.5 §四.3 指出 OpenTUI 2026 年发展方向是深化原生集成(新增 native renderable、audio engine、tree-sitter 集成),而非减少 FFI 依赖。
- 阻塞期长度不确定:等待策略缺乏依据,极可能永远无法兑现(T2.5 §四.3 风险评估)。

## Consequences

### 短期(0-3 个月)

- **Option 1**:立即可启动 TUI 迁移,复用 OpenCode 主仓库 Bun 构建链(T2.12 §二.2);但需解决 Electron sidecar 架构(IPC 协议、生命周期管理、打包资源集成),Electron 打包配置改动量大。
- **Option 2**:需评估 6 项 FFI 限制是否影响 TUI 功能完整性(特别是 threadsafe callbacks 与 string 返回值规范化,详见 T2.5 §五.2);需验证 `runtime-plugin*` 入口点是否被 CodePilot 使用;需接受 `Stability: 1` 实验性 API 风险与 Node.js 26 Current 阶段无 LTS 保证。
- **Option 3**:需设计双栈构建链,Bun compile 矩阵与 Electron 矩阵并行维护,CI 成本上涨 60%+(T2.12 §九.2 评估 OpenCode CI 矩阵规模已为 15+ 跨平台 job);需验证 Bun sidecar 在 Electron 中的打包与签名流程。
- **Option 4**:TUI 迁移阻塞,与 ADR-021 用户痛点(无 TUI 是头疼问题)冲突;server 层迁移可独立推进,但 TUI 层与 server 层的接口契约无法在 TUI 阻塞期验证。

### 长期(6-12 个月)

- **Option 1**:与 OpenCode 主仓库对齐,长期可复用其 Bun 构建链演进(T2.12 §二.2 `compile.target` 内嵌 Bun 运行时);但 Electron 架构需维持 sidecar 模式,sidecar 通信协议成为长期维护点。
- **Option 2**:与 OpenCode 主仓库不一致,需自行维护 Node.js 打包链(丢失 Bun compile standalone 特性);Node.js 26 在 2026-10 进入 LTS 后稳定性风险下降,但 OpenTUI 是否持续维护 Node FFI backend 仍是未知数(T2.5 §五.2 engines 字段仅声明 Bun);若 OpenTUI 后续回归 Bun-only,Option 2 路径被切断。
- **Option 3**:双栈技术债长期存在,团队需同时维护 Bun 与 Node.js 知识;Bun 与 Node.js 版本升级需协同(如 Bun 升级需验证 Node.js sidecar 兼容性)。
- **Option 4**:阻塞期长度不确定(T2.5 §四.3),若 OpenTUI 持续深化原生集成则等待策略永不可兑现;阻塞期内 TUI 痛点持续存在,可能被迫紧急重构(ADR-021 Option 1 风险评估)。

## Decision

Option 3: Bun+Node 双栈

Bun 主进程提供 fast install/build/standalone compile,Node 26+ 作为 FFI 子进程解锁 OpenTUI 原生渲染。双运行时复杂度通过 sidecar 模式隔离。

## References

- T2.1 Monorepo 结构与包依赖分析(`docs/migration/sections/T2.1-monorepo-structure.md`)
- T2.5 OpenTUI 原生渲染器工具链专项分析——关键风险(`docs/migration/sections/T2.5-opentui-ffi-zig.md`)
- T2.6 Electron 桌面集成分析(`docs/migration/sections/T2.6-*.md`)
- T2.12 构建与发布流程分析(`docs/migration/sections/T2.12-build-release.md`)
- [ADR-023: OpenTUI 原生渲染器依赖策略](`docs/adr/023-opentui-native-renderer.md`)
- [OpenCode Bun FFI 文档](https://bun.sh/docs/api/ffi)
- [Node.js 26 FFI 文档](https://nodejs.org/api/ffi.html)
