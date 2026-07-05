# langcli TUI 实现调研

> 仓库：https://github.com/LangcliTeam/langcli
> 技术栈：自研 ink（React 19 + react-reconciler + yoga + termio），Claude Code 风格 fork
> 本地克隆：`%TEMP%\tui-research\langcli`
> 调研日期：2026-07-05

langcli 是基于 Claude Code Base（CCB）二次开发的编码智能体 CLI，最大亮点是**没有依赖 Ink 官方库，而是自研了一套 ink 内核**（`src/ink/`，约 18130 行 / 100 文件），用 `react-reconciler` 把 React 19 树直接渲染到终端。本文按 12 维度展开，维度 1/2/4 详写（自研 ink 为核心观察点），其余略写但均引用源码证据。

---

## 维度 1：TUI 技术栈选型

**结论：自研 ink，而非使用 Ink 官方库。** 技术栈由四个自研/组合件构成，各司其职。

### 1.1 证据：package.json 无 ink 依赖

`package.json` 中依赖列表包含 `react ^19.2.4`、`react-reconciler ^0.33.0`，**没有任何 `ink` / `ink-*` 官方包**。辅助库仅 `chalk`、`cli-boxes`、`wrap-ansi`、`cli-highlight` 等纯文本工具。测试框架为 `bun:test`，lint 用 `biome`。这证明渲染内核完全自研，仅复用底层文本处理工具。

### 1.2 四个角色

| 角色 | 实现 | 职责 |
|------|------|------|
| React 视图层 | `react@19.2.4` + `react-reconciler@0.33.0` | 组件树声明 UI，Fiber 调度更新 |
| 自研 ink 内核 | `src/ink/`（ink.tsx / reconciler.ts / dom.ts / renderer.ts） | 自定义 host config，把 React 树映射到终端 |
| 布局引擎 | `src/native-ts/yoga-layout/`（自研 TS 端口，**非 WASM**） | 单遍 flexbox 计算 |
| 终端 IO | `src/ink/termio/`（parser.ts / csi.ts / dec.ts） | 流式 ANSI 解析 + DEC 私有模式控制 |

### 1.3 为什么自研而非用 Ink 官方库

`README.md` 明确说明本项目基于 CCB（Claude Code Base）二次开发，目标 100% Claude Code 兼容，并集成 LangRouter。自研 ink 的动机可从代码能力反推：

1. **ConcurrentRoot 支持**：`src/ink/reconciler.ts` 使用 `react-reconciler` 的 ConcurrentRoot + Fiber，可享受 React 19 的并发特性（`useDeferredValue`、`useSyncExternalStore`）。Ink 官方库长期停留在 legacy sync 模式。
2. **完整终端协议掌控**：`src/ink/termio/` 自研流式 ANSI 解析器，支持 kitty keyboard protocol、xterm modifyOtherKeys、SGR mouse、BSU/ESU 同步更新（DEC 2026）。这些在 Ink 官方库中要么不支持要么需 patch。
3. **yoga 自研 TS 端口**：`src/native-ts/yoga-layout/index.ts` 文件头注释表明是**自研 TypeScript 实现**（非 WASM 绑定），单遍 flexbox，免除了 native addon 的安装负担与跨平台编译问题。
4. **双缓冲 + diff 渲染**：`src/ink/ink.tsx` 维护 `frontFrame`/`backFrame` 双帧（`ink.tsx#L174-L175`），配合 `log-update` diff 与 BSU/ESU 原子刷新，避免闪烁。

### 1.4 与 CodePilot 基线的对比

CodePilot（基线，见 `00-baseline-codepilot.md`）用 Python `rich` + `prompt_toolkit`，是"框架即应用"思路的 Python 版本；langcli 自研 ink 则是同一思路的 React 版本——**框架本身即应用的核心代码**，而非调用第三方框架。

---

## 维度 2：架构分层

`src/ink/`（自研内核）与业务层清晰分离，业务层通过 `src/ink.ts` 统一入口消费内核 API。

### 2.1 目录结构树

```
langcli/src/
├── ink/                      # 自研 ink 内核（约 18130 行 / 100 文件）
│   ├── ink.tsx               # Ink 类核心：渲染管线、双缓冲、alt-screen、调度（2005 行）
│   ├── reconciler.ts         # react-reconciler host config（512 行）
│   ├── dom.ts                # 虚拟 DOM 节点定义（DOMElement/TextNode，484 行）
│   ├── renderer.ts           # createRenderer，renderNodeToOutput（178 行）
│   ├── log-update.ts         # diff 算法 + fullFrame 渲染（120+ 行）
│   ├── parse-keypress.ts     # 按键状态机解析（kitty/modifyOtherKeys/SGR mouse）
│   ├── constants.ts          # FRAME_INTERVAL_MS = 16
│   ├── root.ts               # render / createRoot API
│   ├── render-to-screen.ts   # renderToScreen 独立渲染（用于搜索扫描）
│   ├── layout/
│   │   └── yoga.ts           # YogaLayoutNode 适配器（308 行）
│   ├── components/
│   │   ├── App.tsx           # 内部 App 类：stdin 监听、raw mode、kitty 启用（620+ 行）
│   │   ├── Box.tsx           # Box 组件（flexbox 容器）
│   │   └── ...
│   └── termio/
│       ├── parser.ts         # 流式 ANSI parser（394 行）
│       ├── csi.ts            # CSI 序列类型与生成
│       └── dec.ts            # DEC 私有模式（ALT_SCREEN/MOUSE/BRACKETED_PASTE/SYNCHRONIZED_UPDATE）
├── native-ts/
│   └── yoga-layout/          # 自研 yoga TS 端口（非 WASM），单遍 flexbox
├── ink.ts                    # 业务层入口：withTheme 包装，导出 Box/Text/useInput 等
├── screens/
│   └── REPL.tsx              # REPL 主屏幕（964+ 行，export function REPL 在 L908）
├── components/               # 业务组件（Markdown/Spinner/Message/StructuredDiff/...）
├── keybindings/              # 键位系统（18 context，chord，JSON 可配置）
│   ├── parser.ts             # parseKeystroke/parseChord（203 行）
│   ├── defaultBindings.ts    # DEFAULT_BINDINGS（340 行）
│   ├── resolver.ts           # resolveKeyWithChordState（244 行）
│   ├── schema.ts             # Zod schema，KEYBINDING_CONTEXTS(18) + KEYBINDING_ACTIONS
│   └── useKeybinding.ts      # useKeybinding hook
├── state/                    # 状态管理
│   ├── store.ts              # createStore<T>（34 行）
│   └── AppState.tsx          # AppStateProvider + useSyncExternalStore
├── hooks/                    # useTextInput/useVimInput/useCancelRequest/...
├── tools/<Tool>/UI.tsx       # 每工具一个 UI 组件（renderToolUseMessage）
└── QueryEngine.ts            # 对话编排，AbortController 取消
```

### 2.2 分层关系

- **内核层 `src/ink/`**：不依赖业务，提供 React → 终端的完整映射。通过 `src/ink.ts` 暴露 `Box`/`Text`/`useInput`/`render`/`createRoot` 等 API。
- **业务层**：`src/screens/REPL.tsx` 是主屏幕，组合 `src/components/`、`src/hooks/`、`src/tools/*/UI.tsx`。
- **状态层 `src/state/`**：独立于内核，通过 `useSyncExternalStore` 桥接 React。
- **键位层 `src/keybindings/`**：独立子系统，通过 `useKeybinding` hook 注入 React 树。

---

## 维度 3：状态管理

**结论：自研 createStore + useSyncExternalStore，未使用 Redux/Zustand。**

### 3.1 自研 store

`src/state/store.ts#L10-L33` 实现 `createStore<T>`，三段式 API：`getState` / `setState` / `subscribe`。`setState` 用 `Object.is` 比较去重（`store.ts#L23`），变更后同步通知所有 listener（`store.ts#L26`）。整个实现仅 34 行，零依赖。

### 3.2 React 桥接

`src/state/AppState.tsx`（150+ 行）的 `AppStateProvider` 通过 `useSyncExternalStore` 把 store 接入 React 19。`useAppState(selector)` 形式的 hook 让组件按需订阅切片。`src/components/App.tsx` 顶层用 `AppStateProvider` 包裹整树。

### 3.3 状态到终端的更新路径

store.setState → listener 触发 → useSyncExternalStore 通知 React → reconciler 调度 → `scheduleRender`（`ink.tsx#L156`）→ `onRender`（`ink.tsx#L520`）→ 双缓冲 diff → 写终端。整条链路无需手动 forceUpdate。

---

## 维度 4：渲染管线

**结论：react-reconciler 自定义 host config → yoga 布局 → termio 输出，双缓冲 + diff 渲染，16ms 节流。** 这是自研 ink 的核心，详写。

### 4.1 host config：React 树 → 虚拟 DOM

`src/ink/reconciler.ts`（512 行）用 `react-reconciler` 创建自定义 renderer。`createInstance` 把 React 元素转成 `DOMElement`（定义在 `src/ink/dom.ts`，484 行），`appendChildToContainer`/`commitUpdate` 等 hook 维护虚拟 DOM 树。`dom.ts` 中 `yogaNode` 懒创建，节点 markDirty 后才参与布局。reconciler 选用 `ConcurrentRoot`，享受 React 19 并发调度。commit 阶段有性能 instrumentation 钩子。

### 4.2 布局：yoga 自研 TS 端口

`src/ink/layout/yoga.ts`（308 行）的 `YogaLayoutNode` 是适配器，封装 `src/native-ts/yoga-layout/index.ts`。后者文件头注释明确是**自研 TypeScript 端口（非 WASM）**，单遍 flexbox 实现。`onComputeLayout` 阶段调用 `calculateLayout`，输出每个节点的 `left/top/width/height`。

### 4.3 渲染：onRender 调度与节流

`src/ink/constants.ts#L2` 定义 `FRAME_INTERVAL_MS = 16`（约 60fps）。`src/ink/ink.tsx#L292-L293` 构造 `scheduleRender`：

```ts
const deferredRender = (): void => queueMicrotask(this.onRender)
this.scheduleRender = throttle(deferredRender, FRAME_INTERVAL_MS, { ... })
```

- `ink.tsx#L320`：`this.rootNode.onRender = this.scheduleRender`，reconciler 的 `resetAfterCommit` 触发 scheduleRender。
- `ink.tsx#L321`：`this.rootNode.onImmediateRender = this.onRender`，测试环境直接同步渲染，绕过节流。
- `ink.tsx#L520`：`onRender()` 是渲染主入口。

### 4.4 双缓冲 + diff

`src/ink/ink.tsx#L174-L175` 维护 `frontFrame` / `backFrame` 双帧。`onRender` 流程：

1. yoga 计算布局 → `renderNodeToOutput` 把虚拟 DOM 树渲染成 `Frame`（字符网格）写入 `backFrame`。
2. `src/ink/log-update.ts`（120+ 行）的 `LogUpdate` 做 `backFrame` 与 `frontFrame` 的 diff，仅生成变化区域的 patch。
3. `ink.tsx#L91` 的 `writeDiffToTerminal` 把 patch 写到 stdout。
4. `ink.tsx#L715-L734` 帧交换：`backFrame = frontFrame; frontFrame = frame`。

### 4.5 BSU/ESU 原子刷新

`ink.tsx#L226-L227` 注释说明：resize 时在 BSU（Begin Synchronized Update）/ESU（End Synchronized Update）块**内部**写 ERASE_SCREEN，使"清屏+重绘"原子化，避免中间帧闪烁。`ink.tsx#L725` 注释指出 DECSTBM（滚动区域）也需要 BSU/ESU 原子性。这是 DEC 2026 同步更新协议的完整应用。

### 4.6 alt-screen 全屏模式

`src/ink/renderer.ts`（178 行）在 alt-screen 激活时对 height 做 clamp，并处理 `prevFrameContaminated`（外部写入污染了帧）的情况。`ink.tsx#L717` 在 alt-screen 模式用 `ALT_SCREEN_ANCHOR_CURSOR` 替换 frontFrame 的 cursor。

---

## 维度 5：输入处理

**结论：termio 流式 ANSI 解析 + parse-keypress 状态机 + 18-context keybindings（支持 chord）。**

### 5.1 按键捕获

`src/ink/components/App.tsx` 监听 stdin `'readable'` 事件，调用 `drainStdin` 读取字节，喂给 `src/ink/parse-keypress.ts` 的 `parseMultipleKeypresses`（`App.tsx#L16`）。`parse-keypress.ts` 是状态机，支持三种扩展按键协议：kitty keyboard protocol（CSI u）、xterm modifyOtherKeys、SGR mouse。`App.tsx` 在启动时发送 `ENABLE_KITTY_KEYBOARD` / `ENABLE_MODIFY_OTHER_KEYS`（来自 `src/ink/termio/csi.ts`）。

`src/ink/termio/parser.ts`（394 行）是底层流式 ANSI parser，按 CSI/OSC/ESC/SS3/SGR 分类生成 semantic actions。`App.tsx` 还处理不完整转义序列的超时 flush（`NORMAL_TIMEOUT = 50` / `PASTE_TIMEOUT = 500`，`App.tsx#L158-L159`）。

### 5.2 键位系统

`src/keybindings/schema.ts` 用 Zod 定义 `KEYBINDING_CONTEXTS`（**18 个**，含 Global/Chat/Autocomplete/Confirmation/Transcript/HistorySearch/Help 等）和 `KEYBINDING_ACTIONS`。

`src/keybindings/parser.ts`（203 行）的 `parseKeystroke` 支持 `ctrl/alt/shift/meta/super` 别名，`parseChord` 解析 `ctrl+x ctrl+k` 这类组合键。

`src/keybindings/defaultBindings.ts`（340 行）定义 `DEFAULT_BINDINGS`，关键映射：

- `defaultBindings.ts#L40`：`'ctrl+c': 'app:interrupt'`
- `defaultBindings.ts#L41`：`'ctrl+d': 'app:exit'`
- `defaultBindings.ts#L36` 注释：ctrl+c 和 ctrl+d 使用**基于时间的双击**特殊处理。
- `defaultBindings.ts#L66`：`escape: 'chat:cancel'`
- `defaultBindings.ts#L68`：`'ctrl+x ctrl+k': 'chat:killAgents'`（chord）

`src/keybindings/resolver.ts`（244 行）的 `resolveKeyWithChordState` 维护 chord prefix 状态机：第一次按 `ctrl+x` 不立即触发，进入 chord-pending 等待下一个键；支持 `null` unbinding（显式禁用某键）。

`src/keybindings/useKeybinding.ts` 的 `useKeybinding(action, handler, { context, isActive })` hook 把 handler 注册到对应 context，`isActive` 控制是否激活（见维度 9 的 `useCancelRequest.ts` 用法）。

### 5.3 多行编辑与 Vim

`src/hooks/useTextInput.ts` 实现多行输入、Cursor、kill ring。`src/hooks/useVimInput.ts` 在其上叠加 Vim 模式（INSERT/NORMAL），通过 `vim/operators.ts` 和 `vim/transitions.ts` 实现 operators/motions/text-objects/dot-repeat。注意 `useVimInput.ts#L189-L195` 注释明确：Vim 的 Esc（INSERT→NORMAL）**故意不迁移到 keybindings 系统**，因为这是 Vim 不可配置的标准行为。

---

## 维度 6：布局能力

**结论：yoga flexbox（自研 TS 端口），支持全屏 alt-screen、虚拟滚动 ScrollBox、模态对话框。**

- **flexbox**：`src/native-ts/yoga-layout/index.ts` 自研单遍 flexbox，`Box` 组件暴露 flexDirection/flexGrow/alignItems 等。
- **全屏 alt-screen**：`src/ink/termio/dec.ts` 的 DEC 私有模式控制 ALT_SCREEN / MOUSE_TRACKING / BRACKETED_PASTE / SYNCHRONIZED_UPDATE。`AlternateScreen` 组件切换主/备屏，配合鼠标追踪与文本选择。
- **虚拟滚动**：ScrollBox 组件实现 `pendingScrollDelta`、`scrollClampMin/Max`、`stickyScroll`，支持长 transcript 流式滚动。
- **模态/浮层**：`src/dialogLaunchers.tsx` 通过 `showSetupDialog` + `renderAndRun` 挂载一次性对话框（SnapshotUpdateDialog/InvalidSettingsDialog/AssistantSessionChooser 等），`overlayContext` 的 `useIsOverlayActive` / `useRegisterOverlay` 管理浮层栈。

---

## 维度 7：LLM 流式集成

**结论：QueryEngine 编排，AbortController 取消，Spinner 流式动画，useDeferredValue 防抖。**

- `src/QueryEngine.ts` 是对话编排核心，发起 LM 请求时传入 `AbortSignal`，工具执行同样透传 signal。
- `src/components/Spinner.tsx` 的 `SpinnerWithVerb` 在流式响应期间显示动词动画。
- React 19 的 `useDeferredValue` 用于把高频流式 chunk 降级为低优先级渲染，避免阻塞输入交互。
- 流式 chunk 通过 store 更新触发 `scheduleRender`，走维度 4 的渲染管线。
- 背压：16ms 节流（`constants.ts#L2`）天然限流，queueMicrotask 合并同帧多次更新。

---

## 维度 8：工具调用展示

**结论：每工具一个 `UI.tsx`，`renderToolUseMessage` 负责发起/进度/结果/错误呈现，支持后台化。**

- 约定：`src/tools/<ToolName>/UI.tsx` 是该工具的展示组件，导出 `renderToolUseMessage` 函数。
- `src/tools/BashTool/UI.tsx` 示例：`renderToolUseMessage` 渲染命令、输出、`BackgroundHint`（提示 `ctrl+b` 后台化）。
- 进度消息：长时间工具通过 store 更新进度文本，Spinner 反映状态。
- 可折叠：transcript 中的工具结果默认折叠，点击展开。
- 错误：工具抛错时 UI.tsx 渲染错误样式（红色 + stderr 内容）。

---

## 维度 9：中断与取消

**结论：ctrl+c/ctrl+d 双击语义，escape 取消当前请求，ctrl+x ctrl+k 杀后台 agent，AbortSignal 优先级传播。**

### 9.1 键位语义

| 键 | action | 语义 | 证据 |
|----|--------|------|------|
| ctrl+c（双击） | `app:interrupt` | 中断/退出 | `defaultBindings.ts#L36,L40` |
| ctrl+d（双击） | `app:exit` | 退出应用 | `defaultBindings.ts#L36,L41` |
| escape | `chat:cancel` | 取消当前请求 | `defaultBindings.ts#L66` |
| ctrl+x ctrl+k | `chat:killAgents` | 杀所有后台 agent | `defaultBindings.ts#L68` |

### 9.2 CancelRequestHandler

`src/hooks/useCancelRequest.ts` 的 `CancelRequestHandler` 组件渲染 `null`，仅注册 keybinding handler。`useCancelRequest.ts#L97-L102` 是取消优先级核心：

```ts
// Priority 1: If there's an active task running, cancel it first
if (abortSignal !== undefined && !abortSignal.aborted) {
  setToolUseConfirmQueue(() => [])
  onCancel()
  return
}
```

- 优先级 1：有运行中任务 → abort + 清空工具确认队列。
- 优先级 2（`useCancelRequest.ts#L105-L110`）：任务空闲但有排队命令 → pop 队列。
- `useCancelRequest.ts#L150-L154`：`isEscapeActive` 计算 escape 是否激活，含多重 context guard（不在 transcript/search/help/overlay/vim-INSERT 等由其他 handler 接管的场景）。
- `useCancelRequest.ts#L160-L162`：`isCtrlCActive` 在 viewing-teammate 时也激活，用于停止一切并返回主线程。

### 9.3 killAgents 双击确认

`useCancelRequest.ts#L38` 定义 `KILL_AGENTS_CONFIRM_WINDOW_MS = 3000`。`handleKillAgents`（`useCancelRequest.ts#L225-L266`）实现两段式：首次按下显示状态栏确认提示（`addNotification`，2 秒超时），3 秒内再按才真正 `killAllRunningAgentTasks` + `clearCommandQueue` + emit SDK 终止事件。

### 9.4 AbortSignal 传播

`CancelRequestHandlerProps.abortSignal`（`useCancelRequest.ts#L48`）由 QueryEngine 创建并透传给 LLM 请求与工具执行，`onCancel` 调用 abort controller 中止所有下游异步操作。

---

## 维度 10：Diff / 代码展示

**结论：StructuredDiff + ColorDiff（NAPI/Rust），WeakMap 缓存，cli-highlight 语法高亮。**

- `src/components/StructuredDiff.tsx`：用 diff 库计算行级差异，`ColorDiff` 调用 NAPI/Rust 实现加速，结果用 `WeakMap` 缓存避免重复计算。
- `src/components/Markdown.tsx`：`marked` 解析 + `cli-highlight` 语法高亮，`tokenCache` 为 LRU（容量 500），高亮异步加载用 `Suspense` 包裹。
- 代码块渲染：行号、文件路径、语法高亮 token 着色。
- 交互审批：工具调用前的权限确认通过 `PermissionRequest` 组件（`ToolUseConfirm` 队列）。

---

## 维度 11：TUI 测试方式

**结论：bun:test，1623 tests / 84 files，但 `src/ink/` 自研内核下零测试文件——这是可测试性反模式。**

- `docs/testing-spec.md` 记载：bun:test 框架，**1623 tests / 84 files，0 fail，851ms**。
- 用 Glob 检索 `src/**/*.test.{ts,tsx}` 确认：**`src/ink/` 目录下无任何测试文件**。18130 行自研内核代码缺少测试保障。
- 可测试性设计：`src/ink/reconciler.ts` 内有 `process.env.NODE_ENV === 'test'` 分支；`src/ink/ink.tsx#L290-L293` 注释说明测试环境用 `onImmediateRender`（直接同步渲染，绕过节流），`App.tsx` props 中多个可选回调（`onStdinResume`/`onCursorDeclaration`）注释为"optional so testing.tsx doesn't need to stub it"。说明内核**预留了测试钩子但未补测试**。

---

## 维度 12：可借鉴与反模式

### 借鉴 1：自研 ink 用 react-reconciler 把 React 树映射到终端

`src/ink/reconciler.ts`（512 行）用 `react-reconciler@0.33.0` 的 ConcurrentRoot + Fiber 自定义 host config，`createInstance`/`commitUpdate`/`appendChildToContainer` 把 React 元素映射到虚拟 DOM（`dom.ts`），再经 yoga 布局 + termio 输出。这意味着：

- 业务层用标准 React 19（hooks/Context/useSyncExternalStore/useDeferredValue/Suspense）开发，心智模型与 Web 一致。
- 渲染管线可享受 React 并发调度，流式 LLM 响应不阻塞输入。
- 框架即应用：自研 ink 既是框架也是核心代码，可针对终端协议做深度优化（BSU/ESU、双缓冲 diff）。

对 CodePilot（Python textual 同为"框架即应用"）的启发：textual 也可用类似思路把 React-like 声式 UI 映射到终端，并掌控底层刷新协议。

### 借鉴 2：termio 完整 ANSI 解析器（kitty/modifyOtherKeys/SGR mouse 全支持）

`src/ink/termio/parser.ts`（394 行）是流式 ANSI parser，`src/ink/termio/csi.ts` 生成 CSI 序列，`src/ink/termio/dec.ts` 管理 DEC 私有模式（ALT_SCREEN/MOUSE_TRACKING/BRACKETED_PASTE/SYNCHRONIZED_UPDATE）。`src/ink/parse-keypress.ts` 状态机统一处理 kitty keyboard protocol、xterm modifyOtherKeys、SGR mouse 三种扩展协议。这套完整协议栈让终端能力（精准按键、鼠标选择、超链接、焦点事件）对齐现代终端，值得任何 TUI 项目借鉴。

### 借鉴 3：keybindings 系统（context-aware + chord + JSON 可配置 + null-unbinding）

`src/keybindings/` 是独立子系统：

- `schema.ts` 用 Zod 定义 18 个 context + action，类型安全。
- `defaultBindings.ts`（340 行）提供默认映射，`parser.ts` 支持 `ctrl/alt/shift/meta/super` 别名与 chord（`ctrl+x ctrl+k`）。
- `resolver.ts`（244 行）的 `resolveKeyWithChordState` 维护 chord prefix 状态机。
- 支持 `null` unbinding（显式禁用某键），支持 JSON 用户配置覆盖。
- `useKeybinding(action, handler, { context, isActive })` 把键位注入 React 树，`isActive` 实现细粒度激活控制。

这套设计把"键位"从散落的 `useInput` if-else 提升为可声明、可配置、可测试的一等公民，值得借鉴。

### 反模式：`src/ink/` 自研内核下零测试文件

`docs/testing-spec.md` 显示项目有 1623 tests / 84 files，但 Glob 检索确认 `src/ink/` 目录（约 18130 行 / 100 文件）**无任何 `*.test.{ts,tsx}` 文件**。自研 ink 是整个 TUI 的根基（host config、双缓冲 diff、yoga 布局、termio 解析），任何回归都影响全局。代码中已预留测试钩子（`onImmediateRender`、`process.env.NODE_ENV === 'test'` 分支、可选回调 props），说明作者意识到可测试性但未补测试。这是高风险反模式：**框架即应用意味着框架的稳定性即应用的稳定性，内核缺测试等于地基未验**。
