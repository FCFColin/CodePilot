// packages/cli/src/commands/gh.ts
// Task P1-20: PR Status / Commit-Push-PR / Review 命令链（对标 langcli）
// - 20.1: /pr status — gh CLI 查询 PR 状态 + CI 状态
// - 20.2: /commit-push-pr — 一键 commit + push + 创建 PR
// - 20.3: /pr review — LLM 审查 PR diff，可选发布为 comment
// 约束: 依赖 gh CLI（未安装时友好提示，不引入 octokit）；Effect 模式；≤ 500 行

import type { SlashCommand, SubCommand, CommandContext } from "./types"
import { Effect } from "effect"
import { execFile } from "node:child_process"
import { git as gitMod } from "@codepilot/core"
import { callLLMForText, runInLayer } from "./_shared"

const { GitService } = gitMod

// ── 常量 ────────────────────────────────────────────────────────────────────

const GH_TIMEOUT_MS = 15_000
const GIT_TIMEOUT_MS = 30_000
const MAX_DIFF_CHARS = 120_000
const MAX_PR_BODY_FILES = 30

const COMMIT_GEN_SYSTEM_PROMPT = `你是一个 commit message 生成器。根据 git diff 生成一条 Conventional Commits 格式的 commit message（type: description，中文，不超过 50 字，祈使语气）。仅输出一行，不要解释、不要 markdown、不要引号。`

const PR_REVIEW_SYSTEM_PROMPT = `你是一位资深代码审查工程师。请对提供的 PR diff 进行严格但建设性的代码审查。

审查维度: 代码正确性、安全性、性能、可读性、测试覆盖。

输出格式（Markdown，适合作为 PR comment）:
## 🤖 自动代码审查
### 概要（1-2 句话）
### 🔴 严重问题（若无写"无"）
### 🟡 改进建议（带文件名+行号引用）
### 🟢 优点

请用中文输出。如果 diff 为空或仅为格式调整，请直接说明。`

// ── 类型 ────────────────────────────────────────────────────────────────────

export type PrReviewState =
  | "approved" | "pending" | "changes_requested"
  | "draft" | "merged" | "closed"

export interface PrStatusInfo {
  readonly number: number
  readonly url: string
  readonly title: string
  readonly state: "OPEN" | "CLOSED" | "MERGED"
  readonly headRefName: string
  readonly baseRefName: string
  readonly isDraft: boolean
  readonly reviewDecision: string
  readonly reviewState: PrReviewState
}

export interface PrCIStatus {
  readonly status: "success" | "failure" | "pending" | "unknown"
  readonly conclusion: string | null
  readonly url: string | null
}

interface ExecResult { readonly stdout: string; readonly stderr: string; readonly code: number }

// ── 子进程辅助（gh / git）──────────────────────────────────────────────────

function execCmd(cmd: string, args: readonly string[], opts: { timeoutMs?: number } = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = execFile(cmd, args as string[], {
      timeout: opts.timeoutMs ?? GH_TIMEOUT_MS,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout, stderr) => {
      const code = err
        ? typeof (err as { code?: unknown }).code === "number"
          ? (err as { code: number }).code : 1 : 0
      resolve({ stdout: stdout ?? "", stderr: stderr ?? "", code })
    })
    child.on("error", () => resolve({ stdout: "", stderr: `${cmd} 不可用`, code: 127 }))
  })
}

/** 检测 gh CLI；测试环境可通过 CODEPILOT_GH_BIN=":none:" 短路为未安装。 */
export async function detectGhInstalled(): Promise<boolean> {
  if (process.env.CODEPILOT_GH_BIN === ":none:") return false
  const r = await execCmd("gh", ["--version"], { timeoutMs: 3000 })
  return r.code === 0 && r.stdout.includes("gh version")
}

async function getCurrentBranch(): Promise<string | null> {
  const r = await execCmd("git", ["rev-parse", "--abbrev-ref", "HEAD"], { timeoutMs: 5000 })
  if (r.code !== 0) return null
  const b = r.stdout.trim()
  return b === "HEAD" ? null : b
}

async function getDefaultBranch(): Promise<string> {
  const show = await execCmd("git", ["remote", "show", "origin"], { timeoutMs: 5000 })
  if (show.code === 0) {
    const m = show.stdout.match(/HEAD branch:\s*(\S+)/)
    if (m) return m[1]
  }
  const mainCheck = await execCmd("git", ["rev-parse", "--verify", "origin/main"], { timeoutMs: 5000 })
  return mainCheck.code === 0 ? "main" : "master"
}

// ── 纯函数（导出供测试）────────────────────────────────────────────────────

export function deriveReviewState(isDraft: boolean, reviewDecision: string, state: string): PrReviewState {
  if (state === "MERGED") return "merged"
  if (state === "CLOSED") return "closed"
  if (isDraft) return "draft"
  switch (reviewDecision) {
    case "APPROVED": return "approved"
    case "CHANGES_REQUESTED": return "changes_requested"
    default: return "pending"
  }
}

/** 解析 `gh pr view --json` 输出；默认分支 PR / merged / closed 返回 null。 */
export function parsePrStatusJson(raw: string, defaultBranch: string): PrStatusInfo | null {
  try {
    const data = JSON.parse(raw) as {
      number: number; url: string; title: string; state: string
      headRefName: string; baseRefName: string; isDraft: boolean; reviewDecision: string
    }
    if (
      data.headRefName === defaultBranch ||
      data.headRefName === "main" || data.headRefName === "master"
    ) return null
    if (data.state === "MERGED" || data.state === "CLOSED") return null
    return {
      number: data.number, url: data.url, title: data.title,
      state: data.state as "OPEN",
      headRefName: data.headRefName, baseRefName: data.baseRefName,
      isDraft: data.isDraft, reviewDecision: data.reviewDecision,
      reviewState: deriveReviewState(data.isDraft, data.reviewDecision, data.state),
    }
  } catch { return null }
}

/** 解析 `gh pr checks --json` 输出为 CI 汇总状态。 */
export function parseCIStatusJson(raw: string): PrCIStatus {
  try {
    const checks = JSON.parse(raw) as Array<{ name: string; state: string; link: string }>
    if (!Array.isArray(checks) || checks.length === 0) {
      return { status: "unknown", conclusion: null, url: null }
    }
    const hasFailure = checks.some((c) =>
      c.state === "FAILURE" || c.state === "CANCELLED" || c.state === "TIMED_OUT")
    const hasPending = checks.some((c) =>
      c.state === "PENDING" || c.state === "QUEUED" || c.state === "IN_PROGRESS" || c.state === "WAITING")
    const link = checks.find((c) => c.link)?.link ?? null
    if (hasFailure) return { status: "failure", conclusion: "failure", url: link }
    if (hasPending) return { status: "pending", conclusion: null, url: link }
    return { status: "success", conclusion: "success", url: link }
  } catch { return { status: "unknown", conclusion: null, url: null } }
}

// ── SubTask 20.1: fetchPrStatus / fetchPrCIStatus ──────────────────────────

export async function fetchPrStatus(): Promise<PrStatusInfo | null> {
  const branch = await getCurrentBranch()
  if (!branch) return null
  const defaultBranch = await getDefaultBranch()
  if (branch === defaultBranch) return null
  const r = await execCmd("gh",
    ["pr", "view", "--json", "number,url,title,state,headRefName,baseRefName,isDraft,reviewDecision"],
    { timeoutMs: GH_TIMEOUT_MS })
  if (r.code !== 0 || !r.stdout.trim()) return null
  return parsePrStatusJson(r.stdout, defaultBranch)
}

export async function fetchPrCIStatus(prNumber: number): Promise<PrCIStatus> {
  const r = await execCmd("gh",
    ["pr", "checks", String(prNumber), "--json", "name,state,link"],
    { timeoutMs: GH_TIMEOUT_MS })
  if (r.code !== 0 || !r.stdout.trim()) {
    return { status: "unknown", conclusion: null, url: null }
  }
  return parseCIStatusJson(r.stdout)
}

// ── SubTask 20.1: /pr status handler ───────────────────────────────────────

async function handlePrStatus(ctx: CommandContext): Promise<void> {
  const write = ctx.write
  if (!(await detectGhInstalled())) {
    write("✗ 未检测到 gh CLI（GitHub CLI）\n  请安装: https://cli.github.com/\n")
    return
  }
  const pr = await fetchPrStatus()
  if (!pr) {
    write("○ 当前分支没有关联的 open PR\n  提示: 使用 /commit-push-pr 创建 PR\n")
    return
  }
  const ci = await fetchPrCIStatus(pr.number)
  const ciIcon = ci.status === "success" ? "✓"
    : ci.status === "failure" ? "✗"
    : ci.status === "pending" ? "⏳" : "?"
  write("─".repeat(60) + "\n")
  write(`▶ PR #${pr.number}: ${pr.title}\n`)
  write(`  URL:    ${pr.url}\n`)
  write(`  状态:   ${pr.state}${pr.isDraft ? " (Draft)" : ""}\n`)
  write(`  分支:   ${pr.headRefName} → ${pr.baseRefName}\n`)
  write(`  审查:   ${pr.reviewState}\n`)
  write(`  CI:     ${ciIcon} ${ci.status}${ci.url ? ` (${ci.url})` : ""}\n`)
  write("─".repeat(60) + "\n")
}

// ── SubTask 20.2: /commit-push-pr handler ──────────────────────────────────

async function handleCommitPushPr(args: string, ctx: CommandContext): Promise<void> {
  const write = ctx.write
  const userMessage = args.trim()

  if (!(await detectGhInstalled())) {
    write("✗ 未检测到 gh CLI（GitHub CLI）\n  请安装: https://cli.github.com/\n")
    return
  }

  // 1. git 仓库 + status
  const gitInfo = await runInLayer(ctx.app, Effect.gen(function* () {
    const gitOpt = yield* Effect.serviceOption(GitService)
    if (gitOpt._tag === "None") return { available: false as const }
    const isRepo = yield* gitOpt.value.isGitRepo()
    if (!isRepo) return { available: true as const, isRepo: false as const }
    const status = yield* gitOpt.value.status()
    const diff = yield* gitOpt.value.diff()
    return { available: true as const, isRepo: true as const, status, diff }
  }), write, "获取 git 状态失败")
  if (!gitInfo) return
  if (!gitInfo.available) { write("⚠ Git 服务不可用\n"); return }
  if (!gitInfo.isRepo) { write("⚠ 当前工作区不是 git 仓库\n"); return }

  const { status, diff } = gitInfo

  // 2. 分支检查
  const branch = await getCurrentBranch()
  if (!branch) { write("✗ 无法获取当前分支（可能是 detached HEAD）\n"); return }
  const defaultBranch = await getDefaultBranch()
  if (branch === defaultBranch) {
    write(`⚠ 当前位于默认分支 (${branch})，拒绝直接推送\n  建议: git checkout -b <feature-branch>\n`)
    return
  }
  write(`▶ 分支: ${branch} (base: ${defaultBranch})\n`)

  // 3. commit（有变更时）
  let commitMsg = userMessage
  let generated = false
  if (status.dirtyFiles.length > 0) {
    write("\n[1/3] 提交变更...\n")
    if (!commitMsg) {
      write("  🤖 正在用 LLM 生成 commit message...\n")
      const diffForLLM = diff.trim() ||
        `（无文本 diff，仅未跟踪文件）\n文件列表:\n${status.dirtyFiles.map((f) => `- ${f}`).join("\n")}`
      const truncated = diffForLLM.length > 50_000
        ? diffForLLM.slice(0, 50_000) + "\n... (diff 已截断)" : diffForLLM
      const generatedMsg = await callLLMForText(ctx.app, COMMIT_GEN_SYSTEM_PROMPT,
        `请为以下 git diff 生成一条 commit message:\n\n\`\`\`diff\n${truncated}\n\`\`\``,
        { maxTokens: 200, temperature: 0, write })
      if (generatedMsg) {
        commitMsg = generatedMsg.trim()
          .replace(/^```[a-z]*\n?/m, "").replace(/\n?```$/m, "")
          .replace(/^["'`]|["'`]$/g, "").split("\n")[0].trim()
        generated = true
      }
      if (!commitMsg) {
        commitMsg = `chore: update ${status.dirtyFiles.length} files`
        write("  ⚠ LLM 未返回有效消息，使用默认\n")
      }
    }
    const commitResult = await runInLayer(ctx.app, Effect.gen(function* () {
      const gitOpt = yield* Effect.serviceOption(GitService)
      if (gitOpt._tag === "None") return { ok: false as const }
      const hash = yield* gitOpt.value.autoCommit(commitMsg, [...status.dirtyFiles])
      return { ok: true as const, hash }
    }), write, "提交失败")
    if (!commitResult || !commitResult.ok || !commitResult.hash) {
      write("✗ commit 失败\n"); return
    }
    write(`  ✓ 已提交: ${commitResult.hash} (${commitMsg}${generated ? " [LLM]" : ""})\n`)
  } else {
    write("\n[1/3] 工作区干净，跳过 commit\n")
  }

  // 4. push
  write("\n[2/3] 推送到 origin...\n")
  const pushResult = await execCmd("git", ["push", "-u", "origin", "HEAD"], { timeoutMs: GIT_TIMEOUT_MS })
  if (pushResult.code !== 0) {
    write(`✗ push 失败: ${pushResult.stderr.trim() || "未知错误"}\n`)
    write("  ── 错误恢复提示 ──\n")
    write("  • 检查 remote: git remote -v\n")
    write("  • 如需修改上次 commit: git commit --amend 后重试\n")
    write("  • 如需回滚 commit: git reset --soft HEAD~1\n")
    return
  }
  write("  ✓ 已推送\n")

  // 5. 创建/复用 PR
  write("\n[3/3] 创建 PR...\n")
  const viewRes = await execCmd("gh", ["pr", "view", "--json", "number,url,state"], { timeoutMs: GH_TIMEOUT_MS })
  if (viewRes.code === 0 && viewRes.stdout.trim()) {
    try {
      const existing = JSON.parse(viewRes.stdout) as { number: number; url: string; state: string }
      if (existing.state === "OPEN") {
        write(`  ✓ PR 已存在: ${existing.url}\n\n✅ 完成 (commit + push + 复用 PR)\n`)
        return
      }
    } catch { /* 解析失败 → 尝试创建新 PR */ }
  }

  const prTitle = commitMsg || `Update ${branch}`
  const fileList = status.dirtyFiles.slice(0, MAX_PR_BODY_FILES).map((f) => `- ${f}`).join("\n")
  const moreFiles = status.dirtyFiles.length > MAX_PR_BODY_FILES
    ? `\n... 还有 ${status.dirtyFiles.length - MAX_PR_BODY_FILES} 个文件\n` : ""
  const prBody = `## Summary\n\n${commitMsg || "自动创建 PR"}\n\n## Changes\n\n${fileList}${moreFiles}\n\n---\n_由 CodePilot CLI /commit-push-pr 创建_`

  const createRes = await execCmd("gh",
    ["pr", "create", "--title", prTitle, "--body", prBody, "--base", defaultBranch, "--head", branch],
    { timeoutMs: GH_TIMEOUT_MS })
  if (createRes.code !== 0) {
    write(`✗ 创建 PR 失败: ${createRes.stderr.trim() || "未知错误"}\n`)
    write("  ── 错误恢复提示 ──\n  commit 和 push 已完成，可手动创建 PR:\n")
    write(`  gh pr create --title "${prTitle}" --base ${defaultBranch} --head ${branch}\n`)
    return
  }
  write(`  ✓ PR 已创建: ${createRes.stdout.trim()}\n\n✅ 完成 (commit + push + PR)\n`)
}

// ── SubTask 20.3: /pr review handler ───────────────────────────────────────

async function handlePrReview(args: string, ctx: CommandContext): Promise<void> {
  const write = ctx.write
  const noComment = args.includes("--no-comment")

  if (!(await detectGhInstalled())) {
    write("✗ 未检测到 gh CLI（GitHub CLI）\n  请安装: https://cli.github.com/\n")
    return
  }

  const pr = await fetchPrStatus()
  if (!pr) {
    write("○ 当前分支没有关联的 open PR\n  提示: 先用 /commit-push-pr 创建 PR\n")
    return
  }
  write(`▶ PR #${pr.number}: ${pr.title}\n`)

  // 获取 PR diff
  write("📥 获取 PR diff...\n")
  const diffRes = await execCmd("gh", ["pr", "diff", String(pr.number)], { timeoutMs: GH_TIMEOUT_MS })
  if (diffRes.code !== 0 || !diffRes.stdout.trim()) {
    write(`✗ 获取 PR diff 失败: ${diffRes.stderr.trim() || "空 diff"}\n`)
    return
  }
  let diff = diffRes.stdout
  if (diff.length > MAX_DIFF_CHARS) {
    diff = diff.slice(0, MAX_DIFF_CHARS) + `\n\n... (diff 已截断，原始长度 ${diff.length} 字符)\n`
    write(`⚠ diff 过长，已截断至 ${MAX_DIFF_CHARS} 字符\n`)
  }

  // 调用 LLM 审查
  write("🤖 正在调用 LLM 进行审查...\n")
  const userPrompt = `请审查以下 PR diff（PR #${pr.number}: ${pr.title}，分支 ${pr.headRefName} → ${pr.baseRefName}）:\n\n\`\`\`diff\n${diff}\n\`\`\``
  const review = await callLLMForText(ctx.app, PR_REVIEW_SYSTEM_PROMPT, userPrompt, {
    maxTokens: 4096, temperature: 0.2, write,
  })
  if (!review) return

  write("\n" + "─".repeat(60) + "\n")
  write(review.trim() + "\n")
  write("─".repeat(60) + "\n")

  // 可选：发布为 PR comment
  if (noComment) {
    write("○ 已跳过 PR comment 发布（--no-comment）\n")
    return
  }
  const shouldPost = ctx.showDialog
    ? await ctx.showDialog("发布审查为 PR comment？", `将上述审查结果作为评论发布到 PR #${pr.number}`)
    : true
  if (!shouldPost) {
    write("○ 已取消发布\n")
    return
  }
  const commentRes = await execCmd("gh",
    ["pr", "comment", String(pr.number), "--body", review],
    { timeoutMs: GH_TIMEOUT_MS })
  if (commentRes.code !== 0) {
    write(`✗ 发布 PR comment 失败: ${commentRes.stderr.trim() || "未知错误"}\n`)
    return
  }
  write(`✓ 已发布审查到 PR #${pr.number}: ${pr.url}\n`)
}

// ── 命令定义 ────────────────────────────────────────────────────────────────

const prSubCommands: readonly SubCommand[] = [
  {
    name: "status",
    description: "查看当前分支 PR 状态 + CI 检查状态",
    handler: (_args, ctx) => handlePrStatus(ctx),
  },
  {
    name: "review",
    description: "对当前 PR diff 进行 LLM 审查（可选发布为 comment）",
    argDescription: "[--no-comment]",
    handler: (args, ctx) => handlePrReview(args, ctx),
  },
]

export const ghCommands: readonly SlashCommand[] = [
  {
    name: "pr",
    description: "PR 工作流（status / review）",
    usage: "/pr <status|review> [args]",
    category: "tool",
    argDescription: "<status|review>",
    subCommands: prSubCommands,
    handler: async (args, ctx) => {
      const trimmed = args.trim()
      const sub = trimmed.split(/\s+/)[0]
      if (!sub) {
        ctx.write("用法: /pr <status|review>\n")
        ctx.write("  status  — 查看当前分支 PR 状态 + CI\n")
        ctx.write("  review  — 对当前 PR diff 进行 LLM 审查\n")
        return
      }
      const found = prSubCommands.find((s) => s.name === sub)
      if (!found) {
        ctx.write(`未知子命令: ${sub}\n用法: /pr <status|review>\n`)
        return
      }
      await found.handler(trimmed.slice(sub.length).trim(), ctx)
    },
  },
  {
    name: "commit-push-pr",
    description: "一键 commit + push + 创建 PR",
    usage: "/commit-push-pr [commit-message]",
    category: "tool",
    argDescription: "[commit-message]",
    handler: (args, ctx) => handleCommitPushPr(args, ctx),
  },
]
