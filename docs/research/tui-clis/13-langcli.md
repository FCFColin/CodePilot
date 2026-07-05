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

`ink.tsx#L226-L227`