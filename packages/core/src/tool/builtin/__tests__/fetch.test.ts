import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { Effect } from "effect"
import { FetchTool, execute, htmlToMarkdown, name } from "../fetch"
import { ToolContext } from "../../types"

const ctx: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
}

const run = (input: unknown, context: ToolContext = ctx) =>
  Effect.runPromise(Effect.either(execute(input, context)))

// ============================================================================
// Mock fetch helpers
// ============================================================================

const originalFetch = globalThis.fetch

function mockResponse(
  body: string,
  init: {
    status?: number
    statusText?: string
    headers?: Record<string, string>
    url?: string
  } = {},
): Response {
  const status = init.status ?? 200
  const statusText = init.statusText ?? (status === 200 ? "OK" : "")
  const headers = new Headers(init.headers ?? { "content-type": "text/plain" })
  const buf = new TextEncoder().encode(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers,
    url: init.url ?? "",
    arrayBuffer: () => Promise.resolve(buf.buffer),
    text: () => Promise.resolve(body),
    json: () => Promise.resolve(JSON.parse(body)),
    clone() { return this },
  } as unknown as Response
}

function mockFetch(
  responder: (url: string, init?: RequestInit) => Response | Promise<Response>,
): void {
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : url.toString()
    return Promise.resolve(responder(urlStr, init))
  }) as unknown as typeof globalThis.fetch
}

function restoreFetch(): void {
  globalThis.fetch = originalFetch
}

// ============================================================================
// Network availability check (for DNS-based tests)
// ============================================================================

let networkAvailable: boolean | null = null

async function checkNetwork(): Promise<boolean> {
  if (networkAvailable !== null) return networkAvailable
  try {
    // Use dns.lookup directly (same as isPrivateHost uses)
    const dns = await import("node:dns")
    await new Promise<void>((resolve, reject) => {
      dns.lookup("example.com", (err) => (err ? reject(err) : resolve()))
    })
    networkAvailable = true
  } catch {
    networkAvailable = false
  }
  return networkAvailable
}

const skipIfNoNetwork = async () => {
  if (!(await checkNetwork())) {
    console.log("[skip] 无网络环境, 跳过需要 DNS 的测试")
    return true
  }
  return false
}

// ============================================================================
// Tests
// ============================================================================

describe("FetchTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(FetchTool.name).toBe("fetch")
    expect(typeof FetchTool.description).toBe("string")
    expect(FetchTool.description.length).toBeGreaterThan(0)
    expect(typeof FetchTool.execute).toBe("function")
    expect(FetchTool.inputSchema).toBeDefined()
  })

  it("should export name constant", () => {
    expect(name).toBe("fetch")
  })
})

describe("FetchTool.execute — URL validation", () => {
  it("should fail with validation error when url is missing", async () => {
    const either = await run({})
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail with validation error for invalid URL", async () => {
    const either = await run({ url: "not-a-url" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toContain("Invalid URL")
    }
  })

  it("should fail with validation error for non-HTTP protocol", async () => {
    const either = await run({ url: "ftp://example.com" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toContain("http://")
    }
  })

  it("should fail with validation error for file protocol", async () => {
    const either = await run({ url: "file:///etc/passwd" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail with validation error for invalid format value", async () => {
    const either = await run({ url: "http://example.com", format: "xml" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })
})

describe("FetchTool.execute — SSRF protection", () => {
  it("should block localhost", async () => {
    const either = await run({ url: "http://localhost/" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
      expect(either.left.message).toContain("private/internal host")
    }
  })

  it("should block 0.0.0.0", async () => {
    const either = await run({ url: "http://0.0.0.0/" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
    }
  })

  it("should block [::1] (IPv6 loopback)", async () => {
    const either = await run({ url: "http://[::1]/" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
    }
  })

  it("should block *.localhost subdomain", async () => {
    const either = await run({ url: "http://api.localhost/" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
    }
  })
})

describe("FetchTool.execute — successful fetch (mocked)", () => {
  beforeEach(() => {
    mockFetch(() => mockResponse("hello world", { headers: { "content-type": "text/plain" } }))
  })
  afterEach(restoreFetch)

  it("should return fetched text content (requires network for DNS)", async () => {
    if (await skipIfNoNetwork()) return
    const either = await run({ url: "http://example.com/" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("hello world")
      expect(either.right.metadata?.status).toBe(200)
      expect(either.right.metadata?.url).toBe("http://example.com/")
      expect(either.right.metadata?.contentType).toContain("text/plain")
      expect(either.right.metadata?.format).toBe("markdown")
    }
  })

  it("should default format to markdown", async () => {
    if (await skipIfNoNetwork()) return
    const either = await run({ url: "http://example.com/" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.format).toBe("markdown")
    }
  })

  it("should support html format", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse("<p>hi</p>", { headers: { "content-type": "text/html" } }),
    )
    const either = await run({ url: "http://example.com/", format: "html" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.format).toBe("html")
      expect(either.right.output).toContain("<p>hi</p>")
    }
  })

  it("should strip HTML tags for text format", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse("<script>alert(1)</script><style>x{}</style><p>hi</p>", {
        headers: { "content-type": "text/html" },
      }),
    )
    const either = await run({ url: "http://example.com/", format: "text" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("hi")
      expect(either.right.output).not.toContain("<script>")
      expect(either.right.output).not.toContain("<style>")
    }
  })
})

describe("FetchTool.execute — HTTP error responses (mocked)", () => {
  beforeEach(() => {
    mockFetch(() =>
      mockResponse("Not Found", { status: 404, statusText: "Not Found" }),
    )
  })
  afterEach(restoreFetch)

  it("should return error result for non-2xx status", async () => {
    if (await skipIfNoNetwork()) return
    const either = await run({ url: "http://example.com/missing" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toContain("404")
      expect(either.right.metadata?.status).toBe(404)
    }
  })
})

describe("FetchTool.execute — fetch error handling (mocked)", () => {
  afterEach(restoreFetch)

  it("should fail when fetch throws a network error", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() => Promise.reject(new Error("network error")))
    const either = await run({ url: "http://example.com/" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toContain("Unable to fetch")
    }
  })

  it("should fail on timeout (AbortError)", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      Promise.reject(
        Object.assign(new Error("aborted"), { name: "AbortError" }),
      ),
    )
    const either = await run({ url: "http://example.com/", timeout: 1 })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toMatch(/timed out/i)
    }
  })
})

// ============================================================================
// T4.3 (#90) HTML → Markdown 真实转换测试
// ============================================================================

describe("T4.3 #90 htmlToMarkdown — 真实 HTML→Markdown 转换", () => {
  describe("基础元素", () => {
    it("应将 <h1>-<h6> 转换为 Markdown 标题", () => {
      expect(htmlToMarkdown("<h1>Title 1</h1>").trim()).toBe("# Title 1")
      expect(htmlToMarkdown("<h2>Title 2</h2>").trim()).toBe("## Title 2")
      expect(htmlToMarkdown("<h3>Title 3</h3>").trim()).toBe("### Title 3")
      expect(htmlToMarkdown("<h4>Title 4</h4>").trim()).toBe("#### Title 4")
      expect(htmlToMarkdown("<h5>Title 5</h5>").trim()).toBe("##### Title 5")
      expect(htmlToMarkdown("<h6>Title 6</h6>").trim()).toBe("###### Title 6")
    })

    it("应将 <p> 转换为段落（双换行分隔）", () => {
      const md = htmlToMarkdown("<p>First</p><p>Second</p>")
      expect(md).toContain("First")
      expect(md).toContain("Second")
      // 两个段落之间应有空行
      expect(md).toMatch(/First\s*\n\n\s*Second/)
    })

    it("应将 <br> 转换为换行", () => {
      const md = htmlToMarkdown("<p>line1<br>line2</p>")
      expect(md).toContain("line1")
      expect(md).toContain("line2")
      expect(md).toMatch(/line1\nline2/)
    })

    it("应将 <strong>/<b> 转换为 **bold**", () => {
      expect(htmlToMarkdown("<strong>bold</strong>").trim()).toBe("**bold**")
      expect(htmlToMarkdown("<b>bold</b>").trim()).toBe("**bold**")
    })

    it("应将 <em>/<i> 转换为 *italic*", () => {
      expect(htmlToMarkdown("<em>italic</em>").trim()).toBe("*italic*")
      expect(htmlToMarkdown("<i>italic</i>").trim()).toBe("*italic*")
    })

    it("应将 <del>/<s>/<strike> 转换为 ~~strikethrough~~", () => {
      expect(htmlToMarkdown("<del>struck</del>").trim()).toBe("~~struck~~")
      expect(htmlToMarkdown("<s>struck</s>").trim()).toBe("~~struck~~")
      expect(htmlToMarkdown("<strike>struck</strike>").trim()).toBe("~~struck~~")
    })
  })

  describe("代码元素", () => {
    it("应将行内 <code> 转换为 `code`", () => {
      expect(htmlToMarkdown("<code>inline</code>").trim()).toBe("`inline`")
    })

    it("应将 <pre> 转换为围栏代码块", () => {
      const md = htmlToMarkdown("<pre>code line</pre>")
      expect(md).toContain("```")
      expect(md).toContain("code line")
    })

    it("应将 <pre><code> 转换为围栏代码块（保留内容）", () => {
      const md = htmlToMarkdown("<pre><code>const x = 1</code></pre>")
      expect(md).toContain("```")
      expect(md).toContain("const x = 1")
    })

    it("<pre> 内容应保留换行", () => {
      const md = htmlToMarkdown("<pre>line1\nline2\nline3</pre>")
      expect(md).toContain("line1\nline2\nline3")
    })

    it("<pre> 内部 HTML 标签应被移除（保留纯文本）", () => {
      const md = htmlToMarkdown("<pre><span>hello</span> <b>world</b></pre>")
      expect(md).toContain("hello")
      expect(md).toContain("world")
      expect(md).not.toContain("<span>")
      expect(md).not.toContain("<b>")
    })
  })

  describe("链接与图片", () => {
    it("应将 <a href> 转换为 [text](url)", () => {
      const md = htmlToMarkdown('<a href="https://example.com">Example</a>')
      expect(md).toContain("[Example](https://example.com)")
    })

    it("链接文本内部的 HTML 标签应被剥离", () => {
      const md = htmlToMarkdown('<a href="https://example.com"><b>Bold</b> Link</a>')
      expect(md).toContain("[Bold Link](https://example.com)")
    })

    it("应将 <img src alt> 转换为 ![alt](src)", () => {
      const md = htmlToMarkdown('<img src="https://example.com/img.png" alt="Alt Text">')
      expect(md).toContain("![Alt Text](https://example.com/img.png)")
    })

    it("无 alt 的 <img> 应转换为 ![](src)", () => {
      const md = htmlToMarkdown('<img src="https://example.com/img.png">')
      expect(md).toContain("![](https://example.com/img.png)")
    })
  })

  describe("列表", () => {
    it("应将 <ul><li> 转换为 - 列表", () => {
      const md = htmlToMarkdown("<ul><li>Item 1</li><li>Item 2</li></ul>")
      expect(md).toContain("- Item 1")
      expect(md).toContain("- Item 2")
    })

    it("应将 <ol><li> 转换为有序列表", () => {
      const md = htmlToMarkdown("<ol><li>First</li><li>Second</li><li>Third</li></ol>")
      expect(md).toContain("1. First")
      expect(md).toContain("2. Second")
      expect(md).toContain("3. Third")
    })

    it("列表项内部 HTML 标签应被转换为 Markdown 格式（保留 inline 格式）", () => {
      const md = htmlToMarkdown("<ul><li><b>Bold</b> item</li></ul>")
      expect(md).toContain("**Bold** item")
      expect(md).not.toContain("<b>")
    })
  })

  describe("其他块级元素", () => {
    it("应将 <blockquote> 转换为 > 引用", () => {
      const md = htmlToMarkdown("<blockquote>Quoted text</blockquote>")
      expect(md).toContain("> Quoted text")
    })

    it("应将 <hr> 转换为 ---", () => {
      const md = htmlToMarkdown("<hr>")
      expect(md).toContain("---")
    })

    it("应保留 <table> 转换为 Markdown 表格", () => {
      const md = htmlToMarkdown(`
        <table>
          <tr><th>Name</th><th>Age</th></tr>
          <tr><td>Alice</td><td>30</td></tr>
          <tr><td>Bob</td><td>25</td></tr>
        </table>
      `)
      expect(md).toContain("| Name | Age |")
      expect(md).toContain("| --- | --- |")
      expect(md).toContain("| Alice | 30 |")
      expect(md).toContain("| Bob | 25 |")
    })
  })

  describe("实体与转义", () => {
    it("应解码 HTML 实体 &nbsp; &quot; &lt; &gt; &amp;", () => {
      expect(htmlToMarkdown("&nbsp;").trim()).toBe("")
      expect(htmlToMarkdown("&quot;").trim()).toBe('"')
      expect(htmlToMarkdown("&lt;").trim()).toBe("<")
      expect(htmlToMarkdown("&gt;").trim()).toBe(">")
      // &amp; 在最终输出应为 &（被 escapeMarkdown 影响，但 & 不在转义列表中）
      expect(htmlToMarkdown("&amp;").trim()).toBe("&")
    })

    it("应解码数字实体 &#39; &#x27;", () => {
      expect(htmlToMarkdown("&#39;").trim()).toBe("'")
      expect(htmlToMarkdown("&#x27;").trim()).toBe("'")
    })

    it("应解码复杂实体混合", () => {
      const md = htmlToMarkdown("<p>Hello&nbsp;&amp;&nbsp;World</p>")
      expect(md).toContain("Hello & World")
    })
  })

  describe("标签移除与兜底", () => {
    it("应移除 <script> 内容", () => {
      const md = htmlToMarkdown("<script>alert(1)</script><p>hello</p>")
      expect(md).toContain("hello")
      expect(md).not.toContain("alert(1)")
      expect(md).not.toContain("<script>")
    })

    it("应移除 <style> 内容", () => {
      const md = htmlToMarkdown("<style>body { color: red; }</style><p>hello</p>")
      expect(md).toContain("hello")
      expect(md).not.toContain("color: red")
      expect(md).not.toContain("<style>")
    })

    it("应移除 <head> 内容", () => {
      const md = htmlToMarkdown("<head><title>Page</title></head><p>hello</p>")
      expect(md).toContain("hello")
      expect(md).not.toContain("Page")
    })

    it("应移除 HTML 注释", () => {
      const md = htmlToMarkdown("<!-- comment --><p>hello</p>")
      expect(md).toContain("hello")
      expect(md).not.toContain("comment")
    })

    it("应将 <div> 转换为换行", () => {
      const md = htmlToMarkdown("<div>line1</div><div>line2</div>")
      expect(md).toContain("line1")
      expect(md).toContain("line2")
      // div 之间应有换行
      const l1Idx = md.indexOf("line1")
      const l2Idx = md.indexOf("line2")
      expect(l2Idx).toBeGreaterThan(l1Idx)
    })

    it("应移除 <span> 等行内标签（保留内容）", () => {
      const md = htmlToMarkdown("<span>hello</span> <em>world</em>")
      expect(md).toContain("hello")
      expect(md).toContain("world")
      expect(md).not.toContain("<span>")
    })

    it("未识别的标签应被兜底移除", () => {
      const md = htmlToMarkdown("<unknown>text</unknown>")
      expect(md).toContain("text")
      expect(md).not.toContain("<unknown>")
    })

    it("空字符串应返回空字符串", () => {
      expect(htmlToMarkdown("")).toBe("")
    })

    it("非 HTML 字符串应原样返回（仅规范化空白）", () => {
      const md = htmlToMarkdown("just plain text")
      expect(md).toBe("just plain text")
    })
  })

  describe("复杂场景", () => {
    it("应处理嵌套 HTML（标题+段落+列表+链接）", () => {
      const html = `
        <h1>Page Title</h1>
        <p>This is a <a href="https://example.com">link</a> in a paragraph.</p>
        <ul>
          <li>Item one</li>
          <li>Item two with <strong>bold</strong></li>
        </ul>
      `
      const md = htmlToMarkdown(html)
      expect(md).toContain("# Page Title")
      expect(md).toContain("[link](https://example.com)")
      expect(md).toContain("- Item one")
      expect(md).toContain("- Item two with **bold**")
    })

    it("应处理完整的 HTML 文档结构", () => {
      const html = `
        <!DOCTYPE html>
        <html>
        <head><title>Doc</title><style>body { margin: 0; }</style></head>
        <body>
          <h2>Section</h2>
          <p>Content</p>
          <script>console.log("hi")</script>
        </body>
        </html>
      `
      const md = htmlToMarkdown(html)
      expect(md).toContain("## Section")
      expect(md).toContain("Content")
      expect(md).not.toContain("Doc")
      expect(md).not.toContain("margin: 0")
      expect(md).not.toContain("console.log")
    })

    it("Markdown 输出不应包含任何残留 HTML 标签", () => {
      const html = `
        <h1>Title</h1>
        <p>Para with <strong>bold</strong> and <em>italic</em>.</p>
        <ul><li>Item 1</li><li>Item 2</li></ul>
        <a href="url">link</a>
        <blockquote>quote</blockquote>
        <hr>
        <pre><code>code</code></pre>
      `
      const md = htmlToMarkdown(html)
      // 不应残留任何 <xxx> 标签
      expect(md).not.toMatch(/<\/?[a-zA-Z][^>]*>/)
    })
  })
})

// ============================================================================
// T4.3 (#90) execute() 通过 mock fetch 验证 markdown 路径
// ============================================================================

describe("T4.3 #90 FetchTool.execute — markdown format 真实转换", () => {
  beforeEach(() => {
    // mockFetch 不修改 isPrivateHost（仍需 DNS）
  })
  afterEach(restoreFetch)

  it("format=markdown 应将 HTML 转换为 Markdown（而非 no-op）", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse(
        "<h1>Title</h1><p>This is <strong>bold</strong> text.</p>",
        { headers: { "content-type": "text/html" } },
      ),
    )
    const either = await run({ url: "http://example.com/", format: "markdown" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("# Title")
      expect(either.right.output).toContain("**bold**")
      // 不应包含原始 HTML 标签
      expect(either.right.output).not.toContain("<h1>")
      expect(either.right.output).not.toContain("<strong>")
      expect(either.right.output).not.toContain("<p>")
    }
  })

  it("format=html 应保留原始 HTML", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse("<p>hi</p>", { headers: { "content-type": "text/html" } }),
    )
    const either = await run({ url: "http://example.com/", format: "html" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("<p>hi</p>")
    }
  })

  it("format=text 应剥离所有 HTML 标签", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse(
        "<h1>Title</h1><p>Paragraph</p><ul><li>Item</li></ul>",
        { headers: { "content-type": "text/html" } },
      ),
    )
    const either = await run({ url: "http://example.com/", format: "text" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("Title")
      expect(either.right.output).toContain("Paragraph")
      expect(either.right.output).toContain("Item")
      // text 格式不应包含 Markdown 元字符（如 #）
      expect(either.right.output).not.toContain("# Title")
      expect(either.right.output).not.toContain("<h1>")
    }
  })

  it("默认 format=markdown（未指定时）", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse("<h2>Header</h2>", { headers: { "content-type": "text/html" } }),
    )
    const either = await run({ url: "http://example.com/" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.format).toBe("markdown")
      expect(either.right.output).toContain("## Header")
    }
  })

  it("非 HTML 内容（text/plain）应原样返回，不受 format 影响", async () => {
    if (await skipIfNoNetwork()) return
    mockFetch(() =>
      mockResponse("plain text content", {
        headers: { "content-type": "text/plain" },
      }),
    )
    const either = await run({ url: "http://example.com/", format: "markdown" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toBe("plain text content")
    }
  })
})
