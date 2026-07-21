// ToolCallView-diff.test.ts - P2-4 DiffViewer 接入 edit/write 工具调用测试
//
// 覆盖 tool-diff.ts 纯函数: isEditTool / extractDiffInput / summarizeEditCall
// 以及 edit 工具调用场景下的 diff 提取与摘要生成。
//
// 注: 从 ./tool-diff (纯 .ts) 导入, 避免 .tsx 依赖链 (ToolCallView → DiffViewer
// → ui-data/diff-view → @codepilot/shared/diff index → shared DiffViewer.tsx)
// 在 bun test 环境触发 @opentui/solid 解析失败 (与 DiffViewer.test.ts 同限制)。
// generateUnifiedDiff (hunk-based, 任务 3.4 后的唯一 unified diff 入口) 从
// @codepilot/shared (纯逻辑模块) 导入。

import { describe, it, expect } from 'bun:test';
import {
  isEditTool,
  extractDiffInput,
  summarizeEditCall,
  EDIT_TOOL_NAMES,
  type ToolCallLike,
} from '../tool-diff';
import { generateUnifiedDiff } from '@codepilot/shared';

// ---------------------------------------------------------------------------
// 辅助: 构造 ToolCallLike
// ---------------------------------------------------------------------------

function makeCall(over: Partial<ToolCallLike> & Pick<ToolCallLike, 'name'>): ToolCallLike {
  return {
    name: over.name,
    args: over.args ?? {},
  };
}

// ---------------------------------------------------------------------------
// isEditTool / EDIT_TOOL_NAMES
// ---------------------------------------------------------------------------

describe('P2-4 isEditTool 工具名识别', () => {
  it('内置 edit/write 被识别', () => {
    expect(isEditTool('edit')).toBe(true);
    expect(isEditTool('write')).toBe(true);
  });

  it('大小写不敏感', () => {
    expect(isEditTool('EDIT')).toBe(true);
    expect(isEditTool('Write')).toBe(true);
    expect(isEditTool('Multi_Edit')).toBe(true);
  });

  it('常见别名被识别', () => {
    expect(isEditTool('replace')).toBe(true);
    expect(isEditTool('str_replace')).toBe(true);
    expect(isEditTool('str_replace_editor')).toBe(true);
    expect(isEditTool('write_file')).toBe(true);
    expect(isEditTool('create_file')).toBe(true);
    expect(isEditTool('multi_edit')).toBe(true);
    expect(isEditTool('multiedit')).toBe(true);
    expect(isEditTool('apply-patch')).toBe(true);
    expect(isEditTool('apply_patch')).toBe(true);
  });

  it('非 edit 类工具不被识别', () => {
    expect(isEditTool('read')).toBe(false);
    expect(isEditTool('bash')).toBe(false);
    expect(isEditTool('grep')).toBe(false);
    expect(isEditTool('glob')).toBe(false);
    expect(isEditTool('fetch')).toBe(false);
    expect(isEditTool('todo')).toBe(false);
  });

  it('EDIT_TOOL_NAMES 集合非空', () => {
    expect(EDIT_TOOL_NAMES.size).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// extractDiffInput: edit 工具
// ---------------------------------------------------------------------------

describe('P2-4 extractDiffInput: edit 工具 (camelCase args)', () => {
  it('从 path/oldString/newString 提取', () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'src/foo.ts', oldString: 'a=1', newString: 'a=2' },
    });
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.filePath).toBe('src/foo.ts');
    expect(input!.oldText).toBe('a=1');
    expect(input!.newText).toBe('a=2');
  });

  it('缺少 oldString/newString 返回 null', () => {
    const call = makeCall({ name: 'edit', args: { path: 'foo.ts' } });
    expect(extractDiffInput(call)).toBeNull();
  });

  it('仅 oldString 时 newText 为空字符串', () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'foo.ts', oldString: 'old' },
    });
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.oldText).toBe('old');
    expect(input!.newText).toBe('');
  });

  it('仅 newString 时 oldText 为空字符串', () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'foo.ts', newString: 'new' },
    });
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.oldText).toBe('');
    expect(input!.newText).toBe('new');
  });

  it('replaceAll 字段不影响提取', () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'foo.ts', oldString: 'a', newString: 'b', replaceAll: true },
    });
    const input = extractDiffInput(call);
    expect(input!.oldText).toBe('a');
    expect(input!.newText).toBe('b');
  });
});

// ---------------------------------------------------------------------------
// extractDiffInput: snake_case 字段兼容 (MCP/外部工具)
// ---------------------------------------------------------------------------

describe('P2-4 extractDiffInput: snake_case 字段兼容', () => {
  it('file_path/old_string/new_string 被识别', () => {
    const call = makeCall({
      name: 'edit',
      args: { file_path: 'bar.ts', old_string: 'x', new_string: 'y' },
    });
    const input = extractDiffInput(call);
    expect(input!.filePath).toBe('bar.ts');
    expect(input!.oldText).toBe('x');
    expect(input!.newText).toBe('y');
  });

  it('replace 工具用 search/replacement 字段', () => {
    const call = makeCall({
      name: 'replace',
      args: { path: 'baz.ts', search: 'foo', replacement: 'bar' },
    });
    const input = extractDiffInput(call);
    expect(input!.oldText).toBe('foo');
    expect(input!.newText).toBe('bar');
  });

  it('str_replace_editor 工具用 find/replace 字段', () => {
    const call = makeCall({
      name: 'str_replace_editor',
      args: { file_path: 'x.ts', find: 'old', replace: 'new' },
    });
    const input = extractDiffInput(call);
    expect(input!.filePath).toBe('x.ts');
    expect(input!.oldText).toBe('old');
    expect(input!.newText).toBe('new');
  });

  it('缺少 path 时 filePath 为 (unknown)', () => {
    const call = makeCall({
      name: 'edit',
      args: { oldString: 'a', newString: 'b' },
    });
    const input = extractDiffInput(call);
    expect(input!.filePath).toBe('(unknown)');
  });
});

// ---------------------------------------------------------------------------
// extractDiffInput: write 工具
// ---------------------------------------------------------------------------

describe('P2-4 extractDiffInput: write 工具', () => {
  it('content 作为 newText, oldText 为空', () => {
    const call = makeCall({
      name: 'write',
      args: { path: 'new.ts', content: 'line1\nline2' },
    });
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.filePath).toBe('new.ts');
    expect(input!.oldText).toBe('');
    expect(input!.newText).toBe('line1\nline2');
  });

  it('write_file 别名同效', () => {
    const call = makeCall({
      name: 'write_file',
      args: { file_path: 'new.ts', file_text: 'hello' },
    });
    const input = extractDiffInput(call);
    expect(input!.newText).toBe('hello');
    expect(input!.oldText).toBe('');
  });

  it('create_file 别名同效', () => {
    const call = makeCall({
      name: 'create_file',
      args: { path: 'new.ts', content: 'hi' },
    });
    const input = extractDiffInput(call);
    expect(input!.newText).toBe('hi');
  });

  it('缺少 content 返回 null', () => {
    const call = makeCall({ name: 'write', args: { path: 'new.ts' } });
    expect(extractDiffInput(call)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// extractDiffInput: multi_edit 工具
// ---------------------------------------------------------------------------

describe('P2-4 extractDiffInput: multi_edit 工具', () => {
  it('合并多个 edit 的 old/new (拼接)', () => {
    const call = makeCall({
      name: 'multi_edit',
      args: {
        path: 'multi.ts',
        edits: [
          { oldString: 'a', newString: 'b' },
          { oldString: 'c', newString: 'd' },
        ],
      },
    });
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.filePath).toBe('multi.ts');
    expect(input!.oldText).toBe('a\nc');
    expect(input!.newText).toBe('b\nd');
  });

  it('snake_case 字段同样支持', () => {
    const call = makeCall({
      name: 'multiedit',
      args: {
        file_path: 'm.ts',
        edits: [{ old_string: 'x', new_string: 'y' }],
      },
    });
    const input = extractDiffInput(call);
    expect(input!.oldText).toBe('x');
    expect(input!.newText).toBe('y');
  });

  it('edits 为空数组返回 null', () => {
    const call = makeCall({
      name: 'multi_edit',
      args: { path: 'm.ts', edits: [] },
    });
    expect(extractDiffInput(call)).toBeNull();
  });

  it('edits 非数组返回 null', () => {
    const call = makeCall({
      name: 'multi_edit',
      args: { path: 'm.ts', edits: 'not-array' },
    });
    expect(extractDiffInput(call)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// extractDiffInput: apply-patch 工具 (无法重建 old/new)
// ---------------------------------------------------------------------------

describe('P2-4 extractDiffInput: apply-patch 工具', () => {
  it('apply-patch 返回 null (仅含 patch 文本)', () => {
    const call = makeCall({
      name: 'apply-patch',
      args: { path: 'p.ts', patch: '--- a\n+++ b\n@@ -1 +1 @@' },
    });
    expect(extractDiffInput(call)).toBeNull();
  });

  it('apply_patch 返回 null', () => {
    const call = makeCall({
      name: 'apply_patch',
      args: { patch: 'diff content' },
    });
    expect(extractDiffInput(call)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// extractDiffInput: 非 edit 类工具 (isEditTool=false 时 ToolCallView 不调用)
// ---------------------------------------------------------------------------

describe('P2-4 extractDiffInput: 非 edit 类工具', () => {
  it('read 工具无 old/new 字段返回 null', () => {
    const call = makeCall({ name: 'read', args: { path: 'foo.ts' } });
    expect(extractDiffInput(call)).toBeNull();
  });

  it('bash 工具返回 null', () => {
    const call = makeCall({ name: 'bash', args: { command: 'ls' } });
    expect(extractDiffInput(call)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// summarizeEditCall: 摘要生成
// ---------------------------------------------------------------------------

describe('P2-4 summarizeEditCall 摘要生成', () => {
  it("生成 'name: path (+N -M)' 格式", () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'src/foo.ts', oldString: 'a\nb\nc', newString: 'a\nX\nc' },
    });
    const input = extractDiffInput(call)!;
    const summary = summarizeEditCall(call, input);
    expect(summary).toMatch(/^edit: src\/foo\.ts \(\+\d+ -\d+\)$/);
  });

  it('修改单行: +1 -1', () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'f.ts', oldString: 'old', newString: 'new' },
    });
    const input = extractDiffInput(call)!;
    const summary = summarizeEditCall(call, input);
    // old="old" → 1 removed, new="new" → 1 added
    expect(summary).toBe('edit: f.ts (+1 -1)');
  });

  it('新增文件 (write): 全部 added', () => {
    const call = makeCall({
      name: 'write',
      args: { path: 'new.ts', content: 'line1\nline2\nline3' },
    });
    const input = extractDiffInput(call)!;
    const summary = summarizeEditCall(call, input);
    // 3 added 行 (content 3 行); oldText="" 产生 1 个 removed 空行
    expect(summary).toMatch(/^write: new\.ts \(\+3 -\d+\)$/);
  });

  it('长路径截断 (前缀 ...)', () => {
    const longPath = 'a'.repeat(50);
    const call = makeCall({
      name: 'edit',
      args: { path: longPath, oldString: 'a', newString: 'b' },
    });
    const input = extractDiffInput(call)!;
    const summary = summarizeEditCall(call, input);
    expect(summary).toContain('...');
    expect(summary.startsWith('edit: ...')).toBe(true);
  });

  it('无差异时 +0 -0', () => {
    const call = makeCall({
      name: 'edit',
      args: { path: 'f.ts', oldString: 'same', newString: 'same' },
    });
    const input = extractDiffInput(call)!;
    const summary = summarizeEditCall(call, input);
    expect(summary).toBe('edit: f.ts (+0 -0)');
  });

  it('摘要中的 +/- 计数与 generateUnifiedDiff 一致', () => {
    const oldText = 'line1\nline2\nline3\nline4';
    const newText = 'line1\nCHANGED\nline3\nline4\nline5';
    const call = makeCall({
      name: 'edit',
      args: { path: 'f.ts', oldString: oldText, newString: newText },
    });
    const input = extractDiffInput(call)!;
    const summary = summarizeEditCall(call, input);
    // 独立计算 +/- 行数 (使用 hunk-based generateUnifiedDiff 返回的 string[])
    const lines = generateUnifiedDiff(oldText, newText);
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
    expect(summary).toBe(`edit: f.ts (+${added} -${removed})`);
  });
});

// ---------------------------------------------------------------------------
// 集成场景: 模拟 Agent 调用 edit 工具后的 ToolCallView 数据流
// ---------------------------------------------------------------------------

describe('P2-4 集成: edit 工具调用数据流', () => {
  it('edit 工具调用: isEditTool → extractDiffInput → summarizeEditCall', () => {
    // 模拟 AgentLoop 产生的 tool call
    const call = makeCall({
      name: 'edit',
      args: {
        path: 'src/app.ts',
        oldString: 'const x = 1',
        newString: 'const x = 2\nconst y = 3',
      },
    });

    // Step 1: 识别为 edit 类工具
    expect(isEditTool(call.name)).toBe(true);

    // Step 2: 提取 diff 输入
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.filePath).toBe('src/app.ts');
    expect(input!.oldText).toBe('const x = 1');
    expect(input!.newText).toBe('const x = 2\nconst y = 3');

    // Step 3: 生成收起摘要
    const summary = summarizeEditCall(call, input!);
    expect(summary).toMatch(/^edit: src\/app\.ts \(\+\d+ -\d+\)$/);
    // oldText 1 行 removed, newText 2 行 added
    expect(summary).toBe('edit: src/app.ts (+2 -1)');
  });

  it('write 工具调用 (新增文件): 提取 diff 输入', () => {
    const call = makeCall({
      name: 'write',
      args: { path: 'new-file.ts', content: 'export const x = 1' },
    });
    expect(isEditTool(call.name)).toBe(true);
    const input = extractDiffInput(call);
    expect(input).not.toBeNull();
    expect(input!.oldText).toBe('');
    expect(input!.newText).toBe('export const x = 1');
    const summary = summarizeEditCall(call, input!);
    expect(summary).toMatch(/^write: new-file\.ts \(\+\d+ -\d+\)$/);
  });

  it('read 工具调用: 不识别为 edit 类, 不提取 diff', () => {
    const call = makeCall({
      name: 'read',
      args: { path: 'foo.ts' },
    });
    expect(isEditTool(call.name)).toBe(false);
    // ToolCallView 中 isEditTool 为 false 时不调用 extractDiffInput
    // (此处直接验证 extractDiffInput 对 read 返回 null)
    expect(extractDiffInput(call)).toBeNull();
  });

  it('混合工具调用: edit + read + write 共存', () => {
    const calls = [
      makeCall({ name: 'read', args: { path: 'a.ts' } }),
      makeCall({
        name: 'edit',
        args: { path: 'b.ts', oldString: 'x', newString: 'y' },
      }),
      makeCall({
        name: 'write',
        args: { path: 'c.ts', content: 'new' },
      }),
    ];
    expect(extractDiffInput(calls[0]!)).toBeNull(); // read
    expect(extractDiffInput(calls[1]!)).not.toBeNull(); // edit
    expect(extractDiffInput(calls[2]!)).not.toBeNull(); // write
  });
});
