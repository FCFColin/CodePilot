# OpenCode Desktop 架构调研报告

> 调研对象：https://github.com/anomalyco/opencode （默认分支 `dev`，截至 2026-07-08）
> 调研目的：为构建对标 IDE 制定实施计划提供依据
> 仓库规模：184k stars，14,337 commits，TypeScript 69.3% + MDX 27.1%

---

## 1. 技术栈总览

### 1.1 核心框架

| 维度 | 选型 | 版本 | 说明 |
|---|---|---|---|
| 桌面框架 | **Electron** | 42.3.3 | 从 Tauri 迁移而来（CONTRIBUTING.md 有记录） |
| 构建工具 | **electron-vite** | ^5 | 三目标构建（main/preload/renderer） |
| 打包工具 | **electron-builder** | 26.15.2 | 支持 mac/win/linux 全平台 |
| UI 框架 | **SolidJS** | catalog | **不是 React/Vue**，用 solid-js + @solidjs/router 0.15.4 |
| 路由 | @solidjs/router | 0.15.4 | 桌面用 MemoryRouter（createMemoryHistory） |
| 语言 | TypeScript | ~5.6.2 | 用 tsgo（native-preview）做类型检查 |
| 包管理 | Bun | bun.lock | monorepo 用 workspace |
| Monorepo | Turbo | turbo.json | 任务编排 |

### 1.2 状态管理与数据

| 维度 | 选型 | 说明 |
|---|---|---|
| 服务端状态 | **@tanstack/solid-query** 5.91.4 | 数据获取/缓存/订阅 |
| 本地 UI 状态 | **Solid 原生** createStore/createSignal | AGENTS.md 明确："Always prefer createStore over multiple createSignal calls" |
| 持久化存储 | **electron-store** 11.0.2 | 通过 IPC 暴露为 AsyncStorage 接口 |
| 路由存储 | @solid-primitives/storage | localStorage 抽象 |
| 响应式原语 | @solid-primitives/* | i18n、storage、timer、scroll、resize-observer、websocket、event-bus 等 |

> **关键结论**：不用 zustand/jotai/redux。服务端状态用 TanStack Query，本地状态用 Solid 原生响应式系统。

### 1.3 样式与组件

| 维度 | 选型 | 说明 |
|---|---|---|
| CSS 方案 | **Tailwind CSS** | @tailwindcss/vite 插件 |
| 组件库 | **@kobalte/core** | Solid 的无样式可访问组件库（headless） |
| 自研 UI 包 | @opencode-ai/ui | 设计系统，组件 `.tsx` + `.css` + `.stories.tsx` 三件套 |
| 动画 | tw-animate-css + motion 12.34.5 | |
| 拖拽 | @dnd-kit/solid + @thisbeyond/solid-dnd | |
| 虚拟列表 | @tanstack/solid-virtual | 会话列表/消息流虚拟化 |

### 1.4 Markdown 与代码高亮（重点）

| 维度 | 选型 | 说明 |
|---|---|---|
| Markdown 解析 | **marked** ^15 | 在 main 进程解析（通过 IPC `parse-markdown`） |
| 代码高亮 | **Shiki** + @shikijs/transformers 3.9.2 | |
| **流式高亮** | **@shikijs/stream** | **流式代码块高亮**（核心特性） |
| marked 插件 | marked-shiki | marked 集成 Shiki |
| 数学公式 | katex 0.16.27 + marked-katex-extension | |
| DOM 更新 | **morphdom** 2.7.8 | 高效 DOM diff/patch，避免流式更新闪烁 |
| XSS 防护 | dompurify 3.3.1 | HTML 净化 |
| 终端 ANSI | strip-ansi 7.1.2 | |
| Diff | @pierre/diffs + diff + remend | 补丁/diff 渲染 |

### 1.5 其他关键依赖

| 用途 | 依赖 | 说明 |
|---|---|---|
| 自动更新 | electron-updater 6.8.9 | |
| 窗口状态 | electron-window-state ^5.0.3 | 记忆窗口位置/大小 |
| 右键菜单 | electron-context-menu 4.1.2 | |
| 日志 | electron-log ^5 | |
| 终端 | **ghostty-web** | ghostty 终端的 Web 版（github:anomalyco/ghostty-web） |
| 文件树 | @pierre/trees 1.0.0-beta.4 | 文件树组件 |
| PTY | @lydell/node-pty | 跨平台终端模拟（optionalDependencies 按平台拆分） |
| 文件监听 | @parcel/watcher 2.5.1 | 按平台 optionalDependencies |
| 错误监控 | @sentry/solid + @sentry/vite-plugin | |
| 函数式编程 | effect | 贯穿全栈 |
| 日期 | luxon | |
| 模糊搜索 | fuzzysort | 文件搜索/命令面板 |
| 工具函数 | remeda | |

---

## 2. 项目结构概览

### 2.1 Monorepo 顶层

```
opencode/
├── packages/
│   ├── app/              # ★ SolidJS 渲染器主体（web + desktop 共用）
│   ├── desktop/          # ★ Electron 壳（main + preload + renderer 薄壳）
│   ├── session-ui/       # ★ 会话 UI 组件库（聊天/工具调用/Markdown/Diff）
│   ├── ui/               # ★ 设计系统（组件 + 主题 + 图标）
│   ├── core/             # 核心业务逻辑
│   ├── sdk/              # 客户端 SDK
│   ├── sdk-next/         # 下一代 SDK
│   ├── opencode/         # ★ 服务端（打包进 desktop 作为 sidecar）
│   ├── server/           # 服务端入口
│   ├── protocol/         # 协议定义
│   ├── schema/           # Schema（valibot/zod-openapi）
│   ├── tui/              # 终端 UI
│   ├── cli/              # CLI
│   ├── plugin/           # 插件系统
│   ├── llm/              # LLM 抽象
│   ├── identity/         # 身份认证
│   ├── enterprise/       # 企业版
│   ├── containers/       # 容器支持
│   ├── codemode/         # 代码模式
│   ├── console/          # 控制台
│   ├── web/              # 网站
│   ├── docs/             # 文档（Mintlify）
│   ├── stats/            # 统计
│   ├── slack/            # Slack 集成
│   ├── storybook/        # Storybook 配置
│   ├── http-recorder/    # HTTP 录制（测试）
│   ├── httpapi-codegen/  # HTTP API 代码生成
│   ├── effect-drizzle-sqlite/  # Effect + Drizzle SQLite
│   ├── effect-sqlite-node/     # Effect SQLite Node
│   └── script/           # 脚本
├── packages/desktop/
│   ├── icons/            # 应用图标
│   ├── resources/        # 资源文件
│   ├── scripts/          # 构建/预构建脚本
│   └── src/
│       ├── main/         # ★ 主进程
│       ├── preload/      # ★ 预加载脚本
│       └── renderer/     # ★ 渲染器薄壳
```

### 2.2 desktop/src/main 主进程结构

```
desktop/src/main/
├── index.ts                  # ★ 主入口（12KB）- 应用生命周期/窗口创建
├── sidecar.ts                # ★ sidecar 入口（被 utilityProcess.fork）
├── server.ts                 # ★ sidecar 管理（spawnLocalServer/healthCheck）
├── ipc.ts                    # ★ IPC 处理器注册（10KB，registerIpcHandlers）
├── store.ts                  # electron-store 封装（命名空间 KV）
├── store-keys.ts             # store key 常量
├── windows.ts                # 窗口管理（getWindowID/setTitlebar/zoom）
├── window-state.ts           # 窗口状态持久化（推测）
├── menu.ts                   # 应用菜单
├── desktop-menu-actions.ts   # 桌面菜单动作
├── attachment-picker.ts      # 附件选择器（token 授权机制）
├── apps.ts                   # 外部应用管理（checkAppExists/resolveAppPath）
├── markdown.ts               # Markdown 解析（IPC 代理到 main）
├── migrate.ts                # 迁移逻辑
├── logging.ts                # 日志（electron-log）
├── shell-env.ts              # Shell 环境加载
├── constants.ts              # 常量
├── initialization.ts         # 初始化
├── updater-controller.ts     # 更新器控制器（推测）
├── updater-subscriptions.ts  # 更新器订阅管理（推测）
└── *.test.ts                 # 测试
```

### 2.3 desktop/src/preload 预加载脚本

```
desktop/src/preload/
├── index.ts   # ★ contextBridge.exposeInMainWorld("api", api) - 全部 IPC 绑定
└── types.ts   # ★ ElectronAPI 类型定义（约 50+ 方法）
```

### 2.4 desktop/src/renderer 渲染器薄壳

```
desktop/src/renderer/
├── index.html          # HTML 入口
├── index.tsx           # ★ 渲染器入口（14KB）- 平台抽象 + 启动引导
├── onboarding.tsx      # ★ 首次启动引导
├── initialization.ts   # 初始化数据
├── webview-zoom.ts     # ★ 缩放控制
├── cli.ts              # CLI 相关
├── styles.css          # 空文件（样式来自 app 包）
├── env.d.ts            # 环境类型
├── i18n/               # 国际化
└── wsl/                # WSL 连接管理
    └── connections.ts
```

### 2.5 app/src 渲染器主体（核心）

```
app/src/
├── index.ts            # ★ 包导出（AppBaseProviders/AppInterface/各 context hook）
├── app.tsx             # ★ 主应用组件（19KB）- AppBaseProviders + AppInterface
├── entry.tsx           # Web 入口（5KB）
├── desktop-menu.ts     # 桌面菜单定义（7KB）
├── updater.ts          # UpdaterState 类型（475B）
├── index.css           # 全局样式（8.7KB）
├── pages/              # ★ 页面
│   ├── layout.tsx      # ★ 主布局（86KB！含侧边栏/标签页）
│   ├── layout-new.tsx  # 新版布局
│   ├── layout/         # 布局子目录
│   ├── home.tsx        # 首页（64KB）
│   ├── session.tsx     # ★ 会话页（73KB！聊天界面）
│   ├── session/        # 会话子目录
│   ├── new-session.tsx # 新建会话
│   ├── directory-layout.tsx
│   ├── error.tsx       # 错误页
│   └── home-session-*.ts  # 会话操作
├── components/         # ★ 通用组件
│   ├── command-palette.ts          # 命令面板（10KB）
│   ├── dialog-command-palette-v2.tsx  # v2 命令面板
│   ├── dialog-connect-provider.tsx    # ★ Provider 连接对话框（28KB！）
│   ├── dialog-custom-provider.tsx     # ★ 自定义 Provider（11KB）
│   ├── dialog-custom-provider-form.ts
│   ├── dialog-manage-models.tsx       # ★ 模型管理（11KB）
│   ├── dialog-edit-project.tsx        # 项目编辑
│   ├── dialog-fork.tsx                # 会话分叉
│   ├── dialog-release-notes.tsx       # ★ 发布说明（更新器 UI）
│   ├── dialog-select-directory-v2.css
│   ├── debug-bar.tsx                  # 调试栏
│   └── ...
├── context/            # ★ Context Providers（状态管理核心）
│   ├── platform.tsx      # Platform 抽象（注入 window.api）
│   ├── server.tsx        # ServerConnection + useServer
│   ├── server-sdk.tsx    # useServerSDK（SDK 封装）
│   ├── server-sync.tsx   # useServerSync（数据同步）
│   ├── tabs.tsx          # useTabs（标签页管理）
│   ├── layout.tsx        # useLayout（布局状态）
│   ├── command.tsx       # useCommand（命令系统）
│   ├── language.tsx      # 语言/i18n
│   └── ...
├── hooks/              # 自定义 hooks
│   └── use-providers.ts  # Provider 列表
├── constants/          # 常量
│   └── file-picker.ts    # 文件选择器配置
├── addons/             # 插件/扩展
├── i18n/               # 国际化资源
└── wsl/                # WSL 类型与 context
```

### 2.6 session-ui/src 会话 UI 组件库

```
session-ui/src/
├── components/
│   ├── basic-tool.tsx              # ★ 基础工具调用 UI（11KB + css + stories）
│   ├── file.tsx                    # ★ 文件组件（35KB！代码/diff/内容）
│   ├── file-media.tsx              # 媒体文件
│   ├── file-search.tsx             # 文件搜索
│   ├── file-ssr.tsx                # 文件 SSR
│   ├── apply-patch-file.ts         # 补丁应用
│   ├── line-comment-annotations.tsx # 行注释（20KB）
│   ├── line-comment-styles.ts
│   ├── dock-prompt.tsx             # dock 提示
│   ├── markdown-stream.ts          # ★ 流式 Markdown（核心）
│   ├── markdown-cache.tsx          # ★ Markdown 缓存
│   ├── message-file.ts             # 消息文件
│   ├── message-part-text.ts        # 消息文本部分
│   ├── session-diff.ts             # 会话 diff
│   └── ...
├── context/          # 会话 context
├── pierre/           # @pierre/trees 集成（文件树）
├── styles/           # 样式
└── v2/               # v2 组件（迁移中）
```

### 2.7 ui/src 设计系统

```
ui/src/
├── components/        # 组件（.tsx + .css + .stories.tsx 三件套）
│   ├── accordion.tsx
│   ├── button.tsx
│   ├── card.tsx
│   ├── avatar.tsx
│   ├── animated-number.tsx
│   ├── app-icon.tsx
│   ├── app-icons/     # 应用图标集
│   └── ...（标准设计系统组件）
├── theme/             # ★ 主题系统
│   ├── context.tsx              # useTheme（12KB）
│   ├── resolve.ts               # 主题解析器（25KB！）
│   ├── color.ts                 # 颜色系统（8.7KB）
│   ├── default-themes.ts        # 默认主题
│   ├── desktop-theme.schema.json # 桌面主题 JSON Schema（6KB）
│   ├── loader.ts                # 主题加载器
│   ├── types.ts                 # 主题类型
│   ├── themes/                  # 主题定义目录
│   └── v2/                      # v2 主题
├── context/
├── hooks/
├── i18n/
├── styles/
├── assets/
├── storybook/
└── v2/
```

---

## 3. 关键模块详解

### 3.1 Sidecar 服务架构（核心中的核心）

OpenCode 把整个服务端（`packages/opencode`）打包进 Electron，作为 **utility process** 运行，渲染器通过 **HTTP** 与之通信。

**关键文件**：`packages/desktop/src/main/server.ts`、`packages/desktop/electron.vite.config.ts`

**工作流程**：

1. **打包阶段**：electron.vite.config.ts 中通过虚拟模块 `virtual:opencode-server` 解析到 `../opencode/dist/node/node.js`，把服务端代码打包进 `sidecar.js`
2. **启动阶段**：`spawnLocalServer()` 用 `utilityProcess.fork(sidecar.js)` 创建子进程
3. **握手**：main 进程 `postMessage({ type: "start", hostname, port, password, userDataPath })`，sidecar 回复 `{ type: "ready" }`
4. **健康检查**：HTTP GET `/global/health`（Basic Auth `opencode:password`），每 100ms 轮询直到通过
5. **渲染器连接**：渲染器拿到 `{ url, username, password }` 后，直接用 `fetch` 访问 sidecar 的 HTTP API

**关键代码模式**（server.ts）：
```typescript
const child = utilityProcess.fork(sidecar, [], {
  env: createSidecarEnv(),
  serviceName: SIDECAR_SERVICE_NAME,
  stdio: "pipe",
})
child.postMessage({ type: "start", hostname, port, password, userDataPath })
// 等待 { type: "ready" } 消息 + HTTP 健康检查
```

**vite 配置中的虚拟模块**：
```typescript
{
  name: "opencode:virtual-server-module",
  resolveId(id) {
    if (id === "virtual:opencode-server") return this.resolve(`${OPENCODE_SERVER_DIST}/node.js`)
  },
}
```

> **重大启示**：AI 流式回复**不走 IPC**，而是走 HTTP（SSE/streaming fetch）。IPC 仅用于 Electron 特有的 OS 集成。

### 3.2 IPC 通信约定（contextBridge）

**关键文件**：`packages/desktop/src/preload/index.ts`、`types.ts`、`packages/desktop/src/main/ipc.ts`

#### 3.2.1 三种通信模式

1. **请求-响应**：`ipcRenderer.invoke("channel", ...args)` ↔ `ipcMain.handle("channel", handler)`
2. **事件推送**：`ipcRenderer.on("event", handler)` ↔ `ipcMain.send("event", data)` / `webContents.send`
3. **订阅-取消**：返回清理函数，内部用 Set 管理回调

#### 3.2.2 订阅模式示例（updater）

```typescript
// preload
const updaterCallbacks = new Set<(state: UpdaterState) => void>()
const updaterHandler = (_, state) => {
  updaterCallbacks.forEach(cb => cb(state))
}
updater: {
  subscribe: async (cb) => {
    updaterCallbacks.add(cb)
    if (updaterState) cb(updaterState)  // 立即发送当前状态
    if (!updaterSubscription) {
      ipcRenderer.on("updater-state", updaterHandler)
      updaterSubscription = ipcRenderer.invoke("updater-subscribe")
    }
    await updaterSubscription
    return () => {  // 返回取消订阅函数
      updaterCallbacks.delete(cb)
      if (updaterCallbacks.size > 0) return
      ipcRenderer.removeListener("updater-state", updaterHandler)
      updaterSubscription = undefined
      void ipcRenderer.invoke("updater-unsubscribe")
    }
  },
  check: () => ipcRenderer.invoke("updater-check"),
  install: () => ipcRenderer.invoke("updater-install"),
}
```

#### 3.2.3 IPC 处理器依赖注入（main/ipc.ts）

```typescript
type Deps = {
  killSidecar: () => Promise<void> | void
  awaitInitialization: () => Promise<ServerReadyData>
  updater: UpdaterController
  // ... 所有外部依赖
}
export function registerIpcHandlers(deps: Deps) {
  ipcMain.handle("kill-sidecar", () => deps.killSidecar())
  // ...
}
```

> 这是一种**可测试的设计**：IPC 处理器不直接依赖全局状态，而是接收 deps 注入。

#### 3.2.4 完整 API 分组（约 50+ 方法）

| 分组 | 方法 | 说明 |
|---|---|---|
| **Sidecar** | killSidecar, awaitInitialization, getDefaultServerUrl, setDefaultServerUrl | 服务器生命周期 |
| **Store** | storeGet/Set/Delete/Clear/Keys/Length | 命名空间 KV（electron-store） |
| **窗口** | getWindowCount/ID/Focused, setWindowFocus, showWindow, relaunch | 窗口管理 |
| **缩放** | getZoomFactor/setZoomFactor, getPinchZoomEnabled/setPinchZoomEnabled, onZoomFactorChanged, onPinchZoomEnabledChanged | webview 缩放 |
| **文件选择** | openDirectoryPicker, openFilePicker, readPickedFile, releasePickedFiles, getPathForFile, saveFilePicker | **token 授权机制** |
| **OS 集成** | openLink, openPath, readClipboardImage, showNotification | 系统集成 |
| **标题栏** | setTitlebar, setBackgroundColor | 自定义标题栏 |
| **菜单** | onMenuCommand, runDesktopMenuAction | 应用菜单 |
| **更新器** | updater.subscribe/check/install | 自动更新 |
| **WSL** | wslServers.getState/subscribe/probeRuntime/refreshDistros/installWsl/installDistro/installOpencode/openTerminal/addServer/removeServer/startServer | WSL 管理 |
| **Deep Link** | consumeInitialDeepLinks, onDeepLink | 协议跳转 |
| **显示后端** | getDisplayBackend, setDisplayBackend | Linux wayland/auto |
| **Markdown** | parseMarkdownCommand | **main 进程解析 markdown** |
| **应用** | checkAppExists, resolveAppPath | 外部应用查找 |
| **CLI** | installCli | CLI 安装 |
| **调试** | exportDebugLogs, recordFatalRendererError | 调试/错误上报 |
| **Onboarding** | isFirstLaunchOnboardingPending, finishFirstLaunchOnboarding | 首次引导 |

#### 3.2.5 文件选择器的 token 授权机制（亮点）

```typescript
// 返回 { token, files: [{path, name, size}] }
const result = await window.api.openFilePicker({ multiple, extensions })
for (const file of result.files) {
  const data = await window.api.readPickedFile(result.token, file.path)  // 用 token 读
}
await window.api.releasePickedFiles(result.token)  // 释放授权
```

> 安全设计：选择器返回 token，渲染器只能通过 token 读取已选文件，用完即释放。

### 3.3 Platform 抽象层（渲染器与 Electron 解耦）

**关键文件**：`packages/desktop/src/renderer/index.tsx` 的 `createPlatform()`、`packages/app/src/context/platform.tsx`

渲染器**不直接调用 `window.api`**，而是通过 `PlatformProvider` 注入一个 `Platform` 对象。这使得同一套 app 代码可运行在 web 和 desktop。

```typescript
const createPlatform = (windowState): Platform => ({
  platform: "desktop",
  os,  // macos/windows/linux
  version: pkg.version,
  windowID: windowState.id,
  // 文件选择器 - 包装 window.api
  openDirectoryPickerDialog(opts) { return window.api.openDirectoryPicker(...) },
  openAttachmentPickerDialog(opts, onFile) { /* 调用 window.api.openFilePicker */ },
  // 存储 - 把 electron-store 包装成 AsyncStorage
  storage: (name) => ({
    getItem: (k) => window.api.storeGet(name, k),
    setItem: (k, v) => window.api.storeSet(name, k, v),
    // ...
  }),
  // 更新器
  updater: { state: updaterState, check, install },
  // 服务器连接
  getDefaultServer: async () => { /* window.api.getDefaultServerUrl */ },
  setDefaultServer: async (url) => { /* window.api.setDefaultServerUrl */ },
  // 通知
  notify: async (title, desc, href) => { /* Notification API + window.api.showWindow */ },
  // ...
})
```

> **设计要点**：Platform 接口是 web/desktop 的统一抽象。web 实现用浏览器 API，desktop 实现用 window.api。

### 3.4 渲染器启动流程

**关键文件**：`packages/desktop/src/renderer/index.tsx`

```
1. Sentry 初始化（可选）
2. initI18n()
3. 订阅 updater 状态
4. 监听 deep links
5. createResource(async () => window.api.getWindowID())  // 获取窗口 ID
6. DesktopRoot:
   a. createPlatform(windowState)  // 创建平台抽象
   b. PlatformProvider value={platform}  // 注入
   c. AppBaseProviders locale={locale}  // 基础 providers
   d. createResource(window.api.awaitInitialization)  // 等待 sidecar
   e. createResource(platform.getDefaultServer)  // 获取默认服务器
   f. effectiveDefaultServer() 计算
   g. AppInterface  // 渲染主界面
      - defaultServer: 服务器 key
      - servers: 服务器列表（sidecar + WSL）
      - router: DesktopMemoryRouter
      - startup: onboarding promise
      - serverScoped: <DesktopFirstLaunchOnboarding />
7. Inner: 绑定菜单命令 + 主题同步背景色
```

**MemoryRouter 的 URL 持久化**：
```typescript
function DesktopMemoryRouter(props) {
  const history = createMemoryHistory()
  const initialUrl = getLastActiveUrl(props.windowID)  // localStorage
  if (initialUrl !== "/") history.set({ value: initialUrl, replace: true })
  onCleanup(history.listen(v => setLastActiveUrl(props.windowID, v)))
  return <MemoryRouter {...props} history={history} />
}
```

### 3.5 流式回复实现机制

**关键文件**：`packages/session-ui/src/components/markdown-stream.ts`、`markdown-cache.tsx`

**技术栈**：
- `@shikijs/stream` - Shiki 的流式代码高亮
- `marked` + `marked-shiki` - Markdown 解析 + Shiki 集成
- `morphdom` - DOM diff/patch，避免流式更新时整树重绘
- `dompurify` - XSS 防护

**机制**：
1. AI 回复通过 HTTP（sidecar）流式返回
2. `markdown-stream` 组件增量解析流式 Markdown
3. `@shikijs/stream` 处理未闭合代码块的实时高亮
4. `morphdom` 对比新旧 DOM，只 patch 差异部分（防闪烁）
5. `markdown-cache` 缓存已解析结果，避免重复解析

> 这与 AGENTS.md 中 "make session timelines much faster AND without flicker" 的 commit 目标一致。

### 3.6 工具调用可视化（Tool Call UI）

**关键文件**：`packages/session-ui/src/components/basic-tool.tsx`（11KB）

**设计模式**：
- 通用 `basic-tool` 组件作为工具调用基底
- 配套 `basic-tool.css`（7.8KB）和 `basic-tool.stories.tsx`（Storybook 测试）
- 不同工具类型（bash/edit/read/write/grep 等）复用 basic-tool 框架
- 文件相关工具用 `file.tsx`（35KB，支持代码/diff/内容多视图）
- 补丁应用用 `apply-patch-file.ts`
- 行级注释用 `line-comment-annotations.tsx`（20KB）

### 3.7 会话侧边栏 / 标签页

**关键文件**：`packages/app/src/pages/layout.tsx`（86KB）、`packages/app/src/context/tabs.tsx`

- `useTabs()` hook 管理标签页状态
- `useLayout()` hook 管理布局（侧边栏展开/折叠）
- 会话操作：新建（new-session.tsx）、分叉（dialog-fork.tsx）、归档（home-session-archive.ts）
- 最近 commit "fix(app): route new sessions through tabs" 说明会话通过 tabs 路由

### 3.8 Provider 配置界面

**关键文件**：
- `packages/app/src/components/dialog-connect-provider.tsx`（28KB，最大对话框）
- `packages/app/src/components/dialog-custom-provider.tsx`（11KB）
- `packages/app/src/components/dialog-custom-provider-form.ts`（表单逻辑）
- `packages/app/src/components/dialog-manage-models.tsx`（11KB，模型管理）
- `packages/app/src/hooks/use-providers.ts`（Provider 列表 hook）

### 3.9 主题切换实现

**关键文件**：`packages/ui/src/theme/` 目录

- `context.tsx`（12KB）- `useTheme()` hook，提供 `themeId()`、`mode()` 等
- `resolve.ts`（25KB）- 主题解析器（把主题定义解析为 CSS 变量）
- `color.ts`（8.7KB）- 颜色系统
- `default-themes.ts` - 默认亮/暗主题
- `desktop-theme.schema.json`（6KB）- 桌面主题 JSON Schema（支持自定义主题文件）
- `loader.ts` - 主题加载器
- `themes/` - 主题定义目录
- `v2/` - v2 主题（迁移中）

**主题与窗口背景同步**（renderer/index.tsx）：
```typescript
const theme = useTheme()
createEffect(() => {
  theme.themeId()
  theme.mode()
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--background-base")
  if (bg) void window.api.setBackgroundColor(bg)  // 同步到 Electron 窗口
})
```

**标题栏主题**：`window.api.setTitlebar({ mode: "light"|"dark", scheme })`

### 3.10 首次启动引导（Onboarding）

**关键文件**：`packages/desktop/src/renderer/onboarding.tsx`（2.5KB）

- `DesktopFirstLaunchOnboarding` 组件
- 通过 `AppInterface` 的 `serverScoped` prop 注入（即每个服务器范围执行一次）
- IPC：`isFirstLaunchOnboardingPending()` / `finishFirstLaunchOnboarding(createDefaultProject)`
- 启动 promise：`onboarding.promise` 在 onboarding 完成前阻塞主界面

### 3.11 更新器 UI

**关键文件**：
- `packages/app/src/components/dialog-release-notes.tsx`（4.8KB）- 发布说明对话框
- `packages/app/src/updater.ts` - `UpdaterState` 类型
- `packages/desktop/src/main/updater-controller.ts` + `updater-subscriptions.ts`

**状态机**：`UpdaterState` 有 `status: "disabled" | ...` 等状态
**交互**：subscribe 订阅状态 → check 检查更新 → install 安装 → dialog-release-notes 展示

### 3.12 文件树浏览

**关键文件**：`packages/session-ui/src/pierre/` 目录

- 使用 `@pierre/trees` 1.0.0-beta.4 库
- session-ui 通过 `./pierre` 和 `./pierre/*` 导出
- 配合 `@parcel/watcher` 做文件监听

---

## 4. 设计模式与约定

### 4.1 分层架构总结

```
┌─────────────────────────────────────────────────┐
│  Renderer (packages/app + desktop/renderer)     │
│  SolidJS + TanStack Query + Tailwind            │
│  ├─ Platform 抽象（解耦 web/desktop）           │
│  ├─ Context Providers（server/tabs/layout/...）  │
│  ├─ Pages（layout/session/home）                │
│  └─ Components（dialogs/palette）               │
├─────────────────────────────────────────────────┤
│  Preload (desktop/preload)                      │
│  contextBridge.exposeInMainWorld("api", ...)    │
│  ├─ invoke 请求-响应                            │
│  ├─ on 事件推送                                 │
│  └─ subscribe 订阅（返回清理函数）              │
├─────────────────────────────────────────────────┤
│  Main (desktop/main)                            │
│  ├─ index.ts 生命周期                           │
│  ├─ server.ts sidecar 管理（utilityProcess）    │
│  ├─ ipc.ts 处理器（依赖注入）                   │
│  ├─ store.ts electron-store                     │
│  └─ updater/menu/windows/...                    │
├─────────────────────────────────────────────────┤
│  Sidecar (packages/opencode)                    │
│  HTTP Server（utility process）                 │
│  ├─ /global/health 健康检查                     │
│  └─ AI/会话/工具 API（SSE 流式）                │
└─────────────────────────────────────────────────┘
```

### 4.2 数据流约定

| 场景 | 通道 | 说明 |
|---|---|---|
| AI 流式回复 | **HTTP SSE** | 渲染器 → sidecar，不经 IPC |
| 会话/消息 CRUD | **HTTP** | 渲染器 → sidecar（TanStack Query 缓存） |
| 文件选择/窗口/通知 | **IPC invoke** | 渲染器 → main |
| 更新器/菜单/深链 | **IPC 事件** | main → 渲染器（on/subscribe） |
| 持久化设置 | **IPC store*** | 渲染器 → main → electron-store |

### 4.3 组件组织约定

1. **三件套**：`.tsx`（组件）+ `.css`（样式）+ `.stories.tsx`（Storybook）
2. **Context 模式**：每个领域一个 context（server/tabs/layout/command/providers/language/platform/wsl）
3. **hooks 目录**：自定义 hooks 放 `hooks/`
4. **v2 迁移**：session-ui 和 ui 都有 `v2/` 目录，正在渐进式重构
5. **测试**：`.test.ts` 旁路测试，e2e 用 Playwright（packages/app/e2e/），unit 用 bun test + happydom

### 4.4 AGENTS.md 中的关键约定

来自 `packages/app/AGENTS.md`：
- **优先级**：稳定性 > 简洁性 > 性能
- 改 session/timeline 代码前先录基准
- **禁止重启 app 或 server 进程**
- SolidJS 中**优先用 `createStore`** 而非多个 `createSignal`
- 工具调用要并行

来自 `packages/desktop/AGENTS.md`：
- 渲染器**只调用** `src/preload` 的 `window.api`
- main 进程 IPC 处理器注册在 `src/main/ipc.ts`

---

## 5. 可借鉴的设计要点

### 5.1 ★ Sidecar via utilityProcess（最值得借鉴）

用 Electron 的 `utilityProcess.fork()` 而非 `child_process.fork()` 或 `node-pty` 运行服务端：
- 进程隔离 + 崩溃不影响主进程
- 通信用 postMessage（结构化克隆）而非 stdio
- 服务端 HTTP API 直接复用（web/desktop/CLI 共用）
- 渲染器用标准 fetch/TanStack Query，无需特殊 IPC

### 5.2 ★ Platform 抽象层

`Platform` 接口统一了 web/desktop 的能力差异：
- 文件选择、存储、通知、更新器、服务器连接、打开链接……
- 一套 app 代码，两个平台实现
- 通过 Solid Context 注入，测试时可 mock

### 5.3 ★ IPC 订阅模式

`subscribe` 返回**取消函数**，内部用 Set 管理回调 + 懒订阅：
- 多组件订阅同一事件只建一个 IPC listener
- 最后一个取消时才移除 listener
- 立即发送当前状态（updaterState 缓存）

### 5.4 ★ IPC 处理器依赖注入

`registerIpcHandlers(deps)` 接收所有外部依赖，便于测试。

### 5.5 ★ 流式 Markdown（morphdom + @shikijs/stream）

- `@shikijs/stream` 处理未闭合代码块
- `morphdom` 做最小化 DOM patch（防闪烁）
- `markdown-cache` 避免重复解析

### 5.6 ★ 文件选择 token 授权

安全设计：选择器返回 token，渲染器凭 token 读取，用完释放。

### 5.7 ★ 主题 JSON Schema

`desktop-theme.schema.json` 支持用户自定义主题文件，配合 `loader.ts` 加载。

### 5.8 ★ MemoryRouter + URL 持久化

每个窗口记住最后活跃 URL，重启恢复。

### 5.9 组件三件套 + Storybook

`.tsx` + `.css` + `.stories.tsx` 保证组件可独立开发/测试。

### 5.10 marked 在 main 进程解析

`parseMarkdownCommand` IPC 把 Markdown 解析放到 main 进程，避免渲染器卡顿。

---

## 6. 与本项目的差异点提示

> 背景：本项目（编码智能体CLI）`packages/desktop` 已有 main.ts/preload.ts/renderer.ts/sidecar-client.ts/sidecar-entry.ts/store.ts/updater.ts/window.ts/window-registry.ts/menu.ts，preload 已有 50+ API，sidecar 已修复。

### 6.1 框架差异（重大）

| 维度 | OpenCode | 本项目（推测） |
|---|---|---|
| UI 框架 | **SolidJS** | 需确认（tui 用 .tsx，可能 React 系） |
| 状态管理 | TanStack solid-query + createStore | 需确认 |
| 样式 | Tailwind + Kobalte | 需确认 |
| Markdown | marked + Shiki stream + morphdom | tui 已有 MarkdownRenderer.tsx |

> **注意**：若本项目用 React，不能直接照搬 OpenCode 的 Solid 组件，但可借鉴架构模式（sidecar/IPC/Platform 抽象/订阅模式）。session-ui 和 ui 包是 Solid 专用，无法直接复用。

### 6.2 Sidecar 实现差异

| 维度 | OpenCode | 本项目 |
|---|---|---|
| 进程类型 | `utilityProcess.fork` | 需确认（有 sidecar-client.ts/sidecar-entry.ts） |
| 通信 | postMessage + HTTP | 需确认（有 sidecar-rpc.test.ts，可能用 RPC） |
| 服务端复用 | web/desktop/CLI 共用 HTTP API | 需确认 |

### 6.3 已具备的能力（无需重复实现）

- preload 50+ API（已对齐 OpenCode 规模）
- sidecar 已修复
- window-registry.ts（多窗口）
- store.ts/updater.ts（已存在）

### 6.4 可能需要补强的方向

1. **Platform 抽象层**：OpenCode 的 `createPlatform` + `PlatformProvider` 模式值得借鉴，把 `window.api` 调用集中封装
2. **订阅模式标准化**：updater 的 subscribe-返回清理函数-懒订阅模式
3. **流式 Markdown**：若尚无流式高亮，引入 `@shikijs/stream` + morphdom
4. **主题系统**：JSON Schema + loader 支持自定义主题
5. **MemoryRouter URL 持久化**：每窗口记住最后 URL
6. **文件选择 token 授权**：安全增强
7. **IPC 处理器依赖注入**：提升可测试性
8. **组件三件套 + Storybook**：设计系统规范化

### 6.5 调研局限

- 未深入 `packages/app/src/app.tsx`（19KB 主壳）和 `pages/session.tsx`（73KB 聊天页）的源码细节
- 未读取 `markdown-stream.ts` 的完整实现
- 未确认 `updater-controller.ts` 的具体逻辑
- 主题 `resolve.ts`（25KB）的解析细节未展开
- `packages/protocol` 和 `packages/sdk` 的协议定义未展开

> 如需深入某模块，可指定文件路径再做定点抓取。

---

## 附录：关键文件路径速查

| 模块 | 文件 |
|---|---|
| 主进程入口 | `packages/desktop/src/main/index.ts` |
| Sidecar 管理 | `packages/desktop/src/main/server.ts` |
| IPC 处理器 | `packages/desktop/src/main/ipc.ts` |
| Preload API | `packages/desktop/src/preload/index.ts` |
| Preload 类型 | `packages/desktop/src/preload/types.ts` |
| 渲染器入口 | `packages/desktop/src/renderer/index.tsx` |
| Onboarding | `packages/desktop/src/renderer/onboarding.tsx` |
| 应用主壳 | `packages/app/src/app.tsx` |
| 包导出 | `packages/app/src/index.ts` |
| 主布局 | `packages/app/src/pages/layout.tsx` |
| 会话页 | `packages/app/src/pages/session.tsx` |
| Provider 对话框 | `packages/app/src/components/dialog-connect-provider.tsx` |
| 主题 context | `packages/ui/src/theme/context.tsx` |
| 主题解析器 | `packages/ui/src/theme/resolve.ts` |
| 流式 Markdown | `packages/session-ui/src/components/markdown-stream.ts` |
| 工具调用 UI | `packages/session-ui/src/components/basic-tool.tsx` |
| 文件组件 | `packages/session-ui/src/components/file.tsx` |
| electron-vite 配置 | `packages/desktop/electron.vite.config.ts` |
| desktop package.json | `packages/desktop/package.json` |
| app package.json | `packages/app/package.json` |
| session-ui package.json | `packages/session-ui/package.json` |
