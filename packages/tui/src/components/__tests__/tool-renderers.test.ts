// tool-renderers.test.ts — Task 7.1 工具渲染器注册表测试
//
// 验证:
// 1. 所有已知工具 name 均有对应渲染器 (注册表覆盖完整性)
// 2. 未知工具 name fallback 到 defaultRenderer
// 3. 各渲染器的 brief / dotColor 输出与原 briefToolDescription / getToolDotColor
//    行为一致 (回归保护)
// 4. 大小写不敏感

import { describe, it, expect } from 'bun:test';
import { getRenderer, defaultRenderer } from '../tool-renderers';
import type { ToolCall } from '../tool-renderers';
import { createThemeState } from '../../store';

// ---------------------------------------------------------------------------
// 辅助: 构造 ToolCall / 获取 dark theme colors
// ---------------------------------------------------------------------------

function makeCall(name: string, over: Partial<ToolCall> = {}): ToolCall {
  return {
    id: over.id ?? 'test-id',
    name,
    args: over.args ?? {},
    result: over.result,
    success: over.success,
    status: over.status ?? 'completed',
  };
}

const darkColors = createThemeState('dark').colors();

// ---------------------------------------------------------------------------
// 注册表覆盖完整性: 所有已知工具 name 均有对应渲染器
// ---------------------------------------------------------------------------

describe('Task 7.1 tool-renderers 注册表覆盖', () => {
  // 所有在原 briefToolDescription switch 中显式处理的工具名 (含别名)
  const KNOWN_TOOL_NAMES = [
    'read',
    'read_file',
    'write',
    'write_file',
    'create_file',
    'edit',
    'edit_file',
    'replace',
    'multi_edit',
    'multiedit',
    'bash',
    'shell',
    'power_shell',
    'grep',
    'search_code',
    'glob',
    'list_files',
    'ls',
    'fetch',
    'web_fetch',
    'web_search',
    'web_browser',
    'todo',
    'subagent',
  ] as const;

  it('每个已知工具 name 都有对应渲染器 (非 default)', () => {
    for (const name of KNOWN_TOOL_NAMES) {
      const renderer = getRenderer(name);
      expect(renderer).toBeDefined();
      expect(renderer).not.toBe(defaultRenderer);
    }
  });

  it('大小写不敏感: 大写/混合大小写 name 仍命中注册表', () => {
    const cases = ['Read', 'BASH', 'Edit_File', 'MULTI_EDIT', 'Web_Search'];
    for (const name of cases) {
      const renderer = getRenderer(name);
      expect(renderer).not.toBe(defaultRenderer);
    }
  });

  it('未知工具 name fallback 到 defaultRenderer', () => {
    const unknownNames = ['unknown_tool', 'frobnicate', '', 'totally-made-up'];
    for (const name of unknownNames) {
      expect(getRenderer(name)).toBe(defaultRenderer);
    }
  });

  it('defaultRenderer 自身可被获取 (显式空串仍 fallback)', () => {
    expect(getRenderer('')).toBe(defaultRenderer);
  });
});

// ---------------------------------------------------------------------------
// dotColor 行为回归 (对齐原 getToolDotColor 逻辑)
// ---------------------------------------------------------------------------

describe('Task 7.1 dotColor 行为回归', () => {
  it('Read/Write/Edit/multi_edit → colors.text', () => {
    for (const name of ['read', 'read_file', 'write', 'write_file', 'create_file', 'edit', 'edit_file', 'replace', 'multi_edit', 'multiedit']) {
      expect(getRenderer(name).dotColor(darkColors)).toBe(darkColors.text);
    }
  });

  it('Bash/Shell/power_shell → colors.primary', () => {
    for (const name of ['bash', 'shell', 'power_shell']) {
      expect(getRenderer(name).dotColor(darkColors)).toBe(darkColors.primary);
    }
  });

  it('Grep/search_code/glob → colors.secondary', () => {
    for (const name of ['grep', 'search_code', 'glob']) {
      expect(getRenderer(name).dotColor(darkColors)).toBe(darkColors.secondary);
    }
  });

  it('fetch/web_fetch/web_search/web_browser → colors.warning', () => {
    for (const name of ['fetch', 'web_fetch', 'web_search', 'web_browser']) {
      expect(getRenderer(name).dotColor(darkColors)).toBe(darkColors.warning);
    }
  });

  it('list_files/ls/todo/subagent/未知 → colors.textMuted', () => {
    for (const name of ['list_files', 'ls', 'todo', 'subagent', 'unknown_tool']) {
      expect(getRenderer(name).dotColor(darkColors)).toBe(darkColors.textMuted);
    }
  });
});

// ---------------------------------------------------------------------------
// brief 行为回归 (对齐原 briefToolDescription switch 各 case)
// ---------------------------------------------------------------------------

describe('Task 7.1 brief 行为回归: Read', () => {
  it('带 path 显示 "Read <path>"', () => {
    const call = makeCall('read', { args: { path: 'src/foo.ts' } });
    expect(getRenderer(call.name).brief(call)).toBe('Read src/foo.ts');
  });

  it('read_file 别名同效', () => {
    const call = makeCall('read_file', { args: { file_path: 'bar.ts' } });
    expect(getRenderer(call.name).brief(call)).toBe('Read bar.ts');
  });

  it('无 path 但有 result 显示行数', () => {
    const call = makeCall('read', { args: {}, result: 'line1\nline2\nline3' });
    expect(getRenderer(call.name).brief(call)).toBe('Read 1 file (3 lines)');
  });

  it('无 path 无 result 显示 "Read 1 file"', () => {
    const call = makeCall('read', { args: {} });
    expect(getRenderer(call.name).brief(call)).toBe('Read 1 file');
  });

  it('长 path 截断 (前缀 …)', () => {
    const longPath = 'a'.repeat(60);
    const call = makeCall('read', { args: { path: longPath } });
    const brief = getRenderer(call.name).brief(call);
    expect(brief.startsWith('Read …')).toBe(true);
    expect(brief.length).toBeLessThan(longPath.length + 10);
  });
});

describe('Task 7.1 brief 行为回归: Write', () => {
  it('带 path 显示 "Wrote <path>"', () => {
    const call = makeCall('write', { args: { path: 'new.ts' } });
    expect(getRenderer(call.name).brief(call)).toBe('Wrote new.ts');
  });

  it('create_file 别名同效', () => {
    const call = makeCall('create_file', { args: { file_path: 'created.ts' } });
    expect(getRenderer(call.name).brief(call)).toBe('Wrote created.ts');
  });

  it('无 path 显示 "Wrote file"', () => {
    const call = makeCall('write', { args: {} });
    expect(getRenderer(call.name).brief(call)).toBe('Wrote file');
  });
});

describe('Task 7.1 brief 行为回归: Edit', () => {
  it('带 path 显示 "Edited <path>"', () => {
    const call = makeCall('edit', { args: { path: 'f.ts', oldString: 'a', newString: 'b' } });
    expect(getRenderer(call.name).brief(call)).toBe('Edited f.ts');
  });

  it('replace 别名同效', () => {
    const call = makeCall('replace', { args: { file: 'r.ts' } });
    expect(getRenderer(call.name).brief(call)).toBe('Edited r.ts');
  });

  it('无 path 显示 "Edited file"', () => {
    const call = makeCall('edit', { args: {} });
    expect(getRenderer(call.name).brief(call)).toBe('Edited file');
  });
});

describe('Task 7.1 brief 行为回归: multi_edit', () => {
  it('带 edits 显示 "(N edits)"', () => {
    const call = makeCall('multi_edit', {
      args: { path: 'm.ts', edits: [{}, {}, {}] },
    });
    expect(getRenderer(call.name).brief(call)).toBe('Edited m.ts (3 edits)');
  });

  it('multiedit 别名同效', () => {
    const call = makeCall('multiedit', {
      args: { file_path: 'm2.ts', edits: [{}] },
    });
    expect(getRenderer(call.name).brief(call)).toBe('Edited m2.ts (1 edits)');
  });

  it('edits 为空数组显示无计数', () => {
    const call = makeCall('multi_edit', { args: { path: 'm.ts', edits: [] } });
    expect(getRenderer(call.name).brief(call)).toBe('Edited m.ts');
  });

  it('edits 非数组显示无计数', () => {
    const call = makeCall('multi_edit', { args: { path: 'm.ts', edits: 'no' } });
    expect(getRenderer(call.name).brief(call)).toBe('Edited m.ts');
  });
});

describe('Task 7.1 brief 行为回归: Bash', () => {
  it('显示 "Ran <cmd>"', () => {
    const call = makeCall('bash', { args: { command: 'npm test' } });
    expect(getRenderer(call.name).brief(call)).toBe('Ran npm test');
  });

  it('shell 别名 + cmd 字段同效', () => {
    const call = makeCall('shell', { args: { cmd: 'ls -la' } });
    expect(getRenderer(call.name).brief(call)).toBe('Ran ls -la');
  });

  it('power_shell 别名同效', () => {
    const call = makeCall('power_shell', { args: { command: 'Get-Process' } });
    expect(getRenderer(call.name).brief(call)).toBe('Ran Get-Process');
  });

  it('长 command 截断 (后缀 …)', () => {
    const longCmd = 'x'.repeat(80);
    const call = makeCall('bash', { args: { command: longCmd } });
    const brief = getRenderer(call.name).brief(call);
    expect(brief.startsWith('Ran ')).toBe(true);
    expect(brief.endsWith('…')).toBe(true);
  });
});

describe('Task 7.1 brief 行为回归: Grep', () => {
  it('显示 "Searched for <pattern> (N matches)"', () => {
    const call = makeCall('grep', { args: { pattern: 'TODO' }, result: 'a\nb' });
    expect(getRenderer(call.name).brief(call)).toBe('Searched for TODO (2 matches)');
  });

  it('search_code 别名 + query 字段同效', () => {
    const call = makeCall('search_code', { args: { query: 'FIXME' }, result: 'x' });
    expect(getRenderer(call.name).brief(call)).toBe('Searched for FIXME (1 matches)');
  });

  it('无 result 显示 0 matches', () => {
    const call = makeCall('grep', { args: { pattern: 'NA' } });
    expect(getRenderer(call.name).brief(call)).toBe('Searched for NA (0 matches)');
  });

  it('长 pattern 截断 (… 出现在 matches 计数前)', () => {
    const longPattern = 'p'.repeat(50);
    const call = makeCall('grep', { args: { pattern: longPattern } });
    const brief = getRenderer(call.name).brief(call);
    // brief 格式: "Searched for <截断pattern>… (N matches)" — … 在中间而非末尾
    expect(brief).toContain('…');
    expect(brief).not.toContain(longPattern); // 完整 pattern 不应出现 (已被截断)
    expect(brief.endsWith('matches)')).toBe(true);
  });
});

describe('Task 7.1 brief 行为回归: Glob', () => {
  it('显示 "Globbed <pattern> (N files)"', () => {
    const call = makeCall('glob', { args: { pattern: '*.ts' }, result: 'a.ts\nb.ts' });
    expect(getRenderer(call.name).brief(call)).toBe('Globbed *.ts (2 files)');
  });

  it('无 result 显示 0 files', () => {
    const call = makeCall('glob', { args: { pattern: '*.md' } });
    expect(getRenderer(call.name).brief(call)).toBe('Globbed *.md (0 files)');
  });
});

describe('Task 7.1 brief 行为回归: list_files', () => {
  it('显示 "Listed <path> (N items)"', () => {
    const call = makeCall('list_files', { args: { path: 'src' }, result: 'a\nb\nc' });
    expect(getRenderer(call.name).brief(call)).toBe('Listed src (3 items)');
  });

  it('ls 别名 + directory 字段同效', () => {
    const call = makeCall('ls', { args: { directory: 'lib' }, result: 'x' });
    expect(getRenderer(call.name).brief(call)).toBe('Listed lib (1 items)');
  });

  it('无 path 默认 "."', () => {
    const call = makeCall('ls', { args: {} });
    expect(getRenderer(call.name).brief(call)).toBe('Listed . (0 items)');
  });
});

describe('Task 7.1 brief 行为回归: fetch / web_fetch', () => {
  it('fetch 显示 "Fetched <url>"', () => {
    const call = makeCall('fetch', { args: { url: 'https://example.com' } });
    expect(getRenderer(call.name).brief(call)).toBe('Fetched https://example.com');
  });

  it('web_fetch 别名同效', () => {
    const call = makeCall('web_fetch', { args: { url: 'https://api.io' } });
    expect(getRenderer(call.name).brief(call)).toBe('Fetched https://api.io');
  });

  it('长 url 截断', () => {
    const longUrl = 'https://' + 'x'.repeat(80);
    const call = makeCall('fetch', { args: { url: longUrl } });
    const brief = getRenderer(call.name).brief(call);
    expect(brief.endsWith('…')).toBe(true);
  });
});

describe('Task 7.1 brief 行为回归: web_search / web_browser', () => {
  it('web_search 显示 "Searched <query>"', () => {
    const call = makeCall('web_search', { args: { query: 'hello world' } });
    expect(getRenderer(call.name).brief(call)).toBe('Searched hello world');
  });

  it('web_browser 别名 + url fallback 同效', () => {
    const call = makeCall('web_browser', { args: { url: 'https://search.io' } });
    expect(getRenderer(call.name).brief(call)).toBe('Searched https://search.io');
  });
});

describe('Task 7.1 brief 行为回归: todo', () => {
  it('有效 JSON 显示 "(done/total done)"', () => {
    const result = JSON.stringify([
      { status: 'completed' },
      { status: 'pending' },
      { status: 'completed' },
    ]);
    const call = makeCall('todo', { result });
    expect(getRenderer(call.name).brief(call)).toBe('Todo (2/3 done)');
  });

  it('无效 JSON 显示 "Todo updated"', () => {
    const call = makeCall('todo', { result: 'not-json' });
    expect(getRenderer(call.name).brief(call)).toBe('Todo updated');
  });

  it('undefined result 显示 "Todo updated"', () => {
    const call = makeCall('todo', {});
    expect(getRenderer(call.name).brief(call)).toBe('Todo updated');
  });
});

describe('Task 7.1 brief 行为回归: subagent', () => {
  it('带 task 显示 "Subagent: <task>"', () => {
    const call = makeCall('subagent', { args: { task: 'refactor module' } });
    expect(getRenderer(call.name).brief(call)).toBe('Subagent: refactor module');
  });

  it('prompt 字段 fallback', () => {
    const call = makeCall('subagent', { args: { prompt: 'do thing' } });
    expect(getRenderer(call.name).brief(call)).toBe('Subagent: do thing');
  });

  it('长 task 截断', () => {
    const longTask = 't'.repeat(80);
    const call = makeCall('subagent', { args: { task: longTask } });
    const brief = getRenderer(call.name).brief(call);
    expect(brief.endsWith('…')).toBe(true);
  });
});

describe('Task 7.1 brief 行为回归: default (未知工具)', () => {
  it('首个 args 为字符串显示 "<Name> <arg>"', () => {
    const call = makeCall('custom_tool', { args: { target: 'value-1' } });
    expect(getRenderer(call.name).brief(call)).toBe('custom_tool value-1');
  });

  it('首个 args 非字符串仅显示工具名', () => {
    const call = makeCall('custom_tool', { args: { count: 42 } });
    expect(getRenderer(call.name).brief(call)).toBe('custom_tool');
  });

  it('无 args 仅显示工具名', () => {
    const call = makeCall('custom_tool', { args: {} });
    expect(getRenderer(call.name).brief(call)).toBe('custom_tool');
  });

  it('长首个 arg 截断', () => {
    const longArg = 'a'.repeat(80);
    const call = makeCall('custom_tool', { args: { x: longArg } });
    const brief = getRenderer(call.name).brief(call);
    expect(brief.endsWith('…')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 集成: 通过 ToolCallView 公开函数验证路由 (端到端)
// ---------------------------------------------------------------------------

describe('Task 7.1 集成: ToolCallView 公开函数路由', () => {
  it('briefToolDescription 与 getRenderer 行为一致', async () => {
    const { briefToolDescription, getToolDotColor } = await import('../ToolCallView');
    const call = makeCall('bash', { args: { command: 'echo hi' } });

    expect(briefToolDescription(call)).toBe(getRenderer(call.name).brief(call));
  });

  it('getToolDotColor 与 getRenderer 行为一致 (需 theme)', async () => {
    const { getToolDotColor } = await import('../ToolCallView');
    // getToolDotColor 需要 theme 对象 (含 colors() 方法)
    const theme = createThemeState('dark');
    const call = makeCall('grep', { args: { pattern: 'x' } });

    expect(getToolDotColor(theme, call.name)).toBe(
      getRenderer(call.name).dotColor(theme.colors()),
    );
  });
});
