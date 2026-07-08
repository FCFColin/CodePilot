// components/MarkdownRenderer.tsx — Markdown 流式渲染 (P1-6.3)
//
// 依赖栈: marked (解析) → marked-shiki (代码块高亮, async)
//         → dompurify (HTML 消毒) → morphdom (增量 DOM 合并, 流式不闪烁)
//
// 流式渲染流程:
//   1. props.text 变化 → requestAnimationFrame 合并多次快速更新
//   2. marked.parse(text) (async, 含 shiki 高亮) → HTML
//   3. DOMPurify.sanitize(html) → 安全 HTML
//   4. morphdom(container, newHTML) → 增量更新 DOM (避免整树重渲闪烁)
//
// 注意:
//   - katex/marked-katex-extension 未集成: peer dep katex 体积过大 (~500KB),
//     且当前无公式渲染需求。已从依赖中移除。
//     如需集成, 重新安装 marked-katex-extension + katex, 取消下方注释。
//   - shiki 语言按需加载 (未知语言退化为无高亮 pre/code)
//   - marked 实例 + shiki highlighter 为模块级单例, 避免重复初始化

import { createEffect, onCleanup, type Component } from "solid-js"
import { Marked } from "marked"
import markedShiki from "marked-shiki"
import DOMPurify from "dompurify"
import morphdom from "morphdom"
import { getSingletonHighlighter, type Highlighter } from "shiki"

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

// ─── marked 实例单例 ─────────────────────────────────────────────────────

const marked = new Marked({ gfm: true, breaks: false })

marked.use(
  markedShiki({
    highlight: async (code: string, lang: string) => {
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
    },
  }),
)

// ─── KaTeX 扩展 (不集成, 见文件头注释) ─────────────────────────────────────
// 已从 package.json 依赖中移除。如需集成, 重新安装 katex + marked-katex-extension
// 并取消以下注释:
// import markedKatexExtension from "marked-katex-extension"
// marked.use(markedKatexExtension({ throwOnError: false }))

// ─── DOMPurify 配置 (允许 shiki 的 style/class + 链接安全) ────────────────

const purifyConfig: DOMPurify.Config = {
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

async function renderMarkdown(text: string): Promise<string> {
  if (!text) return ""
  try {
    // marked 配置了 async 扩展 (shiki), parse 返回 Promise<string>
    const html = await marked.parse(text)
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
}

export const MarkdownRenderer: Component<MarkdownRendererProps> = (props) => {
  let container: HTMLDivElement | undefined
  let rafId = 0
  // 渲染令牌: 仅最新一次渲染结果会应用 (丢弃过期结果, 避免流式竞态)
  let renderToken = 0

  createEffect(() => {
    const text = props.text
    // requestAnimationFrame 合并同一帧内的多次 text 更新 (流式高频 delta)
    cancelAnimationFrame(rafId)
    rafId = requestAnimationFrame(() => {
      const token = ++renderToken
      void renderMarkdown(text).then((html) => {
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
