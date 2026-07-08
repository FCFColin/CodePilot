import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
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
} from "../types"
import {
  buildCompressionPanel,
  buildErrorPanel,
  buildSecurityBlockPanel,
  buildTokenUsagePanel,
  buildToolCallPanel,
  buildToolResultPanel,
  buildUserInputPanel,
  formatArguments,
  maskApiKey,
} from "../panels"
import {
  buildDiffText,
  DEFAULT_DIFF_MAX_LINES,
  generateUnifiedDiff,
  renderDiff,
  renderNewFile,
} from "../diff-view"
import {
  buildBanner,
  getContextDisplay,
  getProviderDisplay,
  getSecurityDisplay,
  showBanner,
} from "../banner"
import {
  AssistantLivePanelLive,
  AssistantLivePanelService,
  buildAssistantPanel,
  createInitialLivePanelState,
} from "../live-panel"
import {
  buildConfigPanel,
  buildHelpPanel,
  buildHistoryPanel,
  buildSessionsPanel,
  buildStatsPanel,
  DEFAULT_HELP_ENTRIES,
  SlashCommandLive,
  SlashCommandService,
  type ConfigSummary,
  type MessageSummary,
  type SessionSummary,
} from "../slash"
import {
  DisplayManagerLiveFull,
  DisplayManagerService,
} from "../display"

// ---------------------------------------------------------------------------
// 工具: 运行带 DisplayManagerLiveFull 的 Effect
// ---------------------------------------------------------------------------

const runWithDisplay = <A, E>(
  eff: Effect.Effect<A, E, DisplayManagerService>,
) => Effect.runPromise(Effect.provide(eff, DisplayManagerLiveFull))

const runWithSlash = <A, E>(
  eff: Effect.Effect<A, E, SlashCommandService>,
) => Effect.runPromise(Effect.provide(eff, SlashCommandLive))

const runWithLivePanel = <A, E>(
  eff: Effect.Effect<A, E, AssistantLivePanelService>,
) => Effect.runPromise(Effect.provide(eff, AssistantLivePanelLive))

const sampleConfig: ConfigSummary = {
  provider: "deepseek",
  model: "deepseek-chat",
  baseUrl: "https://api.deepseek.com",
  apiKey: "sk-1234567890abcdef",
  maxTokens: 8192,
  temperature: 0.7,
  thinkingEnabled: true,
  workspaceRoot: "/workspace/test",
  allowedDirs: ["/workspace/test"],
  requireApprovalFor: ["shell_exec"],
  autoApproveRead: true,
  commandWhitelistMode: "strict",
  contextMaxTokens: 120000,
  compressionThreshold: 0.7,
  criticalThreshold: 0.9,
  preserveRecentTurns: 6,
  compressionStrategy: "summary",
  saveFullHistory: true,
  theme: "monokai",
  showTokenUsage: true,
  showCostEstimate: true,
  showToolCalls: true,
  showThinking: true,
  maxDiffLines: 50,
}

// ---------------------------------------------------------------------------
// types.ts
// ---------------------------------------------------------------------------

describe("legacy-ui types", () => {
  it("LegacyUiError 是 Data.Error 子类", () => {
    const err = new LegacyUiError("test")
    expect(err._tag).toBe("LegacyUiError")
    expect(err.message).toBe("test")
  })

  it("常量与 Python 一致", () => {
    expect(DEFAULT_REFRESH_PER_SECOND).toBe(15)
    expect(DEFAULT_BANNER_ASCII).toContain("██████╗")
    expect(DEFAULT_SLASH_COMMANDS).toBe(
      "/help  /config  /clear  /compact  /stats  /undo  /history  /quit",
    )
  })

  it("plainText 创建无样式 RichText", () => {
    const t = plainText("hello")
    expect(t.parts.length).toBe(1)
    expect(t.parts[0].text).toBe("hello")
    expect(t.parts[0].style).toBeUndefined()
  })

  it("styledText 创建带样式 RichText", () => {
    const t = styledText("hi", "bold yellow")
    expect(t.parts[0].style).toBe("bold yellow")
  })

  it("assembleText 拼接多段", () => {
    const t = assembleText(plainText("a"), styledText("b", "red"))
    expect(t.parts.length).toBe(2)
  })

  it("makePanel 创建 RichPanel", () => {
    const p = makePanel("text", {
      title: "Test",
      borderStyle: "red",
      padding: { vertical: 0, horizontal: 1 },
    })
    expect(p.content).toBe("text")
    expect(p.title).toBe("Test")
    expect(p.borderStyle).toBe("red")
    expect(p.padding?.vertical).toBe(0)
  })

  it("makeMemoryConsole 捕获输出", () => {
    const { console, outputs } = makeMemoryConsole()
    expect(console.isTerminal).toBe(false)
    console.print("hello")
    console.print(makePanel("x"))
    expect(outputs().length).toBe(2)
    expect(outputs()[0]).toBe("hello")
  })

  it("detectDiffLineType 按 Python 规则分类", () => {
    expect(detectDiffLineType("+++ old")).toBe("fileHeader")
    expect(detectDiffLineType("--- new")).toBe("fileHeader")
    expect(detectDiffLineType("@@ -1,3 +1,3 @@")).toBe("hunk")
    expect(detectDiffLineType("+added line")).toBe("added")
    expect(detectDiffLineType("-removed line")).toBe("removed")
    expect(detectDiffLineType(" context")).toBe("context")
  })

  it("colorizeDiffLine 返回 DiffLine 含样式", () => {
    const dl = colorizeDiffLine("+added")
    expect(dl.type).toBe("added")
    expect(dl.style).toBe("green")
  })

  it("DIFF_LINE_STYLE_MAP 与 Python 一致", () => {
    expect(DIFF_LINE_STYLE_MAP.added).toBe("green")
    expect(DIFF_LINE_STYLE_MAP.removed).toBe("red")
    expect(DIFF_LINE_STYLE_MAP.hunk).toBe("cyan")
    expect(DIFF_LINE_STYLE_MAP.fileHeader).toBe("yellow")
    expect(DIFF_LINE_STYLE_MAP.context).toBe("default")
  })
})

// ---------------------------------------------------------------------------
// panels.ts
// ---------------------------------------------------------------------------

describe("panels", () => {
  it("formatArguments 空 dict 返回空字符串", () => {
    expect(formatArguments({})).toBe("")
  })

  it("formatArguments 字符串值 (短)", () => {
    expect(formatArguments({ name: "test" })).toBe('name="test"')
  })

  it("formatArguments 字符串值 (长 > 80 截断)", () => {
    const longVal = "x".repeat(100)
    const result = formatArguments({ key: longVal })
    expect(result).toContain('key="')
    expect(result).toContain("...")
    expect(result.length).toBeLessThan(longVal.length + 20)
  })

  it("formatArguments 数字值", () => {
    expect(formatArguments({ n: 42, b: true, f: 3.14 })).toBe("n=42, b=true, f=3.14")
  })

  it("formatArguments null 值", () => {
    expect(formatArguments({ x: null })).toBe("x=None")
  })

  it("formatArguments JSON 序列化复杂对象", () => {
    const result = formatArguments({ arr: [1, 2, 3] })
    expect(result).toBe("arr=[1,2,3]")
  })

  it("maskApiKey 空返回 (未设置)", () => {
    expect(maskApiKey("")).toBe("(未设置)")
  })

  it("maskApiKey 短 (≤4) 返回 ****", () => {
    expect(maskApiKey("abcd")).toBe("****")
  })

  it("maskApiKey 长返回 *** + 末 4 位", () => {
    expect(maskApiKey("sk-1234567890abcdef")).toBe("***cdef")
  })

  it("buildToolCallPanel 包含 🔧 + name", () => {
    const p = buildToolCallPanel("bash", { cmd: "ls" })
    expect(p.title).toBe("工具调用")
    expect(p.borderStyle).toBe("yellow")
    const part = (p.content as { parts: Array<{ text: string }> }).parts[0]
    expect(part.text).toContain("🔧 bash")
  })

  it("buildToolResultPanel success=true 边框 blue", () => {
    const p = buildToolResultPanel("read", "line1\nline2", true, 10)
    expect(p.title).toBe("工具结果")
    expect(p.borderStyle).toBe("blue")
  })

  it("buildToolResultPanel success=false 边框 red", () => {
    const p = buildToolResultPanel("bash", "error", false, 10)
    expect(p.borderStyle).toBe("red")
  })

  it("buildToolResultPanel 截断超长结果", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line${i}`).join("\n")
    const p = buildToolResultPanel("read", lines, true, 10)
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("more lines omitted")
  })

  it("buildErrorPanel 边框 red", () => {
    const p = buildErrorPanel("boom")
    expect(p.title).toBe("Error")
    expect(p.borderStyle).toBe("red")
  })

  it("buildSecurityBlockPanel 含 operation + reason", () => {
    const p = buildSecurityBlockPanel("shell_exec", "blocked")
    expect(p.title).toBe("🛑 SECURITY BLOCK")
    expect(p.borderStyle).toBe("red")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("Operation: shell_exec")
    expect(textStr).toContain("Reason:    blocked")
  })

  it("buildCompressionPanel 含 strategy + tokens", () => {
    const p = buildCompressionPanel({
      beforeTokens: 1000,
      afterTokens: 500,
      strategy: "summary",
      messagesCompressed: 5,
    })
    expect(p.title).toBe("📦 Context Compression")
    expect(p.borderStyle).toBe("magenta")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("Strategy:   summary")
    expect(textStr).toContain("Before:     1,000 tokens")
    expect(textStr).toContain("After:      500 tokens")
    expect(textStr).toContain("reduction")
  })

  it("buildUserInputPanel 边框 cyan", () => {
    const p = buildUserInputPanel("hello")
    expect(p.title).toBe("用户输入")
    expect(p.borderStyle).toBe("cyan")
  })

  it("buildTokenUsagePanel 含累计统计", () => {
    const p = buildTokenUsagePanel({
      cumulativeInput: 1000,
      cumulativeOutput: 500,
      contextTokens: 1500,
      maxTokens: 10000,
      utilization: 0.15,
      estimatedCost: 0.05,
      showCostEstimate: true,
    })
    expect(p.title).toBe("Token Usage")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("Input: 1,000")
    expect(textStr).toContain("Output: 500")
    expect(textStr).toContain("Est. Cost: $0.0500")
  })

  it("buildTokenUsagePanel maxTokens=0 时只显示 contextTokens", () => {
    const p = buildTokenUsagePanel({
      cumulativeInput: 100,
      cumulativeOutput: 50,
      contextTokens: 150,
      maxTokens: 0,
      utilization: 0,
      estimatedCost: 0,
      showCostEstimate: false,
    })
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("Context: 150")
    expect(textStr).not.toContain("/")
  })
})

// ---------------------------------------------------------------------------
// diff-view.ts
// ---------------------------------------------------------------------------

describe("diff-view", () => {
  it("DEFAULT_DIFF_MAX_LINES = 50 (与 Python 一致)", () => {
    expect(DEFAULT_DIFF_MAX_LINES).toBe(50)
  })

  it("generateUnifiedDiff 相同文本返回空数组", () => {
    expect(generateUnifiedDiff("abc", "abc")).toEqual([])
  })

  it("generateUnifiedDiff 不同文本生成 diff 行", () => {
    const result = generateUnifiedDiff("old", "new")
    expect(result.length).toBeGreaterThan(0)
    expect(result).toContain("--- old")
    expect(result).toContain("+++ new")
    expect(result.some((l) => l.startsWith("@@"))).toBe(true)
    expect(result).toContain("-old")
    expect(result).toContain("+new")
  })

  it("buildDiffText 截断超长 diff", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `+line${i}`)
    const text = buildDiffText(lines, 10)
    const textStr = JSON.stringify(text)
    expect(textStr).toContain("more lines omitted")
  })

  it("renderDiff 无差异返回 (无差异) 提示", () => {
    const p = renderDiff("same", "same")
    expect(p.title).toBe("Diff")
    expect(p.borderStyle).toBe("blue")
    expect(JSON.stringify(p.content)).toContain("(无差异)")
  })

  it("renderDiff 有差异返回带 diff 内容的 Panel", () => {
    const p = renderDiff("old", "new")
    expect(p.title).toBe("Diff")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("-old")
    expect(textStr).toContain("+new")
  })

  it("renderNewFile 全部为绿色 + 前缀", () => {
    const p = renderNewFile("line1\nline2", 10)
    expect(p.title).toBe("New File")
    expect(p.borderStyle).toBe("green")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("+ line1")
    expect(textStr).toContain("+ line2")
  })

  it("renderNewFile 截断超长内容", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line${i}`).join("\n")
    const p = renderNewFile(lines, 10)
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("more lines omitted")
  })
})

// ---------------------------------------------------------------------------
// banner.ts
// ---------------------------------------------------------------------------

describe("banner", () => {
  it("getProviderDisplay 已知 provider 名称映射", () => {
    expect(getProviderDisplay("deepseek", "deepseek-chat")).toBe(
      "DeepSeek (deepseek-chat)",
    )
    expect(getProviderDisplay("anthropic", "claude-3")).toBe(
      "Anthropic (claude-3)",
    )
  })

  it("getProviderDisplay 未知 provider 首字母大写", () => {
    expect(getProviderDisplay("custom", "model-x")).toBe(
      "Custom (model-x)",
    )
  })

  it("getSecurityDisplay 有 approval 返回 ON", () => {
    const display = getSecurityDisplay(["shell_exec"])
    expect(display).toBe("Sandbox ON | Approval ON")
  })

  it("getSecurityDisplay 无 approval 返回 OFF", () => {
    const display = getSecurityDisplay([])
    expect(display).toBe("Sandbox ON | Approval OFF")
  })

  it("getContextDisplay 120K + 70%", () => {
    const display = getContextDisplay(120000, 0.7)
    expect(display).toBe("120K tokens max | Auto-compress at 70%")
  })

  it("buildBanner 含 ASCII art + version + 各项信息", () => {
    const p = buildBanner({
      version: "1.0.0",
      providerDisplay: "DeepSeek (deepseek-chat)",
      workspaceRoot: "/workspace/test",
      securityDisplay: "Sandbox ON | Approval ON",
      contextDisplay: "120K tokens max | Auto-compress at 70%",
      asciiArt: DEFAULT_BANNER_ASCII,
      slashCommands: DEFAULT_SLASH_COMMANDS,
    })
    expect(p.borderStyle).toBe("green")
    expect(p.padding?.vertical).toBe(1)
    expect(p.padding?.horizontal).toBe(2)
    expect(p.align).toBe("center")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("AI Coding Agent CLI v1.0.0")
    expect(textStr).toContain("Provider:  DeepSeek (deepseek-chat)")
    expect(textStr).toContain("Workspace: /workspace/test")
    expect(textStr).toContain("Security:  Sandbox ON | Approval ON")
    expect(textStr).toContain("Context:   120K tokens max")
    expect(textStr).toContain("Commands:")
    expect(textStr).toContain("/help")
  })

  it("showBanner 从 config 字段构建", () => {
    const p = showBanner({
      version: "1.0.0",
      provider: "deepseek",
      model: "deepseek-chat",
      workspaceRoot: "/workspace/test",
      requireApprovalFor: ["shell_exec"],
      maxTokens: 120000,
      compressionThreshold: 0.7,
    })
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("DeepSeek (deepseek-chat)")
    expect(textStr).toContain("Sandbox ON | Approval ON")
  })
})

// ---------------------------------------------------------------------------
// live-panel.ts
// ---------------------------------------------------------------------------

describe("live-panel", () => {
  it("createInitialLivePanelState 默认值", () => {
    const s = createInitialLivePanelState(true)
    expect(s.currentText).toBe("")
    expect(s.currentThinking).toBe("")
    expect(s.thinkingFinalized).toBe(false)
    expect(s.liveStarted).toBe(false)
    expect(s.showThinking).toBe(true)
  })

  it("buildAssistantPanel 空状态显示 ... 占位", () => {
    const p = buildAssistantPanel(createInitialLivePanelState(true))
    expect(p.title).toBe("Assistant")
    expect(p.borderStyle).toBe("green")
    expect(JSON.stringify(p.content)).toContain("...")
  })

  it("buildAssistantPanel 含 thinking + text 加分隔线", () => {
    const p = buildAssistantPanel({
      currentText: "answer",
      currentThinking: "thinking...",
      thinkingFinalized: false,
      liveStarted: true,
      showThinking: true,
    })
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("thinking...")
    expect(textStr).toContain("answer")
    expect(textStr).toContain("─")
  })

  it("buildAssistantPanel showThinking=false 不显示 thinking", () => {
    const p = buildAssistantPanel({
      currentText: "answer",
      currentThinking: "thinking...",
      thinkingFinalized: false,
      liveStarted: true,
      showThinking: false,
    })
    const textStr = JSON.stringify(p.content)
    expect(textStr).not.toContain("thinking...")
    expect(textStr).toContain("answer")
  })

  it("AssistantLivePanelLive start/updateText/stop", async () => {
    const result = await runWithLivePanel(
      Effect.gen(function* () {
        const panel = yield* AssistantLivePanelService
        yield* panel.start()
        yield* panel.updateText("hello ")
        yield* panel.updateText("world")
        const state = yield* panel.getState()
        expect(state.currentText).toBe("hello world")
        expect(state.liveStarted).toBe(true)
        const final = yield* panel.stop()
        expect(final).not.toBeNull()
        expect(final?.title).toBe("Assistant")
      }),
    )
    void result
  })

  it("AssistantLivePanelLive stop 未启动时返回 null", async () => {
    const result = await runWithLivePanel(
      Effect.gen(function* () {
        const panel = yield* AssistantLivePanelService
        const final = yield* panel.stop()
        return final
      }),
    )
    expect(result).toBeNull()
  })

  it("AssistantLivePanelLive updateThinking 累积", async () => {
    await runWithLivePanel(
      Effect.gen(function* () {
        const panel = yield* AssistantLivePanelService
        yield* panel.updateThinking("step1 ")
        yield* panel.updateThinking("step2")
        const state = yield* panel.getState()
        expect(state.currentThinking).toBe("step1 step2")
      }),
    )
  })

  it("AssistantLivePanelLive getCurrentPanel 不停止 Live", async () => {
    await runWithLivePanel(
      Effect.gen(function* () {
        const panel = yield* AssistantLivePanelService
        yield* panel.start()
        yield* panel.updateText("text")
        const p = yield* panel.getCurrentPanel()
        expect(p.title).toBe("Assistant")
        const state = yield* panel.getState()
        expect(state.liveStarted).toBe(true)
        expect(state.currentText).toBe("text")
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// slash.ts
// ---------------------------------------------------------------------------

describe("slash", () => {
  it("DEFAULT_HELP_ENTRIES 包含 21 个命令 (与 Python 一致)", () => {
    expect(DEFAULT_HELP_ENTRIES.length).toBe(21)
    expect(DEFAULT_HELP_ENTRIES[0].command).toBe("/help")
    expect(DEFAULT_HELP_ENTRIES[DEFAULT_HELP_ENTRIES.length - 1].command).toBe(
      "/quit 或 /exit",
    )
  })

  it("buildStatsPanel 含累计统计", () => {
    const p = buildStatsPanel({
      cumulativeInput: 1000,
      cumulativeOutput: 500,
      contextTokens: 1500,
      maxTokens: 10000,
      utilization: 0.15,
      estimatedCost: 0.05,
    })
    expect(p.title).toBe("Stats")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("累计 Input:  1,000")
    expect(textStr).toContain("累计 Output: 500")
    expect(textStr).toContain("使用率:      15.0%")
    expect(textStr).toContain("估算费用:    $0.0500")
  })

  it("buildConfigPanel 含全部配置字段", () => {
    const p = buildConfigPanel(sampleConfig)
    expect(p.title).toBe("Config")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("provider: deepseek")
    expect(textStr).toContain("model:    deepseek-chat")
    expect(textStr).toContain("api_key:  ***cdef")
    expect(textStr).toContain("thinking: enabled=true")
    expect(textStr).toContain("workspace_root: /workspace/test")
    expect(textStr).toContain("theme:            monokai")
  })

  it("buildHistoryPanel 空消息返回 (无对话历史)", () => {
    const p = buildHistoryPanel([])
    expect(p.title).toBe("History")
    expect(JSON.stringify(p.content)).toContain("(无对话历史)")
  })

  it("buildHistoryPanel 含消息列表", () => {
    const msgs: MessageSummary[] = [
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ]
    const p = buildHistoryPanel(msgs)
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("对话历史 (2 条消息)")
    expect(textStr).toContain("1. [user]")
    expect(textStr).toContain("2. [assistant]")
  })

  it("buildHistoryPanel 长消息截断到 100 字符", () => {
    const longMsg = "x".repeat(150)
    const p = buildHistoryPanel([{ role: "user", content: longMsg }])
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("...")
  })

  it("buildHelpPanel 含 21 个命令", () => {
    const p = buildHelpPanel()
    expect(p.title).toBe("Help")
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("/help")
    expect(textStr).toContain("/quit 或 /exit")
  })

  it("buildSessionsPanel 空列表返回 (无历史会话)", () => {
    const p = buildSessionsPanel([])
    expect(p.title).toBe("Sessions")
    expect(JSON.stringify(p.content)).toContain("(无历史会话)")
  })

  it("buildSessionsPanel 含会话列表", () => {
    const sessions: SessionSummary[] = [
      {
        sessionId: "sess-001",
        startTime: "2026-07-06T10:00:00",
        messages: [
          { role: "user" },
          { role: "assistant" },
          { role: "user" },
        ],
        tokenUsage: { total: 1000 },
      },
    ]
    const p = buildSessionsPanel(sessions)
    const textStr = JSON.stringify(p.content)
    expect(textStr).toContain("最近 1 个会话")
    expect(textStr).toContain("sess-001")
    expect(textStr).toContain("2026-07-06T10:00:00")
  })

  it("SlashCommandService.showHelp 输出到 console", async () => {
    const { console, outputs } = makeMemoryConsole()
    await runWithSlash(
      Effect.gen(function* () {
        const svc = yield* SlashCommandService
        yield* svc.showHelp(console)
      }),
    )
    expect(outputs().length).toBe(1)
    const p = outputs()[0] as { title?: string }
    expect(p.title).toBe("Help")
  })

  it("SlashCommandService.showStats 输出 Stats Panel", async () => {
    const { console, outputs } = makeMemoryConsole()
    await runWithSlash(
      Effect.gen(function* () {
        const svc = yield* SlashCommandService
        yield* svc.showStats(
          {
            cumulativeInput: 100,
            cumulativeOutput: 50,
            contextTokens: 150,
            maxTokens: 1000,
            utilization: 0.15,
            estimatedCost: 0.01,
          },
          console,
        )
      }),
    )
    const p = outputs()[0] as { title?: string }
    expect(p.title).toBe("Stats")
  })
})

// ---------------------------------------------------------------------------
// display.ts
// ---------------------------------------------------------------------------

describe("display", () => {
  it("DisplayManagerService.onUsage 累计 tokens", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onUsage(100, 50)
        yield* dm.onUsage(200, 100)
        const tokens = yield* dm.getCumulativeTokens()
        expect(tokens.input).toBe(300)
        expect(tokens.output).toBe(150)
      }),
    )
  })

  it("DisplayManagerService.onTextDelta + buildCurrentAssistantPanel", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onTextDelta("hello ")
        yield* dm.onTextDelta("world")
        const p = yield* dm.buildCurrentAssistantPanel()
        expect(p.title).toBe("Assistant")
        const textStr = JSON.stringify(p.content)
        expect(textStr).toContain("hello world")
      }),
    )
  })

  it("DisplayManagerService.onThinkingDelta 累积思考", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onThinkingDelta("step1 ")
        yield* dm.onThinkingDelta("step2")
        const state = yield* dm.getLivePanelState()
        expect(state.currentThinking).toBe("step1 step2")
      }),
    )
  })

  it("DisplayManagerService.onTurnEnd 返回 null (无累积文本)", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onTurnEnd()
      }),
    )
  })

  it("DisplayManagerService.onToolCall 不抛错", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onToolCall("bash", { cmd: "ls" })
      }),
    )
  })

  it("DisplayManagerService.onError 不抛错", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onError("boom")
      }),
    )
  })

  it("DisplayManagerService.onUserInput 不抛错", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onUserInput("hello")
      }),
    )
  })

  it("DisplayManagerService.onSecurityBlock 不抛错", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onSecurityBlock("shell_exec", "blocked")
      }),
    )
  })

  it("DisplayManagerService.onCompression 不抛错", async () => {
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.onCompression({
          beforeTokens: 1000,
          afterTokens: 500,
          strategy: "summary",
          messagesCompressed: 5,
        })
      }),
    )
  })

  it("DisplayManagerService.showHelp 委托 SlashCommandService", async () => {
    const { console, outputs } = makeMemoryConsole()
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.showHelp(console)
      }),
    )
    expect(outputs().length).toBe(1)
    const p = outputs()[0] as { title?: string }
    expect(p.title).toBe("Help")
  })

  it("DisplayManagerService.showConfig 委托 SlashCommandService", async () => {
    const { console, outputs } = makeMemoryConsole()
    await runWithDisplay(
      Effect.gen(function* () {
        const dm = yield* DisplayManagerService
        yield* dm.showConfig(sampleConfig, console)
      }),
    )
    const p = outputs()[0] as { title?: string }
    expect(p.title).toBe("Config")
  })
})
