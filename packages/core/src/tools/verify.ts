/**
 * verify_plan_execution tool — 验证计划执行结果（Task P3-7）。
 *
 * 真实 PlanStore 集成：从 ~/.codepilot/plans/*.json 加载 plan，
 * 解析 plan content 中的 steps，对每个 step 检查：
 * - 文件是否存在（在 ctx.workdir 下）
 * - 代码符号是否在文件中找到
 * 返回每个 step 的状态（completed / partial / missing / failed）与汇总报告。
 *
 * 与 PlanStore（plan-mode-v2.ts savePlan/loadPlan/listPlans/deletePlan）的关系：
 * - 只读消费 loadPlan，不写入 plan 文件
 * - 不修改 DB schema（纯 JSON 文件 + 文件系统检查）
 */
import { Effect } from "effect"
import { readFile } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { VerifyPlanExecutionInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"
import { loadPlan } from "../agent/plan-mode-v2"

export const name = "verify_plan_execution"

export const description = `Verify that a plan was executed correctly. Loads the plan by planId from the PlanStore (~/.codepilot/plans/), parses its steps, and checks each step against the working directory: file existence and code-symbol presence. Returns a per-step verification report (completed / partial / missing / failed) plus an overall verdict. Pass planId to verify a specific plan; omit to verify the current plan.`

// ============================================================================
// 类型
// ============================================================================

/** 单个 step 的验证结果。 */
export interface StepVerification {
  readonly stepId: string
  readonly description: string
  readonly status: "completed" | "partial" | "missing" | "failed"
  readonly evidence: ReadonlyArray<string>
  readonly checks: {
    readonly filesExpected: ReadonlyArray<string>
    readonly filesFound: ReadonlyArray<string>
    readonly filesMissing: ReadonlyArray<string>
    readonly patternsExpected: ReadonlyArray<string>
    readonly patternsFound: ReadonlyArray<string>
    readonly patternsMissing: ReadonlyArray<string>
  }
}

// ============================================================================
// 当前 plan 状态（仅用于"未传 planId 时回退到当前 plan"语义）
// ============================================================================

let currentPlanId = "default"

/** 设置当前 plan ID（供 enter_plan_mode / AgentLoop 在切换 plan 时调用）。 */
export const setCurrentPlan = (planId: string): Effect.Effect<void> =>
  Effect.sync(() => {
    currentPlanId = planId
  })

// ============================================================================
// 输入解码
// ============================================================================

const decodeInput = makeDecoder(name, VerifyPlanExecutionInput)

// ============================================================================
// Plan content 解析 — 提取 steps
// ============================================================================

interface ParsedStep {
  readonly id: string
  readonly text: string
}

/**
 * 从 plan content 解析 steps。
 *
 * 优先从 `## Step-by-Step` section 提取列表项；若该 section 不存在，
 * 兜底从全文提取。支持的列表项格式：
 * - numbered list: `1. xxx` / `1) xxx`
 * - checkbox list: `- [ ] xxx` / `- [x] xxx` / `* [ ] xxx`
 */
export function parseSteps(content: string): ReadonlyArray<ParsedStep> {
  if (!content || !content.trim()) return []
  // 提取 ## Step-by-Step section（到下一个 ## 或文末）
  const sectionRe = /##\s*Step-by-Step\s*\n([\s\S]*?)(?:\n##\s|$)/i
  const sectionMatch = content.match(sectionRe)
  const sourceText = sectionMatch ? sectionMatch[1] : content

  const steps: ParsedStep[] = []
  let idx = 0
  for (const line of sourceText.split("\n")) {
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.+)$/)
    if (numbered) {
      idx++
      steps.push({ id: `step-${idx}`, text: numbered[2].trim() })
      continue
    }
    const checkbox = line.match(/^\s*[-*]\s*\[[ xX]\]\s+(.+)$/)
    if (checkbox) {
      idx++
      steps.push({ id: `step-${idx}`, text: checkbox[1].trim() })
      continue
    }
  }
  return steps
}

// ============================================================================
// Step 文本抽取 — 文件路径 & 代码符号
// ============================================================================

const FILE_PATH_RE = /`([a-zA-Z0-9_\-/\\]+\.[a-zA-Z]{1,10})`/g
const IDENT_RE = /`([a-zA-Z_][a-zA-Z0-9_-]*)`/g
const FAILED_MARKER_RE = /\[FAILED\]/i

/** 从 step text 提取反引号包裹的文件路径（含扩展名，去重）。 */
export function extractFilePaths(text: string): ReadonlyArray<string> {
  const seen = new Set<string>()
  const out: string[] = []
  let m: RegExpExecArray | null
  FILE_PATH_RE.lastIndex = 0
  while ((m = FILE_PATH_RE.exec(text)) !== null) {
    const p = m[1].replace(/\\/g, "/")
    if (!seen.has(p)) {
      seen.add(p)
      out.push(p)
    }
  }
  return out
}

/** 从 step text 提取反引号包裹的代码符号（排除文件路径，去重）。 */
export function extractPatterns(text: string): ReadonlyArray<string> {
  const seen = new Set<string>()
  const out: string[] = []
  let m: RegExpExecArray | null
  IDENT_RE.lastIndex = 0
  while ((m = IDENT_RE.exec(text)) !== null) {
    const ident = m[1]
    // 排除看起来像文件路径的（含 . 扩展名）
    if (/\.[a-zA-Z]{1,10}$/.test(ident)) continue
    if (!seen.has(ident)) {
      seen.add(ident)
      out.push(ident)
    }
  }
  return out
}

// ============================================================================
// 文件检查
// ============================================================================

interface FileCheckResult {
  readonly exists: boolean
  readonly content: string | null
}

/** 读取文件；失败（不存在/不可读）返回 exists=false。 */
function checkFile(workdir: string, filePath: string): Effect.Effect<FileCheckResult> {
  const abs = isAbsolute(filePath) ? filePath : join(workdir, filePath)
  return Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: () => readFile(abs, "utf8"),
      catch: (): Error => new Error("read failed"),
    }).pipe(Effect.either)
    if (result._tag === "Left") return { exists: false, content: null }
    return { exists: true, content: result.right }
  })
}

// ============================================================================
// 单 step 验证
// ============================================================================

function verifyStep(step: ParsedStep, workdir: string): Effect.Effect<StepVerification> {
  return Effect.gen(function* () {
    const filePaths = extractFilePaths(step.text)
    const patterns = extractPatterns(step.text)

    // 显式失败标记
    if (FAILED_MARKER_RE.test(step.text)) {
      return {
        stepId: step.id,
        description: step.text,
        status: "failed",
        evidence: ["Step text contains [FAILED] marker"],
        checks: {
          filesExpected: filePaths,
          filesFound: [],
          filesMissing: [...filePaths],
          patternsExpected: patterns,
          patternsFound: [],
          patternsMissing: [...patterns],
        },
      }
    }

    // 无可验证产物（叙述性 step）→ 视为 completed
    if (filePaths.length === 0) {
      return {
        stepId: step.id,
        description: step.text,
        status: "completed",
        evidence: ["No verifiable artifacts (no file paths in step text)"],
        checks: {
          filesExpected: [],
          filesFound: [],
          filesMissing: [],
          patternsExpected: patterns,
          patternsFound: [],
          patternsMissing: [...patterns],
        },
      }
    }

    // 检查每个文件
    const filesFound: string[] = []
    const filesMissing: string[] = []
    const fileContents = new Map<string, string>()
    for (const fp of filePaths) {
      const r = yield* checkFile(workdir, fp)
      if (r.exists && r.content !== null) {
        filesFound.push(fp)
        fileContents.set(fp, r.content)
      } else {
        filesMissing.push(fp)
      }
    }

    // 在已存在的文件中查找代码符号
    const patternsFound: string[] = []
    const patternsMissing: string[] = []
    for (const pat of patterns) {
      let found = false
      for (const content of fileContents.values()) {
        if (content.includes(pat)) {
          found = true
          break
        }
      }
      if (found) patternsFound.push(pat)
      else patternsMissing.push(pat)
    }

    // 状态判定
    const allFilesExist = filesFound.length === filePaths.length
    const noFilesExist = filesFound.length === 0
    const hasPatterns = patterns.length > 0
    const allPatternsFound = !hasPatterns || patternsFound.length === patterns.length
    const noPatternsFound = !hasPatterns || patternsFound.length === 0

    let status: StepVerification["status"]
    const evidence: string[] = []

    if (allFilesExist && allPatternsFound) {
      status = "completed"
      evidence.push(`All ${filePaths.length} file(s) exist`)
      if (hasPatterns) evidence.push(`All ${patterns.length} pattern(s) found`)
    } else if (noFilesExist && noPatternsFound) {
      status = "missing"
      evidence.push(`All ${filesMissing.length} file(s) missing`)
      if (hasPatterns) evidence.push(`All ${patternsMissing.length} pattern(s) missing`)
    } else {
      status = "partial"
      evidence.push(`${filesFound.length}/${filePaths.length} file(s) exist`)
      if (hasPatterns) {
        evidence.push(`${patternsFound.length}/${patterns.length} pattern(s) found`)
      }
    }

    return {
      stepId: step.id,
      description: step.text,
      status,
      evidence,
      checks: {
        filesExpected: filePaths,
        filesFound,
        filesMissing,
        patternsExpected: patterns,
        patternsFound,
        patternsMissing,
      },
    }
  })
}

// ============================================================================
// 主 execute
// ============================================================================

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const planId = input.planId ?? currentPlanId
    const workdir = ctx.workdir ?? process.cwd()

    // 1. 加载 plan
    const loadResult = yield* loadPlan(planId).pipe(Effect.either)
    if (loadResult._tag === "Left") {
      return textResult(`Plan '${planId}' not found in PlanStore. Cannot verify.`, {
        isError: true,
        metadata: { planId, verified: false, reason: "plan_not_found" },
      })
    }
    const plan = loadResult.right

    // 2. 解析 steps
    const parsedSteps = parseSteps(plan.content)
    if (parsedSteps.length === 0) {
      return textResult(`No steps found in plan '${planId}'. Nothing to verify.`, {
        metadata: { planId, verified: false, reason: "no_steps" },
      })
    }

    // 3. 验证每个 step（checkAll=true 默认：始终遍历全部）
    const verifications: StepVerification[] = []
    for (const step of parsedSteps) {
      const v = yield* verifyStep(step, workdir)
      verifications.push(v)
      if (input.checkAll === false && (v.status === "missing" || v.status === "failed")) {
        // checkAll=false 时遇到 missing/failed 早停
        break
      }
    }

    // 4. 汇总
    const completed = verifications.filter((v) => v.status === "completed").length
    const partial = verifications.filter((v) => v.status === "partial").length
    const missing = verifications.filter((v) => v.status === "missing").length
    const failed = verifications.filter((v) => v.status === "failed").length
    const verified = failed === 0 && missing === 0 && partial === 0

    // 5. 构建输出文本
    const lines = [
      `Plan: ${planId}`,
      `  Goal: ${plan.goal}`,
      `  Steps: ${verifications.length} total — ${completed} completed, ${partial} partial, ${missing} missing, ${failed} failed`,
      `  Verification: ${verified ? "PASSED" : "FAILED"}`,
    ]
    for (const v of verifications) {
      lines.push(`  - ${v.stepId} [${v.status.toUpperCase()}]: ${v.description}`)
      for (const e of v.evidence) lines.push(`      · ${e}`)
    }

    return textResult(lines.join("\n"), {
      metadata: {
        planId,
        verified,
        total: verifications.length,
        completed,
        partial,
        missing,
        failed,
        steps: verifications,
      },
    })
  })
}

// ============================================================================
// Tool Definition
// ============================================================================

export const VerifyPlanExecutionTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(VerifyPlanExecutionInput),
  execute,
  maxResultSizeChars: 10000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * verify_plan_execution 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为验证摘要，不会超阈值）。
 */
export const VerifyPlanExecutionToolV2: ToolV2<typeof VerifyPlanExecutionInput.Type, unknown> =
  toolDefinitionToV2(VerifyPlanExecutionTool, VerifyPlanExecutionInput)
