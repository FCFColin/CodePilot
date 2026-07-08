# ADR-026: 桌面端策略选型(Electron vs Tauri vs 仅 TUI vs 延后桌面)

> **Status**: Accepted
> **Date**: 2026-07-06
> **Tags**: migration, desktop, electron, tauri

## Context

本 ADR 处理 CodePilot 从 Python 单进程 CLI 迁移至 TS 全栈架构过程中,桌面端分发形态的选型决策。本 ADR 是 [ADR-022 运行时选型](./022-runtime-selection.md)在桌面侧的下游决策——ADR-022 Option 1/3 显式涉及 Electron 内嵌 Node.js 与 Bun sidecar 共存问题;同时也是 [ADR-023 OpenTUI 原生渲染器策略](./023-opentui-native-renderer.md)的并行决策——OpenTUI 在 Tauri WebView 下的渲染兼容性是本 ADR 的一个评估维度。所有事实陈述均引用 T2.6 对应章节,本 ADR 不重复核实流程。

### 1. 现状

**CodePilot 现状**: 当前为 Python 3.11+ 单进程 CLI(详见 ADR-008 Rich + prompt_toolkit 选型),无桌面端分发形态。TUI 渲染基于 Rich + prompt_toolkit 命令式渲染,无 GUI 壳。

**OpenCode 桌面端现状**(详见 [T2.6](../migration/sections/T2.6-electron-desktop.md),核实日期 2026-07-06,核实方法为本地源码核实 `opencode-temp/repo/packages/desktop/` + WebSearch):

- **包身份**: `@opencode-ai/desktop` v1.17.13(已发版,非 0.x 预研),位于 `packages/desktop`,在 monorepo 中作为 29 个直接子包之一(详见 [T2.1](../migration/sections/T2.1-monorepo-structure.md) §2.1)。runtime 仅依赖 Electron 全家桶(electron、electron-builder、electron-vite、electron-updater、electron-store、electron-log、electron-context-menu、electron-window-state)+ `marked`;UI 通过 devDep 引入 `@opencode-ai/app` + `@opencode-ai/ui`(workspace 包)。
- **运行时版本**: Electron `42.3.3`,electron-builder `26.15.2`,electron-vite `^5`。
- **三进程架构**: Electron 主进程 + `utilityProcess.fork` 内嵌 sidecar(通过 `virtual:opencode-server` vite 虚拟模块在构建时把 `packages/opencode` 编译产物打包进来,**非外部子进程**)+ SolidJS 渲染进程。源码路径 `src/main/index.ts`、`src/main/sidecar.ts`、`src/main/server.ts`。
- **通信方式**: 两层通信——(1) 渲染进程 ↔ 服务端走 HTTP fetch 到 `http://127.0.0.1:<port>`,Basic Auth(`opencode:<randomUUID>`),CORS 配置为自定义协议 `oc://renderer`;(2) 渲染进程 ↔ 主进程走标准 Electron IPC,`src/main/ipc.ts` 注册约 50 个 `ipcMain.handle`(涵盖文件选择、存储、窗口、自动更新、剪贴板、通知、WSL、菜单、日志 8 类)。
- **打包配置**: `electron-builder.config.ts` 三通道(dev/beta/prod,appId `ai.opencode.desktop.{dev,beta,}`)× 三平台(macOS dmg+zip with hardenedRuntime+notarize、Windows nsis with GitHub Actions 签名、Linux AppImage+deb+rpm)。注册深链协议 `opencode://`。`extraResources.native/` 打包 `@lydell/node-pty` 平台二进制 + `mac_window.node`。
- **历史反证——OpenCode 已从 Tauri 反向迁移到 Electron**: 源码 `src/main/migrate.ts` 含完整的 Tauri → Electron 数据迁移逻辑(`TAURI_MIGRATED_KEY`、`tauriDir(id)` 按 OS 解析 Tauri .dat 文件路径、`migrateFile` 读取 .dat 写入 electron-store);`src/renderer/webview-zoom.ts` 顶部保留 Tauri Programme 版权头;`icons/README.md` 标题仍为 "Tauri Icons";`scripts/finalize-latest-json.ts` 仍调用 `bunx @tauri-apps/cli signer sign`。WebSearch 印证:OpenCode 团队 2026 年 4 月公开博客声明桌面端从 Tauri v2 迁移到 Electron,迁移分水岭版本为 `v1.14.34`,当前 `1.17.13` 已迁移 3 个小版本以上。
- **OpenCode 团队陈述的三个迁移理由**(T2.6 §2.3,来源为 OpenCode 源码 + 2026 年 4 月公开博客):
  1. **WebKit 与 Chromium 渲染差异**: 桌面端 UI 是从 Web 版移植,在 Chrome 调试好的样式在 macOS WKWebView / Linux WebKitGTK 上反复出现样式偏移、滚动卡顿、字体渲染差异,维护成本持续。
  2. **Tauri sidecar 子进程不稳定**: Tauri 时代 sidecar 是外部 CLI 子进程,启动有白屏等待,Windows 上子进程偶发崩溃未根治。迁移后改为 Electron `utilityProcess.fork` 内嵌 sidecar,sidecar 代码通过 `virtual:opencode-server` 直接打包,不再是外部进程。
  3. **Rust 优势在这个项目里发挥不出来**: OpenCode 核心是 TypeScript,Tauri 的 Rust 层退化为空壳。团队明确表示"真正要把 Rust 的优势用上,除非把整个核心和服务器用 Rust 重写,但目前这不现实"。

### 2. 用户倾向理由核实

**用户理由**: "全部代码已是 TypeScript,Rust 层无性能优势"

**核实结论**(T2.6 §2.1): 理由成立,且有 OpenCode 自身的迁移实践作为独立印证。OpenCode 的 Tauri 时代 Rust 层只负责窗口管理 + IPC 桥接,核心计算仍在 Node/Bun 中,这与 CodePilot 的情况结构相同——若核心逻辑是 TS,Rust 层就退化为壳,其内存安全与零成本抽象的优势无法兑现。

**注意**: 用户倾向理由的成立是 Decision 的输入之一。本 ADR 独立列出所有候选方案的优劣势,最终决策见 Decision 章节。

### 3. 决策约束

- 本 ADR 是 T7.5 桌面端策略预研,Options 与 Consequences 章节列出所有候选方案优劣势,Decision 见下文。
- 本 ADR 不夹带"建议 Electron"或"不建议 Tauri"倾向。所有优劣势基于 T2.6 已核实的事实陈述。
- 本 ADR 与 ADR-022(运行时)、ADR-023(OpenTUI 渲染器)、ADR-025(客户端协议)存在关联,详见各 Option 中的交叉引用。

## Options

### Electron vs Tauri 对比表

依据 T2.6 §2.2 详细对比表,选取 8 个核心维度精简呈现(数值为典型值,非精确测量):

| 维度 | Electron | Tauri |
|-----|---------|-------|
| **安装包体积** | 较大(macOS dmg ~150MB,Windows nsis ~100-200MB,Linux AppImage ~100MB+,见 T5.1 风险 T4) | 较小(典型 5-20MB,共享系统 WebView) |
| **内存占用** | 较高(典型 150-300MB 起,多窗口 + utility 进程叠加) | 较低(典型 50-150MB,共享系统 WebView) |
| **启动时间** | 较慢(Chromium 冷启动 + Node runtime,典型 1-3 秒) | 较快(系统 WebView 已预热,典型 0.3-1 秒) |
| **工具链** | TypeScript 全栈(主进程 + 渲染进程 + preload),无新语言引入 | Rust(后端)+ TS(前端),需 tauri-bindings 跨语言,引入 Rust 工具链 |
| **跨平台一致性** | 高(各平台都是同一 Chromium 版本,渲染结果一致) | 中(macOS WKWebView / Windows WebView2 / Linux WebKitGTK 三套,渲染差异显著,见 T2.6 §2.3 OpenCode 迁移理由 1) |
| **与 TS 栈契合度** | 原生(主进程 TS → 编译为 JS,类型完整;与 ADR-022 Node.js 路径天然兼容) | 需 `tauri-bindings` 自动生成 TS 类型,跨语言边界;Rust 与 TS 双语言栈 |
| **社区活跃度** | 极高(electron npm 周下载 ~300 万,GitHub 115k+ stars,electron-updater / electron-builder / electron-store 全套现成) | 较高(tauri npm 周下载 ~30 万,GitHub 90k+ stars,但桌面端周边偏少) |
| **打包链复杂度** | 中(electron-builder 配置成熟,OpenCode 已验证 dev/beta/prod 三通道 × 三平台矩阵,见 T2.6 §1.5) | 高(需维护 Rust 工具链 + tauri.conf.json + sidecar 集成,OpenCode 已放弃) |
| **Node 模块支持** | 原生(`node-pty`、`@parcel/watcher`、`electron-store` 等直接可用) | 受限(需通过 Rust 调用或 sidecar,无法直接 import Node 模块) |
| **sidecar 集成** | `utilityProcess.fork` 内嵌(OpenCode 已采用,sidecar 通过 `virtual:opencode-server` 打包,非外部进程) | 外部子进程(OpenCode Tauri 时代因启动白屏 + Windows 崩溃已放弃,见 T2.6 §2.3) |
| **自动更新** | `electron-updater`(成熟,GitHub Releases 直发,OpenCode 已采用) | `tauri-plugin-updater`(可用,签名机制不同) |
| **调试体验** | Chrome DevTools 原生 + `remote-debugging-port` | 各平台 WebView 工具不一致(Linux WebKitGTK 调试弱) |

### Option 1: 全盘采用 OpenCode 桌面端(Electron)

复用 OpenCode `packages/desktop` v1.17.13 已实现的整套 Electron 架构,包括三进程模型、`virtual:opencode-server` 虚拟模块、`utilityProcess.fork` 内嵌 sidecar、HTTP + Basic Auth 通信、`oc://renderer` 自定义协议、50 个 IPC handler、electron-builder 三通道 × 三平台打包矩阵。

**特征**:
- 主进程入口、preload 桥、`virtual:opencode-server` 虚拟模块模式可直接复用(T2.6 §三)。
- 渲染层若采用 SolidJS(与 ADR-023 一致),`@opencode-ai/app` + `@opencode-ai/ui` workspace 复用模式可借鉴;若用 React/Vue,需重新设计渲染层共享边界。
- sidecar 用 `utilityProcess.fork`(Electron 42+ 稳定方案),避免外部子进程崩溃问题(T2.6 §2.3 OpenCode 迁移理由 2)。
- HTTP + Basic Auth(127.0.0.1 + 随机 UUID 密码)是 OpenCode 验证过的最小可行方案(T2.6 §1.4)。

**优势**:
- 与 OpenCode 主仓库一致,可直接复用 `electron.vite.config.ts` + `electron-builder.config.ts` 双配置模板(T2.6 §三)。
- TS 全栈一致,与 ADR-022 Option 2/Option 3(Node.js 路径)天然契合,无 Rust 工具链引入。
- sidecar 已内嵌(`utilityProcess.fork` + `virtual:opencode-server`),非外部子进程,避免 Tauri 时代的启动白屏与 Windows 崩溃问题(T2.6 §2.3)。
- 跨平台一致性高(同一 Chromium 版本,消除 WebKit 渲染差异,见 T2.6 §2.3 OpenCode 迁移理由 1)。
- Node 模块原生支持(`node-pty`、`@parcel/watcher`、`electron-store` 等直接可用,见 T2.6 §1.2)。
- 自动更新链路成熟(`electron-updater` + GitHub Releases,OpenCode 已验证三通道发布流程,见 T2.6 §1.5)。
- OpenCode 已有 Tauri → Electron 反向迁移的完整证据(T2.6 §1.6 `migrate.ts` + WebSearch 印证),作为独立印证。
- 用户倾向此方案(理由见 Context §2)。

**劣势**:
- Electron 体积大(~150MB,见 T5.1 风险 T4),叠加 OpenTUI 8 平台预编译 dylib(估算单平台数 MB,8 平台总包约 30-50 MB)+ `@lydell/node-pty` 平台二进制 + `@parcel/watcher` 平台二进制 + `mac_window.node`,最终安装包体积可能进一步膨胀。
- 内存占用高(典型 150-300MB 起,见 T5.1 风险 T4),对低配机器不友好。
- 启动慢(Chromium 冷启动 + Node runtime,典型 1-3 秒,见 T5.1 风险 T4)。
- Chromium 周更(Electron 跟随 Chromium 主线,通常滞后 1-2 周,见 T2.6 §2.2),安全更新频率受限于 Electron 团队跟进速度。
- 与 ADR-022 Option 1(Bun 路径)存在张力:Electron 主进程是 Node.js,Bun sidecar 需通过 `electron-builder` 的 `extraResources` 打包 Bun 二进制,跨平台签名验证需覆盖 Bun 产物(详见 ADR-022 Option 1 劣势)。
- `electron-builder` 三通道 × 三平台打包矩阵 CI 任务数较多(T2.12 §六.3 `build-electron` job 矩阵 6 目标)。
- 与 T5.2 风险 A9(OpenTUI + Solid UI 层绑定)关联:Desktop 渲染层同样依赖 `solid-js@1.9.10`(含补丁 `patches/solid-js@1.9.10.patch`),版本锁定风险传递到桌面端。

### Option 2: Tauri 桌面端

不沿用 OpenCode 的 Electron 路径,改用 Tauri v2 + Rust 后端 + 系统 WebView(WKWebView/WebView2/WebKitGTK)渲染。

**特征**:
- Rust 后端负责窗口管理、IPC 桥接、原生 API 调用。
- 前端仍用 TS(可与 TUI/Web 共享 SolidJS 组件)。
- sidecar 需自研集成方案——Tauri 的 sidecar 是外部子进程,通过 stdio/HTTP 桥接(与 OpenCode Tauri 时代的方案一致,该方案已被 OpenCode 放弃,见 T2.6 §2.3)。
- 自动更新走 `tauri-plugin-updater`,签名机制与 electron-updater 不同。

**优势**:
- 体积小(~10MB,见对比表),用户下载体验好,缓解 T5.1 风险 T4。
- 内存占用低(典型 50-150MB),对低配机器友好。
- 启动快(系统 WebView 已预热,典型 0.3-1 秒)。
- Rust 后端可获得内存安全与零成本抽象(若核心计算迁到 Rust)。
- 安全更新跟随系统 WebView(macOS WKWebView 随 OS,Windows WebView2 随 Edge)。

**劣势**:
- **与 TS 全栈哲学冲突**: OpenCode 团队明确表示"Rust 优势在这个项目里发挥不出来",Rust 层退化为空壳(T2.6 §2.3 OpenCode 迁移理由 3)。CodePilot 核心是 TS,情况结构相同。
- **需引入 Rust 工具链**: 团队需掌握 Rust + tauri-bindings + 跨语言类型边界,与 ADR-022 TS 单语言目标不一致。
- **OpenCode 已放弃 Tauri**(反向迁移证据,见 T2.6 §1.6): `migrate.ts` 含完整 Tauri → Electron 迁移逻辑,`webview-zoom.ts` 保留 Tauri 版权头,WebSearch 印证 2026 年 4 月公开博客声明迁移。CodePilot 选择 Tauri 意味着与 OpenCode 上游路径分叉。
- **需自研 sidecar 集成**: OpenCode Tauri 时代的 sidecar 是外部 CLI 子进程,启动有白屏等待,Windows 上子进程偶发崩溃未根治(T2.6 §2.3 OpenCode 迁移理由 2)。CodePilot 若选 Tauri 需自行解决此问题,无上游参照。
- **WebKit 跨平台渲染差异**: macOS WKWebView / Windows WebView2 / Linux WebKitGTK 三套 WebView 渲染差异显著,OpenCode Tauri 时代反复出现样式偏移、滚动卡顿、字体渲染差异(T2.6 §2.3 OpenCode 迁移理由 1)。
- **Node 模块受限**: `node-pty`、`@parcel/watcher`、`electron-store` 等无法直接 import,需通过 Rust 调用或 sidecar 桥接。
- **OpenTUI 在 Tauri WebView 下的兼容性未验证**: OpenTUI 原生渲染器依赖 FFI 调用 Zig dylib(详见 ADR-023),在 Tauri WebView 下的渲染行为未核实,可能引入额外兼容性问题。
- **打包链复杂度高**: 需维护 Rust 工具链 + `tauri.conf.json` + sidecar 集成,与 OpenCode 已验证的 `electron-builder` 配置模板相比,需从零搭建。
- 与 T5.1 风险 T5(跨平台兼容与原生二进制风险)关联:Tauri 三套 WebView 的签名/公证流程在每平台均需独立配置,且 Linux WebKitGTK 调试体验弱。

### Option 3: 仅 TUI(无桌面端)

不引入桌面 GUI 壳,仅保留 TUI 形态(CodePilot 当前形态的延续,但渲染层从 Rich + prompt_toolkit 迁移到 OpenTUI/SolidJS,与 ADR-023 一致)。

**特征**:
- 仅 `packages/tui`(或 CodePilot 等价包)作为唯一前端入口。
- 无 `packages/desktop`,无 Electron/Tauri 依赖,无桌面打包链。
- 服务端通过 Embedded 模式(详见 ADR-025 Option 3)或本地 HTTP 与 TUI 通信。

**优势**:
- 复杂度最低:无桌面打包链,无 Chromium/Rust 工具链,无三通道发布矩阵,CI 矩阵最小。
- 专注 CLI/TUI 体验,与 CodePilot 当前定位一致(命令行开发者工具)。
- 无 Electron 体积与启动性能风险(缓解 T5.1 风险 T4)。
- 无 Tauri Rust 工具链与 WebKit 渲染差异风险(缓解 T5.1 风险 T5)。
- 与 ADR-025 Option 3(Embedded-only)天然契合,无远程协议复杂度。

**劣势**:
- **失去桌面 GUI 优势**: 无系统托盘、无全局快捷键、无原生通知、无文件选择器对话框、无多窗口、无自动更新(OpenCode `packages/desktop` 已实现这些桌面专属功能,见 T2.6 §三)。
- **与 OpenCode 架构偏离**: OpenCode 主仓库保留 `packages/desktop` 作为桌面分发形态(T2.1 §2.1),CodePilot 不引入桌面端意味着与上游路径分叉,后续同步成本上升。
- **未来扩展受限**: 若未来需要桌面 GUI(如 IDE 集成、可视化配置面板、多会话管理),需从零引入桌面框架,可能增加后期重构成本。
- **TUI 渲染依赖 OpenTUI FFI**: 仍受 ADR-023 风险约束(OpenTUI 0.x + FFI/Zig 工具链 + Bun/Node 兼容性),无法回避。
- **目标用户群收窄**: 部分用户偏好 GUI 工具(尤其是 Windows/macOS 用户),仅 TUI 形态可能影响采纳率。
- 与 T5.2 风险 A1(client-server 模型与"单进程本地 CLI"原则冲突)关联:即便仅 TUI,若采用 OpenCode client-server 架构,仍引入 server 启动开销与 IPC 复杂度。

### Option 4: 延后桌面端(阶段 4 后再决策)

先完成 TUI 与核心迁移(server/core/tui/cli),桌面端延后到阶段 4(或更后)再决策。在前期迁移中保留桌面端接入接口但不实现。

**特征**:
- 阶段 1-3:完成 schema/protocol/core/server/tui/cli 包迁移,不引入 `packages/desktop`。
- 阶段 4(或更后):基于前期迁移经验与用户反馈,重新评估桌面端必要性,再决策采用 Electron / Tauri / 仅 TUI / 混合方案。
- 在 server 层预留桌面接入接口(如 `utilityProcess.fork` 兼容的 sidecar 入口、IPC handler 注册点),但不实现打包链。

**优势**:
- 先完成 TUI 与核心迁移,降低初期复杂度,缩短迁移周期。
- 避免在 OpenTUI/Effect-TS/Bun-Node 等关键风险未消除前投入桌面端工作(详见 T5.1 风险 T1/T2/T6)。
- 延后决策可基于前期实际经验(如 OpenTUI 在 Node.js 下的 6 项 FFI 限制是否影响功能、Effect-TS 学习曲线是否可控),降低决策不确定性。
- 与 ADR-022 Option 4(等待 Bun 支持 FFI 兼容或 OpenTUI 移除 Node.js 依赖)思路一致:在关键依赖稳定前暂缓下游决策。
- 若前期迁移发现 TUI 已满足用户需求,可永久跳过桌面端(等效 Option 3)。

**劣势**:
- **架构可能需要为未来桌面预留接口**: server 层需保留 sidecar 入口兼容性(如 `virtual:opencode-server` 虚拟模块模式)、IPC handler 注册点、桌面专属功能抽象(如 `Platform` 接口的 `openDirectoryPickerDialog`、`storage`、`updater` 等方法,见 T2.6 §三),增加前期设计成本。
- **可能增加后期重构成本**: 若前期未预留接口,后期引入桌面端时需重构 server 层与渲染层共享边界(`@opencode-ai/app` + `@opencode-ai/ui` workspace 模式需从零设计)。
- **与 OpenCode 主仓库阶段性分叉**: OpenCode 主仓库的 `packages/desktop` 持续演进,CodePilot 延后引入意味着后期同步成本累积。
- **用户反馈滞后**: 桌面端用户反馈只能在阶段 4 后获得,若发现 TUI 体验不足,需额外迭代周期补齐桌面端。
- **决策延后不等于决策消除**: 延后只是把决策推迟到阶段 4,届时仍需在 Electron / Tauri / 仅 TUI / 混合方案间选择,且选项空间可能因前期架构决策(如运行时选型、协议选型)而收窄。

### Option 5: 混合策略(嵌入式 WebView + 进程外 TUI)

自定义方案:桌面端不使用完整 Electron/Tauri 框架,而是用轻量 WebView 容器(如 macOS `WKWebView` 直接嵌入、Windows `WebView2` 直接嵌入、Linux `WebKitGTK` 直接嵌入)+ 进程外 TUI(独立 Bun/Node 进程跑 OpenTUI)。WebView 仅承载设置面板/会话历史等辅助 UI,核心交互仍在 TUI。

**特征**:
- 桌面端是轻量 WebView 容器(非 Electron 全套,非 Tauri 全套),通过原生 API 直接创建 WebView 实例。
- TUI 作为独立进程运行(Bun 或 Node,与 ADR-022 决策一致),通过 HTTP/IPC 与 WebView 容器通信。
- 不引入 Chromium 全量 runtime,不引入 Rust 工具链。

**优势**:
- 体积介于 Electron 与 Tauri 之间(取决于 WebView 容器实现,可能 ~30-80MB)。
- 无 Rust 工具链,与 TS 全栈哲学一致。
- TUI 与 WebView 解耦,TUI 可独立发布(等效 Option 3 的纯 TUI 形态)。
- 灵活:WebView 仅承载辅助 UI,核心交互仍在 TUI,降低对 WebView 渲染一致性的依赖。

**劣势**:
- **需自研 WebView 容器**: 三平台(macOS/Windows/Linux)各需独立实现 WebView 嵌入逻辑,无成熟框架支持,工程量大。
- **失去 Electron 成熟生态**: 无 `electron-updater`、`electron-store`、`electron-window-state`、`electron-log` 等现成包,需自研自动更新、持久化、窗口状态恢复、日志等基础设施。
- **失去 OpenCode 上游参照**: OpenCode 已放弃 Tauri(Option 2)并已稳定使用 Electron(Option 1),混合策略无上游印证,需独立验证。
- **WebView 跨平台差异仍存在**: 与 Tauri 同样面临 macOS WKWebView / Windows WebView2 / Linux WebKitGTK 三套 WebView 渲染差异(见 T2.6 §2.3 OpenCode 迁移理由 1)。
- **打包链需从零搭建**: 无 `electron-builder` 等成熟工具,需为三平台各自实现打包脚本,CI 矩阵复杂度高。
- **维护成本高**: 自研框架长期维护成本累积,团队需同时掌握 WebView 嵌入、TUI 进程管理、跨平台打包三项技能。
- 与 T5.1 风险 T5(跨平台兼容与原生二进制风险)关联:三平台 WebView 容器的签名/公证流程均需独立实现。

## Consequences

### 短期(0-3 个月,迁移期间)

| Option | 短期后果 |
|-------|---------|
| **Option 1 (Electron)** | 立即可复用 OpenCode `packages/desktop` 配置模板(`electron.vite.config.ts` + `electron-builder.config.ts`),但需配置三通道 × 三平台 CI 矩阵(T2.12 §六.3 `build-electron` job 6 目标);需解决 Bun sidecar 与 Electron Node.js 共存(详见 ADR-022 Option 1/3);CI 矩阵任务数上涨;需引入 Electron 42 + electron-builder 26 + electron-vite 5 工具链;触发 T5.1 风险 T4(Electron 体积与启动性能,概率高、严重度中);触发 T5.1 风险 T5(跨平台签名/公证流程,每平台独立配置)。 |
| **Option 2 (Tauri)** | 需引入 Rust 工具链(rustc + cargo + tauri-cli)+ tauri-bindings 跨语言类型生成;需自研 sidecar 集成方案(OpenCode Tauri 时代的方案已被放弃,无上游参照);需从零搭建三平台打包链;触发 T5.1 风险 T5(三套 WebView 渲染差异 + 签名/公证);需验证 OpenTUI 在 Tauri WebView 下的兼容性(未核实);与 ADR-022 TS 单语言目标冲突。 |
| **Option 3 (仅 TUI)** | 无桌面打包链,CI 矩阵最小(仅 TUI 包构建 + 测试);无 Chromium/Rust 工具链引入;专注 TUI 迁移,与 ADR-023 决策直接关联;但失去桌面 GUI 能力,需评估目标用户群是否接受;无 Electron 体积/启动性能风险(缓解 T5.1 风险 T4);无 Tauri Rust 工具链风险。 |
| **Option 4 (延后桌面)** | 阶段 1-3 仅完成 TUI + 核心迁移,CI 矩阵与 Option 3 相当;需在 server 层预留桌面接入接口(`virtual:opencode-server` 兼容、IPC handler 注册点、`Platform` 接口抽象),增加前期设计成本;阶段 4 后再决策,决策空间可能因前期架构决策(运行时、协议)收窄;延后期间无桌面端用户反馈。 |
| **Option 5 (混合)** | 需自研三平台 WebView 容器(macOS WKWebView / Windows WebView2 / Linux WebKitGTK 直接嵌入),工程量大;需自研自动更新、持久化、窗口状态恢复等基础设施(失去 electron-* 全家桶);CI 矩阵复杂(三平台 × WebView 容器 + TUI 进程);无 OpenCode 上游参照。 |

### 长期(6-12 个月,运维期)

| Option | 长期后果 |
|-------|---------|
| **Option 1 (Electron)** | 与 OpenCode 主仓库对齐,长期可跟随上游 `packages/desktop` 演进;Electron 体积与启动性能是长期固有特性(T5.1 风险 T4 概率高、严重度中,OpenCode 已接受为可承受成本);Chromium 周更跟进成本持续;`electron-updater` 自动更新链路成熟,用户安装体验好;跨平台渲染一致性高;与 T5.2 风险 A9(OpenTUI + Solid UI 绑定)长期关联,Desktop 渲染层跟随 `solid-js` 版本演进。 |
| **Option 2 (Tauri)** | 与 OpenCode 主仓库长期分叉(OpenCode 已放弃 Tauri),无法跟随上游桌面端改进;Rust + TS 双语言栈长期维护成本高;Tauri 生态桌面端周边偏少,需自研更多基础设施;体积小、内存低、启动快的优势长期保持;若未来 OpenTUI 在 Tauri WebView 下兼容性问题暴露,可能需重写 UI 层。 |
| **Option 3 (仅 TUI)** | 长期无桌面 GUI 能力,目标用户群收窄;与 OpenCode 主仓库桌面端路径长期分叉;若未来需引入桌面端,需从零搭建(可能增加后期重构成本);TUI 形态轻量,运维成本最低;无 Electron/Tauri 长期跟进成本。 |
| **Option 4 (延后桌面)** | 阶段 4 后基于实际经验决策,决策质量更高;但延后期间架构可能已固化,引入桌面端时需重构;若前期未预留接口,后期重构成本可能高于初期直接引入(Option 1/2);延后决策不消除决策本身,届时仍需在 4-5 个 Option 间选择。 |
| **Option 5 (混合)** | 自研 WebView 容器长期维护成本累积;失去 electron-* 全家桶生态,需持续自研等价基础设施;无上游印证,长期演进路径独立;若团队 WebView 嵌入能力不足,可能演化为半成品(WebView 容器不稳定 + TUI 进程管理复杂)。 |

## Decision

Option 1: 全盘采用 OpenCode 桌面端 Electron 42+

参考 OpenCode @opencode-ai/desktop v1.17.13 + Electron 42.3.3,sidecar:utilityProcess.fork 内嵌,HTTP + Basic Auth 通信,virtual:opencode-server vite 虚拟模块打包。用户明确要桌面端。

## References

- [T2.6 Electron 桌面集成分析](../migration/sections/T2.6-electron-desktop.md)(关键参考:OpenCode 桌面端现状、Tauri → Electron 反向迁移证据、详细对比表)
- [T2.1 OpenCode Monorepo 结构与包依赖分析](../migration/sections/T2.1-monorepo-structure.md)(§2.1 `@opencode-ai/desktop` 包定位、§六.3 Electron 桌面壳已存在)
- [T5.1 技术风险识别](../migration/sections/T5.1-technical-risks.md)(风险 T4 Electron 体积与启动性能、风险 T5 跨平台兼容与原生二进制)
- [T5.2 架构风险识别](../migration/sections/T5.2-architecture-risks.md)(风险 A9 OpenTUI + Solid UI 层绑定)
- [ADR-022: 运行时选型(Bun vs Node.js vs 双栈)](./022-runtime-selection.md)(Electron 内嵌 Node.js 与 Bun sidecar 共存问题)
- [ADR-023: OpenTUI 原生渲染器依赖策略](./023-opentui-native-renderer.md)(OpenTUI 在 Tauri WebView 下的兼容性)
- [ADR-025: 客户端协议选型](./025-client-protocol.md)(Embedded-only 模式与仅 TUI 方案的关联)
- OpenCode 桌面端源码路径:
  - `opencode-temp/repo/packages/desktop/package.json`(v1.17.13, Electron 42.3.3)
  - `opencode-temp/repo/packages/desktop/electron-builder.config.ts`(三通道 × 三平台打包配置)
  - `opencode-temp/repo/packages/desktop/electron.vite.config.ts`(`virtual:opencode-server` 虚拟模块)
  - `opencode-temp/repo/packages/desktop/src/main/index.ts`(主进程入口)
  - `opencode-temp/repo/packages/desktop/src/main/sidecar.ts`(sidecar 入口,utilityProcess.fork)
  - `opencode-temp/repo/packages/desktop/src/main/server.ts`(HTTP + Basic Auth 通信)
  - `opencode-temp/repo/packages/desktop/src/main/ipc.ts`(50 个 IPC handler)
  - `opencode-temp/repo/packages/desktop/src/main/migrate.ts`(Tauri → Electron 数据迁移逻辑,反向迁移证据)
  - `opencode-temp/repo/packages/desktop/src/renderer/webview-zoom.ts`(Tauri Programme 版权头遗留)
  - `opencode-temp/repo/packages/desktop/icons/README.md`("Tauri Icons" 命名遗留)
