# OpenCode Electron Desktop 实现调研报告

> 调研对象：`github.com/anomalyco/opencode`（原 `sst/opencode`，默认分支 `dev`，截至 2026-06-24）
> 调研目的：为自研对标 IDE 的实施计划提供技术依据
> 调研方式：通过 GitHub API + raw 文件抓取关键源码与 package.json

---

## 1. 技术栈总览

OpenCode 采用 **Monorepo（Bun workspaces + Turbo）** 组织，桌面端是其中一个 workspace 包 `@opencode-ai/desktop`，但其渲染层 UI 代码并不在 desktop 包内，而是抽取到独立的 `@opencode-ai/app` 包中——desktop 包只承担 Electron 壳（main / preload / renderer 入口），renderer 复用 app 包。这是最关键的架构认知。

| 维度 | 选型 | 版本/备注 |
|---|---|---|
| 运行时 | Bun | 仓库用 `bun.lock` + `bunfig.toml`，Bun 既是包管理器也是测试运行器 |
| Monorepo | Bun workspaces + Turbo | `turbo.json` 编排 |
| Electron | **42.3.3** | 与我们项目一致（Electron 42） |
| 构建（主进程） | **electron-vite** ^5 | `electron-vite dev/build/preview` |
| 打包分发 | **electron-builder** 26.15.2 | `electron-builder.config.ts`，产出 dmg/exe/deb/rpm/AppImage |
| 前端框架 | **SolidJS** | `solid-js`（非 React） |
| 路由 | **@solidjs/router** 0.15.4 | desktop 用 `MemoryRouter`，web 用浏览器 history |
| 状态管理 | **TanStack Query for Solid** + Solid Context Provider 矩阵 | 非传统 store（无 zustand/jotai） |
| 样式 | **Tailwind CSS** + `tw-animate-css` + CSS 变量主题 | `@tailwindcss/vite` 插件 |
| 组件库 | **Kobalte**（`@kobalte/core`，SolidJS headless UI） | 自研 `@opencode-ai/ui` 封装 |
| Markdown 渲染 | **marked** ^15 + **marked-shiki** + **marked-katex-extension** | 主进程也用 marked 做 GFM 解析 |
| 代码高亮 | **Shiki** + `@shikijs/transformers` + `@shikijs/stream`（流式高亮） | |
| 数学公式 | **KaTeX** 0.16.27 | via `marked-katex-extension` |
| HTML 消毒 | **dompurify** 3.3.1 | |
| DOM diff/合并 | **morphdom** 2.7.8 | 流式 markdown 增量更新 |
| 动画 | **motion** 12.34.5（即 motion-dom/motion-utils） | |
| Diff 渲染 | `diff` + `@pierre/diffs` + `remend` | 文件变更可视化 |
| 虚拟列表 | **@tanstack/solid-virtual** | 长会话/大文件树 |
| 拖放 | @dnd-kit/solid 0.5 + @thisbeyond/solid-dnd | |
| 文件树 | `@pierre/trees` 1.0.0-beta.4 | |
| 终端模拟 | **ghostty-web**（GitHub fork） | 内嵌终端 |
| 侧车通信 | Electron `utilityProcess.fork` + HTTP（loopback） | sidecar 运行 opencode server |
| 本地存储 | **electron-store** 11.0.2 | 通过 IPC 暴露为 AsyncStorage |
| 自动更新 | **electron-updater** 6.8.9 | 自封装 UpdaterController + 订阅 |
| 日志 | **electron-log** ^5 + 自研 net log | |
| 窗口状态 | **electron-window-state** ^5 | 记忆窗口位置/大小 |
| 错误监控 | **@sentry/solid** + `@sentry/vite-plugin` | |
| 上下文菜单 | **electron-context-menu** 4.1.2 | |
| PTY | `@lydell/node-pty` | 终端进程（多平台 optionalDeps） |
| 文件监听 | `@parcel/watcher` 2.5.1 | 多平台 optionalDeps |
| 后端框架 | **Effect-TS**（`effect` catalog 版本） | 主进程编排、Server SDK |
| 国际化 | `@solid-primitives/i18n` 2.2.1 | en/zh 等多语言 |
| Schema | `zod-openapi` + `@valibot/to-json-schema` | 协议定义 |
| 类型检查 | `@typescript/native-preview`（tsgo） | |
| 测试 | `bun test` + Playwright（E2E）+ happy-dom | |

---

## 2. 项目结构概览

```
opencode/
├── packages/
│   ├── desktop/              # Electron 壳（@opencode-ai/desktop）
│   │   ├── package.json      # electron 42, electron-vite, electron-builder
│   │   ├── electron-builder.config.ts
│   │   ├── native/           # 原生模块（node-pty 等）
│   │   ├── scripts/          # predev/prebuild 脚本
│   │   └── src/
│   │       ├── main/         # 主进程
│   │       │   ├── index.ts          # 入口（Effect.gen 编排）
│   │       │   ├── server.ts         # sidecar 管理（utilityProcess.fork）
│   │       │   ├── ipc.ts            # IPC handlers（registerIpcHandlers）
│   │       │   ├── markdown.ts       # 主进程 marked 解析
│   │       │   ├── windows.ts        # 窗口管理/titlebar/背景色
│   │       │   ├── menu.ts           # 应用菜单
│   │       │   ├── updater*.ts       # 自动更新控制器/订阅
│   │       │   ├── logging.ts        # 日志/crash reporter/net log
│   │       │   ├── migrate.ts        # 数据迁移
│   │       │   ├── store*.ts         # electron-store 封装
│   │       │   ├── attachment-picker.ts  # 文件选择器（带授权 token）
│   │       │   ├── apps.ts           # 检测外部应用（编辑器等）
│   │       │   ├── shell-env.ts      # 加载用户 shell 环境
│   │       │   └── wsl/              # Windows WSL 子系统支持
│   │       ├── preload/
│   │       │   ├── index.ts          # contextBridge.exposeInMainWorld("api", ...)
│   │       │   └── types.ts          # ElectronAPI 类型定义
│   │       └── renderer/
│   │           ├── index.tsx         # desktop 渲染入口（createPlatform）
│   │           ├── index.html        # HTML 模板
│   │           ├── onboarding.tsx    # 首次启动引导
│   │           ├── initialization.ts # sidecar 就绪数据
│   │           ├── webview-zoom.ts   # 缩放控制
│   │           ├── i18n/             # desktop 专用 i18n
│   │           └── wsl/              # WSL 连接 UI
│   ├── app/                  # 渲染层应用（@opencode-ai/app，被 desktop/web 复用）
│   │   ├── package.json      # SolidJS + Kobalte + TanStack Query + Shiki + ghostty
│   │   ├── vite.js           # 共享 vite 配置
│   │   └── src/
│   │       ├── entry.tsx     # Web 入口（Platform="web"）
│   │       ├── app.tsx       # AppBaseProviders + AppInterface（Provider 矩阵）
│   │       ├── index.css     # 全局样式（8.7KB）
│   │       ├── desktop-menu.ts  # 桌面菜单动作定义
│   │       ├── updater.ts    # UpdaterState 类型
│   │       ├── context/      # ★ 20+ 个 Context Provider（状态管理核心）
│   │       ├── pages/        # 路由页面
│   │       │   ├── session.tsx       # 会话页（72KB，最大）
│   │       │   ├── home.tsx          # 首页（63KB）
│   │       │   ├── layout.tsx        # 旧布局（85KB，最大单文件）
│   │       │   ├── layout-new.tsx    # 新布局
│   │       │   ├── new-session.tsx   # 新建会话（草稿）
│   │       │   ├── directory-layout.tsx
│   │       │   └── error.tsx
│   │       ├── components/   # 业务组件
│   │       │   ├── command-palette.ts        # 命令面板
│   │       │   ├── dialog-connect-provider.tsx  # Provider 连接（28KB）
│   │       │   ├── dialog-custom-provider.tsx   # 自定义 Provider
│   │       │   ├── dialog-manage-models.tsx     # 模型管理
│   │       │   ├── dialog-edit-project.tsx      # 项目编辑
│   │       │   ├── dialog-fork.tsx              # 会话分叉
│   │       │   ├── dialog-release-notes.tsx     # 更新日志
│   │       │   └── debug-bar.tsx
│   │       ├── hooks/        # 自定义 hooks
│   │       ├── i18n/         # en/zh 等字典
│   │       ├── addons/       # 插件
│   │       ├── constants/
│   │       └── utils/        # server-health, session-route, notification-click 等
│   ├── session-ui/           # 会话 UI 组件库（@opencode-ai/session-ui）
│   │   └── src/
│   │       ├── components/   # 消息/工具调用渲染
│   │       │   ├── basic-tool.tsx          # 工具调用卡片（10KB）
│   │       │   ├── apply-patch-file.ts     # patch 应用
│   │       │   ├── file.tsx                # 文件渲染（35KB，含代码预览）
│   │       │   ├── file-media.tsx          # 图片/媒体
│   │       │   ├── file-search.tsx         # 文件搜索
│   │       │   ├── markdown-stream.ts      # ★ 流式 markdown
│   │       │   ├── markdown-cache.tsx      # markdown 缓存
│   │       │   ├── message-part-text.ts    # 文本消息部分
│   │       │   ├── message-file.ts         # 文件消息
│   │       │   ├── session-diff.ts         # 会话 diff
│   │       │   ├── line-comment-annotations.tsx  # 行评论
│   │       │   └── dock-prompt.tsx         # 停靠提示
│   │       ├── v2/components/  # V2 设计（新 UI）
│   │       │   ├── basic-tool-v2.tsx
│   │       │   ├── session-review-v2.tsx          # 会话审查
│   │       │   ├── session-review-file-preview-v2.tsx
│   │       │   ├── session-progress-indicator-v2.tsx
│   │       │   └── line-comment-annotations-v2.tsx
│   │       ├── pierre/       # pierre 集成（diffs/trees）
│   │       ├── context/      # session-ui 专用 context
│   │       └── styles/
│   ├── ui/                   # 基础 UI 组件库（@opencode-ai/ui，跨 tui/app 复用）
│   │   └── src/
│   │       ├── components/   # 基础组件 + icons（sprite 图标）
│   │       ├── context/      # i18n/dialog/file/marked 上下文
│   │       ├── theme/        # 主题系统（themes/*.json + context）
│   │       ├── hooks/
│   │       ├── storybook/    # scffold
│   │       ├── v2/           # V2 组件
│   │       ├── styles/       # tailwind 主题样式
│   │       └── assets/       # 字体/音频/图标
│   ├── tui/                  # 终端 UI（@opencode-ai/tui，用 OpenTUI + SolidJS）
│   ├── opencode/             # 核心 CLI/Server（@opencode-ai/core）
│   ├── sdk/                  # SDK
│   ├── schema/               # 协议 schema
│   └── plugin/               # 插件系统
├── AGENTS.md                 # 贡献规范 + V2 Session Core 设计
├── CONTRIBUTING.md
├── package.json              # 根 workspace
├── bun.lock / bunfig.toml
└── turbo.json
```

**关键认知**：desktop 包是薄壳，真正的前端代码在 `packages/app`；而会话/消息/工具调用的渲染组件进一步下沉到 `packages/session-ui`；最底层的基础组件（按钮/图标/主题/字体）在 `packages/ui`。三层复用：`desktop → app → session-ui → ui`，且 `tui` 也复用 `ui`。

---

## 3. 关键模块详解

### 3.1 Sidecar 架构（核心创新点）

OpenCode desktop 不在主进程里跑 AI 逻辑，而是把 `opencode` server 作为 **sidecar** 运行。

- **关键文件**：`packages/desktop/src/main/server.ts`
- **实现方式**：使用 Electron 的 `utilityProcess.fork(sidecar.js)`，而非 `child_process.spawn`。这意味着 sidecar 是 Electron 内置的 utility 进程，共享 Electron 二进制但独立 V8 实例，可通过 `postMessage` 双向通信。
- **启动协议**：
  - 主进程 `child.postMessage({ type: "start", hostname, port, password, userDataPath })`
  - sidecar 回 `{ type: "ready" }` / `{ type: "stopped" }` / `{ type: "error", error }`
  - 启动超时 60s（`SIDECAR_START_STALL_TIMEOUT`），停止超时 6s
- **健康检查**：HTTP `GET /global/health`，带 Basic Auth（`opencode:<randomUUID>`），3s 超时
- **端口分配**：动态分配——先建一个 `net.createServer()` 监听 `0`（随机端口），拿到端口后关闭再传给 sidecar
- **进程隔离**：`createSidecarEnv()` 复制 `process.env` 但删除 `DEBUG`，Linux 删 `LD_PRELOAD`，未打包时设 `OPENCODE_DISABLE_CHANNEL_DB=1`
- **环境注入**：`preferAppEnv()` 设置 `OPENCODE_CLIENT=desktop`、`XDG_STATE_HOME`、实验性 flag（`OPENCODE_EXPERIMENTAL_ICON_DISCOVERY`、`OPENCODE_EXPERIMENTAL_FILEWATCHER`），并加载用户 shell 环境
- **Windows WSL**：`spawnWslSidecar` 在 Windows 上可把 sidecar 跑进 WSL distro，有完整的 `createWslServersController`

### 3.2 主进程入口（index.ts）

- **关键文件**：`packages/desktop/src/main/index.ts`
- **编排方式**：整个主流程用 `Effect.gen(function* () {...})` + `Effect.runFork(main)`，是 Effect-TS 的典型用法。用 `Deferred` 处理 server 就绪信号，用 `Fiber.await` 等待 loading task。
- **生命周期**：
  - `app.requestSingleInstanceLock()` 单实例
  - `app.setAsDefaultProtocolClient("opencode")` 注册深链 `opencode://`
  - `before-quit` / `will-quit` / `SIGINT` / `SIGTERM` 都会 `stopSidecars()`
  - `second-instance` 处理深链（Windows/Linux 命令行参数）
  - `open-url` 处理深链（macOS）
- **多通道**：`CHANNEL` 常量区分 `dev/beta/prod`，对应不同 AppName/AppID（`ai.opencode.desktop.dev` 等）
- **代理处理**：`ensureLoopbackNoProxy()` 确保 loopback 不走代理，`useEnvProxy()` 调 `http.setGlobalProxyFromEnv()`
- **证书**：合并系统 CA 证书与默认证书
- **自动更新**：`setupAutoUpdater` + 每 10 分钟 `updater.check()`
- **菜单**：窗口创建后 `createMenu`，触发器通过 `sendMenuCommand(win, id)` 推到渲染进程

### 3.3 聊天 / 流式回复 / Markdown

- **关键文件**：`packages/session-ui/src/components/markdown-stream.ts`、`message-part-text.ts`、`markdown-cache.tsx`
- **依赖栈**：`marked`（解析）→ `marked-shiki`（代码块高亮集成）→ `marked-katex-extension`（数学公式）→ `dompurify`（消毒）→ `morphdom`（增量 DOM 合并，避免流式时整树重渲）
- **流式高亮**：`@shikijs/stream` 支持代码块边收边高亮
- **主进程兜底**：`main/markdown.ts` 提供一个极简的 marked（GFM + 外链 target="_blank"），通过 IPC `parse-markdown` 暴露——用于通知等非渲染场景
- **渲染层 MarkedProvider**：在 `app.tsx` 的 `AppBaseProviders` 里通过 `@opencode-ai/ui/context/marked` 的 `MarkedProvider` 注入配置好的 marked 实例
- **会话页**：`pages/session.tsx`（72KB）是聊天主界面，整合消息列表、输入框、工具调用、权限请求

### 3.4 会话侧边栏 / Tabs

- **关键文件**：`packages/app/src/context/tabs.tsx`、`closed-tabs.ts`
- **设计**：不是简单的会话列表，而是**多 Tab + Draft 机制**。新建会话先创建一个 `DraftTab`（`tabs.newDraft({server, directory, prompt})`），路由 `/new-session?draftId=…`；真正发送后才落地为 session。
- **草稿路由**：`ResolvedDraftRoute` 用 `server+directory` 作 key 重挂载子树，保证 draft 切换时状态隔离
- **会话切换**：通过 `@solidjs/router` 的 `Navigate` + `sessionHref` 生成 URL
- **关闭恢复**：`closed-tabs.ts` 记录最近关闭的 tab

### 3.5 文件树 / 文件浏览

- **依赖**：`@pierre/trees`（树结构）+ `@parcel/watcher`（原生监听）
- **文件渲染**：`session-ui/components/file.tsx`（35KB，最大组件）+ `file-ssr.tsx`（SSR 友好）+ `file-media.tsx`（图片/视频）+ `file-search.tsx`（fuzzysort 模糊搜索）
- **会话审查**：`v2/components/session-review-v2.tsx` + `session-review-file-preview-v2.tsx`（带虚拟化 `*-virtualize.ts`）展示会话产生的文件变更

### 3.6 Provider 配置

- **关键文件**：`packages/app/src/components/dialog-connect-provider.tsx`（28KB，最大 dialog）、`dialog-custom-provider.tsx`、`dialog-custom-provider-form.ts`
- **能力**：连接内置 Provider、新增自定义 Provider（API key/baseURL/model 列表）、管理模型（`dialog-manage-models.tsx`）
- **状态**：`context/models.tsx`（ModelsProvider）+ `context/global.tsx`（GlobalProvider 维护 servers 列表）

### 3.7 主题切换

- **关键文件**：`packages/ui/src/theme/`（`context.tsx` + `themes/*.json`）
- **机制**：`ThemeProvider` 注入，主题以 JSON 定义；`onThemeApplied` 回调同步给主进程 `window.api.setTitlebar({mode})` 与 `setBackgroundColor(cssVar)`
- **预加载防闪烁**：`app/src/theme-preload.test.ts` 表明有主题预加载逻辑（在渲染前注入主题 class）
- **背景色同步**：renderer 读取 `--background-base` CSS 变量，通过 IPC 设给主进程窗口背景，避免暗色模式白闪

### 3.8 首次启动引导（Onboarding）

- **关键文件**：`packages/desktop/src/renderer/onboarding.tsx`
- **触发条件**（全部满足）：首次启动标记 pending + 初始 URL 是 `/` + 无 session + 无付费 Provider + 无持久化项目 + 无 tab + 仅有内置 server
- **流程**：`window.api.isFirstLaunchOnboardingPending()` → 判定 → `window.api.finishFirstLaunchOnboarding(shouldTrigger)` → 若触发则 `server.projects.open(directory)` 并 `tabs.newDraft`
- **测试模式**：`OPENCODE_TEST_ONBOARDING=1` 时在 tmpdir 建临时 XDG 目录 + `:memory:` DB

### 3.9 更新器

- **主进程**：`main/updater.ts` + `updater-controller.ts` + `updater-subscriptions.ts`，封装 `electron-updater` 为 `UpdaterController`，支持 `subscribe/check/install`
- **IPC 推送**：`updater-state` 事件把 `UpdaterState` 推给所有订阅的渲染进程；订阅按 `sender.id` 管理，destroyed 时清理
- **UI**：renderer 入口订阅 `window.api.updater.subscribe(setUpdaterState)`，`Platform.updater` 暴露给 app 层；`showUpdaterDialog` 主动弹窗；菜单 "Check for Updates"
- **状态**：`UpdaterState` 类型在 `@opencode-ai/app/updater` 导出（`{status: "disabled" | ...}`）

### 3.10 工具调用可视化

- **关键文件**：`packages/session-ui/src/components/basic-tool.tsx`（10KB，V1）+ `v2/components/basic-tool-v2.tsx`（V2，4.6KB + 3.5KB CSS）
- **模式**：每个工具调用渲染为一张**卡片**，可折叠/展开，显示工具名、参数、输出、状态（运行中/完成/出错）
- **文件变更**：`apply-patch-file.ts` 渲染 patch 应用结果；`session-diff.ts` + `@pierre/diffs` + `remend` 渲染 diff
- **行级评论**：`line-comment-annotations.tsx`（V1 19KB）/ `line-comment-annotations-v2.tsx`（V2）在代码行上叠加评论 annotation
- **进度指示**：`session-progress-indicator-v2` 展示会话整体进度
- **Storybook**：每个组件配套 `.stories.tsx`，说明有可视化开发/测试

---

## 4. IPC 通信约定

### 4.1 contextBridge 暴露的 API

通过 `contextBridge.exposeInMainWorld("api", api)`，`window.api` 提供：

| 分类 | 方法 | 说明 |
|---|---|---|
| Sidecar | `killSidecar()` / `awaitInitialization()` | 等 server 就绪返回 `{url,username,password}` |
| CLI | `installCli()` | 安装 opencode CLI 到系统 |
| Server URL | `getDefaultServerUrl()` / `setDefaultServerUrl(url)` | 持久化默认 server（electron-store） |
| 显示后端 | `getDisplayBackend()` / `setDisplayBackend(backend)` | Linux 显示后端选择 |
| Markdown | `parseMarkdownCommand(md)` | 主进程 GFM 解析 |
| 应用检测 | `checkAppExists(name)` / `resolveAppPath(name)` | 检测外部编辑器等 |
| Store | `storeGet/Set/Delete/Clear/Keys/Length(name,key)` | electron-store 多命名空间封装 |
| 文件选择 | `openDirectoryPicker/openFilePicker/saveFilePicker` | 返回 `{token,files}`，带授权 token |
| 文件读取 | `readPickedFile(token,path)` / `releasePickedFiles(token)` | **安全设计**：选择后发 token，只能读已授权的路径 |
| 剪贴板 | `readClipboardImage()` | 返回 `{buffer,width,height}` |
| 窗口 | `getWindowCount/ID` / `getWindowFocused` / `setWindowFocus` / `showWindow` / `relaunch` | |
| 缩放 | `getZoomFactor` / `setZoomFactor` / `getPinchZoomEnabled` / `setPinchZoomEnabled` + `on*Changed` 订阅 | |
| Titlebar | `setTitlebar({mode})` / `setBackgroundColor(color)` | 自定义标题栏主题 |
| 菜单 | `onMenuCommand(cb)` / `runDesktopMenuAction(action)` | 菜单命令双向 |
| 深链 | `consumeInitialDeepLinks()` / `onDeepLink(cb)` | `opencode://` 协议 |
| 通知 | `showNotification(title,body)` | 系统通知 |
| 链接 | `openLink(url)` / `openPath(path,app?)` | 外部打开 |
| 更新器 | `updater.subscribe/check/install` | 订阅式，返回 unsubscribe |
| WSL | `wslServers.{getState,subscribe,probeRuntime,refreshDistros,installWsl,installDistro,probeAddable,installOpencode,openTerminal,addServer,removeServer,startServer}` | 完整 WSL 管理 |
| 调试 | `exportDebugLogs()` / `recordFatalRendererError(error)` | 日志导出 + 崩溃上报 |
| 首启 | `isFirstLaunchOnboardingPending()` / `finishFirstLaunchOnboarding(shouldTrigger)` | 引导状态 |

### 4.2 消息协议

- **invoke/handle**（请求-响应）：绝大多数，如 `ipcMain.handle("store-get", ...)` ↔ `ipcRenderer.invoke("store-get",...)`
- **send/on**（单向事件）：`open-link`、`relaunch`、`show-notification`、`menu-command`、`deep-link`、`updater-state`、`wsl-servers-event`、`pinch-zoom-enabled-changed`、`zoom-factor-changed`
- **订阅式**：updater/wslServers 用 `subscribe(cb) => unsubscribe` 模式，内部维护 callback Set，引用计数（最后一个 unsubscribe 才真正 `ipcRenderer.invoke("updater-unsubscribe")`）

### 4.3 流式推送机制

- **AI 流式回复**：**不通过 IPC**。renderer 直接通过 HTTP 连到 sidecar（`http://127.0.0.1:<port>`），用 `@solid-primitives/websocket` 或 fetch streaming 接收 SSE/流。IPC 只负责把 `{url,username,password}` 交给 renderer（`awaitInitialization()`），之后 renderer 像普通 web 客户端一样访问 opencode HTTP API。
- **更新器/WSL 事件**：通过 IPC `win.webContents.send` 推送，renderer 用 `ipcRenderer.on` 接收。

---

## 5. 状态管理与数据流

OpenCode **不用 zustand/jotai/solid store**，而是 **TanStack Query + 大量 Solid Context Provider** 的组合。

### 5.1 Provider 矩阵（app.tsx）

`AppBaseProviders`（路由无关，最外层）：
```
MetaProvider → Font → ThemeProvider → LanguageProvider → UiI18nBridge
  → ErrorBoundary(Sentry) → QueryProvider → WslServersProvider
  → DialogProvider → MarkedProvider → FileComponentProvider
```

`AppInterface`（按 server 作用域分层）：
- `ServerProvider` / `GlobalProvider`：多 server 连接管理
- `ServerKey`（按 server.key 重挂载）→ `ServerSDKProvider` → `ServerSyncProvider`（server 数据同步）
- `ServerScopedProviders`：`PermissionProvider` → `LayoutProvider` → `ModelsProvider`
- 会话内：`FileProvider` → `PromptProvider` → `CommentsProvider` + `SDKProvider` + `DirectoryDataProvider`

### 5.2 关键 Context（packages/app/src/context/）

| Context | 职责 |
|---|---|
| `global.tsx` | 全局 servers 列表、active server |
| `server.tsx` / `server-sdk.ts` / `server-sync.ts` | 当前 server 连接、SDK、数据同步 |
| `tabs.tsx` / `closed-tabs.ts` | Tab 与 Draft 管理 |
| `command.tsx` | 命令注册与触发（命令面板） |
| `settings.tsx` | 用户设置（含 `newLayoutDesigns` 开关） |
| `models.tsx` | Provider/Model 列表 |
| `permission.tsx` | 工具调用权限审批 |
| `file.tsx` | 文件上下文（含内容驱逐 LRU） |
| `comments.tsx` | 行级评论 |
| `language.tsx` | i18n |
| `layout.tsx` / `layout-helpers.ts` / `layout-scroll.ts` | 布局/滚动 |
| `highlights.tsx` | 高亮 |
| `notification.tsx` | 通知 |
| `prompt.tsx` | 输入框 prompt 状态 |
| `platform.tsx` | 平台抽象（web/desktop） |
| `directory-sync.ts` | 目录同步 |
| `global-sync/` | 全局数据同步子模块 |

### 5.3 Platform 抽象（跨 web/desktop）

`Platform` 接口是 renderer 与宿主解耦的关键。desktop 的 `createPlatform`（renderer/index.tsx）把 `window.api.*` 包装成 Platform；web 的 entry.tsx 用浏览器 API 实现同一接口。两者复用同一个 `AppInterface`，差异仅在 Platform 实现（`platform: "desktop" | "web"`、`storage`、`openLink`、`notify`、`updater`、`getDefaultServer` 等）。

---

## 6. 设计模式与约定

### 6.1 组件组织
- **三层复用**：`desktop(renderer) → app → session-ui → ui`，tui 也复用 `ui`
- **Provider 矩阵**：职责单一、按作用域分层（全局 / server 级 / 会话级 / draft 级）
- **按 server key 重挂载**：`<Show when={server.key} keyed>` 确保 server 切换时彻底重置子树，但 session 切换不重挂载（用错误边界 + reactive lineage）
- **lazy 路由**：`const NewSession = lazy(() => import("@/pages/new-session"))`

### 6.2 主题
- JSON 定义主题（`ui/src/theme/themes/*.json`）
- CSS 变量驱动（`--background-base` 等）
- renderer 读取 CSS 变量回传主进程设窗口背景色，防暗色白闪
- titlebar mode 同步（`setTitlebar({mode:"light"|"dark"})`）

### 6.3 错误处理
- `ErrorBoundary` 包裹整个 app，`fallback` 上报 Sentry + 渲染 `ErrorPage`
- `recordFatalRendererError` IPC 把渲染进程致命错误写主进程日志
- `ConnectionGate` + `ConnectionError` 处理 server 不可达（阻塞/后台两种检查模式，10s 超时，自动每秒重试）
- 主进程 `render-process-gone` / `child-process-gone` 事件记录日志
- Sentry 配置：dev 关 Breadcrumbs；prod 关 GlobalHandlers + BrowserApiErrors（避免误报）

### 6.4 Loading 态
- `Splash` 组件（`@opencode-ai/ui/logo`）+ `animate-pulse`
- `createResource` + `ready()` memo 聚合多个异步就绪条件（sidecar/defaultServer/windowCount/locale）

### 6.5 降级
- web 端 `disableHealthCheck` 跳过健康检查
- desktop 端无 WSL 时 `wslServersApi = undefined`
- `getDisplayBackend`/`setDisplayBackend` 当前主进程实现是 no-op（`async () => null`），预留扩展

### 6.6 代码风格（AGENTS.md）
- Effect 生成器里 `yield*` 绑定命名变量，禁止嵌套 `yield* (yield* Foo.Service).bar()`
- 禁止 `import * as`、禁止 import 别名
- 优先 `const` + 三元 + 早返回，避免 `else`/`let`
- 优先函数式数组方法 + type guard
- Bun API 优先（`Bun.file()`）
- Schema 字段 snake_case（Drizzle）
- 动态 import 重模块（启动敏感路径）

---

## 7. 可借鉴的设计要点（按重要性排序）

1. **Sidecar 用 `utilityProcess.fork` 而非 `child_process.spawn`**：共享 Electron 二进制，`postMessage` 直通，省去独立 CLI 进程的分发与版本对齐成本。主进程通过 HTTP 健康检查 + Basic auth 确认就绪。我们项目 sidecar 已修复，可考虑迁移到此模式。

2. **渲染层与 Electron 解耦的 Platform 抽象**：定义 `Platform` 接口（storage/openLink/notify/updater/fetch/getDefaultServer…），desktop 用 `window.api` 实现、web 用浏览器 API 实现，**同一套 `AppInterface` 跑两个端**。这让我们的前端能在浏览器调试，也便于将来做 Web 版。

3. **三层包复用**：`desktop(壳) → app(业务) → session-ui(会话组件) → ui(基础)`。会话/工具调用/Markdown 这些高复用组件下沉到独立包，tui 也能复用 `ui`。避免 desktop 与 tui 重复实现消息渲染。

4. **流式 Markdown 全家桶**：`marked + marked-shiki + marked-katex + dompurify + morphdom`。`@shikijs/stream` 做流式高亮，`morphdom` 做增量 DOM 合并避免流式重渲闪烁。这是 AI 对话 UI 的关键。

5. **TanStack Query + Solid Context 矩阵代替传统 store**：服务端状态用 Query 缓存，UI 状态用细粒度 Context Provider 按作用域分层。SolidJS 的响应式天然适合这种模式。

6. **文件选择器授权 token 机制**：`openFilePicker` 返回 `{token,files}`，后续 `readPickedFile(token,path)` 必须带 token，`releasePickedFiles(token)` 释放。防止渲染进程越权读任意路径——安全范本。

7. **多 Tab + Draft 会话模型**：新建会话先建 Draft（未落地的草稿），发送才转正。路由 `/new-session?draftId=` + `server+directory` key 重挂载，状态隔离干净。

8. **主题背景色双向同步**：renderer 读 CSS 变量 `--background-base` 回传主进程 `setBackgroundColor`，titlebar mode 同步。彻底解决 Electron 暗色模式白闪。

9. **Effect-TS 编排主进程生命周期**：`Effect.gen` + `Deferred` + `Fiber` 管理启动/就绪/退出，比回调/Promise 链清晰。我们项目已用 Effect-TS，可直接对齐。

10. **electron-store 多命名空间封装为 AsyncStorage**：`storeGet(name,key)` 把 electron-store 暴露成符合 `@solid-primitives/storage` 的 `AsyncStorage`，renderer 可像用 localStorage 一样用主进程持久化。

11. **MemoryRouter + per-window last-active-url**：desktop 每个窗口用 `createMemoryHistory`，并把当前 URL 存 localStorage（`opencode.desktop.window.<id>.last-active-url`），重启恢复。

12. **WSL 子系统完整支持**：Windows 上可把 sidecar 跑进 WSL distro，完整 controller（probe/install/add/remove/start），UI 有连接管理。若我们需要 Linux 环境能力可参考。

---

## 8. 与我们项目的差异点

| 维度 | OpenCode | 我们项目 |
|---|---|---|
| Sidecar | `utilityProcess.fork`（Electron utility 进程） | 已修复（具体模式待对齐） |
| Preload API 数量 | ~50 个（覆盖 sidecar/wsl/updater/store/picker/window/zoom/titlebar/menu/deeplink/notify/markdown） | 已有 50+ preload API（数量相当） |
| TUI 实现 | `@opentui/solid` + SolidJS | 已用 SolidJS + OpenTUI（对齐） |
| Markdown 依赖 | marked ^15（desktop package.json 已有） | 已有 marked 依赖（对齐） |
| 渲染框架 | SolidJS | 待确认（若已是 SolidJS 则高度对齐） |
| 构建 | electron-vite | 待确认 |
| 状态管理 | TanStack Query + Context Provider | 待确认 |
| 主进程编排 | Effect-TS | 已用 Effect-TS（对齐） |
| Electron 版本 | 42.3.3 | 42（对齐） |
| 包管理 | Bun | 待确认 |
| 终端 | ghostty-web | 待确认 |
| 代码高亮 | Shiki + marked-shiki + stream | 待确认 |

**核心差异/机会点**：
- OpenCode 把渲染层抽成 `@opencode-ai/app` 独立包，desktop 只做壳——我们若还没拆分，可借鉴此结构以支持多端复用。
- OpenCode 的 `session-ui` 是会话/工具调用渲染的独立库，配合 `ui` 基础库形成三层——可减少 desktop 与 tui 的重复实现。
- OpenCode 用 `morphdom` + `@shikijs/stream` 解决流式 markdown 闪烁，这是体验关键。
- OpenCode 的 Platform 抽象让同一套 UI 跑 web/desktop，便于浏览器调试。

---

## 9. 推荐技术选型（针对 Bun + Effect-TS + Electron 42）

基于 OpenCode 的成熟实践，针对我们项目推荐：

### 9.1 必选（与 OpenCode 对齐，风险最低）

| 类别 | 推荐 | 理由 |
|---|---|---|
| 构建 | **electron-vite** ^5 | OpenCode 同款，Electron 42 兼容，HMR 体验好 |
| 打包 | **electron-builder** 26.x | 跨平台一键产出，OpenCode 同款 |
| 前端框架 | **SolidJS** | OpenCode/TUI 同款，细粒度响应式适合 AI 流式 UI |
| 路由 | **@solidjs/router** | SolidJS 官方，desktop 用 MemoryRouter |
| 服务端状态 | **@tanstack/solid-query** | SolidJS 生态最成熟，OpenCode 同款 |
| 样式 | **Tailwind CSS** + `@tailwindcss/vite` + `tw-animate-css` | OpenCode 同款，CSS 变量主题 |
| 组件库 | **Kobalte**（`@kobalte/core`） | SolidJS headless UI 事实标准 |
| Markdown | **marked** ^15 + **marked-shiki** + **marked-katex-extension** | OpenCode 同款，流式友好 |
| 代码高亮 | **Shiki** + **@shikijs/stream** + **@shikijs/transformers** | 流式高亮必备 |
| 数学 | **KaTeX** 0.16 | via marked-katex |
| 消毒 | **dompurify** | 安全必需 |
| DOM 合并 | **morphdom** | 流式 markdown 防闪烁 |
| 虚拟列表 | **@tanstack/solid-virtual** | 长会话/大文件树 |
| 本地存储 | **electron-store** + 封装为 `AsyncStorage` | OpenCode 同款，配合 `@solid-primitives/storage` |
| 自动更新 | **electron-updater** | OpenCode 同款 |
| 窗口状态 | **electron-window-state** | 记忆窗口位置 |
| 日志 | **electron-log** | OpenCode 同款 |
| 上下文菜单 | **electron-context-menu** | OpenCode 同款 |
| 监控 | **@sentry/solid** + `@sentry/vite-plugin` | OpenCode 同款 |
| i18n | **@solid-primitives/i18n** | OpenCode 同款 |
| 后端编排 | **Effect-TS**（已对齐） | 主进程 gen/Deferred/Fiber |
| 类型检查 | **@typescript/native-preview**（tsgo） | 速度更快 |

### 9.2 推荐（按需）

| 类别 | 推荐 | 备注 |
|---|---|---|
| 终端 | **ghostty-web** | 若需内嵌终端；OpenCode 用 fork 版 |
| 文件树 | **@pierre/trees** | OpenCode 同款 |
| Diff | **diff** + **@pierre/diffs** + **remend** | 文件变更可视化 |
| 拖放 | **@dnd-kit/solid** | Tab 拖拽 |
| 模糊搜索 | **fuzzysort** | 文件/命令搜索 |
| 动画 | **motion** | 进度/转场 |
| 时间 | **luxon** | 会话时间 |
| 工具函数 | **remeda** | OpenCode 同款（替代 lodash） |
| PTY | **@lydell/node-pty** | 终端进程（多平台 optionalDeps） |
| 文件监听 | **@parcel/watcher** | 原生高性能（多平台 optionalDeps） |
| 图标 | **vite-plugin-icons-spritesheet** | sprite 图标 |

### 9.3 架构建议

1. **拆三层包**：`desktop(壳) → app(业务) → session-ui(会话组件) → ui(基础)`，tui 复用 `ui`。
2. **定义 Platform 接口**：desktop/web 双实现，renderer 无感。
3. **Sidecar 用 `utilityProcess.fork`**：配合 HTTP + Basic auth 健康检查，端口动态分配。
4. **文件选择器 token 授权**：安全必需。
5. **主题背景色双向同步**：防暗色白闪。
6. **Provider 矩阵按作用域分层**：global → server → session → draft。
7. **多 Tab + Draft 会话模型**：新建先草稿，发送才转正。
8. **主进程用 Effect.gen 编排生命周期**。

---

## 附：关键文件路径速查

| 模块 | 路径 |
|---|---|
| desktop package.json | `packages/desktop/package.json` |
| 主进程入口 | `packages/desktop/src/main/index.ts` |
| Sidecar 管理 | `packages/desktop/src/main/server.ts` |
| IPC handlers | `packages/desktop/src/main/ipc.ts` |
| 主进程 Markdown | `packages/desktop/src/main/markdown.ts` |
| Preload API | `packages/desktop/src/preload/index.ts` |
| Renderer 入口 | `packages/desktop/src/renderer/index.tsx` |
| Onboarding | `packages/desktop/src/renderer/onboarding.tsx` |
| app package.json | `packages/app/package.json` |
| App Provider 矩阵 | `packages/app/src/app.tsx` |
| Web 入口 | `packages/app/src/entry.tsx` |
| 会话页 | `packages/app/src/pages/session.tsx` |
| 布局 | `packages/app/src/pages/layout.tsx` / `layout-new.tsx` |
| Context 全集 | `packages/app/src/context/` |
| Provider 配置 | `packages/app/src/components/dialog-connect-provider.tsx` |
| session-ui | `packages/session-ui/src/components/` |
| 工具调用卡片 | `packages/session-ui/src/components/basic-tool.tsx` |
| 流式 Markdown | `packages/session-ui/src/components/markdown-stream.ts` |
| ui 主题 | `packages/ui/src/theme/` |
| 贡献规范 | `AGENTS.md` |
