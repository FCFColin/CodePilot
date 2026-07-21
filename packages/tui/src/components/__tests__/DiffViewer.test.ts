// DiffViewer.test.ts - Phase 6 T6.7 DiffView 测试补齐
// 对应 packages/tui/src/components/DiffViewer.tsx + ui-data/diff-view.ts
// 任务: T6.7.1 新增 / 修改 / 删除 / 空 diff 四场景
//
// 实现说明:
// - DiffViewer.tsx 中的 createDiffViewerController 仅是 generateUnifiedDiff +
//   detectDiffLineType 的简单包装 (lines/hasDiff/lineCount/lineAt/typeAt)。
// - 由于 @opentui/solid 当前未安装 (项目 TUI 测试环境本身限制, 现有
//   components.test.ts 也无法加载 DiffViewer.tsx), 此处通过直接调用纯函数
//   generateUnifiedDiff + detectDiffLineType 等价覆盖 controller 行为。
// - renderDiff / renderNewFile / buildDiffText 等纯渲染函数亦在覆盖范围内。
// - 待 @opentui/solid 安装后, 可补充 createDiffViewerController 直接调用测试。

import { describe, it, expect } from 'bun:test';
import {
  generateUnifiedDiff,
  renderDiff,
  renderNewFile,
  buildDiffText,
  DEFAULT_DIFF_MAX_LINES,
} from '../../ui-data/diff-view';
import { detectDiffLineType } from '../../ui-data/types';

// ---------------------------------------------------------------------------
// 等价 controller: 复刻 DiffViewer.tsx 的 createDiffViewerController 行为
// ---------------------------------------------------------------------------

/** 等价于 createDiffViewerController 返回的 controller. */
function makeController(oldText: string, newText: string) {
  const lines = generateUnifiedDiff(oldText, newText);
  return {
    lines,
    hasDiff: lines.length > 0,
    lineCount: lines.length,
    lineAt: (i: number) => lines[i],
    typeAt: (i: number) => detectDiffLineType(lines[i] ?? ''),
  };
}

// ---------------------------------------------------------------------------
// T6.7.1: 新增 / 修改 / 删除 / 空 diff 四场景
// ---------------------------------------------------------------------------

describe('T6.7.1 DiffView 四场景', () => {
  // -------------------------------------------------------------------------
  // 场景 1: 新增文件 (oldText="" + newText 非空)
  // -------------------------------------------------------------------------

  describe('场景 1: 新增文件', () => {
    it('oldText 空字符串 + newText 非空: hasDiff=true', () => {
      const c = makeController('', 'new file content');
      expect(c.hasDiff).toBe(true);
      expect(c.lineCount).toBeGreaterThan(0);
    });

    it('新增文件包含 fileHeader (---/+++)', () => {
      const c = makeController('', 'new content');
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('fileHeader');
    });

    it('新增文件包含 hunk (@@)', () => {
      const c = makeController('', 'new content');
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('hunk');
    });

    it('新增文件包含 added 行 (+)', () => {
      const c = makeController('', 'new content');
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('added');
    });

    it('新增文件多行内容', () => {
      const newText = 'line1\nline2\nline3';
      const c = makeController('', newText);
      const addedCount = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i)).filter(
        (t) => t === 'added',
      ).length;
      // 简化实现: oldLines=[""] 也产生 1 个 removed 行 + newLines 3 个 added 行
      expect(addedCount).toBe(3);
    });

    it('新增文件多字节内容 (中文)', () => {
      const c = makeController('', '你好世界');
      expect(c.hasDiff).toBe(true);
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('added');
    });

    it('新增文件场景对应 renderNewFile (全部绿色 + 前缀)', () => {
      const panel = renderNewFile('hello\nworld');
      // renderNewFile 返回 RichPanel, 标题 "New File", 边框 "green"
      expect(panel.title).toBe('New File');
      expect(panel.borderStyle).toBe('green');
      // 内容应为 RichText (assembled from styled + plain parts)
      expect(typeof panel.content).toBe('object');
      const content = panel.content as { parts: ReadonlyArray<{ text: string; style?: string }> };
      // 应有 + hello / + world 行 (绿色)
      const addedParts = content.parts.filter((p) => p.style === 'green');
      expect(addedParts.length).toBe(2);
      expect(addedParts[0]!.text).toBe('+ hello');
      expect(addedParts[1]!.text).toBe('+ world');
    });
  });

  // -------------------------------------------------------------------------
  // 场景 2: 修改文件 (oldText 与 newText 部分不同)
  // -------------------------------------------------------------------------

  describe('场景 2: 修改文件', () => {
    it('部分行不同: hasDiff=true + 同时包含 added/removed', () => {
      const c = makeController('abc\ndef\nghi', 'abc\nXYZ\nghi');
      expect(c.hasDiff).toBe(true);
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('added');
      expect(types).toContain('removed');
    });

    it('修改文件包含 fileHeader', () => {
      const c = makeController('old\nline', 'new\nline');
      expect(c.typeAt(0)).toBe('fileHeader');
      expect(c.typeAt(1)).toBe('fileHeader');
    });

    it('修改文件包含 hunk 行 @@ -1,N +1,M @@', () => {
      const c = makeController('old\nline', 'new\nline\nextra');
      const hunkIdx = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i)).indexOf('hunk');
      expect(hunkIdx).toBeGreaterThanOrEqual(0);
      const hunkLine = c.lineAt(hunkIdx);
      // hunk 头格式: @@ -1,2 +1,3 @@
      expect(hunkLine).toMatch(/^@@ -1,\d+ \+1,\d+ @@$/);
    });

    it('修改文件: 多行修改产生混合 diff', () => {
      const oldText = 'function foo() {\n  return 1\n}\n';
      const newText = 'function foo() {\n  return 2\n  // added\n}\n';
      const c = makeController(oldText, newText);
      expect(c.hasDiff).toBe(true);
      // 简化实现: old 全 - / new 全 +, 都包含
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      const addedCount = types.filter((t) => t === 'added').length;
      const removedCount = types.filter((t) => t === 'removed').length;
      expect(addedCount).toBeGreaterThan(0);
      expect(removedCount).toBeGreaterThan(0);
    });

    it('修改文件: 仅末尾添加换行差异', () => {
      const c = makeController('abc', 'abc\n');
      expect(c.hasDiff).toBe(true);
      expect(c.lineCount).toBeGreaterThan(0);
    });

    it('修改文件: 行数变化 hunk 头反映正确计数', () => {
      const oldText = 'a\nb\nc'; // 3 行
      const newText = 'a\nb\nc\nd\ne'; // 5 行
      const diff = generateUnifiedDiff(oldText, newText);
      // 找到 hunk 行
      const hunkLine = diff.find((l) => l.startsWith('@@'));
      expect(hunkLine).toBeDefined();
      // @@ -1,3 +1,5 @@
      expect(hunkLine).toMatch(/^@@ -1,3 \+1,5 @@$/);
    });

    it('修改文件: 行内容相同但顺序不同也产生 diff', () => {
      const c = makeController('a\nb\nc', 'c\nb\na');
      expect(c.hasDiff).toBe(true);
    });

    it('修改文件: 大文件修改不抛错', () => {
      const oldText = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
      const newText = Array.from({ length: 100 }, (_, i) =>
        i === 50 ? `line MODIFIED ${i}` : `line ${i}`,
      ).join('\n');
      expect(() => makeController(oldText, newText)).not.toThrow();
      const c = makeController(oldText, newText);
      expect(c.hasDiff).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 场景 3: 删除文件 (oldText 非空 + newText="")
  // -------------------------------------------------------------------------

  describe('场景 3: 删除文件', () => {
    it('oldText 非空 + newText 空字符串: hasDiff=true', () => {
      const c = makeController('old content', '');
      expect(c.hasDiff).toBe(true);
      expect(c.lineCount).toBeGreaterThan(0);
    });

    it('删除文件包含 fileHeader', () => {
      const c = makeController('old content', '');
      expect(c.typeAt(0)).toBe('fileHeader');
    });

    it('删除文件包含 hunk', () => {
      const c = makeController('old content', '');
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('hunk');
    });

    it('删除文件包含 removed 行 (-)', () => {
      const c = makeController('old content', '');
      const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i));
      expect(types).toContain('removed');
    });

    it('删除文件多行内容', () => {
      const oldText = 'line1\nline2\nline3\nline4';
      const c = makeController(oldText, '');
      const removedCount = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i)).filter(
        (t) => t === 'removed',
      ).length;
      // 简化实现: oldLines 4 个 removed 行 + newLines=[""] 1 个 added 行
      expect(removedCount).toBe(4);
    });

    it('删除文件: 空字符串作为旧文本 + 空字符串作为新文本应为空 diff', () => {
      // 边界: 两边都是空字符串
      const c = makeController('', '');
      expect(c.hasDiff).toBe(false);
      expect(c.lineCount).toBe(0);
    });

    it('删除文件场景的 hunk 头格式正确', () => {
      const oldText = 'a\nb\nc'; // 3 行
      const newText = ''; // 1 行 (split("") 返回 [""])
      const diff = generateUnifiedDiff(oldText, newText);
      const hunkLine = diff.find((l) => l.startsWith('@@'));
      expect(hunkLine).toBeDefined();
      // @@ -1,3 +1,1 @@ (新文件 1 行: [""])
      expect(hunkLine).toMatch(/^@@ -1,3 \+1,1 @@$/);
    });
  });

  // -------------------------------------------------------------------------
  // 场景 4: 空 diff (oldText === newText)
  // -------------------------------------------------------------------------

  describe('场景 4: 空 diff', () => {
    it('相同文本: hasDiff=false', () => {
      const c = makeController('same text', 'same text');
      expect(c.hasDiff).toBe(false);
    });

    it('相同文本: lineCount=0', () => {
      const c = makeController('same text', 'same text');
      expect(c.lineCount).toBe(0);
    });

    it('相同文本: lines 数组为空', () => {
      const c = makeController('identical\ncontent', 'identical\ncontent');
      expect(c.lines).toEqual([]);
    });

    it('空字符串相同: hasDiff=false', () => {
      const c = makeController('', '');
      expect(c.hasDiff).toBe(false);
      expect(c.lineCount).toBe(0);
    });

    it('多行相同文本: hasDiff=false', () => {
      const text = 'line1\nline2\nline3\nline4\nline5';
      const c = makeController(text, text);
      expect(c.hasDiff).toBe(false);
    });

    it('空 diff 时 renderDiff 返回 (无差异) 面板', () => {
      const panel = renderDiff('same', 'same');
      // diffLines.length === 0 时使用 styledText("(无差异)", "dim italic")
      expect(panel.title).toBe('Diff');
      expect(panel.borderStyle).toBe('blue');
      const content = panel.content as { parts: ReadonlyArray<{ text: string; style?: string }> };
      const noDiffPart = content.parts.find((p) => p.text === '(无差异)');
      expect(noDiffPart).toBeDefined();
      expect(noDiffPart!.style).toBe('dim italic');
    });

    it('空 diff 时 generateUnifiedDiff 返回空数组', () => {
      expect(generateUnifiedDiff('same', 'same')).toEqual([]);
      expect(generateUnifiedDiff('', '')).toEqual([]);
    });

    it('空 diff 时 buildDiffText 处理空数组不抛错', () => {
      expect(() => buildDiffText([])).not.toThrow();
      const text = buildDiffText([]);
      // 应返回空 RichText (无 parts)
      expect(text.parts.length).toBe(0);
    });

    it('仅有空白字符差异仍判定为有 diff', () => {
      // 注: "abc" !== "abc " (尾部空格), 简化实现会生成 diff
      const c = makeController('abc', 'abc ');
      expect(c.hasDiff).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// 附加: detectDiffLineType 单元测试 (支撑四场景的行类型分类)
// ---------------------------------------------------------------------------

describe('T6.7 detectDiffLineType 行类型分类', () => {
  it('fileHeader: +++ 行', () => {
    expect(detectDiffLineType('+++ new')).toBe('fileHeader');
  });

  it('fileHeader: --- 行', () => {
    expect(detectDiffLineType('--- old')).toBe('fileHeader');
  });

  it('hunk: @@ 行', () => {
    expect(detectDiffLineType('@@ -1,3 +1,3 @@')).toBe('hunk');
  });

  it('added: + 开头 (非 +++)', () => {
    expect(detectDiffLineType('+added line')).toBe('added');
  });

  it('removed: - 开头 (非 ---)', () => {
    expect(detectDiffLineType('-removed line')).toBe('removed');
  });

  it('context: 其他前缀', () => {
    expect(detectDiffLineType(' context line')).toBe('context');
    expect(detectDiffLineType('plain')).toBe('context');
  });

  it('空行属于 context', () => {
    expect(detectDiffLineType('')).toBe('context');
  });
});

// ---------------------------------------------------------------------------
// 附加: 截断行为 (maxLines 参数)
// ---------------------------------------------------------------------------

describe('T6.7 DiffView 截断行为', () => {
  it('DEFAULT_DIFF_MAX_LINES = 50', () => {
    expect(DEFAULT_DIFF_MAX_LINES).toBe(50);
    // 与 DIFF_MAX_LINES (DiffViewer.tsx 导出) 对齐
  });

  it('buildDiffText 超过 maxLines 截断并提示 omitted', () => {
    // 构造 100 行 diff
    const diffLines = Array.from({ length: 100 }, (_, i) => `+line ${i}`);
    const text = buildDiffText(diffLines, 50);
    // 截断提示: "... [N more lines omitted]"
    const omittedPart = text.parts.find((p) => p.text.includes('more lines omitted'));
    expect(omittedPart).toBeDefined();
    // omitted = 100 - 50 = 50
    expect(omittedPart!.text).toContain('50');
  });

  it('buildDiffText 不超过 maxLines 不截断', () => {
    const diffLines = Array.from({ length: 10 }, (_, i) => `+line ${i}`);
    const text = buildDiffText(diffLines, 50);
    const omittedPart = text.parts.find((p) => p.text.includes('more lines omitted'));
    expect(omittedPart).toBeUndefined();
  });

  it('renderNewFile 超过 maxLines 截断', () => {
    // 构造 60 行新文件内容
    const content = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n');
    const panel = renderNewFile(content, 50);
    const content_obj = panel.content as { parts: ReadonlyArray<{ text: string; style?: string }> };
    const omittedPart = content_obj.parts.find((p) => p.text.includes('more lines omitted'));
    expect(omittedPart).toBeDefined();
    // omitted = 60 - 50 = 10
    expect(omittedPart!.text).toContain('10');
  });
});
