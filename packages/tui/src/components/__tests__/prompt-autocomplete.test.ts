// prompt-autocomplete.test.ts - P7-8 增强版自动补全测试
// 对应 packages/tui/src/components/prompt-autocomplete.tsx + unified-suggestions.ts + hooks/file-suggestions.ts
//
// 实现说明 (与 DiffViewer.test.ts / InputBar-multiline.test.ts 策略一致):
// - @opentui/solid 渲染需 TTY, 无法在无 TTY 测试环境直接渲染组件。
// - 此处覆盖纯函数 + 控制器: detectTriggers / stripTrigger / scoreUnified /
//   unifySuggestions (去重/排序/截取) / 源适配器 / 文件建议纯函数 / 控制器导航。
// - 组件层 (<text>/<box> 渲染) 由 bun run build (tsc --noEmit) 做类型校验。

import { describe, it, expect } from 'bun:test';
import {
  detectTriggers,
  stripTrigger,
  createPromptAutocompleteEnhancedController,
  PROMPT_AUTOCOMPLETE_MAX_VISIBLE,
} from '../prompt-autocomplete';
import {
  unifySuggestions,
  scoreUnified,
  fromSlashCommands,
  fromFiles,
  fromSkills,
  UNIFIED_SUGGESTION_MAX_VISIBLE,
  type UnifiedSuggestion,
  type SuggestionSource,
  type SkillEntry,
} from '../unified-suggestions';
import {
  getFileIcon,
  globToRegex,
  matchGlob,
  scoreFile,
  filterAndRankFiles,
  type FileSuggestion,
} from '../../hooks/file-suggestions';
import type { CommandSlashEntry } from '../../keymap';

// ---------------------------------------------------------------------------
// 辅助构造器
// ---------------------------------------------------------------------------

function makeFile(name: string, type: 'file' | 'dir' = 'file'): FileSuggestion {
  return { path: name, name, type, icon: type === 'dir' ? '📁' : getFileIcon(name) };
}

function makeSlashCmd(
  display: string,
  description?: string,
  aliases?: string[],
): CommandSlashEntry {
  return {
    display,
    description,
    aliases,
    onSelect: () => {},
  };
}

// ---------------------------------------------------------------------------
// P7-8.1 触发规则: detectTriggers / stripTrigger
// ---------------------------------------------------------------------------

describe('P7-8 触发规则 detectTriggers', () => {
  it('/ 开头 → command=true, 其余 false', () => {
    const t = detectTriggers('/ses');
    expect(t.command).toBe(true);
    expect(t.file).toBe(false);
    expect(t.skill).toBe(false);
  });

  it('@ 开头 → file=true', () => {
    const t = detectTriggers('@pkg');
    expect(t.file).toBe(true);
    expect(t.command).toBe(false);
    expect(t.skill).toBe(false);
  });

  it('./ 开头 → file=true', () => {
    const t = detectTriggers('./src');
    expect(t.file).toBe(true);
  });

  it('含 / 但非 / 开头 → file=true (路径)', () => {
    const t = detectTriggers('src/main');
    expect(t.file).toBe(true);
    expect(t.command).toBe(false);
  });

  it(': 开头 → skill=true', () => {
    const t = detectTriggers(':build');
    expect(t.skill).toBe(true);
    expect(t.command).toBe(false);
    expect(t.file).toBe(false);
  });

  it('普通文本 → 全部 false', () => {
    const t = detectTriggers('hello world');
    expect(t.command).toBe(false);
    expect(t.file).toBe(false);
    expect(t.skill).toBe(false);
  });

  it('空字符串 → 全部 false', () => {
    const t = detectTriggers('');
    expect(t.command).toBe(false);
    expect(t.file).toBe(false);
    expect(t.skill).toBe(false);
  });
});

describe('P7-8 stripTrigger 去除触发符', () => {
  it('/ 前缀去除', () => {
    expect(stripTrigger('/sessions')).toBe('sessions');
  });

  it(': 前缀去除', () => {
    expect(stripTrigger(':build')).toBe('build');
  });

  it('@ 前缀去除', () => {
    expect(stripTrigger('@package.json')).toBe('package.json');
  });

  it('./ 前缀去除', () => {
    expect(stripTrigger('./src/index.ts')).toBe('src/index.ts');
  });

  it('无触发符原样返回', () => {
    expect(stripTrigger('plain')).toBe('plain');
  });

  it('路径含 / 但非 / 开头原样返回 (保留路径)', () => {
    expect(stripTrigger('src/main.ts')).toBe('src/main.ts');
  });
});

// ---------------------------------------------------------------------------
// P7-8.2 统一评分 scoreUnified
// ---------------------------------------------------------------------------

describe('P7-8 scoreUnified 模糊评分', () => {
  const cmd: UnifiedSuggestion = {
    kind: 'command',
    display: '/sessions',
    description: 'Switch session',
    icon: '⌘',
    aliases: ['/resume', '/continue'],
  };

  it('空 query 返回 0', () => {
    expect(scoreUnified('', cmd)).toBe(0);
  });

  it('display 完全匹配 → 100', () => {
    expect(scoreUnified('/sessions', cmd)).toBe(100);
  });

  it('display 前缀匹配 → 75', () => {
    expect(scoreUnified('/ses', cmd)).toBe(75);
  });

  it('display 包含匹配 → 50', () => {
    expect(scoreUnified('ess', cmd)).toBe(50);
  });

  it('别名完全匹配 → 80 (高于 display 包含)', () => {
    expect(scoreUnified('/resume', cmd)).toBe(80);
  });

  it('别名前缀匹配 → 55', () => {
    expect(scoreUnified('/res', cmd)).toBe(55);
  });

  it('别名包含匹配 → 30', () => {
    expect(scoreUnified('esu', cmd)).toBe(30);
  });

  it('description 包含 → 20', () => {
    expect(scoreUnified('switch', cmd)).toBe(20);
  });

  it('子序列匹配 → 15', () => {
    // "sns" 是 /sessions 的子序列
    expect(scoreUnified('sns', cmd)).toBe(15);
  });

  it('完全不匹配 → -1', () => {
    expect(scoreUnified('xyz', cmd)).toBe(-1);
  });

  it('大小写不敏感', () => {
    expect(scoreUnified('/SESSIONS', cmd)).toBe(100);
    expect(scoreUnified('/Ses', cmd)).toBe(75);
  });
});

// ---------------------------------------------------------------------------
// P7-8.3 unifySuggestions 合并/去重/排序/截取
// ---------------------------------------------------------------------------

describe('P7-8 unifySuggestions 多源合并', () => {
  const cmd: UnifiedSuggestion = { kind: 'command', display: '/new', icon: '⌘' };
  const file: UnifiedSuggestion = { kind: 'file', display: 'new.ts', icon: '📘' };
  const skill: UnifiedSuggestion = { kind: 'skill', display: ':new', icon: '⚡' };

  const sources: SuggestionSource[] = [
    { kind: 'command', suggestions: [cmd] },
    { kind: 'file', suggestions: [file] },
    { kind: 'skill', suggestions: [skill] },
  ];

  it('合并三个源', () => {
    const r = unifySuggestions(sources, '');
    expect(r.length).toBe(3);
  });

  it('按 query 过滤 (仅匹配的)', () => {
    const r = unifySuggestions(sources, 'new');
    // /new (前缀75), new.ts (前缀75), :new → stripTrigger? 不, unifySuggestions 不 strip
    // 这里直接用 "new" 匹配: /new includes "new"→50, new.ts startsWith→75, :new includes→50
    expect(r.length).toBe(3);
    // new.ts 前缀匹配得分最高, 应排第一
    expect(r[0]!.display).toBe('new.ts');
  });

  it('空 query 全部保留 (score=0 >= minScore=0)', () => {
    const r = unifySuggestions(sources, '');
    expect(r.length).toBe(3);
  });

  it('完全不匹配的 query 返回空', () => {
    const r = unifySuggestions(sources, 'zzz');
    expect(r.length).toBe(0);
  });

  it('maxVisible 截取', () => {
    const r = unifySuggestions(sources, '', { maxVisible: 2 });
    expect(r.length).toBe(2);
  });

  it('minScore 过滤低分', () => {
    // "new" 对三项都 >=50, 设 minScore=60 → 仅 new.ts(75) 通过
    const r = unifySuggestions(sources, 'new', { minScore: 60 });
    expect(r.length).toBe(1);
    expect(r[0]!.display).toBe('new.ts');
  });
});

describe('P7-8 unifySuggestions 去重', () => {
  it('同类同 display 去重 (仅保留首个)', () => {
    const a: UnifiedSuggestion = { kind: 'command', display: '/new', icon: '⌘' };
    const b: UnifiedSuggestion = {
      kind: 'command',
      display: '/new',
      icon: '⌘',
      description: 'dup',
    };
    const sources: SuggestionSource[] = [{ kind: 'command', suggestions: [a, b] }];
    const r = unifySuggestions(sources, '');
    expect(r.length).toBe(1);
    // 保留首个 (无 description)
    expect(r[0]!.description).toBeUndefined();
  });

  it('不同类同 display 不去重', () => {
    const cmd: UnifiedSuggestion = { kind: 'command', display: 'new', icon: '⌘' };
    const file: UnifiedSuggestion = { kind: 'file', display: 'new', icon: '📘' };
    const sources: SuggestionSource[] = [
      { kind: 'command', suggestions: [cmd] },
      { kind: 'file', suggestions: [file] },
    ];
    const r = unifySuggestions(sources, '');
    expect(r.length).toBe(2);
  });

  it('大小写不敏感去重', () => {
    const a: UnifiedSuggestion = { kind: 'command', display: '/New', icon: '⌘' };
    const b: UnifiedSuggestion = { kind: 'command', display: '/new', icon: '⌘' };
    const sources: SuggestionSource[] = [{ kind: 'command', suggestions: [a, b] }];
    const r = unifySuggestions(sources, '');
    expect(r.length).toBe(1);
  });

  it('跨源去重', () => {
    const a: UnifiedSuggestion = { kind: 'command', display: '/x', icon: '⌘' };
    const b: UnifiedSuggestion = { kind: 'command', display: '/x', icon: '⌘' };
    const sources: SuggestionSource[] = [
      { kind: 'command', suggestions: [a] },
      { kind: 'command', suggestions: [b] },
    ];
    const r = unifySuggestions(sources, '');
    expect(r.length).toBe(1);
  });
});

describe('P7-8 unifySuggestions 排序', () => {
  it('分数降序', () => {
    const exact: UnifiedSuggestion = { kind: 'file', display: 'match', icon: '📄' };
    const prefix: UnifiedSuggestion = { kind: 'file', display: 'match-prefix', icon: '📄' };
    const sub: UnifiedSuggestion = { kind: 'file', display: 'xmatch', icon: '📄' };
    const sources: SuggestionSource[] = [{ kind: 'file', suggestions: [sub, prefix, exact] }];
    const r = unifySuggestions(sources, 'match');
    // exact(100) > prefix(75) > sub(50, includes)
    expect(r[0]!.display).toBe('match');
    expect(r[1]!.display).toBe('match-prefix');
    expect(r[2]!.display).toBe('xmatch');
  });

  it('同分按 display 字典序', () => {
    const a: UnifiedSuggestion = { kind: 'file', display: 'abc.ts', icon: '📄' };
    const b: UnifiedSuggestion = { kind: 'file', display: 'abd.ts', icon: '📄' };
    const c: UnifiedSuggestion = { kind: 'file', display: 'aaa.ts', icon: '📄' };
    const sources: SuggestionSource[] = [{ kind: 'file', suggestions: [a, b, c] }];
    // query ".ts" → 都 includes → 都 50 分 → 字典序: aaa, abc, abd
    const r = unifySuggestions(sources, '.ts');
    expect(r.map((x) => x.display)).toEqual(['aaa.ts', 'abc.ts', 'abd.ts']);
  });
});

// ---------------------------------------------------------------------------
// P7-8.4 源适配器 fromSlashCommands / fromFiles / fromSkills
// ---------------------------------------------------------------------------

describe('P7-8 源适配器', () => {
  it('fromSlashCommands: 转换 display/description/aliases/onSelect', () => {
    const cmds = [makeSlashCmd('/sessions', 'Switch session', ['/resume'])];
    const r = fromSlashCommands(cmds);
    expect(r.length).toBe(1);
    expect(r[0]!.kind).toBe('command');
    expect(r[0]!.display).toBe('/sessions');
    expect(r[0]!.description).toBe('Switch session');
    expect(r[0]!.aliases).toEqual(['/resume']);
    expect(typeof r[0]!.onSelect).toBe('function');
  });

  it('fromFiles: 转换 name/type/description', () => {
    const files = [makeFile('a.ts'), makeFile('src', 'dir')];
    const r = fromFiles(files);
    expect(r.length).toBe(2);
    expect(r[0]!.kind).toBe('file');
    expect(r[0]!.display).toBe('a.ts');
    expect(r[0]!.description).toBe('a.ts');
    expect(r[1]!.display).toBe('src');
    expect(r[1]!.description).toBe('目录');
  });

  it('fromSkills: 自动补 : 前缀', () => {
    const skills: SkillEntry[] = [
      { name: 'build', description: '构建' },
      { name: ':test', description: '测试' },
    ];
    const r = fromSkills(skills);
    expect(r.length).toBe(2);
    expect(r[0]!.kind).toBe('skill');
    expect(r[0]!.display).toBe(':build');
    expect(r[1]!.display).toBe(':test'); // 已有前缀不重复补
  });

  it('fromSkills: 透传 onSelect', () => {
    let called = false;
    const skills: SkillEntry[] = [{ name: 'build', onSelect: () => (called = true) }];
    const r = fromSkills(skills);
    r[0]!.onSelect?.();
    expect(called).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// P7-8.5 文件建议纯函数: 图标 / glob / 评分 / 过滤
// ---------------------------------------------------------------------------

describe('P7-8 getFileIcon 图标映射', () => {
  it('.tsx → React 图标', () => {
    expect(getFileIcon('App.tsx')).toBe('⚛️');
  });

  it('.ts → TS 图标', () => {
    expect(getFileIcon('mod.ts')).toBe('📘');
  });

  it('.tsx 优先于 .ts (按列表顺序)', () => {
    // .tsx 在 .ts 之前, 确保不误判为 .ts
    expect(getFileIcon('Comp.tsx')).toBe('⚛️');
  });

  it('.json → 配置图标', () => {
    expect(getFileIcon('package.json')).toBe('🔧');
  });

  it('.md → 文档图标', () => {
    expect(getFileIcon('README.md')).toBe('📝');
  });

  it('无扩展名 → 默认图标', () => {
    expect(getFileIcon('Makefile')).toBe('📄');
  });

  it('大小写不敏感', () => {
    expect(getFileIcon('APP.TSX')).toBe('⚛️');
  });
});

describe('P7-8 globToRegex / matchGlob', () => {
  it('* 匹配任意字符', () => {
    expect(matchGlob('abc.ts', '*.ts')).toBe(true);
    expect(matchGlob('abc.tsx', '*.ts')).toBe(false); // .ts$ 锚定
  });

  it('? 匹配单字符', () => {
    expect(matchGlob('a.ts', '?.ts')).toBe(true);
    expect(matchGlob('ab.ts', '?.ts')).toBe(false);
  });

  it('空 pattern 全匹配', () => {
    expect(matchGlob('anything', '')).toBe(true);
  });

  it('字面匹配', () => {
    expect(matchGlob('package.json', 'package.json')).toBe(true);
    expect(matchGlob('package-lock.json', 'package.json')).toBe(false);
  });

  it('转义正则元字符 (.)', () => {
    // "." 被转义为字面, 不匹配任意字符
    expect(matchGlob('aXb', 'a.b')).toBe(false);
    expect(matchGlob('a.b', 'a.b')).toBe(true);
  });

  it('大小写不敏感', () => {
    expect(matchGlob('ABC.TS', '*.ts')).toBe(true);
  });

  it('globToRegex 返回带锚点的 RegExp', () => {
    const re = globToRegex('*.ts');
    expect(re.flags).toContain('i');
    expect(re.source.startsWith('^')).toBe(true);
    expect(re.source.endsWith('$')).toBe(true);
  });
});

describe('P7-8 scoreFile 文件评分', () => {
  const f = makeFile('package.json');

  it('空 query → 0', () => {
    expect(scoreFile('', f)).toBe(0);
  });

  it('完全匹配 → 100', () => {
    expect(scoreFile('package.json', f)).toBe(100);
  });

  it('前缀匹配 → 75', () => {
    expect(scoreFile('pack', f)).toBe(75);
  });

  it('路径/名称包含 → 50 (path 优先于 name)', () => {
    // path === name (单层扫描), path.includes 先于 name.includes 命中
    expect(scoreFile('ckage', f)).toBe(50);
  });

  it('子序列 → 15', () => {
    expect(scoreFile('pjson', f)).toBe(15);
  });

  it('不匹配 → -1', () => {
    expect(scoreFile('xyz', f)).toBe(-1);
  });
});

describe('P7-8 filterAndRankFiles 过滤排序', () => {
  const files = [
    makeFile('a.ts'),
    makeFile('app.tsx'),
    makeFile('abc.ts'),
    makeFile('readme.md'),
    makeFile('src', 'dir'),
  ];

  it("query 'a' 多个匹配, 按分排序", () => {
    const r = filterAndRankFiles(files, 'a');
    // a.ts (exact 100) > abc.ts (prefix 75) > app.tsx (prefix 75, 字典序 abc<app? no)
    // abc.ts vs app.tsx: 都 prefix 75 → 字典序 abc < app
    expect(r[0]!.name).toBe('a.ts');
    expect(r[1]!.name).toBe('abc.ts');
    expect(r[2]!.name).toBe('app.tsx');
  });

  it('max 截取', () => {
    const r = filterAndRankFiles(files, 'a', 2);
    expect(r.length).toBe(2);
  });

  it('不匹配返回空', () => {
    const r = filterAndRankFiles(files, 'zzz');
    expect(r.length).toBe(0);
  });

  it('空 query 全部保留 (score=0)', () => {
    const r = filterAndRankFiles(files, '');
    expect(r.length).toBe(files.length);
  });

  it('目录也参与匹配', () => {
    const r = filterAndRankFiles(files, 'src');
    expect(r.length).toBe(1);
    expect(r[0]!.type).toBe('dir');
  });
});

// ---------------------------------------------------------------------------
// P7-8.6 增强版控制器 createPromptAutocompleteEnhancedController
// ---------------------------------------------------------------------------

describe('P7-8 增强版控制器', () => {
  const sources: SuggestionSource[] = [
    {
      kind: 'command',
      suggestions: [
        { kind: 'command', display: '/new', icon: '⌘' },
        { kind: 'command', display: '/sessions', icon: '⌘' },
      ],
    },
    {
      kind: 'file',
      suggestions: [{ kind: 'file', display: 'new.ts', icon: '📘' }],
    },
  ];

  it('rank 按 query 过滤排序', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    const r = ctrl.rank('/new', sources);
    // stripTrigger("/new") = "new":
    //  - "/new".includes("new") → 50
    //  - "new.ts".startsWith("new") → 75
    //  - "/sessions" 不匹配 → 过滤
    expect(r.length).toBe(2);
    // 75 > 50, new.ts 排首位
    expect(r[0]!.display).toBe('new.ts');
    expect(r[1]!.display).toBe('/new');
  });

  it('rank 后 ranked() 同步更新', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    expect(ctrl.ranked().length).toBe(0);
    ctrl.rank('/new', sources);
    expect(ctrl.ranked().length).toBe(2);
  });

  it('rank 后 selectedIdx 重置为 0', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    ctrl.rank('/new', sources);
    ctrl.move(1);
    expect(ctrl.selectedIdx()).toBe(1);
    ctrl.rank('/new', sources);
    expect(ctrl.selectedIdx()).toBe(0);
  });

  it('move(1) 向下, 末尾回绕', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    ctrl.rank('/new', sources);
    expect(ctrl.selectedIdx()).toBe(0);
    ctrl.move(1);
    expect(ctrl.selectedIdx()).toBe(1);
    ctrl.move(1);
    // 回绕到 0
    expect(ctrl.selectedIdx()).toBe(0);
  });

  it('move(-1) 向上, 首部回绕', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    ctrl.rank('/new', sources);
    expect(ctrl.selectedIdx()).toBe(0);
    ctrl.move(-1);
    // 回绕到末尾
    expect(ctrl.selectedIdx()).toBe(1);
  });

  it('select 返回当前选中', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    ctrl.rank('/new', sources);
    // ranked[0] = "new.ts" (75 分, 高于 /new 的 50)
    expect(ctrl.select()?.display).toBe('new.ts');
    ctrl.move(1);
    expect(ctrl.select()?.display).toBe('/new');
  });

  it('reset 清空 ranked 与 selectedIdx', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    ctrl.rank('/new', sources);
    ctrl.move(1);
    ctrl.reset();
    expect(ctrl.ranked().length).toBe(0);
    expect(ctrl.selectedIdx()).toBe(0);
  });

  it('空结果时 move 不抛错', () => {
    const ctrl = createPromptAutocompleteEnhancedController();
    expect(() => ctrl.move(1)).not.toThrow();
    expect(() => ctrl.move(-1)).not.toThrow();
    expect(ctrl.select()).toBeUndefined();
  });

  it('maxVisible 截取', () => {
    const ctrl = createPromptAutocompleteEnhancedController({ maxVisible: 1 });
    const r = ctrl.rank('/new', sources);
    expect(r.length).toBe(1);
    expect(ctrl.ranked().length).toBe(1);
  });

  it('PROMPT_AUTOCOMPLETE_MAX_VISIBLE 默认 8', () => {
    expect(PROMPT_AUTOCOMPLETE_MAX_VISIBLE).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// P7-8.7 端到端: 触发符 + 多源合并 + 排序 (验收: 输入时显示补全建议)
// ---------------------------------------------------------------------------

describe('P7-8 端到端: 输入触发补全', () => {
  const slashCmds = [
    makeSlashCmd('/sessions', 'Switch session', ['/resume']),
    makeSlashCmd('/new', 'New session', ['/clear']),
    makeSlashCmd('/help', 'Show help'),
  ];
  const files = [makeFile('session.ts'), makeFile('new.ts'), makeFile('readme.md')];
  const skills: SkillEntry[] = [{ name: 'build' }, { name: 'test' }];

  it('输入 /ses → 命令源启用, /sessions 排首位', () => {
    const query = '/ses';
    const flags = detectTriggers(query);
    expect(flags.command).toBe(true);
    expect(flags.file).toBe(false);

    const sources: SuggestionSource[] = [];
    if (flags.command) sources.push({ kind: 'command', suggestions: fromSlashCommands(slashCmds) });
    if (flags.file) sources.push({ kind: 'file', suggestions: fromFiles(files) });
    if (flags.skill) sources.push({ kind: 'skill', suggestions: fromSkills(skills) });

    const r = unifySuggestions(sources, stripTrigger(query));
    expect(r.length).toBeGreaterThan(0);
    expect(r[0]!.display).toBe('/sessions');
    expect(r.every((s) => s.kind === 'command')).toBe(true);
  });

  it('输入 @ses → 文件源启用, session.ts 排首位', () => {
    const query = '@ses';
    const flags = detectTriggers(query);
    expect(flags.file).toBe(true);

    const sources: SuggestionSource[] = [];
    if (flags.command) sources.push({ kind: 'command', suggestions: fromSlashCommands(slashCmds) });
    if (flags.file) sources.push({ kind: 'file', suggestions: fromFiles(files) });
    if (flags.skill) sources.push({ kind: 'skill', suggestions: fromSkills(skills) });

    const r = unifySuggestions(sources, stripTrigger(query));
    expect(r.length).toBeGreaterThan(0);
    expect(r[0]!.display).toBe('session.ts');
    expect(r.every((s) => s.kind === 'file')).toBe(true);
  });

  it('输入 :bu → skill 源启用, :build 排首位', () => {
    const query = ':bu';
    const flags = detectTriggers(query);
    expect(flags.skill).toBe(true);

    const sources: SuggestionSource[] = [];
    if (flags.skill) sources.push({ kind: 'skill', suggestions: fromSkills(skills) });

    const r = unifySuggestions(sources, stripTrigger(query));
    expect(r.length).toBe(1);
    expect(r[0]!.display).toBe(':build');
  });

  it('输入普通文本 → 无源启用, 返回空', () => {
    const query = 'hello';
    const flags = detectTriggers(query);
    expect(flags.command).toBe(false);
    expect(flags.file).toBe(false);
    expect(flags.skill).toBe(false);

    const sources: SuggestionSource[] = [];
    if (flags.command) sources.push({ kind: 'command', suggestions: fromSlashCommands(slashCmds) });
    if (flags.file) sources.push({ kind: 'file', suggestions: fromFiles(files) });

    const r = unifySuggestions(sources, stripTrigger(query));
    expect(r.length).toBe(0);
  });

  it('UNIFIED_SUGGESTION_MAX_VISIBLE 默认 20', () => {
    expect(UNIFIED_SUGGESTION_MAX_VISIBLE).toBe(20);
  });
});
