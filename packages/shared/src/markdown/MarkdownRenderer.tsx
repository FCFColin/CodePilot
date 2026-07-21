/**
 * markdown/MarkdownRenderer.tsx — TUI 与 Desktop 共享的 Markdown 类型与纯函数 (Task 4.1).
 *
 * 抽取策略 (D3 选项 A 回退方案): 两端渲染架构差异过大
 *   - TUI: 自研轻量级 token 解析器 + OpenTUI `<text>/<box>` 原语渲染
 *   - Desktop: marked + marked-shiki + DOMPurify + morphdom + HTML DOM 渲染
 * 故不强行合并渲染逻辑, 仅抽取:
 *   1. 共享类型: MarkdownTokenType / MarkdownToken / InlineSegment / HighlightedToken / HighlightedLine / MarkdownHighlightToken
 *   2. 共享纯函数 (无副作用, 不依赖渲染原语):
 *      - parseMarkdown(input, streaming)  — TUI 用, 自研轻量解析器
 *      - parseInline(text)                — TUI 用, 行内格式 (bold/italic/code/link)
 *      - highlightCodeStreaming(...)      — TUI 用, 接收 highlighter 实例的流式高亮纯函数
 *      - tokensToHtml(tokenLines, fg, bg) — Desktop 用, shiki token → HTML 拼装
 *      - escapeHtml(s)                    — Desktop 用, HTML 转义
 *
 * 不导出 (保留在各自包):
 *   - MarkdownRendererProps 接口 (两端字段不同: TUI {content, showLineNumbers?}; Desktop {text, streaming?})
 *   - MarkdownRenderer 组件 (依赖各自渲染原语)
 *   - shiki highlighter 单例 / marked 实例 / DOMPurify 配置 (Desktop 特有)
 *   - HEADING_COLOR 常量 / OpenTUI 原语 (TUI 特有)
 *
 * 约束:
 *   - 零 @codepilot 依赖 (仅 solid-js peer, 本文件实际未使用 solid-js)
 *   - 零 shiki / marked / dompurify 依赖 (用结构化类型 MarkdownHighlightToken 替代 shiki ThemedToken)
 *   - ESM strict mode, 禁用 any (highlightCodeStreaming 保留原 any 注解, 已有 eslint-disable)
 */

// ============================================================================
// 共享类型 (TUI 解析器使用)
// ============================================================================

export type MarkdownTokenType =
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6'
  | 'paragraph'
  | 'codeBlock'
  | 'unorderedList'
  | 'orderedList'
  | 'blockquote'
  | 'hr'
  | 'blankLine';

export interface MarkdownToken {
  readonly type: MarkdownTokenType;
  readonly text: string;
  readonly items?: ReadonlyArray<string>;
  readonly lang?: string;
  /** 流式模式下代码块是否已闭合 (streaming=true 时有效) */
  readonly complete?: boolean;
}

export interface InlineSegment {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly code?: boolean;
  readonly link?: string;
}

/**
 * 高亮后的 token (TUI 流式高亮使用).
 * 与 shiki ThemedToken 结构兼容 (content 必填, color/fontStyle 可选).
 */
export interface HighlightedToken {
  readonly content: string;
  readonly color?: string;
  readonly fontStyle?: number;
}

export interface HighlightedLine {
  readonly tokens: ReadonlyArray<HighlightedToken>;
  readonly lineNumber?: string;
}

/**
 * shiki 兼容的最小 token 结构 (Desktop tokensToHtml 使用).
 * 用结构化类型避免 shared 包直接依赖 shiki (ThemedToken 是 shiki 类型,
 * 但 ThemedToken 含 content: string + color?: string, 结构兼容本类型).
 */
export interface MarkdownHighlightToken {
  readonly content: string;
  readonly color?: string;
}

// ============================================================================
// 共享纯函数: parseMarkdown / parseInline (TUI 自研轻量解析器, 不依赖外部库)
// ============================================================================

/**
 * 轻量级 Markdown 解析器 (不依赖 marked/remark).
 * 支持核心语法: 标题 / 段落 / 代码块 / 列表 / 行内代码 / 链接 / 粗体斜体 / 引用.
 * 复杂 Markdown (表格/HTML) 退化为纯文本显示.
 *
 * @param input     Markdown 文本
 * @param streaming 流式模式 (true: 未闭合代码块 complete=false; false: complete 始终 true)
 */
export function parseMarkdown(input: string, streaming: boolean = false): MarkdownToken[] {
  const lines = input.split(/\r?\n/);
  const tokens: MarkdownToken[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    // 空行
    if (!line.trim()) {
      tokens.push({ type: 'blankLine', text: '' });
      i++;
      continue;
    }

    // 水平分割线 (--- / *** / ___)
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      tokens.push({ type: 'hr', text: '' });
      i++;
      continue;
    }

    // 标题 (#..######)
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!;
      tokens.push({
        type: `heading${level}` as MarkdownTokenType,
        text,
      });
      i++;
      continue;
    }

    // 代码块 (```)
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      let closed = false;
      while (i < lines.length && !lines[i]!.startsWith('```')) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) {
        closed = true;
        i++; // 跳过结束
      }
      tokens.push({
        type: 'codeBlock',
        text: codeLines.join('\n'),
        lang,
        complete: streaming ? closed : true,
      });
      continue;
    }

    // 引用 (>)
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.startsWith('>')) {
        quoteLines.push(lines[i]!.slice(1).trim());
        i++;
      }
      tokens.push({
        type: 'blockquote',
        text: quoteLines.join('\n'),
      });
      continue;
    }

    // 无序列表 (- / * / +)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*[-*+]\s+/, ''));
        i++;
      }
      tokens.push({ type: 'unorderedList', text: items.join('\n'), items });
      continue;
    }

    // 有序列表 (1. / 2. ...)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      tokens.push({ type: 'orderedList', text: items.join('\n'), items });
      continue;
    }

    // 段落 (默认)
    tokens.push({ type: 'paragraph', text: line });
    i++;
  }

  return tokens;
}

/**
 * 行内格式解析: `code` / **bold** / *italic* / [text](url).
 */
export function parseInline(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ text: text.slice(lastIdx, match.index) });
    }
    const token = match[0]!;
    if (token.startsWith('`')) {
      segments.push({ text: token.slice(1, -1), code: true });
    } else if (token.startsWith('**')) {
      segments.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('*')) {
      segments.push({ text: token.slice(1, -1), italic: true });
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        segments.push({ text: linkMatch[1]!, link: linkMatch[2]! });
      }
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    segments.push({ text: text.slice(lastIdx) });
  }

  return segments.length === 0 ? [{ text }] : segments;
}

// ============================================================================
// 共享纯函数: highlightCodeStreaming (TUI 流式高亮, 接收 highlighter 实例)
// ============================================================================

/**
 * 使用 shiki highlighter 对代码进行流式高亮.
 *
 * 动态导入 @shikijs/stream 实现流式高亮; 若未安装则退化为单 token 纯文本行.
 *
 * @param code     代码文本
 * @param highlighter  shiki Highlighter 实例 (TUI 调用方注入, 避免模块级单例耦合)
 * @param lang     语言标识
 * @param theme    主题名
 * @param showLineNumbers  是否生成行号
 */
export async function highlightCodeStreaming(
  code: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  highlighter: any,
  lang: string,
  theme: string,
  showLineNumbers: boolean,
): Promise<HighlightedLine[]> {
  const codeLines = code.split('\n');

  // 尝试使用 shiki codeToTokens 获取 token 数据
  try {
    if (typeof highlighter.codeToTokens === 'function') {
      const result = highlighter.codeToTokens(code, {
        lang,
        theme,
      });
      const tokens = result.tokens as ReadonlyArray<
        ReadonlyArray<{ content: string; color?: string; fontStyle?: number }>
      >;
      return tokens.map(
        (
          lineTokens: ReadonlyArray<{ content: string; color?: string; fontStyle?: number }>,
          idx: number,
        ) => ({
          tokens: lineTokens.map((t: { content: string; color?: string; fontStyle?: number }) => ({
            content: t.content,
            color: t.color,
            fontStyle: t.fontStyle,
          })),
          lineNumber: showLineNumbers ? `${idx + 1} ` : undefined,
        }),
      );
    }
  } catch {
    // fallthrough to fallback
  }

  // Fallback: 纯文本行 (无高亮)
  return codeLines.map((line, idx) => ({
    tokens: [{ content: line }],
    lineNumber: showLineNumbers ? `${idx + 1} ` : undefined,
  }));
}

// ============================================================================
// 共享纯函数: tokensToHtml (Desktop shiki token → HTML 拼装)
// ============================================================================

/**
 * 将 MarkdownHighlightToken[][] (按行分组的 token) 拼装为 shiki 兼容的 <pre> HTML.
 *
 * 输出 HTML 结构与 shiki codeToHtml 对齐 (<pre class=shiki><code><span class=line>...),
 * 使 morphdom 在流式增量更新时能稳定 diff (避免整树重渲闪烁).
 *
 * @param tokenLines 按行分组的 token 数组 (shiki ThemedToken[][] 结构兼容)
 * @param fg         前景色 (token 无 color 时回退)
 * @param bg         背景色 (输出到 <pre> style)
 */
export function tokensToHtml(
  tokenLines: ReadonlyArray<ReadonlyArray<MarkdownHighlightToken>>,
  fg: string | undefined,
  bg: string | undefined,
): string {
  const linesHtml = tokenLines
    .map((lineTokens) => {
      const spans =
        lineTokens.length > 0
          ? lineTokens
              .map((t) => `<span style="color:${t.color ?? fg}">${escapeHtml(t.content)}</span>`)
              .join('')
          : '';
      return `<span class="line">${spans}</span>`;
    })
    .join('');
  const bgStyle = bg ? `background-color:${bg};` : '';
  const fgStyle = fg ? `color:${fg};` : '';
  return `<pre class="shiki" style="${bgStyle}${fgStyle}"><code>${linesHtml}</code></pre>`;
}

// ============================================================================
// 共享纯函数: escapeHtml (通用 HTML 转义)
// ============================================================================

/** HTML 转义: & < > " (防 XSS, 用于未知语言回退 / 解析失败兜底). */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
