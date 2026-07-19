import { Effect } from "effect"
import { randomUUID } from "node:crypto"
import { promises as fs } from "node:fs"
import os from "node:os"
import path from "node:path"
import { WorkflowInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * workflow tool — 触发或查询工作流（P4-3 / P0-9 真实执行引擎）。
 *
 * 设计范围（保守且实用）：
 * - workflow 是 agent 调用的工具，不自行启动 sub-agent 循环（避免与 AgentLoop 递归）。
 * - "执行"= 解析 definition → DAG 拓扑排序 → 持久化 run → 返回有序 step 列表，
 *   agent 看到列表后按顺序自行推进每步的 prompt。
 * - 取消 = 标记 run 为 cancelled；agent 在步骤间通过 `workflow get` 检查并中止。
 *
 * 持久化：JSON 文件落盘到 ~/.codepilot/workflows/{id}.json（不修改 DB schema，
 * 符合 AGENTS.md "Ask before modifying database schema" 约束）。
 *
 * 状态机：running → cancelled（cancel action） / completed / failed。
 *   - running：run 创建后初始状态，agent 正在按拓扑顺序推进步骤。
 *   - cancelled：通过 cancel action 标记，agent 应停止推进。
 *   - completed/failed：当前 schema 无 update action 驱动，留作未来扩展
 *     （需新增 action=update 携带 stepId/status 才能转换）。
 *   - executing_step 中间态暂未引入：没有 action 来标记"当前执行到哪一步"，
 *     引入会是死代码；agent 自行跟踪进度，tool 仅提供有序 step 列表。
 */

export const name = "workflow"

export const description = `Trigger or query a workflow. Actions: run (parse a definition into an ordered step list and persist the run), list (show all persisted workflow runs), get (retrieve a run by id with full step detail), cancel (mark a running workflow as cancelled). Workflows persist to ~/.codepilot/workflows/ as JSON files. The 'run' action does NOT execute steps itself — it returns a topologically-sorted step list; the caller processes each step's prompt in order, checking 'workflow get' between steps to detect cancellation. Definitions may be JSON (array of {name,prompt,dependsOn?}) or markdown (## name > dep1,dep2\\nprompt body). Alternatively pass 'steps' as a string array for a simple linear chain.`

type WorkflowInputType = typeof WorkflowInput.Type

// ============================================================================
// 类型定义
// ============================================================================

/** 工作流单步定义。 */
export interface WorkflowStep {
  readonly name: string
  readonly prompt: string
  /** 依赖的步骤名列表；必须在 steps 中存在，否则拓扑排序失败。 */
  readonly dependsOn: readonly string[]
}

/** 工作流运行状态。 */
export type WorkflowStatus = "running" | "completed" | "cancelled" | "failed"

/** 持久化的工作流运行记录。 */
export interface WorkflowRun {
  readonly id: string
  /** 原始 definition 文本（用于审计/展示）。 */
  readonly definition: string
  /** 解析后的步骤列表（已拓扑排序）。 */
  readonly steps: readonly WorkflowStep[]
  readonly status: WorkflowStatus
  readonly startedAt: number
  readonly finishedAt?: number
}

// ============================================================================
// ID 生成
// ============================================================================

const nextId = (): string => `wf-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`

/** 校验 run ID 格式，防止路径遍历（ID 由 nextId 生成，仅含 [a-z0-9-]）。 */
function isValidId(id: string): boolean {
  return /^wf-[a-z0-9-]+$/i.test(id)
}

const decodeInput = makeDecoder(name, WorkflowInput)

// ============================================================================
// 持久化目录解析
// ============================================================================

/**
 * 测试覆盖钩子：设置后 getWorkflowsDir() 返回此目录，忽略 env/homedir。
 * 生产代码不调用。测试通过此函数隔离 workflow 文件到临时目录。
 */
let testOverrideDir: string | undefined
export const _setWorkflowsDirForTest = (dir: string | undefined): void => {
  testOverrideDir = dir
}

function getWorkflowsDir(): string {
  if (testOverrideDir) return testOverrideDir
  const home = process.env.CODEPILOT_HOME ?? os.homedir()
  return path.join(home, ".codepilot", "workflows")
}

// ============================================================================
// 步骤解析 — parseDefinition / parseStepsFromArray
// ============================================================================

/**
 * 解析 definition 字符串为步骤列表。
 *
 * 支持两种格式：
 * 1. JSON 数组（或单对象）：每项为 { name: string, prompt: string, dependsOn?: string[] }
 *    - 若开头为 `[` 或 `{` 视为 JSON。
 * 2. Markdown 风格：
 *    ```
 *    ## setup
 *    Initialize the project
 *
 *    ## build > setup
 *    Build the project
 *
 *    ## test > build,setup
 *    Run all tests
 *    ```
 *    - `## <name>` 或 `## <name> > <dep1>,<dep2>` 起始一个步骤
 *    - 后续非空行（直到下一个 `##`）合并为 prompt（trim 首尾空白）
 *    - 空行分隔可选
 *
 * 解析失败（JSON 错误 / 无步骤 / 字段缺失）返回 ToolError.validation。
 */
export function parseDefinition(
  definition: string,
): Effect.Effect<WorkflowStep[], ToolError> {
  return Effect.gen(function* () {
    const trimmed = definition.trim()
    if (!trimmed) {
      return yield* Effect.fail(
        ToolError.validation(name, "definition is empty"),
      )
    }

    // --- JSON 分支 ---
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const parsed = yield* Effect.try({
        try: () => JSON.parse(trimmed),
        catch: (e) =>
          ToolError.validation(name, `Invalid JSON definition: ${String(e)}`),
      })
      const arr: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
      const steps: WorkflowStep[] = []
      for (const item of arr) {
        if (
          typeof item !== "object" ||
          item === null ||
          typeof (item as any).name !== "string" ||
          typeof (item as any).prompt !== "string"
        ) {
          return yield* Effect.fail(
            ToolError.validation(
              name,
              "JSON step must have 'name' and 'prompt' string fields",
            ),
          )
        }
        const rawDeps = (item as any).dependsOn
        const deps = Array.isArray(rawDeps)
          ? rawDeps.filter((d: unknown): d is string => typeof d === "string")
          : []
        steps.push({
          name: (item as any).name,
          prompt: (item as any).prompt,
          dependsOn: deps,
        })
      }
      if (steps.length === 0) {
        return yield* Effect.fail(
          ToolError.validation(name, "JSON definition contains no steps"),
        )
      }
      return steps
    }

    // --- Markdown 风格分支 ---
    const steps: WorkflowStep[] = []
    const lines = trimmed.split(/\r?\n/)
    let current: { name: string; promptLines: string[]; deps: string[] } | null = null
    const flush = (): void => {
      if (current) {
        const prompt = current.promptLines.join("\n").trim()
        steps.push({
          name: current.name,
          prompt: prompt || `(no prompt for step ${current.name})`,
          dependsOn: current.deps,
        })
        current = null
      }
    }
    for (const raw of lines) {
      const line = raw.trimEnd()
      const headerMatch = /^##\s+(.+?)\s*$/.exec(line)
      if (headerMatch) {
        flush()
        const header = headerMatch[1].trim()
        const gtIdx = header.indexOf(">")
        let stepName = header
        let deps: string[] = []
        if (gtIdx >= 0) {
          stepName = header.slice(0, gtIdx).trim()
          deps = header
            .slice(gtIdx + 1)
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
        }
        if (!stepName) {
          // header 解析失败：交由外层校验
          current = { name: "", promptLines: [], deps }
        } else {
          current = { name: stepName, promptLines: [], deps }
        }
        continue
      }
      if (current) {
        current.promptLines.push(line)
      }
    }
    flush()
    if (steps.length === 0) {
      return yield* Effect.fail(
        ToolError.validation(
          name,
          "No steps found in definition (use '## name' headers or JSON array)",
        ),
      )
    }
    const emptyName = steps.find((s) => !s.name)
    if (emptyName) {
      return yield* Effect.fail(
        ToolError.validation(name, "Step with empty name detected in definition"),
      )
    }
    return steps
  })
}

/**
 * 将字符串数组转为线性链步骤：第 i 步依赖第 i-1 步。
 * 步骤名自动生成 `step-1`, `step-2`, ...
 */
export function parseStepsFromArray(steps: readonly string[]): WorkflowStep[] {
  return steps.map((prompt, i) => ({
    name: `step-${i + 1}`,
    prompt,
    dependsOn: i > 0 ? [`step-${i}`] : [],
  }))
}

// ============================================================================
// DAG 拓扑排序 — Kahn's algorithm
// ============================================================================

/**
 * 基于步骤的 dependsOn 字段执行 DAG 拓扑排序（Kahn's algorithm）。
 *
 * 错误情况：
 * - 任一 step.dependsOn 引用不存在的步骤名 → ToolError.validation
 * - 检测到环（拓扑结果未覆盖全部步骤）→ ToolError.validation
 *
 * 同层（in-degree=0）步骤按输入顺序出队，保证输出稳定。
 */
export function topologicalSort(
  steps: readonly WorkflowStep[],
): Effect.Effect<WorkflowStep[], ToolError> {
  return Effect.gen(function* () {
    if (steps.length === 0) return []

    const byName = new Map<string, WorkflowStep>()
    for (const s of steps) {
      if (byName.has(s.name)) {
        return yield* Effect.fail(
          ToolError.validation(name, `Duplicate step name: "${s.name}"`),
        )
      }
      byName.set(s.name, s)
    }

    // 校验依赖存在性
    for (const s of steps) {
      for (const dep of s.dependsOn) {
        if (!byName.has(dep)) {
          return yield* Effect.fail(
            ToolError.validation(
              name,
              `Step "${s.name}" depends on unknown step "${dep}"`,
            ),
          )
        }
      }
      // 自环检测
      if (s.dependsOn.includes(s.name)) {
        return yield* Effect.fail(
          ToolError.validation(name, `Step "${s.name}" depends on itself`),
        )
      }
    }

    // 计算入度 + 反向邻接表（依赖者列表）
    const inDegree = new Map<string, number>()
    const dependents = new Map<string, string[]>()
    for (const s of steps) {
      inDegree.set(s.name, s.dependsOn.length)
      dependents.set(s.name, [])
    }
    for (const s of steps) {
      for (const dep of s.dependsOn) {
        dependents.get(dep)!.push(s.name)
      }
    }

    // 入度为 0 的节点入队（按输入顺序，保证稳定排序）
    const queue: string[] = []
    for (const s of steps) {
      if ((inDegree.get(s.name) ?? 0) === 0) queue.push(s.name)
    }

    const ordered: WorkflowStep[] = []
    while (queue.length > 0) {
      const n = queue.shift()!
      ordered.push(byName.get(n)!)
      for (const dep of dependents.get(n)!) {
        const newDeg = (inDegree.get(dep) ?? 0) - 1
        inDegree.set(dep, newDeg)
        if (newDeg === 0) queue.push(dep)
      }
    }

    if (ordered.length !== steps.length) {
      const remaining = steps
        .filter((s) => !ordered.find((o) => o.name === s.name))
        .map((s) => s.name)
      return yield* Effect.fail(
        ToolError.validation(
          name,
          `Cycle detected in workflow; steps involved: ${remaining.join(", ")}`,
        ),
      )
    }
    return ordered
  })
}

// ============================================================================
// 持久化 — persistRun / loadRun / loadAllRuns / cancelRun
// ============================================================================

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
}

/** 写 run 到 ~/.codepilot/workflows/{id}.json。 */
export function persistRun(run: WorkflowRun): Effect.Effect<void, ToolError> {
  return Effect.tryPromise({
    try: async () => {
      const dir = getWorkflowsDir()
      await ensureDir(dir)
      const filePath = path.join(dir, `${run.id}.json`)
      await fs.writeFile(filePath, JSON.stringify(run, null, 2), "utf8")
    },
    catch: (e) =>
      ToolError.execution(name, `Failed to persist workflow run: ${String(e)}`, e),
  })
}

/** 读取单个 run。文件不存在 → ToolError.execution("Workflow not found")。 */
export function loadRun(id: string): Effect.Effect<WorkflowRun, ToolError> {
  return Effect.gen(function* () {
    if (!isValidId(id)) {
      return yield* Effect.fail(
        ToolError.validation(name, `Invalid workflow id: ${id}`),
      )
    }
    const filePath = path.join(getWorkflowsDir(), `${id}.json`)
    const content = yield* Effect.tryPromise({
      try: async () => fs.readFile(filePath, "utf8"),
      catch: (e) => {
        const code = (e as NodeJS.ErrnoException).code
        if (code === "ENOENT") {
          return ToolError.execution(name, `Workflow not found: ${id}`)
        }
        return ToolError.execution(name, `Failed to read workflow: ${String(e)}`, e)
      },
    })
    return yield* Effect.try({
      try: () => JSON.parse(content) as WorkflowRun,
      catch: (e) =>
        ToolError.execution(name, `Corrupt workflow file: ${String(e)}`, e),
    })
  })
}

/** 列出所有 run（按 startedAt 升序）。目录不存在视为空列表。 */
export function loadAllRuns(): Effect.Effect<WorkflowRun[], ToolError> {
  return Effect.tryPromise({
    try: async () => {
      const dir = getWorkflowsDir()
      let entries: string[]
      try {
        entries = await fs.readdir(dir)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return []
        throw e
      }
      const runs: WorkflowRun[] = []
      for (const entry of entries) {
        if (!entry.endsWith(".json")) continue
        const filePath = path.join(dir, entry)
        try {
          const content = await fs.readFile(filePath, "utf8")
          runs.push(JSON.parse(content) as WorkflowRun)
        } catch {
          // 跳过损坏文件，不影响列表
        }
      }
      runs.sort((a, b) => a.startedAt - b.startedAt)
      return runs
    },
    catch: (e) =>
      ToolError.execution(name, `Failed to list workflows: ${String(e)}`, e),
  })
}

/**
 * 标记 run 为 cancelled。
 * 已处于终态（completed/cancelled/failed）→ ToolError.execution。
 */
export function cancelRun(id: string): Effect.Effect<WorkflowRun, ToolError> {
  return Effect.gen(function* () {
    const run = yield* loadRun(id)
    if (run.status !== "running") {
      return yield* Effect.fail(
        ToolError.execution(
          name,
          `Workflow ${id} is already ${run.status} (cannot cancel)`,
        ),
      )
    }
    const cancelled: WorkflowRun = {
      ...run,
      status: "cancelled",
      finishedAt: Date.now(),
    }
    yield* persistRun(cancelled)
    return cancelled
  })
}

// ============================================================================
// 输出格式化
// ============================================================================

function formatStepList(steps: readonly WorkflowStep[]): string {
  if (steps.length === 0) return "  (no steps)"
  return steps
    .map((s, i) => {
      const depStr = s.dependsOn.length > 0 ? ` (depends on: ${s.dependsOn.join(", ")})` : ""
      const promptPreview =
        s.prompt.length > 80 ? `${s.prompt.slice(0, 77)}...` : s.prompt
      return `  ${i + 1}. ${s.name}${depStr}\n     prompt: ${promptPreview}`
    })
    .join("\n")
}

function formatRunSummary(run: WorkflowRun): string {
  const stepNames = run.steps.map((s) => s.name).join(" → ")
  const defPreview =
    run.definition.length > 60
      ? `${run.definition.slice(0, 57)}...`
      : run.definition
  return `  ${run.id} [${run.status}] ${stepNames}\n     definition: ${defPreview}`
}

function formatRunDetail(run: WorkflowRun): string {
  const started = new Date(run.startedAt).toISOString()
  const finished = run.finishedAt ? new Date(run.finishedAt).toISOString() : "(ongoing)"
  return [
    `Workflow: ${run.id}`,
    `Status: ${run.status}`,
    `Started: ${started}`,
    `Finished: ${finished}`,
    ``,
    `Steps (topological order):`,
    formatStepList(run.steps),
    ``,
    `Definition:`,
    run.definition,
  ].join("\n")
}

// ============================================================================
// Action 实现
// ============================================================================

function runAction(input: WorkflowInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const hasDef = !!input.definition && input.definition.trim().length > 0
    const hasSteps = !!input.steps && input.steps.length > 0
    if (!hasDef && !hasSteps) {
      return yield* Effect.fail(
        ToolError.validation(
          name,
          "action=run requires 'definition' (string) or 'steps' (string[]) parameter",
        ),
      )
    }

    // 解析步骤：优先 definition，其次 steps 数组
    let rawSteps: WorkflowStep[]
    let definitionText: string
    if (hasDef) {
      definitionText = input.definition!.trim()
      rawSteps = yield* parseDefinition(definitionText)
    } else {
      definitionText = `(from steps array: ${input.steps!.length} item(s))`
      rawSteps = parseStepsFromArray(input.steps!)
    }

    // 拓扑排序（含 DAG 校验）
    const ordered = yield* topologicalSort(rawSteps)

    // 构造并持久化 run
    const id = nextId()
    const run: WorkflowRun = {
      id,
      definition: definitionText,
      steps: ordered,
      status: "running",
      startedAt: Date.now(),
    }
    yield* persistRun(run)

    // 返回有序 step 列表给 agent；agent 按序推进每步 prompt
    const body = [
      `Workflow started: ${id}`,
      ``,
      `Steps (topological order — process in this order):`,
      formatStepList(ordered),
      ``,
      `To execute: for each step in the listed order, treat its prompt as a sub-task and complete it before moving to the next. Between steps, call \`workflow get\` with this id to check for cancellation. Call \`workflow cancel\` to abort.`,
    ].join("\n")
    return textResult(body, {
      metadata: { action: "run", id, status: "running", stepCount: ordered.length },
    })
  })
}

function listAction(): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const runs = yield* loadAllRuns()
    if (runs.length === 0) {
      return textResult("No workflow runs.", {
        metadata: { action: "list", count: 0 },
      })
    }
    const lines = runs.map(formatRunSummary).join("\n")
    return textResult(`Workflow runs (${runs.length}):\n${lines}`, {
      metadata: { action: "list", count: runs.length },
    })
  })
}

function getAction(input: WorkflowInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.workflowId) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=get requires 'workflowId' parameter"),
      )
    }
    const run = yield* loadRun(input.workflowId)
    return textResult(formatRunDetail(run), {
      metadata: { action: "get", run },
    })
  })
}

function cancelAction(input: WorkflowInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.workflowId) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=cancel requires 'workflowId' parameter"),
      )
    }
    const cancelled = yield* cancelRun(input.workflowId)
    return textResult(
      `Workflow cancelled: ${input.workflowId}\n\nStatus: ${cancelled.status}\nFinished: ${cancelled.finishedAt ? new Date(cancelled.finishedAt).toISOString() : "n/a"}`,
      { metadata: { action: "cancel", id: input.workflowId, status: cancelled.status } },
    )
  })
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    switch (input.action) {
      case "run":
        return yield* runAction(input)
      case "list":
        return yield* listAction()
      case "get":
        return yield* getAction(input)
      case "cancel":
        return yield* cancelAction(input)
      default:
        return yield* Effect.fail(
          ToolError.validation(name, `Unsupported action: ${input.action}`),
        )
    }
  })
}

export const WorkflowTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(WorkflowInput),
  execute,
  maxResultSizeChars: 10000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * workflow 工具 V2 实例（opaque ToolV2）。
 *
 * P0-9 起为真实执行引擎：解析 definition → DAG 拓扑排序 → 文件持久化
 * （~/.codepilot/workflows/{id}.json）→ 返回有序 step 列表。不再使用
 * 进程级 Ref.Map，run/list/get/cancel 全部基于文件持久化。
 *
 * 未集成 ManagedFiles（output 为 step 列表摘要，不会超阈值）。
 */
export const WorkflowToolV2: ToolV2<typeof WorkflowInput.Type, unknown> =
  toolDefinitionToV2(WorkflowTool, WorkflowInput)
