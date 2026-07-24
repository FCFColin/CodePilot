# ADR-007: OpenTUI 0.4 终端能力支持评估

## 状态

Accepted (Implemented)

## 上下文

P0-4 CLI REPL 终端能力补齐任务要求评估 OpenTUI 0.4.3 对 7 项关键终端能力的原生支持情况，以决定：

- 哪些能力可直接通过应用层接入 OpenTUI 原生 API 实现
- 哪些能力需要在 Task 19 中自实现（参考 langcli 的 Ink 实现）

评估对象为 `packages/tui/package.json` 声明的 `@opentui/core@^0.4.3` + `@opentui/solid@^0.4.3`，证据来源为 `node_modules/@opentui/core/` 下的 `.d.ts` 类型声明文件。`packages/tui/src/render.ts` 已通过 `createCliRenderer` 暴露 `useKittyKeyboard` / `useMouse` / `autoFocus` 等配置项，但 7 项能力的完整覆盖情况尚未梳理。

## 决策

7 项能力**全部基于 OpenTUI 原生 API 接入**，无需在 Task 19 自实现核心逻辑。仅 IME 组合状态定位一项在 `.d.ts` 中未找到明确协议级证据，需要应用层补充（非自实现终端协议）。

## 评估矩阵

| 能力 | OpenTUI 是否原生 | 关键 API 证据 | langcli 自实现路径 | 应用层接入方式 |
|------|------------------|---------------|--------------------|----------------|
| alt-screen 全屏模式 | ✅ 原生支持 | `CliRendererConfig.screenMode: ScreenMode` (`"alternate-screen"` \| `"main-screen"` \| `"split-footer"`)<br>`ANSI.switchToAlternateScreen` / `ANSI.switchToMainScreen`<br>`get/set screenMode` | `AlternateScreen.tsx` 用 `ENTER_ALT_SCREEN` + `\x1b[2J\x1b[H`，`useInsertionEffect` 在 mutation 阶段写入；`setAltScreenActive()` 协调 cursor-restore | `render.ts` 的 `TuiRenderConfig` 增加 `screenMode?: "alternate-screen"` 字段，传入 `createCliRenderer` |
| 鼠标文本选择 | ✅ 原生支持（应用内选择） | `Selection` 类 (`lib/selection.d.ts`)<br>`MouseEvent` 类 / `MouseButton` enum / `MouseParser` 类 (`lib/parse.mouse.d.ts`)<br>`CliRenderer.startSelection` / `updateSelection` / `getSelection` / `clearSelection` / `get hasSelection`<br>`CliRendererConfig.useMouse?: boolean` / `enableMouseMovement?: boolean`<br>`CliRenderEvents.SELECTION` | `AlternateScreen.tsx` 用 `ENABLE_MOUSE_TRACKING` (SGR) 后由 `use-selection.ts` 维护选区；事件经 `events/click-event.ts` 派发 | `render.ts` 设 `useMouse: true`；组件通过 `renderer.on('selection', cb)` 监听，`renderer.getSelection()?.getSelectedText()` 取文本 |
| OSC 52 剪贴板 | ✅ 原生支持 | `Clipboard` 类 (`lib/clipboard.d.ts`)，`ClipboardTarget` enum (`Clipboard`/`Primary`/`Select`/`Secondary`)<br>`CliRenderer.copyToClipboardOSC52(text, target?)` / `clearClipboardOSC52(target?)` / `isOsc52Supported()`<br>`TerminalCapabilities.osc52` + `osc52_support: TerminalCapabilityState` 能力检测 | langcli 无独立模块（依赖终端原生 OSC 52 解析） | 组件调用 `renderer.copyToClipboardOSC52(text)`；先查 `renderer.capabilities?.osc52` 决定是否提供"复制"按钮 |
| IME 光标定位 | ⚠️ 部分支持（光标定位原生，IME 协议无证据） | `CliRenderer.setCursorPosition(x, y, visible?)` / `setCursorStyle` / `setCursorColor` / `getCursorState()`<br>`TerminalCapabilities.explicit_cursor_positioning` 能力检测<br>**未在 `.d.ts` 中找到 IME 组合状态（preedit）专用协议证据** | langcli `CursorDeclarationContext.ts` + `use-declared-cursor.ts` 自维护光标声明；`terminal-focus-state.ts` 跟踪焦点 | OpenTUI `setCursorPosition` 用于普通光标；IME 组合态需应用层在 `EditBufferRenderable` / `Textarea` 上叠加虚拟预编辑文本（**Task 19 应用层补齐**，非终端协议自实现） |
| Kitty keyboard / modifyOtherKeys | ✅ 原生支持（Kitty 协议） | `CliRendererConfig.useKittyKeyboard?: KittyKeyboardOptions \| null`<br>`KittyKeyboardOptions`: `disambiguate` / `alternateKeys` / `events` / `allKeysAsEscapes` / `reportText`<br>`CliRenderer.enableKittyKeyboard(flags?)` / `disableKittyKeyboard()`<br>`parseKittyKeyboard(sequence)` (`lib/parse.keypress-kitty.d.ts`)<br>`buildKittyKeyboardFlags(config)` 内部函数<br>`TerminalCapabilities.kitty_keyboard` 能力检测 | langcli `parse-keypress.ts` + `keyboard-event.ts` 自解析；无 modifyOtherKeys | `render.ts` 已设 `useKittyKeyboard: {}`（默认 disambiguate + alternateKeys）；**modifyOtherKeys 是 xterm 旧协议，未在 `.d.ts` 中找到证据，但 Kitty 协议是其现代超集，无需再实现 modifyOtherKeys** |
| bracketed paste | ✅ 原生支持 | `ANSI.bracketedPasteStart` / `ANSI.bracketedPasteEnd` (`ansi.d.ts`)<br>`KeyHandlerEventMap.paste: [PasteEvent]` (`lib/KeyHandler.d.ts`)<br>`PasteEvent` 类 (含 `bytes` / `metadata?`)<br>`PasteMetadata` 接口 (`mimeType?` / `kind: "text" \| "binary" \| "unknown"`)<br>`decodePasteBytes(bytes)` / `stripAnsiSequences(text)` (`lib/paste.d.ts`)<br>`KeyHandler.processPaste(bytes, metadata?)`<br>`TerminalCapabilities.bracketed_paste` 能力检测 | langcli `events/paste-event.ts` 自定义 `PasteEvent`；`use-input.ts` 检测 `\x1b[200~` / `\x1b[201~` 包裹 | 组件 `renderer.keyInput.on('paste', (e: PasteEvent) => ...)`；`decodePasteBytes(e.bytes)` 取文本 |
| SIGCONT 恢复 | ✅ 原生支持 | `CliRenderer.suspend()` / `resume()`<br>`RendererControlState.EXPLICIT_SUSPENDED`<br>`resetTerminalBgColor()` 文档说明 "Called automatically by destroy() and suspend(), but exposed for consumers that need explicit control (e.g. before SIGTSTP)"<br>`_previousControlState` / `pendingSuspendedTerminalSetup` / `suspendedNonAltSurfacePreserved` 内部字段 | langcli `terminal.ts` 自处理 SIGTSTP/SIGCONT（保存/恢复屏状态） | 应用层监听 `process.on('SIGTSTP', () => renderer.suspend())` + `process.on('SIGCONT', () => renderer.resume())`；OpenTUI 内部已处理屏状态保存/恢复 |

## 能力评估明细

### 1. alt-screen 全屏模式

`CliRendererConfig.screenMode` 字段类型为 `ScreenMode = "alternate-screen" | "main-screen" | "split-footer"`，由 `CliRenderer.applyScreenMode` 私有方法应用。`ansi.d.ts` 暴露 `ANSI.switchToAlternateScreen` / `ANSI.switchToMainScreen` 常量。`render.ts` 的 `TuiRenderConfig` 当前未透传 `screenMode`，需在 Task 19 补齐配置字段。

### 2. 鼠标文本选择

OpenTUI 提供"应用内文本选择"模型（基于 hit grid + `Selection` 类），非终端原生鼠标选择。`CliRenderer` 暴露完整生命周期 API：`startSelection` / `updateSelection` / `finishSelection` / `clearSelection` / `getSelection` / `getSelectionContainer`，并通过 `CliRenderEvents.SELECTION` 事件通知。`MouseEvent` 含 `button` / `x` / `y` / `modifiers` / `scroll` / `isDragging`，`MouseButton` enum 覆盖 LEFT/MIDDLE/RIGHT/WHEEL_UP/WHEEL_DOWN。`MouseParser` 支持 SGR 与 basic 序列解析。

### 3. OSC 52 剪贴板

`Clipboard` 类封装 OSC 52 协议，`CliRenderer` 直接暴露 `copyToClipboardOSC52(text, target?)` / `clearClipboardOSC52(target?)` / `isOsc52Supported()`。能力检测通过 `TerminalCapabilities.osc52` (boolean) + `osc52_support` (`"unknown" | "supported" | "unsupported"`) 双字段。`ClipboardTarget` 支持 4 种目标（Clipboard/Primary/Select/Secondary）。

### 4. IME 光标定位

光标定位 API 完整：`setCursorPosition(x, y, visible?)` / `setCursorStyle(options)` / `setCursorColor(color)` / `getCursorState()`，能力检测字段 `TerminalCapabilities.explicit_cursor_positioning`。**但未在 `.d.ts` 中找到 IME 组合状态（preedit / composition）专用协议证据**，假设不支持，需在 Task 19 应用层自实现：在 `EditBufferRenderable` / `Textarea` 上叠加虚拟预编辑文本层（参考 langcli `CursorDeclarationContext.ts`）。

### 5. Kitty keyboard / modifyOtherKeys

Kitty keyboard 协议完整支持：`KittyKeyboardOptions` 5 个标志位对应 [Kitty 协议 progressive enhancement](https://sw.kovidgoyal.net/kitty/keyboard-protocol/#progressive-enhancement)，`buildKittyKeyboardFlags(config)` 将配置编译为 flags 值，`parseKittyKeyboard(sequence)` 解析 Kitty 格式按键，`KeyEvent.source: "raw" | "kitty"` 区分来源。**`modifyOtherKeys` 是 xterm 旧协议，未在 `.d.ts` 中找到证据，但 Kitty 协议是其功能超集，无需单独实现 modifyOtherKeys**。`render.ts` 已默认 `useKittyKeyboard: {}` 启用 disambiguate + alternateKeys。

### 6. bracketed paste

完整支持：`ANSI.bracketedPasteStart` / `ANSI.bracketedPasteEnd` 控制序列常量，`KeyHandlerEventMap.paste: [PasteEvent]` 事件，`PasteEvent` 携带 `bytes: Uint8Array` + `metadata?: PasteMetadata`（含 `mimeType?` / `kind: "text" | "binary" | "unknown"`）。`decodePasteBytes(bytes)` 解码字节为字符串，`stripAnsiSequences(text)` 清理 ANSI。`KeyHandler.processPaste(bytes, metadata?)` 派发事件。能力检测字段 `TerminalCapabilities.bracketed_paste`。

### 7. SIGCONT 恢复

`CliRenderer.suspend()` / `resume()` 是公开 API，`RendererControlState` 枚举含 `EXPLICIT_SUSPENDED` 状态。内部字段 `_previousControlState` / `pendingSuspendedTerminalSetup` / `suspendedNonAltSurfacePreserved` 表明 suspend 期间保存终端状态，resume 时恢复。`resetTerminalBgColor()` 注释明确支持 "before SIGTSTP" 场景。应用层只需绑定 `SIGTSTP` → `suspend()` + `SIGCONT` → `resume()`。

## 影响

### 正面影响

- **7 项能力 6.5 项原生支持**，Task 19 工作量大幅缩减为"应用层接入 + IME 预编辑层"
- OpenTUI 提供统一的能力检测接口 `TerminalCapabilities`，应用层可一次性查询所有能力并降级
- 鼠标选择 / OSC 52 / bracketed paste / SIGCONT 均为 `CliRenderer` 公开方法，无需触碰 FFI/Zig 层
- Kitty keyboard 协议原生支持，`render.ts` 已默认启用

### 负面影响

- IME 组合状态需应用层在 `EditBufferRenderable` / `Textarea` 上自实现预编辑文本叠加，增加 TUI 组件复杂度
- `modifyOtherKeys` 未单独支持，依赖 Kitty 协议；在不支持 Kitty 的终端上键盘增强功能受限（但 `TerminalCapabilities.kitty_keyboard` 可检测降级）
- `render.ts` 的 `TuiRenderConfig` 当前未透传 `screenMode`，需补齐配置字段才能用上 alt-screen
- 鼠标选择为"应用内选择"模型，与终端原生鼠标选择行为不同（在 alt-screen 下由应用接管，无 scrollback 选区）

## Task 19 实现建议

### 应用层接入（无需自实现协议）

1. **`render.ts` 扩展**：`TuiRenderConfig` 增加 `screenMode?: "alternate-screen"` 字段，透传到 `createCliRenderer`
2. **`App.tsx` 集成**：
   - `renderer.on('selection', cb)` 监听鼠标选择，提供"复制"上下文菜单
   - `renderer.copyToClipboardOSC52(text)` 实现"复制到剪贴板"
   - `renderer.keyInput.on('paste', cb)` + `decodePasteBytes` 处理粘贴
3. **信号绑定**：`process.on('SIGTSTP', () => renderer.suspend())` + `process.on('SIGCONT', () => renderer.resume())`
4. **能力检测**：启动时读 `renderer.capabilities`，对 `osc52` / `kitty_keyboard` / `bracketed_paste` / `explicit_cursor_positioning` 不支持的能力降级

### 需自实现（仅 IME 预编辑层）

- **IME 预编辑文本叠加**：在 `packages/tui/components/InputBar.tsx` 或新增 `ImeOverlay.tsx` 中维护 preedit 文本状态，叠加在 `EditBufferRenderable` / `Textarea` 当前光标位置上方
- 参考 langcli 的 `CursorDeclarationContext.ts` + `use-declared-cursor.ts` 模式，但 OpenTUI 的 `setCursorPosition` 已提供光标定位，只需处理 preedit 文本渲染
- 不需要自实现终端协议（IME 协议在终端层无标准化支持，所有 TUI 应用都是应用层模拟）

## 参考

- `node_modules/@opentui/core/renderer.d.ts` — `CliRenderer` 公开 API
- `node_modules/@opentui/core/types.d.ts` — `TerminalCapabilities` 能力检测接口
- `node_modules/@opentui/core/lib/clipboard.d.ts` — OSC 52 剪贴板
- `node_modules/@opentui/core/lib/selection.d.ts` — 文本选择
- `node_modules/@opentui/core/lib/parse.mouse.d.ts` — 鼠标事件解析
- `node_modules/@opentui/core/lib/parse.keypress-kitty.d.ts` — Kitty keyboard 解析
- `node_modules/@opentui/core/lib/KeyHandler.d.ts` — `PasteEvent` / `KeyEvent`
- `node_modules/@opentui/core/lib/paste.d.ts` — `decodePasteBytes` / `PasteMetadata`
- `node_modules/@opentui/core/ansi.d.ts` — `ANSI` 序列常量
- `.reference/langcli/src/ink/components/AlternateScreen.tsx` — langcli alt-screen 自实现参考
- [Kitty Keyboard Protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/#progressive-enhancement)
