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

describe('components/App.tsx - 12 层 Provider 嵌套 (Task 4.5 削减自原 28 层)', () => {
  it('PROVIDER_COUNT = 12', () => {
    expect(PROVIDER_COUNT).toBe(12);
  });

  it('PROVIDER_NAMES 包含 12 个 Provider 名称', () => {
    expect(PROVIDER_NAMES.length).toBe(12);
  });

  it('PROVIDER_NAMES[0] = ExitProvider (最外层)', () => {
    expect(PROVIDER_NAMES[0]).toBe('ExitProvider');
  });

  it('PROVIDER_NAMES[11] = HistoryProvider (最内层)', () => {
    expect(PROVIDER_NAMES[11]).toBe('HistoryProvider');
  });

  it('PROVIDER_NAMES 包含 Task 4.5 保留的关键 Provider', () => {
    const required = [
      'ExitProvider',
      'TuiPathsProvider',
      'OpencodeKeymapProvider',
      'ToastProvider',
      'RouteProvider',
      'ThemeProvider',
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

// ---------------------------------------------------------------------------
// 流式节流常量验证
// ---------------------------------------------------------------------------
