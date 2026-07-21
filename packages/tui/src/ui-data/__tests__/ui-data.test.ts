import { describe, it, expect } from 'bun:test';
import {
  assembleText,
  colorizeDiffLine,
  DEFAULT_BANNER_ASCII,
  DEFAULT_SLASH_COMMANDS,
  DEFAULT_REFRESH_PER_SECOND,
  detectDiffLineType,
  DIFF_LINE_STYLE_MAP,
  LegacyUiError,
  makeMemoryConsole,
  makePanel,
  plainText,
  styledText,
} from '../types';
import {
  buildDiffText,
  DEFAULT_DIFF_MAX_LINES,
  generateUnifiedDiff,
  renderDiff,
  renderNewFile,
} from '../diff-view';

// ---------------------------------------------------------------------------
// types.ts
// ---------------------------------------------------------------------------

describe('legacy-ui types', () => {
  it('LegacyUiError 是 Data.Error 子类', () => {
    const err = new LegacyUiError('test');
    expect(err._tag).toBe('LegacyUiError');
    expect(err.message).toBe('test');
  });

  it('常量与 Python 一致', () => {
    expect(DEFAULT_REFRESH_PER_SECOND).toBe(15);
    expect(DEFAULT_BANNER_ASCII).toContain('██████╗');
    expect(DEFAULT_SLASH_COMMANDS).toBe('/help  /config  /clear  /stats  /undo  /history  /quit');
  });

  it('plainText 创建无样式 RichText', () => {
    const t = plainText('hello');
    expect(t.parts.length).toBe(1);
    expect(t.parts[0].text).toBe('hello');
    expect(t.parts[0].style).toBeUndefined();
  });

  it('styledText 创建带样式 RichText', () => {
    const t = styledText('hi', 'bold yellow');
    expect(t.parts[0].style).toBe('bold yellow');
  });

  it('assembleText 拼接多段', () => {
    const t = assembleText(plainText('a'), styledText('b', 'red'));
    expect(t.parts.length).toBe(2);
  });

  it('makePanel 创建 RichPanel', () => {
    const p = makePanel('text', {
      title: 'Test',
      borderStyle: 'red',
      padding: { vertical: 0, horizontal: 1 },
    });
    expect(p.content).toBe('text');
    expect(p.title).toBe('Test');
    expect(p.borderStyle).toBe('red');
    expect(p.padding?.vertical).toBe(0);
  });

  it('makeMemoryConsole 捕获输出', () => {
    const { console, outputs } = makeMemoryConsole();
    expect(console.isTerminal).toBe(false);
    console.print('hello');
    console.print(makePanel('x'));
    expect(outputs().length).toBe(2);
    expect(outputs()[0]).toBe('hello');
  });

  it('detectDiffLineType 按 Python 规则分类', () => {
    expect(detectDiffLineType('+++ old')).toBe('fileHeader');
    expect(detectDiffLineType('--- new')).toBe('fileHeader');
    expect(detectDiffLineType('@@ -1,3 +1,3 @@')).toBe('hunk');
    expect(detectDiffLineType('+added line')).toBe('added');
    expect(detectDiffLineType('-removed line')).toBe('removed');
    expect(detectDiffLineType(' context')).toBe('context');
  });

  it('colorizeDiffLine 返回 DiffLine 含样式', () => {
    const dl = colorizeDiffLine('+added');
    expect(dl.type).toBe('added');
    expect(dl.style).toBe('green');
  });

  it('DIFF_LINE_STYLE_MAP 与 Python 一致', () => {
    expect(DIFF_LINE_STYLE_MAP.added).toBe('green');
    expect(DIFF_LINE_STYLE_MAP.removed).toBe('red');
    expect(DIFF_LINE_STYLE_MAP.hunk).toBe('cyan');
    expect(DIFF_LINE_STYLE_MAP.fileHeader).toBe('yellow');
    expect(DIFF_LINE_STYLE_MAP.context).toBe('default');
  });
});

// ---------------------------------------------------------------------------
// diff-view.ts
// ---------------------------------------------------------------------------

describe('diff-view', () => {
  it('DEFAULT_DIFF_MAX_LINES = 50 (与 Python 一致)', () => {
    expect(DEFAULT_DIFF_MAX_LINES).toBe(50);
  });

  it('generateUnifiedDiff 相同文本返回空数组', () => {
    expect(generateUnifiedDiff('abc', 'abc')).toEqual([]);
  });

  it('generateUnifiedDiff 不同文本生成 diff 行', () => {
    const result = generateUnifiedDiff('old', 'new');
    expect(result.length).toBeGreaterThan(0);
    expect(result).toContain('--- old');
    expect(result).toContain('+++ new');
    expect(result.some((l) => l.startsWith('@@'))).toBe(true);
    expect(result).toContain('-old');
    expect(result).toContain('+new');
  });

  it('buildDiffText 截断超长 diff', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `+line${i}`);
    const text = buildDiffText(lines, 10);
    const textStr = JSON.stringify(text);
    expect(textStr).toContain('more lines omitted');
  });

  it('renderDiff 无差异返回 (无差异) 提示', () => {
    const p = renderDiff('same', 'same');
    expect(p.title).toBe('Diff');
    expect(p.borderStyle).toBe('blue');
    expect(JSON.stringify(p.content)).toContain('(无差异)');
  });

  it('renderDiff 有差异返回带 diff 内容的 Panel', () => {
    const p = renderDiff('old', 'new');
    expect(p.title).toBe('Diff');
    const textStr = JSON.stringify(p.content);
    expect(textStr).toContain('-old');
    expect(textStr).toContain('+new');
  });

  it('renderNewFile 全部为绿色 + 前缀', () => {
    const p = renderNewFile('line1\nline2', 10);
    expect(p.title).toBe('New File');
    expect(p.borderStyle).toBe('green');
    const textStr = JSON.stringify(p.content);
    expect(textStr).toContain('+ line1');
    expect(textStr).toContain('+ line2');
  });

  it('renderNewFile 截断超长内容', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line${i}`).join('\n');
    const p = renderNewFile(lines, 10);
    const textStr = JSON.stringify(p.content);
    expect(textStr).toContain('more lines omitted');
  });
});
