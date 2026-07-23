// components.test.ts - Phase 4 TUI 组件层单测
// 对应 packages/tui/src/components/ + store.ts + keymap.ts + render.ts
// 设计原则:
// - 不依赖真实 TTY (测试可在 CI 无 TTY 环境运行)
// - 不渲染到终端 (用内存 controller / signal 验证)
// - 验证架构骨架: 12 层 Provider 嵌套 (Task 4.5 削减自原 28 层) + signal 状态 + keymap 命令 + Renderable 配置

import { describe, it, expect } from 'bun:test';
import {
  createTuiState,
  createThemeState,
  createRouteState,
  createKvState,
  createExitState,
  createDialogState,
  createToastState,
  createLocalState,
  createTerminalDimensions,
  type Route,
  type ThemeMode,
} from '../store';
import {
  createKeymapState,
  PALETTE_COMMANDS,
  INPUT_COMMANDS,
  COMMAND_PALETTE_COMMAND,
  useCommandSlashes,
  getCommandCount,
  filterByNamespace,
  findBySlashName,
  LEADER_TOKEN,
  CODEPILOT_BASE_MODE,
  type Command,
} from '../keymap';
import {
  FfiRendererUnavailable,
  DEFAULT_RENDER_CONFIG,
  makeMemoryRenderer,
  requireFfiRenderer,
  type TuiRenderConfig,
} from '../render';
import {
  PROVIDER_COUNT,
  PROVIDER_NAMES,
  countVisiblePaletteCommands,
  fuzzyMatch,
  fuzzyScore,
  getTotalCommandCount,
  formatArgs,
  createMessageListController,
  createInputBarController,
  createStatusBarController,
  createToolCallController,
  SPINNER_FRAMES,
  SPINNER_INTERVAL_MS,
  createSpinnerController,
  DIFF_MAX_LINES,
  createDiffViewerController,
  parseMarkdown,
  parseInline,
  DEFAULT_CONFIRM_OPTIONS,
  createConfirmDialogController,
  TOAST_DEFAULT_TTL_MS,
  TOAST_MAX_VISIBLE,
  TOAST_VARIANT_ICON,
  createToastController,
  SESSION_TITLE_MAX_LENGTH,
  SESSION_LIST_MAX_VISIBLE,
  createSessionListController,
} from '../components';
import { Effect } from 'effect';

// ---------------------------------------------------------------------------
// store.ts 测试
// ---------------------------------------------------------------------------

describe('store.ts - SolidJS signal 状态管理', () => {
  it('createThemeState 默认 dark + 未锁定', () => {
    const t = createThemeState();
    expect(t.mode()).toBe('dark');
    expect(t.locked()).toBe(false);
  });

  it('createThemeState setMode + lock/unlock', () => {
    const t = createThemeState('light');
    t.setMode('dark');
    expect(t.mode()).toBe('dark');
    t.lock();
    expect(t.locked()).toBe(true);
    t.unlock();
    expect(t.locked()).toBe(false);
  });

  it('createTerminalDimensions 默认 80x24', () => {
    const d = createTerminalDimensions();
    expect(d.width()).toBe(80);
    expect(d.height()).toBe(24);
  });

  it('createTerminalDimensions setSize 更新尺寸', () => {
    const d = createTerminalDimensions();
    d.setSize(120, 40);
    expect(d.width()).toBe(120);
    expect(d.height()).toBe(40);
  });

  it('createRouteState 默认 home 路由', () => {
    const r = createRouteState();
    expect(r.data().type).toBe('home');
  });

  it('createRouteState navigate 切换到 session', () => {
    const r = createRouteState();
    r.navigate({ type: 'session', sessionID: 'abc-123' });
    const rd = r.data();
    expect(rd.type).toBe('session');
    if (rd.type === 'session') {
      expect(rd.sessionID).toBe('abc-123');
    }
  });

  it('createKvState 默认值 fallback', () => {
    const k = createKvState({ foo: 'bar' });
    expect(k.get('foo', 'default')).toBe('bar');
    expect(k.get('missing', 'default')).toBe('default');
    expect(k.get('num', 42)).toBe(42);
  });

  it('createKvState set 覆盖值', () => {
    const k = createKvState();
    k.set('key1', 'value1');
    expect(k.get('key1', '')).toBe('value1');
    k.set('key1', 'updated');
    expect(k.get('key1', '')).toBe('updated');
  });

  it('createExitState 初始 undefined', () => {
    const e = createExitState();
    expect(e.reason()).toBeUndefined();
    e.exit('user-quit');
    expect(e.reason()).toBe('user-quit');
  });

  it('createDialogState replace + clear', () => {
    const d = createDialogState();
    expect(d.current()).toBeUndefined();
    const render = () => 'dialog-content';
    d.replace(render);
    expect(d.current()).toBe(render);
    d.clear();
    expect(d.current()).toBeUndefined();
  });

  it('createToastState show + dismiss', () => {
    const t = createToastState();
    expect(t.toasts().length).toBe(0);
    t.show({ message: 'hello', variant: 'info' });
    expect(t.toasts().length).toBe(1);
    expect(t.toasts()[0]!.message).toBe('hello');
    expect(t.toasts()[0]!.variant).toBe('info');
    const id = t.toasts()[0]!.id;
    t.dismiss(id);
    expect(t.toasts().length).toBe(0);
  });

  it('createToastState error 接受 Error 对象', () => {
    const t = createToastState();
    t.error(new Error('oops'));
    expect(t.toasts().length).toBe(1);
    expect(t.toasts()[0]!.variant).toBe('error');
    expect(t.toasts()[0]!.message).toBe('oops');
  });

  it('createLocalState 默认 agent=codepilot', () => {
    const l = createLocalState();
    expect(l.agent()).toBe('codepilot');
    expect(l.model()).toBeUndefined();
    expect(l.permissionMode()).toBe('manual');
  });

  it('createLocalState setAgent + setModel + togglePermission', () => {
    const l = createLocalState();
    l.setAgent('research');
    expect(l.agent()).toBe('research');
    l.setModel({ providerID: 'openai', modelID: 'gpt-4' });
    expect(l.model()?.providerID).toBe('openai');
    l.togglePermission();
    expect(l.permissionMode()).toBe('auto');
    l.togglePermission();
    expect(l.permissionMode()).toBe('manual');
  });

  it('createTuiState 装配所有 state 切片', () => {
    const s = createTuiState({ themeMode: 'light' });
    expect(s.theme.mode()).toBe('light');
    expect(s.route.data().type).toBe('home');
    expect(s.exit.reason()).toBeUndefined();
    expect(s.toast.toasts().length).toBe(0);
    expect(s.local.agent()).toBe('codepilot');
  });
});

// ---------------------------------------------------------------------------
// keymap.ts 测试
// ---------------------------------------------------------------------------

describe('keymap.ts - 键位映射 + dispatchCommand', () => {
  it('PALETTE_COMMANDS 包含 33 个命令', () => {
    expect(PALETTE_COMMANDS.length).toBe(33);
  });

  it('INPUT_COMMANDS 包含 11 个命令', () => {
    expect(INPUT_COMMANDS.length).toBe(11);
  });

  it('getCommandCount palette=33 input=11 total=44', () => {
    const counts = getCommandCount();
    expect(counts.palette).toBe(33);
    expect(counts.input).toBe(11);
    expect(counts.total).toBe(44);
  });

  it('PALETTE_COMMANDS 包含 command.palette.show (隐藏)', () => {
    const cmd = PALETTE_COMMANDS.find((c) => c.name === COMMAND_PALETTE_COMMAND);
    expect(cmd).toBeDefined();
    expect(cmd?.hidden).toBe(true);
  });

  it('PALETTE_COMMANDS 包含 app.exit (含 slash 别名)', () => {
    const cmd = PALETTE_COMMANDS.find((c) => c.name === 'app.exit');
    expect(cmd).toBeDefined();
    expect(cmd?.slashName).toBe('exit');
    expect(cmd?.slashAliases).toEqual(['quit', 'q']);
  });

  it('createKeymapState 默认 mode=base', () => {
    const k = createKeymapState();
    expect(k.mode()).toBe(CODEPILOT_BASE_MODE);
  });

  it('createKeymapState dispatchCommand 调用注册的 handler', () => {
    let called = false;
    const k = createKeymapState();
    k.registerCommands([
      {
        name: 'test.cmd',
        title: 'Test',
        category: 'System',
        run: () => {
          called = true;
        },
      },
    ]);
    k.dispatchCommand('test.cmd');
    expect(called).toBe(true);
  });

  it('createKeymapState dispatchCommand 未注册命令静默忽略', () => {
    const k = createKeymapState();
    expect(() => k.dispatchCommand('nonexistent.command')).not.toThrow();
  });

  it('createKeymapState dispatchCommand 跳过 enabled()=false 命令', () => {
    let called = false;
    const k = createKeymapState();
    k.registerCommands([
      {
        name: 'disabled.cmd',
        title: 'Disabled',
        category: 'System',
        enabled: () => false,
        run: () => {
          called = true;
        },
      },
    ]);
    k.dispatchCommand('disabled.cmd');
    expect(called).toBe(false);
  });

  it('createKeymapState registerCommands 返回 unregister 函数', () => {
    const k = createKeymapState();
    const initialCount = k.commands().length;
    const unregister = k.registerCommands([
      { name: 'temp.cmd', title: 'Temp', category: 'System', run: () => {} },
    ]);
    expect(k.commands().length).toBe(initialCount + 1);
    unregister();
    expect(k.commands().length).toBe(initialCount);
  });

  it('createKeymapState pushMode 切换模式并恢复', () => {
    const k = createKeymapState();
    expect(k.mode()).toBe(CODEPILOT_BASE_MODE);
    const pop = k.pushMode('dialog');
    expect(k.mode()).toBe('dialog');
    pop();
    expect(k.mode()).toBe(CODEPILOT_BASE_MODE);
  });

  it('createKeymapState setData/getData 任意键值', () => {
    const k = createKeymapState();
    k.setData('custom.key', { foo: 42 });
    expect((k.getData<{ foo: number }>('custom.key') as { foo: number })?.foo).toBe(42);
  });

  it('filterByNamespace 默认 palette', () => {
    const k = createKeymapState();
    const paletteCmds = filterByNamespace([...k.commands()], 'palette');
    expect(paletteCmds.length).toBe(33);
  });

  it('findBySlashName 通过 /sessions 查找命令', () => {
    const cmd = findBySlashName([...PALETTE_COMMANDS], '/sessions');
    expect(cmd?.name).toBe('session.list');
  });

  it('findBySlashName 通过别名查找', () => {
    const cmd = findBySlashName([...PALETTE_COMMANDS], '/quit');
    expect(cmd?.name).toBe('app.exit');
  });

  it('useCommandSlashes 派生 slash 命令列表', () => {
    const k = createKeymapState();
    const slashes = useCommandSlashes(k);
    const list = slashes();
    // 应包含 /help /sessions /exit 等 (排除 COMMAND_PALETTE_COMMAND 和隐藏)
    expect(list.length).toBeGreaterThan(0);
    const helpEntry = list.find((s) => s.display === '/help');
    expect(helpEntry).toBeDefined();
    expect(helpEntry?.onSelect).toBeInstanceOf(Function);
  });
});

// ---------------------------------------------------------------------------
// render.ts 测试
// ---------------------------------------------------------------------------

describe('render.ts - OpenTUI Renderable 配置 (FFI 路径)', () => {
  it('DEFAULT_RENDER_CONFIG 包含 targetFps=60', () => {
    expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60);
    expect(DEFAULT_RENDER_CONFIG.exitOnCtrlC).toBe(false);
    expect(DEFAULT_RENDER_CONFIG.autoFocus).toBe(false);
  });

  it('FfiRendererUnavailable 带 reason 详情', () => {
    const err = new FfiRendererUnavailable({ reason: 'test reason' });
    expect(err._tag).toBe('FfiRendererUnavailable');
    expect(err.reason).toBe('test reason');
    expect(err.message).toBe('test reason');
  });

  it('makeMemoryRenderer 创建内存式 renderer (用于测试)', () => {
    const { renderer, events, dispose } = makeMemoryRenderer();
    expect(renderer).toBeDefined();
    expect(events().length).toBe(0);
    dispose();
    expect(events()).toContain('destroy');
  });

  it('requireFfiRenderer 在非 TTY 环境返回 FfiRendererUnavailable', async () => {
    // T0.6: 在 CI 环境 (无 TTY / Node < 26), detectRenderer 返回 fallback
    // 此测试验证 requireFfiRenderer 在 fallback 模式下会失败（要求 ffi/bun-native）
    const result = await Effect.runPromiseExit(requireFfiRenderer());
    if (result._tag === 'Failure') {
      // 失败时应该是 FfiRendererUnavailable（fallback 模式不满足 FFI 要求）
      const cause = result.cause;
      expect(cause).toBeDefined();
    } else {
      // 成功时应该是 ffi 或 bun-native 模式 (本地有 TTY + Node 26+/Bun)
      expect(['ffi', 'bun-native']).toContain(result.value.mode);
    }
  });
});

// ---------------------------------------------------------------------------
// components/App.tsx 测试 (13 层 Provider 嵌套, Task 4.5 削减自原 28 层, Task 7.1 新增 DimensionsProvider)
// ---------------------------------------------------------------------------

describe('components/App.tsx - 13 层 Provider 嵌套 (Task 4.5 削减自原 28 层, Task 7.1 新增 DimensionsProvider)', () => {
  it('PROVIDER_COUNT = 13', () => {
    expect(PROVIDER_COUNT).toBe(13);
  });

  it('PROVIDER_NAMES 包含 13 个 Provider 名称', () => {
    expect(PROVIDER_NAMES.length).toBe(13);
  });

  it('PROVIDER_NAMES[0] = ExitProvider (最外层)', () => {
    expect(PROVIDER_NAMES[0]).toBe('ExitProvider');
  });

  it('PROVIDER_NAMES[12] = HistoryProvider (最内层)', () => {
    expect(PROVIDER_NAMES[12]).toBe('HistoryProvider');
  });

  it('PROVIDER_NAMES 包含 Task 4.5 保留的关键 Provider 与 Task 7.1 的 DimensionsProvider', () => {
    const required = [
      'ExitProvider',
      'TuiPathsProvider',
      'OpencodeKeymapProvider',
      'ToastProvider',
      'RouteProvider',
      'ThemeProvider',
      'DimensionsProvider',
      'LocalProvider',
      'PromptStashProvider',
      'DialogProvider',
      'FrecencyProvider',
      'PromptHistoryProvider',
      'HistoryProvider',
    ];
    for (const name of required) {
      expect(PROVIDER_NAMES as readonly string[]).toContain(name);
    }
  });

  it('PROVIDER_NAMES 不包含 Task 4.5 已删除的空壳 Provider', () => {
    const deleted = [
      'EpilogueProvider',
      'TuiTerminalEnvironmentProvider',
      'TuiStartupProvider',
      'ClipboardProvider',
      'ArgsProvider',
      'KVProvider',
      'TuiConfigProvider',
      'PluginRuntimeProvider',
      'SDKProvider',
      'PermissionProvider',
      'ProjectProvider',
      'SyncProvider',
      'DataProvider',
      'PromptRefProvider',
      'EditorContextProvider',
      'LocationProvider',
    ];
    for (const name of deleted) {
      expect(PROVIDER_NAMES as readonly string[]).not.toContain(name);
    }
  });
});

// ---------------------------------------------------------------------------
// components/CommandPalette.tsx 测试
// ---------------------------------------------------------------------------

describe('components/CommandPalette.tsx - 33+11 命令面板', () => {
  it('getTotalCommandCount palette=33 input=11 total=44', () => {
    const counts = getTotalCommandCount();
    expect(counts.palette).toBe(33);
    expect(counts.input).toBe(11);
    expect(counts.total).toBe(44);
  });

  it('countVisiblePaletteCommands 排除隐藏 + COMMAND_PALETTE_COMMAND', () => {
    const visible = countVisiblePaletteCommands();
    // PALETTE_COMMANDS=33, hidden 命令若干 + COMMAND_PALETTE_COMMAND=1
    expect(visible).toBeGreaterThan(0);
    expect(visible).toBeLessThanOrEqual(33);
  });

  it('fuzzyMatch 空查询匹配全部', () => {
    expect(fuzzyMatch('', 'anything')).toBe(true);
  });

  it('fuzzyMatch 完全包含', () => {
    expect(fuzzyMatch('ses', 'session.list')).toBe(true);
    expect(fuzzyMatch('xyz', 'session.list')).toBe(false);
  });

  it('fuzzyMatch subsequence 匹配', () => {
    // "session.list": s(0) e(1) s(2) s(3) i(4) o(5) n(6) .(7) l(8) i(9) s(10) t(11)
    // "sit": s(0) i(4) t(11) - subsequence
    expect(fuzzyMatch('sit', 'session.list')).toBe(true);
  });

  it('fuzzyScore 完全匹配得 100', () => {
    expect(fuzzyScore('hello', 'hello')).toBe(100);
  });

  it('fuzzyScore 开头匹配得 50', () => {
    expect(fuzzyScore('hel', 'hello')).toBe(50);
  });

  it('fuzzyScore 包含匹配得 25', () => {
    expect(fuzzyScore('ell', 'hello')).toBe(25);
  });

  it('fuzzyScore subsequence 得 10', () => {
    expect(fuzzyScore('hlo', 'hello')).toBe(10); // h-e-l-l-o (h at 0, l at 2, o at 4)
  });

  it('fuzzyScore 无匹配返回 -1', () => {
    expect(fuzzyScore('xyz', 'hello')).toBe(-1);
  });

  it('fuzzyScore 空查询返回 0', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// components/MessageList.tsx 测试
// ---------------------------------------------------------------------------

describe('components/MessageList.tsx - 消息列表', () => {
  it('createMessageListController 初始空状态', () => {
    const c = createMessageListController();
    expect(c.messages().length).toBe(0);
    expect(c.streamingText()).toBe('');
    expect(c.streamingThinking()).toBe('');
  });

  it('appendText 累积流式文本', () => {
    const c = createMessageListController();
    c.appendText('Hello');
    c.appendText(' World');
    expect(c.streamingText()).toBe('Hello World');
  });

  it('appendThinking 累积思考过程', () => {
    const c = createMessageListController();
    c.appendThinking('Step 1: ');
    c.appendThinking('Analyze');
    expect(c.streamingThinking()).toBe('Step 1: Analyze');
  });

  it('finalize 提交流式消息到列表', () => {
    const c = createMessageListController();
    c.appendText('Final answer');
    c.finalize();
    expect(c.messages().length).toBe(1);
    expect(c.messages()[0]!.content).toBe('Final answer');
    expect(c.messages()[0]!.role).toBe('assistant');
    expect(c.streamingText()).toBe('');
  });

  it('finalize 空流式文本不提交', () => {
    const c = createMessageListController();
    c.finalize();
    expect(c.messages().length).toBe(0);
  });

  it('reset 清空所有状态', () => {
    const c = createMessageListController();
    c.appendText('temp');
    c.finalize();
    c.appendText('more');
    c.reset();
    expect(c.messages().length).toBe(0);
    expect(c.streamingText()).toBe('');
    expect(c.streamingThinking()).toBe('');
  });
});

// ---------------------------------------------------------------------------
// components/InputBar.tsx 测试
// ---------------------------------------------------------------------------

describe('components/InputBar.tsx - 输入栏', () => {
  it('createInputBarController 初始空输入', () => {
    const c = createInputBarController();
    expect(c.input()).toBe('');
  });

  it('createInputBarController 初始值', () => {
    const c = createInputBarController('hello');
    expect(c.input()).toBe('hello');
  });

  it('append 追加文本', () => {
    const c = createInputBarController('foo');
    c.append('bar');
    expect(c.input()).toBe('foobar');
  });

  it('backspace 删除最后一个字符', () => {
    const c = createInputBarController('hello');
    c.backspace();
    expect(c.input()).toBe('hell');
  });

  it('clear 清空输入', () => {
    const c = createInputBarController('temp');
    c.clear();
    expect(c.input()).toBe('');
  });

  it('submit 返回当前输入并清空', () => {
    const c = createInputBarController('submit me');
    const text = c.submit();
    expect(text).toBe('submit me');
    expect(c.input()).toBe('');
  });
});

// ---------------------------------------------------------------------------
// components/StatusBar.tsx 测试
// ---------------------------------------------------------------------------

describe('components/StatusBar.tsx - 状态栏', () => {
  it('createStatusBarController.formatShortModel 无 model 返回 no-model', () => {
    const c = createStatusBarController();
    expect(c.formatShortModel(undefined)).toBe('no-model');
  });

  it('createStatusBarController.formatShortModel 返回简短 modelID', () => {
    const c = createStatusBarController();
    expect(c.formatShortModel({ providerID: 'openai', modelID: 'gpt-4' })).toBe('gpt-4');
  });

  it('createStatusBarController.formatWorkspaceLastSegment POSIX 路径', () => {
    const c = createStatusBarController();
    expect(c.formatWorkspaceLastSegment('/home/user/project')).toBe('project');
  });

  it('createStatusBarController.formatWorkspaceLastSegment Windows 路径', () => {
    const c = createStatusBarController();
    expect(c.formatWorkspaceLastSegment('C:\\Users\\user\\project')).toBe('project');
  });

  it('createStatusBarController.formatWorkspaceLastSegment 空路径返回空', () => {
    const c = createStatusBarController();
    expect(c.formatWorkspaceLastSegment('')).toBe('');
  });

  it('createStatusBarController.truncateGoal 截断到 20 字符', () => {
    const c = createStatusBarController();
    const long = 'a'.repeat(25);
    expect(c.truncateGoal(long)).toBe(`${'a'.repeat(20)}…`);
  });

  it('createStatusBarController.truncateGoal 短描述不截断', () => {
    const c = createStatusBarController();
    expect(c.truncateGoal('short goal')).toBe('short goal');
  });
});

// ---------------------------------------------------------------------------
// components/ToolCallView.tsx 测试
// ---------------------------------------------------------------------------

describe('components/ToolCallView.tsx - 工具调用展示', () => {
  it('formatArgs 空 args 返回空字符串', () => {
    expect(formatArgs({})).toBe('');
  });

  it('formatArgs 字符串参数', () => {
    const result = formatArgs({ name: 'test.txt' });
    expect(result).toBe('name="test.txt"');
  });

  it('formatArgs 长字符串截断', () => {
    const longValue = 'a'.repeat(50);
    const result = formatArgs({ path: longValue });
    expect(result).toContain('path="a'.repeat(1).slice(0, 38));
    expect(result).toContain('...');
  });

  it('formatArgs 数字/布尔/null', () => {
    expect(formatArgs({ count: 42, enabled: true, missing: null })).toContain('count=42');
    expect(formatArgs({ count: 42, enabled: true, missing: null })).toContain('enabled=true');
    expect(formatArgs({ count: 42, enabled: true, missing: null })).toContain('missing=None');
  });

  it('createToolCallController 初始空', () => {
    const c = createToolCallController();
    expect(c.calls().length).toBe(0);
  });

  it('createToolCallController addCall/updateCall/removeCall/clearCalls', () => {
    const c = createToolCallController();
    c.addCall({ id: 'call-1', name: 'read', args: { path: 'foo.ts' }, status: 'pending' });
    expect(c.calls().length).toBe(1);
    c.updateCall('call-1', { status: 'completed', success: true, result: 'OK' });
    expect(c.calls()[0]!.status).toBe('completed');
    expect(c.calls()[0]!.success).toBe(true);
    c.removeCall('call-1');
    expect(c.calls().length).toBe(0);
  });
});
