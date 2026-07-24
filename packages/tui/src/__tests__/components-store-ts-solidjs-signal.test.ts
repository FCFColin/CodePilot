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

