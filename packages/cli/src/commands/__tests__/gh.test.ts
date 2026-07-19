// packages/cli/src/commands/__tests__/gh.test.ts
// 测试 Task P1-20: PR Status / Commit-Push-PR / Review 命令链
//
// 测试范围:
// - 命令注册: /pr /commit-push-pr
// - 纯函数: deriveReviewState / parsePrStatusJson / parseCIStatusJson
// - /pr status: 未安装 gh 时友好提示（CODEPILOT_GH_BIN=:none:）
// - /pr review: 未安装 gh 时友好提示
// - /commit-push-pr: 未安装 gh 时友好提示
// - /pr 子命令分发: 无参数提示用法 / 未知子命令提示
// - 命令元数据: name / description / category / usage
//
// 测试策略:
// - 设置 CODEPILOT_GH_BIN=:none: 短路 gh 检测，避免依赖真实环境
// - 使用 SessionStoreTestLive 装配 mock AppRuntime
// - 不测试实际 gh/git 子进程调用（依赖外部环境，不可控）

import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { getCommandRegistry } from "../index"
import { dispatchSlashCommand } from "../registry"
import { ghCommands } from "../gh"
import {
  deriveReviewState,
  parsePrStatusJson,
  parseCIStatusJson,
  detectGhInstalled,
  type PrStatusInfo,
} from "../gh"
import type { CommandContext } from "../types"
import type { AppRuntime } from "../../app"
import { agent } from "@codepilot/core"

const { SessionStoreTestLive } = agent

// ============================================================================
// Mock: 最小 AppRuntime（无 GitService，触发后续分支检查前的早返回）
// ============================================================================

function makeMockApp(): AppRuntime {
  return {
    config: {
      providerType: "openai-compat",
      apiKey: "test-key",
      model: "test-model",
      providerName: "test-provider",
      baseUrl: "https://test.example.com",
      workspace: "/tmp/test",
      verbose: false,
    },
    layer: SessionStoreTestLive as unknown as AppRuntime["layer"],
    display: undefined as never,
    toolRegistry: {
      get: () => undefined,
      list: () => [],
      filterByPolicy: () => [],
      formatToolsForLLM: () => [],
    },
  } as unknown as AppRuntime
}

function makeMockCtx(captured: string[] = []): CommandContext {
  return {
    write: (text: string) => { captured.push(text) },
    sessionId: "test-session-gh",
    app: makeMockApp(),
  }
}

// ============================================================================
// 环境隔离: 每个测试组控制 CODEPILOT_GH_BIN
// ============================================================================

const ORIGINAL_GH_BIN = process.env.CODEPILOT_GH_BIN

beforeEach(() => {
  // 默认短路为未安装，便于测试 "未安装" 路径
  process.env.CODEPILOT_GH_BIN = ":none:"
})

afterEach(() => {
  if (ORIGINAL_GH_BIN === undefined) {
    delete process.env.CODEPILOT_GH_BIN
  } else {
    process.env.CODEPILOT_GH_BIN = ORIGINAL_GH_BIN
  }
})

// ============================================================================
// 测试: 命令注册
// ============================================================================

describe("命令注册 — Task P1-20", () => {
  const registry = getCommandRegistry()

  it("应注册 /pr", () => {
    expect(registry.get("pr")).toBeDefined()
  })

  it("应注册 /commit-push-pr", () => {
    expect(registry.get("commit-push-pr")).toBeDefined()
  })

  it("ghCommands 应包含 2 条命令", () => {
    expect(ghCommands.length).toBe(2)
  })

  it("所有命令应包含 name / description / handler", () => {
    for (const cmd of ghCommands) {
      expect(typeof cmd.name).toBe("string")
      expect(cmd.name.length).toBeGreaterThan(0)
      expect(typeof cmd.description).toBe("string")
      expect(cmd.description.length).toBeGreaterThan(0)
      expect(typeof cmd.handler).toBe("function")
    }
  })

  it("/pr 应归入 tool 分类", () => {
    expect(ghCommands[0].category).toBe("tool")
  })

  it("/commit-push-pr 应归入 tool 分类", () => {
    expect(ghCommands[1].category).toBe("tool")
  })

  it("/pr 应包含 status 和 review 子命令", () => {
    const prCmd = ghCommands.find((c) => c.name === "pr")!
    expect(prCmd.subCommands).toBeDefined()
    const subNames = prCmd.subCommands!.map((s) => s.name)
    expect(subNames).toContain("status")
    expect(subNames).toContain("review")
  })

  it("/commit-push-pr 应包含 usage", () => {
    const cmd = ghCommands.find((c) => c.name === "commit-push-pr")!
    expect(cmd.usage).toContain("/commit-push-pr")
  })
})

// ============================================================================
// 测试: 纯函数 deriveReviewState
// ============================================================================

describe("deriveReviewState", () => {
  it("MERGED 状态应返回 merged", () => {
    expect(deriveReviewState(false, "", "MERGED")).toBe("merged")
  })

  it("CLOSED 状态应返回 closed", () => {
    expect(deriveReviewState(false, "", "CLOSED")).toBe("closed")
  })

  it("Draft PR 应返回 draft（优先于 reviewDecision）", () => {
    expect(deriveReviewState(true, "APPROVED", "OPEN")).toBe("draft")
    expect(deriveReviewState(true, "CHANGES_REQUESTED", "OPEN")).toBe("draft")
  })

  it("APPROVED 应返回 approved", () => {
    expect(deriveReviewState(false, "APPROVED", "OPEN")).toBe("approved")
  })

  it("CHANGES_REQUESTED 应返回 changes_requested", () => {
    expect(deriveReviewState(false, "CHANGES_REQUESTED", "OPEN")).toBe("changes_requested")
  })

  it("空 reviewDecision 应返回 pending", () => {
    expect(deriveReviewState(false, "", "OPEN")).toBe("pending")
  })

  it("REVIEW_REQUIRED 应返回 pending", () => {
    expect(deriveReviewState(false, "REVIEW_REQUIRED", "OPEN")).toBe("pending")
  })
})

// ============================================================================
// 测试: 纯函数 parsePrStatusJson
// ============================================================================

describe("parsePrStatusJson", () => {
  const validJson = JSON.stringify({
    number: 42,
    url: "https://github.com/owner/repo/pull/42",
    title: "feat: add new feature",
    state: "OPEN",
    headRefName: "feature-branch",
    baseRefName: "main",
    isDraft: false,
    reviewDecision: "APPROVED",
  })

  it("有效 open PR 应返回完整信息", () => {
    const pr = parsePrStatusJson(validJson, "main")
    expect(pr).not.toBeNull()
    expect(pr!.number).toBe(42)
    expect(pr!.title).toBe("feat: add new feature")
    expect(pr!.state).toBe("OPEN")
    expect(pr!.reviewState).toBe("approved")
    expect(pr!.headRefName).toBe("feature-branch")
  })

  it("headRefName 等于默认分支应返回 null", () => {
    const json = JSON.stringify({
      number: 1, url: "u", title: "t", state: "OPEN",
      headRefName: "main", baseRefName: "main", isDraft: false, reviewDecision: "",
    })
    expect(parsePrStatusJson(json, "main")).toBeNull()
  })

  it("headRefName 为 main 应返回 null（即使默认分支是别的）", () => {
    const json = JSON.stringify({
      number: 1, url: "u", title: "t", state: "OPEN",
      headRefName: "main", baseRefName: "develop", isDraft: false, reviewDecision: "",
    })
    expect(parsePrStatusJson(json, "develop")).toBeNull()
  })

  it("MERGED 状态应返回 null", () => {
    const json = JSON.stringify({
      number: 1, url: "u", title: "t", state: "MERGED",
      headRefName: "feat", baseRefName: "main", isDraft: false, reviewDecision: "",
    })
    expect(parsePrStatusJson(json, "main")).toBeNull()
  })

  it("CLOSED 状态应返回 null", () => {
    const json = JSON.stringify({
      number: 1, url: "u", title: "t", state: "CLOSED",
      headRefName: "feat", baseRefName: "main", isDraft: false, reviewDecision: "",
    })
    expect(parsePrStatusJson(json, "main")).toBeNull()
  })

  it("Draft PR 应返回 draft 状态", () => {
    const json = JSON.stringify({
      number: 7, url: "u", title: "draft pr", state: "OPEN",
      headRefName: "feat", baseRefName: "main", isDraft: true, reviewDecision: "",
    })
    const pr = parsePrStatusJson(json, "main")
    expect(pr).not.toBeNull()
    expect(pr!.isDraft).toBe(true)
    expect(pr!.reviewState).toBe("draft")
  })

  it("无效 JSON 应返回 null", () => {
    expect(parsePrStatusJson("not json", "main")).toBeNull()
  })

  it("空字符串应返回 null", () => {
    expect(parsePrStatusJson("", "main")).toBeNull()
  })

  it("CHANGES_REQUESTED 应反映在 reviewState", () => {
    const json = JSON.stringify({
      number: 1, url: "u", title: "t", state: "OPEN",
      headRefName: "feat", baseRefName: "main", isDraft: false, reviewDecision: "CHANGES_REQUESTED",
    })
    const pr = parsePrStatusJson(json, "main")
    expect(pr!.reviewState).toBe("changes_requested")
  })
})

// ============================================================================
// 测试: 纯函数 parseCIStatusJson
// ============================================================================

describe("parseCIStatusJson", () => {
  it("全部 SUCCESS 应返回 success", () => {
    const json = JSON.stringify([
      { name: "ci", state: "SUCCESS", link: "https://ci.example.com" },
      { name: "lint", state: "SUCCESS", link: "" },
    ])
    const ci = parseCIStatusJson(json)
    expect(ci.status).toBe("success")
    expect(ci.conclusion).toBe("success")
    expect(ci.url).toBe("https://ci.example.com")
  })

  it("包含 FAILURE 应返回 failure", () => {
    const json = JSON.stringify([
      { name: "ci", state: "SUCCESS", link: "" },
      { name: "test", state: "FAILURE", link: "https://test.example.com" },
    ])
    const ci = parseCIStatusJson(json)
    expect(ci.status).toBe("failure")
    expect(ci.url).toBe("https://test.example.com")
  })

  it("CANCELLED 视为 failure", () => {
    const json = JSON.stringify([
      { name: "ci", state: "CANCELLED", link: "" },
    ])
    expect(parseCIStatusJson(json).status).toBe("failure")
  })

  it("TIMED_OUT 视为 failure", () => {
    const json = JSON.stringify([
      { name: "ci", state: "TIMED_OUT", link: "" },
    ])
    expect(parseCIStatusJson(json).status).toBe("failure")
  })

  it("包含 PENDING（无 FAILURE）应返回 pending", () => {
    const json = JSON.stringify([
      { name: "ci", state: "SUCCESS", link: "" },
      { name: "test", state: "PENDING", link: "https://test.example.com" },
    ])
    const ci = parseCIStatusJson(json)
    expect(ci.status).toBe("pending")
    expect(ci.conclusion).toBeNull()
  })

  it("IN_PROGRESS 视为 pending", () => {
    const json = JSON.stringify([
      { name: "ci", state: "IN_PROGRESS", link: "" },
    ])
    expect(parseCIStatusJson(json).status).toBe("pending")
  })

  it("QUEUED 视为 pending", () => {
    const json = JSON.stringify([
      { name: "ci", state: "QUEUED", link: "" },
    ])
    expect(parseCIStatusJson(json).status).toBe("pending")
  })

  it("空数组应返回 unknown", () => {
    expect(parseCIStatusJson("[]").status).toBe("unknown")
  })

  it("无效 JSON 应返回 unknown", () => {
    expect(parseCIStatusJson("not json").status).toBe("unknown")
  })

  it("空字符串应返回 unknown", () => {
    expect(parseCIStatusJson("").status).toBe("unknown")
  })

  it("应优先 failure 而非 pending", () => {
    const json = JSON.stringify([
      { name: "ci", state: "PENDING", link: "" },
      { name: "test", state: "FAILURE", link: "" },
    ])
    expect(parseCIStatusJson(json).status).toBe("failure")
  })
})

// ============================================================================
// 测试: detectGhInstalled（受 CODEPILOT_GH_BIN 控制）
// ============================================================================

describe("detectGhInstalled", () => {
  it("CODEPILOT_GH_BIN=:none: 时应返回 false", async () => {
    process.env.CODEPILOT_GH_BIN = ":none:"
    expect(await detectGhInstalled()).toBe(false)
  })
})

// ============================================================================
// 测试: /pr status — 未安装 gh 时友好提示
// ============================================================================

describe("/pr status — 未安装 gh", () => {
  it("应输出未安装提示", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/pr status", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("未检测到 gh CLI")
    expect(output).toContain("cli.github.com")
  })
})

// ============================================================================
// 测试: /pr review — 未安装 gh 时友好提示
// ============================================================================

describe("/pr review — 未安装 gh", () => {
  it("应输出未安装提示", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/pr review", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("未检测到 gh CLI")
  })

  it("--no-comment 参数也应先检查 gh", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/pr review --no-comment", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("未检测到 gh CLI")
  })
})

// ============================================================================
// 测试: /commit-push-pr — 未安装 gh 时友好提示
// ============================================================================

describe("/commit-push-pr — 未安装 gh", () => {
  it("无参数时应输出未安装提示", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/commit-push-pr", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("未检测到 gh CLI")
    expect(output).toContain("cli.github.com")
  })

  it("带 commit message 时也应先检查 gh", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/commit-push-pr feat: add feature", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("未检测到 gh CLI")
  })
})

// ============================================================================
// 测试: /pr 子命令分发
// ============================================================================

describe("/pr 子命令分发", () => {
  it("无参数应提示用法", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/pr", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("用法: /pr")
    expect(output).toContain("status")
    expect(output).toContain("review")
  })

  it("未知子命令应提示", async () => {
    const captured: string[] = []
    const ctx = makeMockCtx(captured)
    const registry = getCommandRegistry()
    await dispatchSlashCommand("/pr unknown", ctx, registry)
    const output = captured.join("")
    expect(output).toContain("未知子命令")
    expect(output).toContain("unknown")
  })
})

// ============================================================================
// 测试: 类型契约（PrStatusInfo 字段完整性）
// ============================================================================

describe("PrStatusInfo 类型契约", () => {
  it("parsePrStatusJson 返回的对象应满足类型字段", () => {
    const json = JSON.stringify({
      number: 1, url: "u", title: "t", state: "OPEN",
      headRefName: "feat", baseRefName: "main", isDraft: false, reviewDecision: "APPROVED",
    })
    const pr: PrStatusInfo | null = parsePrStatusJson(json, "main")
    expect(pr).not.toBeNull()
    const p = pr as PrStatusInfo
    expect(typeof p.number).toBe("number")
    expect(typeof p.url).toBe("string")
    expect(typeof p.title).toBe("string")
    expect(typeof p.state).toBe("string")
    expect(typeof p.headRefName).toBe("string")
    expect(typeof p.baseRefName).toBe("string")
    expect(typeof p.isDraft).toBe("boolean")
    expect(typeof p.reviewDecision).toBe("string")
    expect(typeof p.reviewState).toBe("string")
  })
})
