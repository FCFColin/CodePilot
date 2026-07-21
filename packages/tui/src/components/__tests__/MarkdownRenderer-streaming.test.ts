// MarkdownRenderer-streaming.test.ts - P2-2 流式代码高亮测试
// 对应 packages/tui/src/components/MarkdownRenderer.tsx
// 任务: Task P2-2 引入 @shikijs/stream 流式代码高亮
//
// 实现说明:
// - parseMarkdown(input, streaming) 是纯函数, 测试流式模式下不完整代码块的识别
// - highlightCodeStreaming 是异步函数, 需要 shiki + @shikijs/stream 运行时
// - 由于 @opentui/solid 在测试环境可能不可用, 不直接渲染组件,
//   而是通过纯函数 + 异步工具函数等价覆盖流式高亮行为
// - 测试遵循现有 components.test.ts / DiffViewer.test.ts 模式

import { describe, it, expect } from 'bun:test';
import { parseMarkdown, highlightCodeStreaming } from '../MarkdownRenderer';

// P2-2: 检测 @shikijs/stream 是否已安装 (网络受限环境可能缺失)
// highlightCodeStreaming 内部动态导入 @shikijs/stream, 若未安装则跳过相关测试
let shikiStreamAvailable = false;
try {
  require.resolve('@shikijs/stream');
  shikiStreamAvailable = true;
} catch {
  shikiStreamAvailable = false;
}
const itWithStream = shikiStreamAvailable ? it : it.skip;

// ---------------------------------------------------------------------------
// P2-2.1: parseMarkdown streaming 模式 - 不完整代码块识别
// ---------------------------------------------------------------------------

describe('P2-2.1 parseMarkdown streaming 模式 - 不完整代码块', () => {
  it('streaming=true: 未见闭合 ``` 的代码块 complete=false', () => {
    // 模拟 LLM 流式输出中: 代码块开始但未结束
    const partial = '```typescript\nconst x = 1\nconst y = 2';
    const tokens = parseMarkdown(partial, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.text).toBe('const x = 1\nconst y = 2');
    expect(tokens[0]!.lang).toBe('typescript');
    expect(tokens[0]!.complete).toBe(false);
  });

  it('streaming=true: 已见闭合 ``` 的代码块 complete=true', () => {
    const complete = '```typescript\nconst x = 1\n```';
    const tokens = parseMarkdown(complete, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.text).toBe('const x = 1');
    expect(tokens[0]!.complete).toBe(true);
  });

  it('streaming=false (默认): 代码块 complete 始终 true (兼容 P2-1)', () => {
    // 即使没有闭合 ```, 非 streaming 模式下 complete 也为 true
    const partial = '```typescript\nconst x = 1';
    const tokens = parseMarkdown(partial);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(true);
  });

  it('streaming=false 显式传入: 代码块 complete 始终 true', () => {
    const partial = '```ts\nconst x = 1';
    const tokens = parseMarkdown(partial, false);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(true);
  });

  it('streaming=true: 空代码块 (只有 ```) 未见闭合', () => {
    // 只有开头的 ```, 后面无内容也无闭合
    const partial = '```typescript';
    const tokens = parseMarkdown(partial, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.text).toBe('');
    expect(tokens[0]!.complete).toBe(false);
  });

  it('streaming=true: 空代码块已闭合', () => {
    const complete = '```typescript\n```';
    const tokens = parseMarkdown(complete, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.text).toBe('');
    expect(tokens[0]!.complete).toBe(true);
  });

  it('streaming=true: 多个代码块混合 (完整+不完整)', () => {
    const md = '```js\nconst a = 1\n```\n\n```ts\nconst b = 2';
    const tokens = parseMarkdown(md, true);
    // 第一个代码块 (完整)
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.text).toBe('const a = 1');
    expect(tokens[0]!.complete).toBe(true);
    // 空行
    expect(tokens[1]!.type).toBe('blankLine');
    // 第二个代码块 (不完整)
    expect(tokens[2]!.type).toBe('codeBlock');
    expect(tokens[2]!.text).toBe('const b = 2');
    expect(tokens[2]!.complete).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// P2-2.2: 流式输出模拟 - content 逐行增长, 代码块逐步识别
// ---------------------------------------------------------------------------

describe('P2-2.2 流式输出模拟 - content 逐行增长', () => {
  it('模拟 LLM 流式输出代码块: 从空到完整逐行增长', () => {
    // 阶段 1: 只有 ``` 开头
    let content = '```typescript';
    let tokens = parseMarkdown(content, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(false);
    expect(tokens[0]!.text).toBe('');

    // 阶段 2: 第一行代码到达
    content = '```typescript\nconst x = 1';
    tokens = parseMarkdown(content, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(false);
    expect(tokens[0]!.text).toBe('const x = 1');

    // 阶段 3: 第二行代码到达
    content = '```typescript\nconst x = 1\nconst y = 2';
    tokens = parseMarkdown(content, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(false);
    expect(tokens[0]!.text).toBe('const x = 1\nconst y = 2');

    // 阶段 4: 闭合 ``` 到达, 代码块完成
    content = '```typescript\nconst x = 1\nconst y = 2\n```';
    tokens = parseMarkdown(content, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(true);
    expect(tokens[0]!.text).toBe('const x = 1\nconst y = 2');
  });

  it('流式中 codeBlock.text 随内容增长而增长', () => {
    const stages = [
      '```python',
      '```python\ndef hello():',
      "```python\ndef hello():\n  print('hi')",
      "```python\ndef hello():\n  print('hi')\n```",
    ];
    const expectedTexts = [
      '',
      'def hello():',
      "def hello():\n  print('hi')",
      "def hello():\n  print('hi')",
    ];
    const expectedComplete = [false, false, false, true];

    for (let s = 0; s < stages.length; s++) {
      const tokens = parseMarkdown(stages[s]!, true);
      expect(tokens[0]!.text).toBe(expectedTexts[s]!);
      expect(tokens[0]!.complete).toBe(expectedComplete[s]!);
    }
  });

  it('流式中 lang 正确解析 (别名)', () => {
    // ts 别名应正确解析为 lang 字段
    const partial = '```ts\nconst x = 1';
    const tokens = parseMarkdown(partial, true);
    expect(tokens[0]!.lang).toBe('ts');
  });

  it('流式代码块后跟随段落文本', () => {
    // 代码块未闭合时, 后续行都被当作代码内容
    const partial = '```js\nconst a = 1\n这是普通文本但被当代码';
    const tokens = parseMarkdown(partial, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(false);
    expect(tokens[0]!.text).toBe('const a = 1\n这是普通文本但被当代码');
  });

  it('代码块闭合后跟随段落文本', () => {
    const complete = '```js\nconst a = 1\n```\n这是段落';
    const tokens = parseMarkdown(complete, true);
    expect(tokens[0]!.type).toBe('codeBlock');
    expect(tokens[0]!.complete).toBe(true);
    expect(tokens[0]!.text).toBe('const a = 1');
    expect(tokens[1]!.type).toBe('paragraph');
    expect(tokens[1]!.text).toBe('这是段落');
  });
});

// ---------------------------------------------------------------------------
// P2-2.3: highlightCodeStreaming 异步流式高亮 (需要 shiki 运行时)
// ---------------------------------------------------------------------------

describe('P2-2.3 highlightCodeStreaming 异步流式高亮', () => {
  it('highlightCodeStreaming 是函数', () => {
    expect(typeof highlightCodeStreaming).toBe('function');
  });

  itWithStream('highlightCodeStreaming 对完整代码返回高亮行数据', async () => {
    // 动态导入 shiki 初始化 highlighter (测试环境需 shiki 已安装)
    const { createHighlighter } = await import('shiki');
    const highlighter = await createHighlighter({
      themes: ['one-dark-pro'],
      langs: ['typescript'],
    });
    try {
      const code = 'const x = 1';
      const lines = await highlightCodeStreaming(
        code,
        highlighter,
        'typescript',
        'one-dark-pro',
        false,
      );
      // 应返回至少 1 行
      expect(lines.length).toBeGreaterThanOrEqual(1);
      // 每行有 tokens 数组
      expect(Array.isArray(lines[0]!.tokens)).toBe(true);
      // 每个 token 有 content 字段
      expect(typeof lines[0]!.tokens[0]!.content).toBe('string');
    } finally {
      await highlighter.dispose();
    }
  });

  itWithStream('highlightCodeStreaming 对不完整代码也能高亮 (流式场景)', async () => {
    // 模拟流式中: 未闭合的字符串
    const { createHighlighter } = await import('shiki');
    const highlighter = await createHighlighter({
      themes: ['one-dark-pro'],
      langs: ['typescript'],
    });
    try {
      const partialCode = 'const msg = "hello world'; // 未闭合字符串
      const lines = await highlightCodeStreaming(
        partialCode,
        highlighter,
        'typescript',
        'one-dark-pro',
        false,
      );
      // 即使代码不完整, 也应返回高亮行 (不抛错)
      expect(lines.length).toBeGreaterThanOrEqual(1);
      // token 内容应包含原始代码文本
      const allContent = lines.map((l) => l.tokens.map((t) => t.content).join('')).join('\n');
      expect(allContent).toContain('const');
      expect(allContent).toContain('hello world');
    } finally {
      await highlighter.dispose();
    }
  });

  itWithStream('highlightCodeStreaming 多行代码返回多行高亮数据', async () => {
    const { createHighlighter } = await import('shiki');
    const highlighter = await createHighlighter({
      themes: ['one-dark-pro'],
      langs: ['javascript'],
    });
    try {
      const code = 'const a = 1\nconst b = 2\nconst c = 3';
      const lines = await highlightCodeStreaming(
        code,
        highlighter,
        'javascript',
        'one-dark-pro',
        false,
      );
      // 3 行代码应返回 3 行高亮数据
      expect(lines.length).toBe(3);
    } finally {
      await highlighter.dispose();
    }
  });

  itWithStream('highlightCodeStreaming showLineNumbers=true 生成行号', async () => {
    const { createHighlighter } = await import('shiki');
    const highlighter = await createHighlighter({
      themes: ['one-dark-pro'],
      langs: ['typescript'],
    });
    try {
      const code = 'const x = 1\nconst y = 2';
      const lines = await highlightCodeStreaming(
        code,
        highlighter,
        'typescript',
        'one-dark-pro',
        true, // showLineNumbers
      );
      expect(lines.length).toBe(2);
      expect(lines[0]!.lineNumber).toBe('1 ');
      expect(lines[1]!.lineNumber).toBe('2 ');
    } finally {
      await highlighter.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// P2-2.4: 流式高亮与静态高亮一致性验证
// ---------------------------------------------------------------------------

describe('P2-2.4 流式 vs 静态高亮一致性', () => {
  it('完整代码块: streaming=true 与 streaming=false 解析结果一致 (除 complete)', () => {
    const md = '```ts\nconst x = 1\n```';
    const streamingTokens = parseMarkdown(md, true);
    const staticTokens = parseMarkdown(md, false);

    // type / text / lang 应一致
    expect(streamingTokens[0]!.type).toBe(staticTokens[0]!.type);
    expect(streamingTokens[0]!.text).toBe(staticTokens[0]!.text);
    expect(streamingTokens[0]!.lang).toBe(staticTokens[0]!.lang);
    // complete 在完整代码块下都应为 true
    expect(streamingTokens[0]!.complete).toBe(true);
    expect(staticTokens[0]!.complete).toBe(true);
  });

  it('不完整代码块: streaming=true 识别为 codeBlock, streaming=false 也识别为 codeBlock', () => {
    // 两种模式下都应识别为 codeBlock (P2-1 的 parser 本就处理不完整代码块)
    const partial = '```ts\nconst x = 1';
    const streamingTokens = parseMarkdown(partial, true);
    const staticTokens = parseMarkdown(partial, false);

    expect(streamingTokens[0]!.type).toBe('codeBlock');
    expect(staticTokens[0]!.type).toBe('codeBlock');
    expect(streamingTokens[0]!.text).toBe(staticTokens[0]!.text);
    // 关键区别: complete 标记
    expect(streamingTokens[0]!.complete).toBe(false);
    expect(staticTokens[0]!.complete).toBe(true);
  });

  it('无代码块的 Markdown: streaming 不影响其他 token 类型', () => {
    const md = '# Title\n\n- item 1\n- item 2';
    const streamingTokens = parseMarkdown(md, true);
    const staticTokens = parseMarkdown(md, false);

    expect(streamingTokens.length).toBe(staticTokens.length);
    for (let i = 0; i < streamingTokens.length; i++) {
      expect(streamingTokens[i]!.type).toBe(staticTokens[i]!.type);
      expect(streamingTokens[i]!.text).toBe(staticTokens[i]!.text);
    }
  });
});
