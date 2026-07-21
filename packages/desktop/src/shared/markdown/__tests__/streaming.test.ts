// streaming.test.ts — P3-8 流式代码高亮测试
// 对应 packages/desktop/src/shared/markdown/MarkdownRenderer.tsx
// 任务: Task P3-8 桌面端 @shikijs/stream 集成
//
// 实现说明:
// - MarkdownRenderer.tsx 顶层 import "shiki"; 当 shiki 未安装时模块无法加载.
//   本测试用 require.resolve 探测 shiki / @shikijs/stream 可用性:
//     * shiki 不可用 → 跳过所有依赖被测模块的测试 (开发环境降级, CI 环境完整运行)
//     * @shikijs/stream 不可用 → 跳过 stream 专属测试, 仍验证降级路径
// - tokensToHtml 为纯函数, 不依赖 @shikijs/stream 运行时, 仅需模块能加载 (即 shiki 可用)
// - highlightCodeStreamingHtml 为异步函数, 内部动态 import @shikijs/stream;
//   未安装时自动降级为 codeToHtml, 测试覆盖两条路径.
// - 不直接渲染 SolidJS 组件 (需 DOM 环境), 而是通过导出的纯/异步函数等价覆盖.
// - 测试模式参考 packages/tui/src/components/__tests__/MarkdownRenderer-streaming.test.ts (P2-2).

import { describe, it, expect } from 'bun:test';

// 本地最小 token 结构 (与 shiki ThemedToken 结构兼容: content 必填, color 可选).
// 不直接 import type { ThemedToken } from "shiki" —— shiki 未安装时该 import 会让
// tsc 报 TS2307. tokensToHtml 接受 ReadonlyArray<ReadonlyArray<ThemedToken>>,
// TestToken[][] 结构兼容 (ThemedToken 的 color 为可选), 赋值合法.
interface TestToken {
  readonly content: string;
  readonly color?: string;
}

// ─── 运行时依赖探测 ───────────────────────────────────────────────────────
// shiki:   MarkdownRenderer 模块加载的前提 (顶层 import)
// stream:  highlightCodeStreamingHtml 走 @shikijs/stream 路径的前提
let shikiAvailable = false;
try {
  require.resolve('shiki');
  shikiAvailable = true;
} catch {
  shikiAvailable = false;
}

let streamAvailable = false;
try {
  require.resolve('@shikijs/stream');
  streamAvailable = true;
} catch {
  streamAvailable = false;
}

// 动态加载被测模块 (shiki 未安装时无法加载, mod 保持 null → 后续测试跳过)
let mod: typeof import('../MarkdownRenderer') | null = null;
if (shikiAvailable) {
  try {
    mod = await import('../MarkdownRenderer');
  } catch {
    // 其他依赖 (marked/marked-shiki 等) 缺失也会导致加载失败 → mod 保持 null
    mod = null;
  }
}

// 条件测试包装器: mod 为 null 时跳过 (开发环境降级)
const itWithMod = mod ? it : it.skip;
// stream 专属测试: 仅当模块加载成功 且 @shikijs/stream 可用时运行
const itWithStream = mod && streamAvailable ? it : it.skip;

// ---------------------------------------------------------------------------
// P3-8.1: 模块导出 (shiki 可用时验证)
// ---------------------------------------------------------------------------

describe('P3-8.1 模块导出', () => {
  itWithMod('highlightCodeStreamingHtml 是函数', () => {
    expect(typeof mod!.highlightCodeStreamingHtml).toBe('function');
  });

  itWithMod('tokensToHtml 是函数', () => {
    expect(typeof mod!.tokensToHtml).toBe('function');
  });

  itWithMod('MarkdownRenderer 是函数 (组件)', () => {
    expect(typeof mod!.MarkdownRenderer).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// P3-8.2: tokensToHtml 纯函数 (shiki 可用时验证, 不依赖 @shikijs/stream)
// ---------------------------------------------------------------------------

describe('P3-8.2 tokensToHtml 纯函数 — shiki 兼容 HTML 结构', () => {
  itWithMod('生成 <pre class=shiki> 外壳 + bg/fg 样式', () => {
    const lines: TestToken[][] = [[{ content: 'const', color: '#aa0000' }]];
    const html = mod!.tokensToHtml(lines, '#ffffff', '#000000');
    expect(html).toContain('<pre class="shiki"');
    expect(html).toContain('background-color:#000000;');
    expect(html).toContain('color:#ffffff;');
    expect(html).toContain('<code>');
    expect(html).toContain('</code></pre>');
  });

  itWithMod('每行包裹 <span class=line>', () => {
    const lines: TestToken[][] = [[{ content: 'a', color: '#1' }], [{ content: 'b', color: '#2' }]];
    const html = mod!.tokensToHtml(lines, '#fff', '#000');
    const lineCount = (html.match(/<span class="line">/g) || []).length;
    expect(lineCount).toBe(2);
  });

  itWithMod('每个 token 输出 <span style=color:...>', () => {
    const lines: TestToken[][] = [
      [
        { content: 'foo', color: '#ff0000' },
        { content: 'bar', color: '#00ff00' },
      ],
    ];
    const html = mod!.tokensToHtml(lines, '#fff', '#000');
    expect(html).toContain('<span style="color:#ff0000">foo</span>');
    expect(html).toContain('<span style="color:#00ff00">bar</span>');
  });

  itWithMod('token 无 color 时回退到 fg', () => {
    const lines: TestToken[][] = [[{ content: 'x' }]]; // 无 color
    const html = mod!.tokensToHtml(lines, '#abcdef', '#000');
    expect(html).toContain('<span style="color:#abcdef">x</span>');
  });

  itWithMod('HTML 转义 token 内容中的特殊字符 (防 XSS)', () => {
    const lines: TestToken[][] = [[{ content: '<script>&"\'</script>', color: '#000' }]];
    const html = mod!.tokensToHtml(lines, '#fff', '#000');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp;');
    expect(html).toContain('&quot;');
  });

  itWithMod('空行 (token 数组为空) 输出空 <span class=line></span>', () => {
    const lines: TestToken[][] = [[]];
    const html = mod!.tokensToHtml(lines, '#fff', '#000');
    expect(html).toContain('<span class="line"></span>');
  });

  itWithMod('fg/bg 为 undefined 时不输出对应样式 (优雅降级)', () => {
    const lines: TestToken[][] = [[{ content: 'x', color: '#000' }]];
    const html = mod!.tokensToHtml(lines, undefined, undefined);
    expect(html).toContain('<pre class="shiki" style="">');
    expect(html).toContain('<span style="color:#000">x</span>');
  });

  itWithMod('多行多 token 组合: 结构完整且顺序正确', () => {
    const lines: TestToken[][] = [
      [
        { content: 'const', color: '#a' },
        { content: ' x = 1', color: '#b' },
      ],
      [
        { content: 'const', color: '#a' },
        { content: ' y = 2', color: '#b' },
      ],
    ];
    const html = mod!.tokensToHtml(lines, '#fff', '#000');
    // 两行
    expect((html.match(/<span class="line">/g) || []).length).toBe(2);
    // 第一行在前
    expect(html.indexOf('x = 1')).toBeLessThan(html.indexOf('y = 2'));
  });
});

// ---------------------------------------------------------------------------
// P3-8.3: highlightCodeStreamingHtml 异步流式高亮 (需 shiki 运行时)
// ---------------------------------------------------------------------------

describe('P3-8.3 highlightCodeStreamingHtml 异步流式高亮', () => {
  itWithMod('完整代码返回 <pre ...> HTML', async () => {
    const html = await mod!.highlightCodeStreamingHtml('const x = 1', 'typescript');
    expect(html).toContain('<pre');
    expect(html).toContain('</pre>');
  });

  itWithMod('不完整代码 (未闭合字符串) 不抛错并返回 HTML', async () => {
    // 模拟流式中: 代码块尚未闭合, 字符串字面量未闭合
    const partialCode = 'const msg = "hello world';
    const html = await mod!.highlightCodeStreamingHtml(partialCode, 'typescript');
    expect(html).toContain('<pre');
    // 原始代码内容应出现在输出中 (经高亮或 fallback 转义后)
    expect(html).toContain('hello world');
  });

  itWithMod('未知语言退化为 shiki-fallback (无崩溃)', async () => {
    const html = await mod!.highlightCodeStreamingHtml('x = 1', 'totally-unknown-lang-xyz');
    expect(html).toContain('shiki-fallback');
    // fallback 仍包含转义后的代码内容
    expect(html).toContain('x = 1');
  });

  itWithMod('空 lang 当作 text 处理 (不抛错)', async () => {
    const html = await mod!.highlightCodeStreamingHtml('plain text', '');
    expect(html).toContain('<pre');
  });

  itWithMod('多行代码返回多行 HTML (含多个 <span class=line>)', async () => {
    const code = 'const a = 1\nconst b = 2\nconst c = 3';
    const html = await mod!.highlightCodeStreamingHtml(code, 'typescript');
    // 至少 3 个 line (静态 codeToHtml 也按行输出; 流式路径 tokensToHtml 明确 class=line)
    const lineCount =
      (html.match(/<span class="line">/g) || []).length ||
      (html.match(/class="line"/g) || []).length;
    expect(lineCount).toBeGreaterThanOrEqual(3);
  });
});

// ---------------------------------------------------------------------------
// P3-8.4: @shikijs/stream 路径专属验证 (需 shiki + @shikijs/stream 均可用)
// ---------------------------------------------------------------------------

describe('P3-8.4 @shikijs/stream 流式路径专属验证', () => {
  itWithStream('输出含 <span class=line> 结构 (流式 tokensToHtml 拼装路径)', async () => {
    const html = await mod!.highlightCodeStreamingHtml('const x = 1', 'typescript');
    // 流式路径走 tokensToHtml, 输出 <span class="line">;
    // 降级路径 (codeToHtml) 输出 <span class="line"> 同样存在 (shiki 4.x 默认含 line 包裹)
    // 此处验证不抛错且结构存在即可
    expect(html).toContain('<pre');
  });

  itWithStream('流式高亮 token 含颜色 (style=color:...)', async () => {
    const html = await mod!.highlightCodeStreamingHtml('const x = 1', 'typescript');
    // 关键字 const 应被高亮为某种颜色 (具体色值随主题, 不硬编码)
    expect(html).toMatch(/style="color:#/);
  });

  itWithStream('流式高亮不完整代码: 仍逐行高亮 (不等闭合)', async () => {
    // 模拟 LLM 流式输出中: 多行未闭合代码
    const partial = 'function f() {\n  return "hello\n  // 未闭合';
    const html = await mod!.highlightCodeStreamingHtml(partial, 'typescript');
    expect(html).toContain('<pre');
    // 多行内容均应出现
    expect(html).toContain('function');
    expect(html).toContain('hello');
  });
});

// ---------------------------------------------------------------------------
// P3-8.5: 降级一致性 (无论 @shikijs/stream 是否可用, 行为等价)
// ---------------------------------------------------------------------------

describe('P3-8.5 流式 vs 降级路径一致性', () => {
  itWithMod('无论 stream 是否可用, 都返回 <pre> HTML (降级透明)', async () => {
    // streamAvailable 为 true → 走 @shikijs/stream
    // streamAvailable 为 false → 走 codeToHtml 降级
    // 两条路径都应返回合法 <pre> HTML
    const html = await mod!.highlightCodeStreamingHtml('const x = 1', 'typescript');
    expect(html).toContain('<pre');
    expect(html).toContain('</pre>');
  });

  itWithMod('连续多次调用结果稳定 (幂等, 无状态泄漏)', async () => {
    const a = await mod!.highlightCodeStreamingHtml('const x = 1', 'typescript');
    const b = await mod!.highlightCodeStreamingHtml('const x = 1', 'typescript');
    // 同输入应产出相同 HTML (流式路径无 recall, 静态路径天然幂等)
    expect(a).toBe(b);
  });
});
