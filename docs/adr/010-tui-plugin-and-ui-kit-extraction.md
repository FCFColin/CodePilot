# ADR-010: TUI 插件体系与 UI kit 抽取评估（P1-14）

## 状态

Accepted

- SubTask 14.1 / 14.2：已实施（5 个 plugin 文件 + 3 个 feature plugin + 5 个测试文件，42 测试全通过，`tsc --noEmit` 通过）
- SubTask 14.3：**不抽取** `packages/ui/`（评估结论见下文）

## 上下文

Task P1-14 要求：

1. 建立 `packages/tui/src/plugin/{adapters,api,runtime,slots,command-shim}.tsx`（5 个核心文件）
2. 建立 `feature-plugins/{home,sidebar,system}/`（3 个示例插件）
3. 评估是否抽取 `packages/ui/` 独立 UI kit（跨 tui/desktop 共享）

本 ADR 仅记录 SubTask 14.3 的评估结论。SubTask 14.1 / 14.2 的实施细节见文末"实施摘要"。

## 评估范围

### tui 端组件（`packages/tui/src/components/`）

| 组件 | 渲染目标 | 依赖 |
|------|----------|------|
| `App.tsx` | OpenTUI 终端 | 28 层 Provider 嵌套 |
| `ChatPanel.tsx` | OpenTUI 终端 | stream + keymap + keybinding |
| `MessageList.tsx` | OpenTUI 终端 | message controller |
| `InputBar.tsx` | OpenTUI 终端 | multiline-input + prompt-autocomplete |
| `CommandPalette.tsx` | OpenTUI 终端 | keymap PALETTE_COMMANDS |
| `ConfirmDialog.tsx` | OpenTUI 终端 | dialog state |
| `InputDialog.tsx` | OpenTUI 终端 | dialog state |
| `MessageDialog.tsx` | OpenTUI 终端 | dialog state |
| `DiffViewer.tsx` | OpenTUI 终端（`<box>`/`<text>`） | `@codepilot/shared` diff 纯逻辑 |
| `MarkdownRenderer.tsx` | OpenTUI 终端（`<text>` + 流式着色） | marked + ui-data |
| `ToolCallView.tsx` | OpenTUI 终端 | tool-diff |
| `HeaderBar.tsx` / `StatusBar.tsx` / `Logo.tsx` / `Spinner.tsx` | OpenTUI 终端 | store |
| `Toast.tsx` | OpenTUI 终端 | toast state |
| `SessionList.tsx` / `PromptHistoryView.tsx` / `PromptAutocomplete.tsx` | OpenTUI 终端 | keymap + store |
| `StartupLoading.tsx` | OpenTUI 终端 | — |

### desktop 端组件（`packages/desktop/src/renderer/components/`）

| 组件 | 渲染目标 | 依赖 |
|------|----------|------|
| `FileTree.tsx` | DOM | @kobalte + dnd |
| `Onboarding.tsx` | DOM | — |
| `ProviderConfig.tsx` | DOM | — |
| `Updater.tsx` | DOM | Electron updater |
| `command-palette.tsx` | DOM | @kobalte/combobox |
| `dialog-fork.tsx` / `dialog-revert.tsx` / `dialog-session-diff.tsx` | DOM | @kobalte/dialog |
| `dnd-tabs.tsx` | DOM | dnd-kit-solid |
| `file-drop-zone.tsx` | DOM | drag events |

### desktop 端共享组件（`packages/desktop/src/shared/`，已抽取到 desktop 内部 shared 层）

| 组件 | 渲染目标 | 备注 |
|------|----------|------|
| `diff/DiffViewer.tsx` | DOM（`<div>`/`<pre>`） | 复用 `@codepilot/shared` 的 `generateUnifiedDiff` + `detectDiffLineType` |
| `markdown/MarkdownRenderer.tsx` | DOM（marked + shiki + morphdom + DOMPurify） | P3-8 流式高亮 |
| `file-tree/index.tsx` | DOM | — |
| `input-bar/index.tsx` | DOM | — |
| `message-list/index.tsx` | DOM | — |
| `tool-call-card/index.tsx` | DOM | — |

### 已抽取的共享层（`packages/shared/src/`）

`@codepilot/shared` 当前已共享：
- `ui-types.ts` — 9 个基础类型（SessionId / MessageId / AgentStatus / StreamStatus / Size / SeverityLevel 等）
- `types.ts` / `props.ts` / `utils.ts` / `stream.ts` — 跨端纯逻辑
- `diff/` — `simple-lcs.ts` + `hunk-based.ts` 两套纯策略
- `image/` — 跨端图像处理纯函数

## 评估结论：**不抽取 `packages/ui/`**

### 理由一：渲染目标根本不同，UI 组件层无法共享

- **tui 端**：渲染到 OpenTUI 终端 Renderable 树（`<box>` / `<text>` / `<scrollbox>` 等），由 `@opentui/solid` 编译到 ASCII 输出
- **desktop 端**：渲染到 DOM（`<div>` / `<pre>` / `<span>`），由 SolidJS Web 编译到 HTML

两端 JSX 命名空间不兼容：OpenTUI 的 `BoxProps` 与 DOM 的 `HTMLAttributes<HTMLElement>` 是完全不同的类型族，TS 类型系统层面就无法统一签名。即便强行抽象，也只会得到一个"既不是终端也不是 DOM"的中间类型，调用方仍需二选一。

### 理由二：可复用的纯逻辑已通过 `@codepilot/shared` 抽走

真正能跨端复用的是**纯函数与类型**，而不是组件：

| 已共享内容 | 抽取位置 |
|-----------|---------|
| `generateUnifiedDiff` / `detectDiffLineType` / `DEFAULT_DIFF_MAX_LINES` | `@codepilot/shared/diff` |
| Markdown 解析策略（tui 用终端色码着色，desktop 用 shiki HTML） | 各自保留，因为输出格式不同 |
| 类型（SessionId / MessageId / AgentStatus / StreamStatus 等） | `@codepilot/shared/ui-types` |
| 图像 validation / resizer / store 纯函数 | `@codepilot/shared/image` |

剩余在 tui 与 desktop 各自的组件，都是"用 OpenTUI 元素 / DOM 元素表达同一概念"，**逻辑共享已经完成，UI 表达层无法共享**。

### 理由三：desktop 已有内部 shared 层，再抽 `packages/ui/` 收益边际化

`packages/desktop/src/shared/{diff,markdown,file-tree,input-bar,message-list,tool-call-card}/` 已经把 desktop 内部跨页面复用的 DOM 组件抽出来了。这些组件强依赖 DOM API（morphdom / DOMPurify / @kobalte / dnd-kit-solid），无法跨到 tui；tui 端同理强依赖 OpenTUI Renderable API。

新建 `packages/ui/` 只会变成"两端都不适合直接用"的中间层，要么变成纯类型重新导出（与 `@codepilot/shared` 重复），要么变成无意义的多层包装。

### 理由四：抽取成本与风险超过收益

- **成本**：需新建 package + 配置 tsup/tsconfig + 在 tui/desktop 双向接入 + 迁移既有导入路径（22 处 `@codepilot/shared` 引用、若干 `desktop/src/shared/*` 引用）
- **风险**：tui 端 28 层 Provider 嵌套已接近复杂度上限，引入新 package 边界会增加 Provider 装配与导入链路的耦合风险
- **收益**：≈0（见理由一、二）

## 替代方案：维持现状

1. **纯逻辑共享** — 继续走 `@codepilot/shared`，有新的跨端纯函数就加进去
2. **UI 表达层各自保留** — tui 用 OpenTUI 元素、desktop 用 DOM，各自维护
3. **类型共享** — `@codepilot/shared/ui-types` 已覆盖，新增类型直接加

未来若出现真正需要跨端复用的 UI 组件（如纯数据驱动、无渲染依赖的 controller 类），可单独加到 `@codepilot/shared` 而非新建 `packages/ui/`。

## 后续可能的演进路径（仅记录，不在本任务执行）

- 若 tui 端引入 Web 渲染模式（OpenTUI Web backend），则 tui 与 desktop 在 DOM 层可共享组件 → 那时再评估抽取
- 若 desktop 端引入终端模式（如内嵌 xterm.js 渲染 CodePilot TUI），同理
- 在以上任一条件达成前，`packages/ui/` 抽取无收益

## 实施摘要（SubTask 14.1 / 14.2）

### SubTask 14.1 — 5 个 plugin 核心文件

| 文件 | 行数 | 职责 |
|------|------|------|
| `packages/tui/src/plugin/api.tsx` | ~315 | 类型层 + `createPluginRoutes` + `createSlotRegistry`（带 SolidJS signal revision 触发重渲染） |
| `packages/tui/src/plugin/slots.tsx` | ~170 | `createSlots()` 返回 `{ Slot, register, clear, count, setErrorHandler }` + `safeRender` 隔离插件抛错 + `SlotHostProvider` |
| `packages/tui/src/plugin/runtime.tsx` | ~277 | `createPluginRuntime()` 用 `Effect.gen` 管理加载/卸载；兼容 `context-core.PluginRuntime` 接口（`{ Slot, routes: Map }`）；`createPluginHost()` |
| `packages/tui/src/plugin/adapters.tsx` | ~227 | `createTuiApiAdapters()` / `createTuiApi()` 含 `lifecycle`（`AbortController` + `disposeCallbacks`）；`attachDisposeTrigger()` 用 `Proxy` 包装 api 附加 `[DISPOSE_SYMBOL]` 触发器 |
| `packages/tui/src/plugin/command-shim.tsx` | ~99 | v1 兼容 `api.command` 桥接到 `keymap.registerCommands`；`warnDeprecated` 每个 api 名字只 warn 一次 |
| `packages/tui/src/plugin/index.ts` | ~20 | 模块入口，导出 5 个核心模块 |

设计要点：

- **类型层**：`CodepilotTuiSlotPluginLoose`（props 用 `any` + eslint-disable）+ `as unknown as` 双重断言绕过 TypeScript 严格泛型逆变，让用户能写具名 slot 类型 `CodepilotTuiSlotPlugin<"home">` 而无需手动断言
- **Effect 模式**：`load` / `loadAll` / `unload` / `dispose` 全部返回 `Effect.Effect<void, CodepilotTuiPluginError>`，`loadAll` 用 `Effect.catchAll` 隔离单个插件失败不影响其他
- **生命周期**：`init` 抛错时回滚所有已注册的 disposers；`unload` 反向调用 disposers（LIFO 顺序）
- **兼容性**：runtime 的 `routes: Map<string, (params) => unknown>` 字段在 load 时同步写入，让现有 `App.tsx` 的 `pluginRuntime.routes` 调用无需修改

### SubTask 14.2 — 3 个示例 feature plugin

| 插件 | slot | 演示能力 |
|------|------|---------|
| `feature-plugins/home/home-plugin.tsx` | `home` | 纯 UI 插件，欢迎信息 |
| `feature-plugins/sidebar/sidebar-plugin.tsx` | `sidebar` | `when` 谓词（`collapsed !== true` 时显示） |
| `feature-plugins/system/system-plugin.tsx` | `system` | `init` + `lifecycle.onDispose` + `api.command.register`（v1 兼容 shim） |
| `feature-plugins/index.ts` | — | 聚合 `builtinPlugins` 数组 |

### 测试覆盖

| 测试文件 | 测试数 |
|---------|-------|
| `src/plugin/__tests__/api.test.tsx` | 9 |
| `src/plugin/__tests__/slots.test.tsx` | 8 |
| `src/plugin/__tests__/runtime.test.tsx` | 11 |
| `src/plugin/__tests__/adapters.test.tsx` | 10 |
| `src/plugin/__tests__/command-shim.test.tsx` | 4 |
| **合计** | **42 pass / 0 fail / 89 expect() calls** |

### 类型检查

- `bun run lint`（`tsc --noEmit`）退出码 0，通过

## 遗留问题

1. **与 `context-core.tsx` 的 `PluginRuntimeProvider`（第 13 层）整合**：当前 `runtime.tsx` 提供独立的 `PluginRuntimeV2Provider` + `usePluginRuntimeV2`，与 `context-core` 的 `PluginRuntimeProvider` 并行存在。后续若要让深层组件用新 runtime 的 `load` / `unload` / `status` 能力，需要切换 Context 或合并 Provider。本任务未做整合以避免破坏现有 28 层 Provider 结构。

2. **`App.tsx` 接入 `builtinPlugins` 的实际调用路径**：`feature-plugins/index.ts` 的 `builtinPlugins` 数组已就绪，但 `App.tsx` / CLI 入口尚未调用 `createPluginHost().start({ api, plugins: builtinPlugins })`。本任务范围只要求"建立插件体系 + 示例插件"，实际装配由后续任务（如 P1-15 或 unify-entry-layer）统一处理。

3. **`api.command.register` 的 v1 兼容**：当前 `command-shim.tsx` 用 `void item.description` 跳过 `KeymapCommand` 没有的 `description` 字段，v1 命令的 `description` 仅通过 slash 别名显示。若 v2 移除 v1 兼容前需要扩展 `KeymapCommand` 增加 `description` 字段，需联动 `keymap/state.ts` 与 `keymap/commands.ts`。

4. **`createTuiApi` 的内部状态附加方式**：当前用 `__abortController` / `__disposeCallbacks` 字符串 key 附加到 api 对象，再用 `as CodepilotTuiPluginApi` 断言。后续若 `CodepilotTuiPluginApi` 接口加严禁止额外字段，需改用 `WeakMap<api, internal>` 模式。

## 参考

- 对标实现：`.reference/opencode/packages/tui/src/plugin/{api,slots,runtime,adapters,command-shim}.tsx`
- 项目依赖图：`AGENTS.md` 的 "Package Structure" 与 "Dependency Direction" 节
- 类型约束：`@opentui/solid/src/types/elements.d.ts`（`BoxProps` / `TextProps` 等终端元素类型）
