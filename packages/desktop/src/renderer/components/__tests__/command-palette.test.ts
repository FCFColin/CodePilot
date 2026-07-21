// command-palette.test.ts — P3-2 命令面板模糊搜索 / tui 适配测试
//
// 覆盖:
//   - isSubsequenceMatch: 子序列匹配 (空 / 大小写 / 非连续 / 不匹配)
//   - fuzzyScore: 评分排序 (theme 匹配 Switch theme, keyword 加分, 不匹配返回 0)
//   - tuiCommandsToItems: tui PALETTE_COMMANDS → CommandItem 字段映射 + hidden 过滤
//   - 集成场景: 输入 "theme" 命中切换主题命令 (验收标准)
//
// 注: 仅测试纯函数 (从 command-palette-utils.ts 导入), 不渲染组件 —
// @kobalte/core 在 bun test 无 DOM 环境下加载会触发 client-only API,
// 故 .tsx 中的纯逻辑已拆分至 command-palette-utils.ts (遵循 tui diff-view.ts +
// DiffViewer.tsx 既有约定)。

import { describe, it, expect } from 'bun:test';
import {
  isSubsequenceMatch,
  fuzzyScore,
  tuiCommandsToItems,
  type TuiCommandLike,
  type CommandItem,
} from '../command-palette-utils';

// ─── 测试数据 (镜像 tui PALETTE_COMMANDS 子集) ───────────────────────

const TUI_COMMANDS: readonly TuiCommandLike[] = [
  { name: 'help.show', title: 'Help', category: 'System', slashName: 'help' },
  {
    name: 'session.new',
    title: 'New session',
    category: 'Session',
    slashName: 'new',
    slashAliases: ['clear'],
  },
  { name: 'theme.switch', title: 'Switch theme', category: 'System', slashName: 'themes' },
  { name: 'theme.switch_mode', title: 'Switch theme mode', category: 'System' },
  {
    name: 'app.exit',
    title: 'Exit the app',
    category: 'System',
    slashName: 'exit',
    slashAliases: ['quit', 'q'],
  },
  { name: 'command.palette.show', title: 'Show command palette', category: 'System', hidden: true },
  {
    name: 'model.list',
    title: 'Switch model',
    category: 'Agent',
    slashName: 'models',
    slashAliases: ['mo'],
  },
];

const ITEMS: readonly CommandItem[] = tuiCommandsToItems(TUI_COMMANDS);

// ─── isSubsequenceMatch ──────────────────────────────────────────────

describe('P3-2 isSubsequenceMatch 子序列匹配', () => {
  it('空 query 视为匹配', () => {
    expect(isSubsequenceMatch('', 'anything')).toBe(true);
  });

  it('大小写不敏感', () => {
    expect(isSubsequenceMatch('THEME', 'Switch theme')).toBe(true);
    expect(isSubsequenceMatch('theme', 'SWITCH THEME')).toBe(true);
  });

  it('非连续子序列匹配', () => {
    expect(isSubsequenceMatch('thm', 'Switch theme')).toBe(true); // t-h-e-m-e 中 t,h,m
    expect(isSubsequenceMatch('swth', 'Switch theme')).toBe(true); // S-w-i-t-c-h t-h-e-m-e
  });

  it('完整子串匹配', () => {
    expect(isSubsequenceMatch('theme', 'Switch theme')).toBe(true);
    expect(isSubsequenceMatch('Switch', 'Switch theme')).toBe(true);
  });

  it('不匹配返回 false', () => {
    expect(isSubsequenceMatch('xyz', 'Switch theme')).toBe(false);
    expect(isSubsequenceMatch('zzz', 'Switch theme')).toBe(false);
  });

  it('query 长于 text 返回 false', () => {
    expect(isSubsequenceMatch('Switch theme now', 'Switch theme')).toBe(false);
  });
});

// ─── fuzzyScore ──────────────────────────────────────────────────────

describe('P3-2 fuzzyScore 评分', () => {
  it('空 query 返回 0', () => {
    expect(fuzzyScore('', 'Switch theme')).toBe(0);
  });

  it('不匹配返回 0', () => {
    expect(fuzzyScore('xyz', 'Switch theme', ['themes'])).toBe(0);
    expect(fuzzyScore('xyz', 'Switch theme', [])).toBe(0);
  });

  it('theme 匹配 Switch theme (>0)', () => {
    expect(fuzzyScore('theme', 'Switch theme', ['themes'])).toBeGreaterThan(0);
  });

  it('keyword 命中加分 (themes 匹配 Switch theme)', () => {
    const withKw = fuzzyScore('themes', 'Switch theme', ['themes']);
    const withoutKw = fuzzyScore('themes', 'Switch theme', []);
    expect(withKw).toBeGreaterThan(withoutKw);
  });

  it('首字母命中加分 (s 匹配 Switch)', () => {
    const sw = fuzzyScore('s', 'Switch theme', []);
    const tw = fuzzyScore('s', 'theme mode', []);
    expect(sw).toBeGreaterThan(tw);
  });

  it('仅 keyword 匹配而 label 不匹配 → 返回 1', () => {
    // "exit" 不在 "Exit the app" 的子序列? 实际在; 用一个 label 不含的 query
    expect(fuzzyScore('quit', 'Exit the app', ['quit'])).toBe(1);
  });
});

// ─── tuiCommandsToItems ──────────────────────────────────────────────

describe('P3-2 tuiCommandsToItems 适配器', () => {
  it('过滤 hidden 命令', () => {
    const ids = ITEMS.map((i) => i.id);
    expect(ids).not.toContain('command.palette.show');
    expect(ITEMS.length).toBe(TUI_COMMANDS.length - 1);
  });

  it('name → id, title → label', () => {
    const theme = ITEMS.find((i) => i.id === 'theme.switch');
    expect(theme).toBeDefined();
    expect(theme!.label).toBe('Switch theme');
  });

  it('category → description', () => {
    const theme = ITEMS.find((i) => i.id === 'theme.switch');
    expect(theme!.description).toBe('System');
  });

  it('slashName + slashAliases → keywords', () => {
    const exit = ITEMS.find((i) => i.id === 'app.exit');
    expect(exit!.keywords).toEqual(['exit', 'quit', 'q']);
  });

  it('无 slashName 时 keywords 为 undefined', () => {
    const mode = ITEMS.find((i) => i.id === 'theme.switch_mode');
    expect(mode!.keywords).toBeUndefined();
  });
});

// ─── 集成: 验收标准 — 输入 "theme" 匹配切换主题命令 ─────────────────

describe('P3-2 验收: 输入 theme 匹配切换主题命令', () => {
  it('theme 命中 Switch theme / Switch theme mode', () => {
    const matches = ITEMS.filter((i) => fuzzyScore('theme', i.label, i.keywords) > 0);
    const ids = matches.map((m) => m.id);
    expect(ids).toContain('theme.switch');
    expect(ids).toContain('theme.switch_mode');
  });

  it('themes (slashName) 命中 Switch theme', () => {
    const matches = ITEMS.filter((i) => fuzzyScore('themes', i.label, i.keywords) > 0);
    expect(matches.map((m) => m.id)).toContain('theme.switch');
  });

  it('theme 不命中无关命令 (如 New session)', () => {
    const score = fuzzyScore('theme', 'New session', ['new', 'clear']);
    expect(score).toBe(0);
  });

  it('thm (模糊) 命中 Switch theme', () => {
    const matches = ITEMS.filter((i) => fuzzyScore('thm', i.label, i.keywords) > 0);
    expect(matches.map((m) => m.id)).toContain('theme.switch');
  });
});
