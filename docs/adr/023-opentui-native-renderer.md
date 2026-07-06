# ADR-023: OpenTUI 原生渲染器依赖策略

> **Status**: Accepted
> **Date**: 2026-07-06

## Context

本 ADR 基于 T2.5 OpenTUI 原生渲染器工具链专项分析(详见 `docs/migration/sections/T2.5-opentui-ffi-zig.md`)。所有事实陈述均引用 T2.5 对应章节,本 ADR 不重复核实流程。

### 1. 现状

OpenTUI 是 OpenCode 的 TUI 渲染框架,基于 SolidJS + 原生 FFI 调用 Zig 编译的 dylib(`libopentui.{so|dll|dylib}`)。`@opencode-ai/tui` v1.17.13 通过 `@opentui/core`、`@opentui/solid`、`@opentui/keymap` 间接依赖 OpenTUI 原生路径(共 82 处 import,详见 T2.5 §二.1)。本地源码核实结论:`@opencode-ai/tui` 自身代码不直接调用 FFI,FFI 依赖完全封装在 `@opentui/core` 内部(详见 T2.5 §二.1 结论)。

OpenTUI v0.4.3(2026-07-04)通过 `platform/ffi.ts` 抽象层同时支持两种 FFI 后端:

- **Bun**:使用 `bun:ffi` 内置模块,无 flag 要求(Bun ≥ 1.3.0)。
- **Node.js**:使用 `node:ffi` 实验性模块(`Stability: 1 - Experimental`,Added in v26.1.0,需 `--experimental-ffi` flag,需 Node.js ≥ 26.1.0)。

### 2. 关键风险(详见 T2.5)

| 编号 | 风险项 | 来源 |
|-----|-------|------|
| R1 | Node.js 26.1.0 引入 `node:ffi`(Stability: 1 - Experimental),截至 2026-07 仍 Current 未 LTS(LTS 晋升通常 2026-10 下旬) | T2.5 §一.1 / §一.2 |
| R2 | OpenTUI 同时支持 Bun(`bun:ffi` 内置)与 Node.js(`node:ffi` 实验性),但 `package.json` engines 仅声明 Bun ≥ 1.3.0,Node 路径属非官方声明支持 | T2.5 §三.5 / §五.2 |
| R3 | Node FFI 后端有 6 项功能限制:无 threadsafe callbacks、不支持 N-API FFI 类型、不支持 ptr overrides、不规范化 string 返回值(标注 "yet")、不支持 usize(标注 "yet")、指针参数类型受限 | T2.5 §二.3 / §五.2 |
| R4 | Zig 0.15.2(由 `.zig-version` 锁定)仅源码构建场景需要,运行时已通过 npm `optionalDependencies` 发布 8 平台预编译 dylib | T2.5 §三.1 / §三.3 |
| R5 | 降级路径不存在:渲染器强依赖 FFI,`OTUI_NO_NATIVE_RENDER` 仅调试用(不输出 ANSI),非可用纯 JS 降级 | T2.5 §四.1 |
| R6 | OpenTUI 仓库已从 `sst/opentui`(2025-11-14 v0.1.44 后归档)迁移至 `anomalyco/opentui`(2026-07-04 v0.4.3, 12.3k stars) | T2.5 引言 / §七.8 |
| R7 | `runtime-plugin*` 入口点在 Node.js 下直接抛出 "is Bun-only and is not available in Node.js" 错误 | T2.5 §五.2 |
| R8 | OpenTUI v0.4.x 仍为 0.x 阶段,API 本身不保证稳定;且 2026 年发展方向是深化原生集成而非减少 FFI 依赖 | T2.5 §四.3 |

### 3. 替代方案评估(详见 T2.5 §四)

- **纯 JS 模式**(T2.5 §四.1):不可用。渲染器、文本缓冲、事件总线、原生 Renderable 全部强依赖 FFI 调用 Zig dylib,OpenTUI 不提供纯 JS 渲染器。
- **Ink/React**(T2.5 §四.2):需重写 `@opencode-ai/tui` 现有 80+ 个 .tsx 组件(来源:本地 LS 结果),迁移规模与"重写 TUI 层"等同。Ink 为纯 JS,无 FFI/Zig 依赖,GitHub 25k+ stars,稳定性高于 OpenTUI。
- **Tauri+Rust**(T2.5 §四.4):用户已倾向 Electron,理由为"全部代码已是 TS,Rust 层无性能优势"。该理由在"OpenCode 不引入新语言"层面成立,但若 OpenTUI 仍需 FFI 调用 Zig dylib,Electron 方案无法回避 Zig 依赖,只是把 Rust 替换为 Zig。

## Options

### Option 1: Bun 路径(完整 OpenTUI 功能)

使用 Bun runtime + OpenTUI 官方支持路径(`bun:ffi` 内置无 flag)。Zig 仅构建期依赖,运行时通过 npm `optionalDependencies` 拉取预编译 dylib(8 平台,Linux x64/arm64 glibc+musl、macOS x64/arm64、Windows x64/arm64)。

**优势**:
- 与 OpenCode 主仓库完全一致(OpenTUI engines 字段声明 Bun ≥ 1.3.0,为官方首选 runtime)
- 无 `Stability: 1` 实验性 API 风险(`bun:ffi` 为 GA)
- 完整 OpenTUI 功能(60fps 渲染、原生 Renderable、原生音频、MacOSScrollAccel)
- Zig 仅构建期依赖,最终用户与 CI 不需要 Zig(T2.5 §三.4)
- 无 Node FFI 后端的 6 项功能限制(T2.5 §五.2)
- 无 `runtime-plugin*` 入口点 Bun-only 错误(T2.5 §五.2)

**劣势**:
- Bun 与 Electron 内嵌 Node.js 有张力(详见 ADR-022)
- Bun 在某些企业环境受限(企业策略禁用 Bun)
- OpenTUI 仓库已从 `sst/opentui` 迁移至 `anomalyco/opentui`,生态稳定性待观察(T2.5 §七.8)
- OpenTUI v0.4.x 仍为 0.x 阶段,API 不保证稳定(T2.5 §四.3)

### Option 2: Node.js 26+ + node:ffi 实验性

使用 Node.js 26+ + `--experimental-ffi` flag 启用 `node:ffi`。Electron 内嵌 Node.js 与此路径自然契合。

**优势**:
- 与 Electron 内嵌 Node.js 一致,无 sidecar/Bun 子进程复杂度
- Node.js 进入 LTS 后(预计 2026-10 下旬)获得 LTS 支持(T2.5 §一.1)
- OpenTUI 已为 Node 实现完整 FFI backend(T2.5 §二.3 platform/ffi.ts 第 162-168 行)

**劣势**:
- OpenTUI 在 Node.js 下有 6 项功能限制(T2.5 §五.2,详见 R3)
- `node:ffi` Stability: 1 实验性,API 可能变更或移除,无向后兼容性保证(T2.5 §一.2 / §一.4)
- engines 字段未声明 Node,属非官方支持路径(T2.5 §三.5)
- 2026-07 Node.js 26 仍 Current,未进入 LTS(T2.5 §一.1)
- 启动必须传 `--experimental-ffi` flag,Permission Model 下还需 `--allow-ffi`(T2.5 §一.2)
- `runtime-plugin*` 入口点在 Node 下直接抛错(T2.5 §五.2,详见 R7),需评估 CodePilot 是否使用这些入口
- 平台支持限制:`ffi.dlopen(null)` 在 Windows 不支持;bundled libffi 在 s390x/mips/ppc64 部分目标不支持(T2.5 §一.4)

### Option 3: 切换到 Ink/React(放弃 OpenTUI)

用 Ink + React 替代 OpenTUI,纯 JS 实现,彻底消除 FFI/Zig 工具链依赖。

**优势**:
- 无 FFI/Zig 工具链依赖
- Stability: GA(Ink GitHub 25k+ stars,广泛用于 GitHub CLI 等)
- Ink 生态成熟,稳定性高于 OpenTUI v0.4.x(T2.5 §四.2)
- Node.js LTS 即可使用,无实验性 API 风险

**劣势**:
- 重写 80+ 个 .tsx 组件,工作量巨大(T2.5 §四.2,迁移规模与"重写 TUI 层"等同)
- 失去 OpenTUI 60fps 原生渲染、原生 Renderable、原生音频、MacOSScrollAccel 等特性(T2.5 §二.3 功能依赖清单)
- 与 OpenCode 主仓库不一致,长期同步成本高
- SolidJS → React 范式切换,组件重写非纯机械转换
- Ink 在大量并发更新场景下性能低于 OpenTUI 原生渲染器(T2.5 §四.2)

### Option 4: 等待 OpenTUI 官方声明 Node 支持 + Node 26 进入 LTS

暂缓 TUI 迁移,先迁移 server 层。等 OpenTUI 官方在 engines 字段声明 Node 支持 + Node 26 进入 LTS(预计 2026-10 下旬)。

**优势**:
- 最终获得 Stability: GA 路径(Node 26 LTS + OpenTUI 官方 Node 支持)
- 与 Electron 内嵌 Node.js 一致
- 避免当前使用非官方支持路径的风险

**劣势**:
- 阻塞 TUI 迁移,阻塞期长度不确定
- 无 OpenTUI 路线图承诺移除 Node FFI 限制(T2.5 §四.3 明确"未在仓库 README、issues、roadmap 中发现'移除 FFI 依赖'的规划",且 OpenTUI 核心定位是 "native terminal UI core written in Zig",移除 FFI 与项目目标相反)
- 6 项 FFI 限制可能不修复(2 项标注 "yet" 暗示未来可能修复,但无承诺)
- OpenTUI 是否会持续维护 Node FFI backend 仍是未知数——若官方回归 Bun-only,Option 2/4 路径可能被切断

### Option 1: FFI+Zig 全量(Bun 路径,完整 OpenTUI 功能)

采用 FFI+Zig 全量路径实现完整 OpenTUI 功能。与 ADR-022 Bun+Node 双栈配合,Bun 主进程通过 Node 26+ 子进程承载 node:ffi 调用 Zig 原生渲染器。不降级、不混合,确保 OpenTUI 全部特性可用。接受 T1(FFI/Zig 双高)风险,换取最佳渲染性能与完整功能。

## References

- T2.5 OpenTUI 原生渲染器工具链专项分析(关键风险):`docs/migration/sections/T2.5-opentui-ffi-zig.md`
- [OpenTUI 仓库 anomalyco/opentui](https://github.com/anomalyco/opentui)(v0.4.3, 2026-07-04)
- [Node.js 26 FFI 文档](https://nodejs.org/api/ffi.html)(Stability: 1 - Experimental, Added in v26.1.0)
- [Bun FFI 文档](https://bun.sh/docs/api/ffi)
- ADR-022: Bun 与 Electron 共存策略(若已存在)
