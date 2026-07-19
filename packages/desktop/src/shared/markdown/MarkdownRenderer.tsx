// markdown/MarkdownRenderer.tsx — Markdown 流式渲染 (P1-6.3, P1-2 迁移自 desktop; P3-8 流式高亮)
//
// 依赖栈: marked (解析) → marked-shiki (代码块高亮, async)
//         → @shikijs/stream (流式代码块逐行高亮, streaming=true 时, P3-8)
//         → dompurify (HTML 消毒) → morphdom (增量 DOM 合并, 流式不闪烁)
//
// 流式渲染流程:
//   1. props.text 变化 → requestAnimationFrame 合并多次快速更新
//   2. marked.parse(text) (async, 含 shiki 高亮) → HTML
//      - streaming=false: 静态 marked 实例 → shiki codeToHtml
//      - streaming=true : 流式 marked 实例 → @shikijs/stream CodeToTokenTransformStream
//                         逐行 tokenize 后拼装为 shiki 兼容 HTML (不等代码块完整)
//   3. DOMPurify.sanitize(html) → 安全 HTML
//   4. morphdom(container, newHTML) → 增量更新 DOM (避免整树重渲闪烁)
//
// 注意:
//   - katex/marked-katex-extension 未集成: peer dep katex 体积过大 (~500KB),
//     且当前无公式渲染需求。已从依赖中移除。
//     如需集成, 重新安装 marked-katex-extension + katex, 取消下方注释。
//   - shiki 语言按需加载 (未知语言退化为无高亮 pre/code)
//   - marked 实例 + shiki highlighter 为模块级单例, 避免重复初始化
//   - @shikijs/stream 为可选依赖: 通过动态 import 加载, 未安装时降级为静态 codeToHtml
//     (ambient 类型声明见 src/types/shiki-stream.d.ts, 规避 tsc TS2307)
//   - 纯 SolidJS 组件, 不依赖 Electron API 或 desktop 特有 context

import { createEffect, onCleanup, type Component } from "solid-js"
import { Marked } from "marked"
import markedShiki from "marked-shiki"
import DOMPurify from "dompurify"
import morphdom from "morphdom"
import { getSingletonHighlighter, type Highlighter, type ThemedToken } from "shiki"
import type { RecallToken } from "@shikijs/stream"

// ─── HTML 转义 (未知语言回退) ────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

// ─── Shiki 高亮器单例 (按需加载语言) ─────────────────────────────────────

const SHIKI_THEME = "github-dark"

// 常用语言预加载 (覆盖大多数代码块); 其余语言运行时按需 loadLanguage
const PRELOAD_LANGS = [
  "javascript", "typescript", "jsx", "tsx", "python", "bash", "sh",
  "json", "html", "css", "go", "rust", "java", "c", "cpp", "sql",
  "yaml", "markdown", "diff", "xml", "php", "ruby", "swift", "kotlin",
] as const

let highlighterPromise: Promise<Highlighter> | null = null

function ensureHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = getSingletonHighlighter({
      themes: [SHIKI_THEME],
      langs: [...PRELOAD_LANGS],
    })
  }
  return highlighterPromise
}

// ─── 代码块高亮: 静态路径 (streaming=false) ──────────────────────────────
//
// marked-shiki 的 highlight 回调: 接收 (code, lang), 返回完整 <pre> HTML.
// 静态路径直接调用 hl.codeToHtml (一次性高亮整段代码).

async function highlightStatic(code: string, lang: string): Promise<string> {
  const hl = await ensureHighlighter()
  const language = lang && lang.length > 0 ? lang : "text"
  try {
    if (!hl.getLoadedLanguages().includes(language)) {
      // 任意语言按需加载 (类型放宽, 未知语言由 catch 兜底)
      await hl.loadLanguage(language as never)
    }
    return hl.codeToHtml(code, { lang: language, theme: SHIKI_THEME })
  } catch {
    return `<pre class="shiki shiki-fallback"><code>${escapeHtml(code)}</code></pre>`
  }
}

// ─── 代码块高亮: 流式路径 (streaming=true, P3-8) ──────────────────────────
//
// 使用 @shikijs/stream 的 CodeToTokenTransformStream 对代码逐行 tokenize,
// 再拼装为 shiki 兼容 HTML. 与静态路径的区别:
//   - 流式路径以行为单位产出 token (适合 LLM 输出逐行到达的场景)
//   - 不等待代码块完整 (marked 在 ``` 未闭合时已将后续行作为 code 传入)
//   - @shikijs/stream 未安装时降级为静态 codeToHtml (动态 import + try/catch)
//
// 输出 HTML 结构与 shiki codeToHtml 对齐 (<pre class=shiki><code><span class=line>...),
// 使 morphdom 在流式增量更新时能稳定 diff (避免整树重渲闪烁).

/**
 * 将 ThemedToken[][] (按行分组的 token) 拼装为 shiki 兼容的 <pre> HTML.
 * 导出供测试直接验证 (无需 marked/shiki 运行时).
 */
export function tokensToHtml(
  tokenLines: ReadonlyArray<ReadonlyArray<Pick<ThemedToken, "content" | "color">>>,
  fg: string | undefined,
  bg: string | undefined,
): string {
  const linesHtml = tokenLines
    .map((lineTokens) => {
      const spans =
        lineTokens.length > 0
          ? lineTokens
              .map(
                (t) =>
                  `<span style="color:${t.color ?? fg}">${escapeHtml(t.content)}</span>`,
              )
              .join("")
          : ""
      return `<span class="line">${spans}</span>`
    })
    .join("")
  const bgStyle = bg ? `background-color:${bg};` : ""
  const fgStyle = fg ? `color:${fg};` : ""
  return `<pre class="shiki" style="${bgStyle}${fgStyle}"><code>${linesHtml}</code></pre>`
}

/**
 * 流式代码高亮 (P3-8): 通过 @shikijs/stream 逐行 tokenize 后拼装 HTML.
 *
 * 流程:
 *   1. ensureHighlighter () → 复用模块级 shiki 单例 (按需 loadLanguage)
 *   2. 动态 import @shikijs/stream (未安装 → 返回 null, 降级静态 codeToHtml)
 *   3. 将 code 作为 ReadableStream 喂入 CodeToTokenTransformStream (allowRecalls=false)
 *   4. 收集 ThemedToken[], 按 \n 分组为行
 *   5. tokensToHtml 拼装为 shiki 兼容 HTML
 *
 * 任意环节失败均降级为静态 codeToHtml (保证流式渲染不中断).
 */
export async function highlightCodeStreamingHtml(
  code: string,
  lang: string,
): Promise<string> {
  const hl = await ensureHighlighter()
  const language = lang && lang.length > 0 ? lang : "text"

  // 预加载语言 (未知语言失败 → 退化 fallback, 不走流式路径)
  try {
    if (!hl.getLoadedLanguages().includes(language)) {
      await hl.loadLanguage(language as never)
    }
  } catch {
    return `<pre class="shiki shiki-fallback"><code>${escapeHtml(code)}</code></pre>`
  }

  // 动态导入 @shikijs/stream (可选依赖, 网络受限环境可能未安装)
  let CodeToTokenTransformStreamCtor:
    | (new (opts: {
        highlighter: Highlighter
        lang: string
        theme: string
        allowRecalls?: boolean
      }) => TransformStream<string, ThemedToken | RecallToken>)
    | null = null
  try {
    const mod = await import("@shikijs/stream")
    CodeToTokenTransformStreamCtor = mod.CodeToTokenTransformStream
  } catch {
    CodeToTokenTransformStreamCtor = null
  }

  // @shikijs/stream 不可用 → 降级静态高亮 (与 streaming=false 等价)
  if (!CodeToTokenTransformStreamCtor) {
    return hl.codeToHtml(code, { lang: language, theme: SHIKI_THEME })
  }

  try {
    // 将代码文本作为单个 chunk 入队 (CodeToTokenTransformStream 内部按行 tokenize)
    const textStream = new ReadableStream<string>({
      start(controller) {
        controller.enqueue(code)
        controller.close()
      },
    })
    const tokenStream = textStream.pipeThrough(
      new CodeToTokenTransformStreamCtor({
        highlighter: hl,
        lang: language,
        theme: SHIKI_THEME,
        allowRecalls: false,
      }),
    )
    const collected: ThemedToken[] = []
    await tokenStream.pipeTo(
      new WritableStream<ThemedToken | RecallToken>({
        write(token) {
          // allowRecalls=false → 运行时不产出 RecallToken, 但类型系统无法感知
          // "content" in token 类型收窄: 仅 ThemedToken 有 content 属性
          if ("content" in token) {
            collected.push(token)
          }
        },
      }),
    )

    // 按 \n 分组 token 为行 (ThemedToken.content 可能跨行)
    const lines: ThemedToken[][] = [[]]
    for (const tok of collected) {
      const parts = tok.content.split("\n")
      for (let p = 0; p < parts.length; p++) {
        if (p > 0) lines.push([])
        if (parts[p] !== "") {
          lines[lines.length - 1]!.push({ ...tok, content: parts[p]! })
        }
      }
    }

    const themeData = hl.getTheme(SHIKI_THEME)
    return tokensToHtml(lines, themeData?.fg, themeData?.bg)
  } catch {
    // 流式高亮失败: 退化为静态 codeToHtml (保证渲染不中断)
    return hl.codeToHtml(code, { lang: language, theme: SHIKI_THEME })
  }
}

// ─── marked 实例 (静态 / 流式 双单例) ─────────────────────────────────────
//
// 两个 marked 实例共享同一 shiki highlighter 单例, 仅代码块高亮路径不同:
//   - markedStatic   : streaming=false, 走 highlightStatic (codeToHtml)
//   - markedStreaming: streaming=true , 走 highlightCodeStreamingHtml (@shikijs/stream)
// renderMarkdown 根据 streaming 标志选择实例.

const markedStatic = new Marked({ gfm: true, breaks: false })
markedStatic.use(markedShiki({ highlight: highlightStatic }))

const markedStreaming = new Marked({ gfm: true, breaks: false })
markedStreaming.use(markedShiki({ highlight: highlightCodeStreamingHtml }))

// ─── KaTeX 扩展 (不集成, 见文件头注释) ─────────────────────────────────────
// 已从 package.json 依赖中移除。如需集成, 重新安装 katex + marked-katex-extension
// 并对两个 marked 实例 (markedStatic / markedStreaming) 均注册扩展:
// import markedKatexExtension from "marked-katex-extension"
// const katexExt = markedKatexExtension({ throwOnError: false })
// markedStatic.use(katexExt)
// markedStreaming.use(katexExt)

// ─── DOMPurify 配置 (允许 shiki 的 style/class + 链接安全) ────────────────

const purifyConfig: Parameters<typeof DOMPurify.sanitize>[1] = {
  // shiki codeToHtml 输出含 inline style (颜色), 需放行 style 属性
  ADD_ATTR: ["style", "target", "rel"],
  // 允许 shiki 使用的标签 (span/pre/code 默认已允许, 此处显式确保)
  ADD_TAGS: ["span"],
}

// 链接统一添加 target=_blank rel=noopener (防反向 tabnabbing)
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node instanceof Element && node.tagName === "A") {
    node.setAttribute("target", "_blank")
    node.setAttribute("rel", "noopener noreferrer")
  }
})

// ─── Markdown 渲染 (parse + sanitize) ────────────────────────────────────

async function renderMarkdown(text: string, streaming?: boolean): Promise<string> {
  if (!text) return ""
  try {
    // marked 配置了 async 扩展 (shiki), parse 返回 Promise<string>
    // streaming=true → 流式 marked 实例 (@shikijs/stream 逐行高亮)
    // streaming=false/undefined → 静态 marked 实例 (codeToHtml)
    const markedInstance = streaming ? markedStreaming : markedStatic
    const html = await markedInstance.parse(text)
    return DOMPurify.sanitize(String(html), purifyConfig) as string
  } catch {
    // 解析失败: 退化为转义文本
    return `<p>${escapeHtml(text)}</p>`
  }
}

// ─── MarkdownRenderer 组件 ───────────────────────────────────────────────

export interface MarkdownRendererProps {
  /** Markdown 文本 (流式累积) */
  readonly text: string
  /**
   * 是否启用流式代码块高亮 (P3-8).
   * - true: 代码块走 @shikijs/stream CodeToTokenTransformStream 逐行高亮
   *         (不等代码块闭合, 适合 LLM 流式输出); @shikijs/stream 未安装时
   *         自动降级为静态 codeToHtml.
   * - false/undefined: 静态高亮 (codeToHtml, 兼容 P1-2 行为).
   */
  readonly streaming?: boolean
}

export const MarkdownRenderer: Component<MarkdownRendererProps> = (props) => {
  let container: HTMLDivElement | undefined
  let rafId = 0
  // 渲染令牌: 仅最新一次渲染结果会应用 (丢弃过期结果, 避免流式竞态)
  let renderToken = 0

  createEffect(() => {
    const text = props.text
    const streaming = props.streaming
    // requestAnimationFrame 合并同一帧内的多次 text 更新 (流式高频 delta)
    cancelAnimationFrame(rafId)
    rafId = requestAnimationFrame(() => {
      const token = ++renderToken
      void renderMarkdown(text, streaming).then((html) => {
        if (token !== renderToken || !container) return
        // morphdom 增量合并: 仅更新变化的 DOM 节点, 流式时不闪烁
        // 目标 HTML 包裹为 div, 与 container (div) 同标签 → 仅 diff 子节点
        morphdom(container, `<div>${html}</div>`)
      })
    })
  })

  onCleanup(() => {
    cancelAnimationFrame(rafId)
    renderToken = -1 // 使进行中的渲染失效
  })

  return <div class="md-body" ref={container} />
}
