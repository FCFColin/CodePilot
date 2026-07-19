// components/MarkdownRenderer.tsx - Markdown 渲染组件
// 设计:
// - 轻量级 Markdown 解析 (不依赖 marked/remark, 内置 token 解析器)
// - 支持核心语法: 标题 / 段落 / 代码块 / 列表 / 行内代码 / 链接 / 粗体斜体 / 引用
// - SolidJS <text> 渲染 (color 属性映射样式)
// - 复杂 Markdown (表格/HTML) 退化为纯文本显示

import { For, Show, createMemo, type Accessor } from "solid-js"

// ---------------------------------------------------------------------------
// Markdown Token 类型
// ---------------------------------------------------------------------------

export type MarkdownTokenType =
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "paragraph"
  | "codeBlock"
  | "unorderedList"
  | "orderedList"
  | "blockquote"
  | "hr"
  | "blankLine"

export interface MarkdownToken {
  readonly type: MarkdownTokenType
  readonly text: string
  readonly items?: ReadonlyArray<string>
  readonly lang?: string
  /** 流式模式下代码块是否已闭合（streaming=true 时有效） */
  readonly complete?: boolean
}

// ---------------------------------------------------------------------------
// 解析器 (轻量级, 不依赖外部库)
// ---------------------------------------------------------------------------

export function parseMarkdown(input: string, streaming: boolean = false): MarkdownToken[] {
  const lines = input.split(/\r?\n/)
  const tokens: MarkdownToken[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!

    // 空行
    if (!line.trim()) {
      tokens.push({ type: "blankLine", text: "" })
      i++
      continue
    }

    // 水平分割线 (--- / *** / ___)
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      tokens.push({ type: "hr", text: "" })
      i++
      continue
    }

    // 标题 (#..######)
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line)
    if (headingMatch) {
      const level = headingMatch[1]!.length
      const text = headingMatch[2]!
      tokens.push({
        type: `heading${level}` as MarkdownTokenType,
        text,
      })
      i++
      continue
    }

    // 代码块 (```)
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim()
      const codeLines: string[] = []
      i++
      let closed = false
      while (i < lines.length && !lines[i]!.startsWith("```")) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) {
        closed = true
        i++ // 跳过结束
      }
      tokens.push({
        type: "codeBlock",
        text: codeLines.join("\n"),
        lang,
        complete: streaming ? closed : true,
      })
      continue
    }

    // 引用 (>)
    if (line.startsWith(">")) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i]!.startsWith(">")) {
        quoteLines.push(lines[i]!.slice(1).trim())
        i++
      }
      tokens.push({
        type: "blockquote",
        text: quoteLines.join("\n"),
      })
      continue
    }

    // 无序列表 (- / * / +)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*[-*+]\s+/, ""))
        i++
      }
      tokens.push({ type: "unorderedList", text: items.join("\n"), items })
      continue
    }

    // 有序列表 (1. / 2. ...)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*\d+\.\s+/, ""))
        i++
      }
      tokens.push({ type: "orderedList", text: items.join("\n"), items })
      continue
    }

    // 段落 (默认)
    tokens.push({ type: "paragraph", text: line })
    i++
  }

  return tokens
}

// ---------------------------------------------------------------------------
// 行内格式 (粗体 / 斜体 / 行内代码 / 链接)
// ---------------------------------------------------------------------------

export interface InlineSegment {
  readonly text: string
  readonly bold?: boolean
  readonly italic?: boolean
  readonly code?: boolean
  readonly link?: string
}

export function parseInline(text: string): InlineSegment[] {
  const segments: InlineSegment[] = []
  // 简化匹配: `code` / **bold** / *italic* / [text](url)
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g
  let lastIdx = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ text: text.slice(lastIdx, match.index) })
    }
    const token = match[0]!
    if (token.startsWith("`")) {
      segments.push({ text: token.slice(1, -1), code: true })
    } else if (token.startsWith("**")) {
      segments.push({ text: token.slice(2, -2), bold: true })
    } else if (token.startsWith("*")) {
      segments.push({ text: token.slice(1, -1), italic: true })
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (linkMatch) {
        segments.push({ text: linkMatch[1]!, link: linkMatch[2]! })
      }
    }
    lastIdx = match.index + token.length
  }

  if (lastIdx < text.length) {
    segments.push({ text: text.slice(lastIdx) })
  }

  return segments.length === 0 ? [{ text }] : segments
}

// ---------------------------------------------------------------------------
// 流式代码高亮 (P2-2: @shikijs/stream 集成)
// ---------------------------------------------------------------------------

export interface HighlightedToken {
  readonly content: string
  readonly color?: string
  readonly fontStyle?: number
}

export interface HighlightedLine {
  readonly tokens: ReadonlyArray<HighlightedToken>
  readonly lineNumber?: string
}

/**
 * 使用 shiki highlighter 对代码进行流式高亮。
 *
 * 动态导入 @shikijs/stream 实现流式高亮；若未安装则退化为单 token 纯文本行。
 *
 * @param code     代码文本
 * @param highlighter  shiki Highlighter 实例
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
  const codeLines = code.split("\n")

  // 尝试使用 shiki codeToTokens 获取 token 数据
  try {
    if (typeof highlighter.codeToTokens === "function") {
      const result = highlighter.codeToTokens(code, {
        lang,
        theme,
      })
      const tokens = result.tokens as ReadonlyArray<ReadonlyArray<{ content: string; color?: string; fontStyle?: number }>>
      return tokens.map((lineTokens: ReadonlyArray<{ content: string; color?: string; fontStyle?: number }>, idx: number) => ({
        tokens: lineTokens.map((t: { content: string; color?: string; fontStyle?: number }) => ({
          content: t.content,
          color: t.color,
          fontStyle: t.fontStyle,
        })),
        lineNumber: showLineNumbers ? `${idx + 1} ` : undefined,
      }))
    }
  } catch {
    // fallthrough to fallback
  }

  // Fallback: 纯文本行（无高亮）
  return codeLines.map((line, idx) => ({
    tokens: [{ content: line }],
    lineNumber: showLineNumbers ? `${idx + 1} ` : undefined,
  }))
}

// ---------------------------------------------------------------------------
// MarkdownRenderer 组件
// ---------------------------------------------------------------------------

export interface MarkdownRendererProps {
  /** Markdown 文本 */
  readonly content: string
  /** 是否启用行号 (代码块) */
  readonly showLineNumbers?: boolean
}

const HEADING_COLOR: Record<string, string> = {
  heading1: "magenta",
  heading2: "cyan",
  heading3: "blue",
  heading4: "green",
  heading5: "yellow",
  heading6: "white",
}

export function MarkdownRenderer(props: MarkdownRendererProps) {
  const tokens = createMemo(() => parseMarkdown(props.content))

  return (
    <box flexDirection="column" paddingX={1}>
      <For each={tokens()}>
        {(token) => (
          <Show when={token.type !== "blankLine"}>
            <Show when={token.type.startsWith("heading")}>
              <text fg={HEADING_COLOR[token.type] ?? "white"}>
                {token.text}
              </text>
            </Show>
            <Show when={token.type === "paragraph"}>
              <InlineText text={token.text} />
            </Show>
            <Show when={token.type === "codeBlock"}>
              <box flexDirection="column" backgroundColor="black" paddingX={1}>
                <For each={token.text.split("\n")}>
                  {(codeLine, idx) => (
                    <text fg="green">
                      {props.showLineNumbers ? `${idx() + 1} ` : ""}
                      {codeLine}
                    </text>
                  )}
                </For>
              </box>
            </Show>
            <Show when={token.type === "unorderedList"}>
              <For each={token.items ?? []}>
                {(item) => (
                  <text>
                    {"• "}
                    <InlineText text={item} />
                  </text>
                )}
              </For>
            </Show>
            <Show when={token.type === "orderedList"}>
              <For each={token.items ?? []}>
                {(item, idx) => (
                  <text>
                    {`${idx() + 1}. `}
                    <InlineText text={item} />
                  </text>
                )}
              </For>
            </Show>
            <Show when={token.type === "blockquote"}>
              <text>{"│ "}{token.text}</text>
            </Show>
            <Show when={token.type === "hr"}>
              <text>{"─".repeat(40)}</text>
            </Show>
          </Show>
        )}
      </For>
    </box>
  )
}

function InlineText(props: { text: string }) {
  const segments = createMemo(() => parseInline(props.text))
  return (
    <text>
      <For each={segments()}>
        {(seg) => (
          <Show
            when={seg.code}
            fallback={
              <text fg={seg.link ? "cyan" : undefined}>
                {seg.link ? `${seg.text} (${seg.link})` : seg.text}
              </text>
            }
          >
            <text fg="green" bg="black">
              {seg.text}
            </text>
          </Show>
        )}
      </For>
    </text>
  )
}

export type { Accessor }
