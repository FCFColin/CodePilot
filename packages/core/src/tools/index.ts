// Builtin tools (moved from @codepilot/tool/src/builtin/)
// 7 basic tools: bash, edit, read, write, glob, grep, fetch
// Plus html-to-markdown utility
// Plus LSP tool (Task P0-3): 9 LSP code-intelligence operations
import { Effect, Layer } from "effect"
import { allBuiltinsV2 } from "./builtin"
import { LocationRegistry, LocationRegistryError, PROCESS_LOCATION } from "./registry/location-registry"

export { BashTool, BashToolV2 } from "./builtin/shell"
export { EditTool, EditToolV2 } from "./builtin/edit"
export { FetchTool, FetchToolV2 } from "./builtin/fetch"
export { GlobTool, GlobToolV2 } from "./builtin/glob"
export { GrepTool, GrepToolV2 } from "./builtin/grep"
export { ReadTool, ReadToolV2 } from "./builtin/read"
export { WriteTool, WriteToolV2 } from "./builtin/write"
// LSP 工具（Task P0-3）: 9 种代码智能操作。
// LspManagerService / LspManagerLive / 类型等由 core/src/index.ts → ./lsp 直接导出，
// 避免与本文件重复导出冲突。
export { LspTool, LspToolV2 } from "./lsp"

// ---------------------------------------------------------------------------
// V2 Builtin Tools Layer — 注册 allBuiltinsV2 到 LocationRegistry（Task 8）
// ---------------------------------------------------------------------------

/**
 * V2 builtin 工具注册 Layer — 将 8 个 V2 ToolV2 注册到 LocationRegistry。
 *
 * Task 1.7 (codebase-deep-slim-v2): V1 BuiltinToolsLayer 已删除，本 Layer 是 builtin
 * 工具的唯一注册路径。SessionRunner 通过 LocationRegistry.list() 获取工具列表。
 *
 * 依赖：LocationRegistry（由调用方 provide LocationRegistryLive 满足）
 */
export const BuiltinToolsV2Layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* LocationRegistry
    for (const tool of allBuiltinsV2) {
      yield* registry.register(PROCESS_LOCATION, tool)
    }
  }),
)

// Advanced tools — web_search, web_fetch, todo, mcp, skill, subagent, memory, repomap, task, ask_user_question

import { McpClientService } from "@codepilot/mcp"
import { MemoryService } from "../memory"
import { QuestionService } from "@codepilot/tool"
import { RepoMapService } from "../repomap"
import { ActiveTrackerService, SubAgentService } from "../subagent/service"
import { SchedulerService } from "../scheduler"
import { AskUserQuestionToolDeps, makeAskUserQuestionToolV2 } from "./ask-user-question"
import { MemoryToolDeps, makeMemoryToolV2 } from "./memory"
import { McpToolDeps, makeMcpToolV2 } from "./mcp"
import { RepoMapToolDeps, makeRepoMapToolV2 } from "./repomap"
// Task 2.4: SkillToolService 已合并入 SkillService; skill 工具直接消费 canonical SkillService
import { SkillService, SkillError as CanonicalSkillError } from "../skill"
import {
  SkillToolDeps,
  makeSkillToolV2,
} from "./skill"
import { SubagentToolDeps, makeSubagentToolV2 } from "./subagent"
import { TaskToolDeps, makeTaskToolV2 } from "./task"
import { TodoToolV2 } from "./todo"
import { WebFetchToolV2 } from "./builtin/fetch"
import { WebSearchToolV2 } from "./web_search"
import type { ToolV2 } from "@codepilot/tool"

// ---------------------------------------------------------------------------
// 直接导出每个工具（实现 + 工厂函数）
// ---------------------------------------------------------------------------

export { WebSearchTool, WebSearchToolV2 } from "./web_search"
export { WebFetchTool, WebFetchToolV2 } from "./builtin/fetch"
export { TodoTool, TodoToolV2, clearAllTodos } from "./todo"
// McpToolDeps / makeMcpTool 由 @codepilot/mcp 导出, 此处不再重复导出避免冲突
// 如需直接从 tools 模块导入, 使用 import { makeMcpTool } from "@codepilot/mcp"
// V2 版本（makeMcpToolV2）从 ./mcp 导出（Task 16）
export { makeMcpToolV2, type McpToolDeps } from "./mcp"
export {
  makeSkillTool,
  makeSkillToolV2,
  type SkillToolDeps,
  SkillToolError,
} from "./skill"
export { makeSubagentTool, makeSubagentToolV2, type SubagentToolDeps } from "./subagent"
export { makeMemoryTool, makeMemoryToolV2, type MemoryToolDeps } from "./memory"
export { makeRepoMapTool, makeRepoMapToolV2, type RepoMapToolDeps } from "./repomap"
export { makeTaskTool, makeTaskToolV2, type TaskToolDeps } from "./task"
export { makeAskUserQuestionTool, makeAskUserQuestionToolV2, type AskUserQuestionToolDeps } from "./ask-user-question"

// ---------------------------------------------------------------------------
// V2 高级工具 Layer — 注册 10 个 V2 ToolV2 到 LocationRegistry
// ---------------------------------------------------------------------------

/**
 * 全部 6 个服务依赖工具所需的 Service 实例集合（V2 工厂函数共用）。
 *
 * 每项为对应 Service 的 `Tag.Service` 类型（即 Service 接口实现）。
 * 由 Layer 装配阶段提供，注入到 V2 工厂函数构造完整 ToolV2。
 */
export interface AdvancedToolDeps {
  readonly mcp: McpToolDeps["client"]
  readonly skill: SkillToolDeps
  readonly subagent: SubagentToolDeps["subagent"]
  readonly tracker: SubagentToolDeps["tracker"]
  readonly memory: MemoryToolDeps["memory"]
  readonly repomap: RepoMapToolDeps["repomap"]
  readonly scheduler: TaskToolDeps["scheduler"]
  readonly questionService: AskUserQuestionToolDeps["questionService"]
}

/**
 * 构造全部 10 个 V2 高级工具（3 自包含 + 7 服务依赖）。
 *
 * @param deps 7 个 Service 实例（仅服务依赖工具使用）
 * @returns 10 个 ToolV2 数组
 */
export const makeAllAdvancedToolsV2 = (deps: AdvancedToolDeps): ReadonlyArray<ToolV2> => [
  WebSearchToolV2,
  WebFetchToolV2,
  TodoToolV2,
  makeMcpToolV2({ client: deps.mcp }),
  makeSkillToolV2(deps.skill),
  makeSubagentToolV2({ subagent: deps.subagent, tracker: deps.tracker }),
  makeMemoryToolV2({ memory: deps.memory }),
  makeRepoMapToolV2({ repomap: deps.repomap }),
  makeTaskToolV2({ scheduler: deps.scheduler }),
  makeAskUserQuestionToolV2({ questionService: deps.questionService }),
]

/** Skill 工具回调（Task 2.4: 替代原 SkillToolServiceLiveDeps）。 */
export interface SkillToolCallbacks {
  readonly readFile: (path: string) => Effect.Effect<string, CanonicalSkillError>
  readonly yamlParse: (text: string) => unknown
}

/**
 * 注册全部 10 个 V2 高级工具到 LocationRegistry（Task 1.7 / codebase-deep-slim-v2）。
 *
 * Task 2.4: AdvancedToolsV2Layer 改为工厂函数 makeAdvancedToolsV2Layer(skillCallbacks)，
 * 直接消费 canonical SkillService（原 SkillToolService Tag 已合并）。
 *
 * 此 Layer 依赖 8 个 Service Tag（调用方需先提供对应 Live Layer）：
 * - LocationRegistry（注册目标）
 * - McpClientService（mcp 工具依赖）
 * - SkillService（canonical skill 服务；skill 工具直接消费）
 * - SubAgentService + ActiveTrackerService（subagent 工具依赖）
 * - MemoryService（memory 工具依赖）
 * - RepoMapService（repomap 工具依赖）
 * - SchedulerService（task 工具依赖）
 * - QuestionService（ask_user_question 工具依赖）
 *
 * 与原 V1 AdvancedToolsLayer 的区别：注册目标是 LocationRegistry（V2）而非
 * ToolRegistryService（V1）；工具构造用 makeXxxToolV2 工厂而非 makeXxxTool。
 *
 * 历史背景: V1 AdvancedToolsLayer 已删除（Task 1.7），本 Layer 是高级工具的唯一注册路径。
 */
export const makeAdvancedToolsV2Layer = (
  skillCallbacks: SkillToolCallbacks,
): Layer.Layer<never, LocationRegistryError, LocationRegistry | McpClientService | SkillService | SubAgentService | ActiveTrackerService | MemoryService | RepoMapService | SchedulerService | QuestionService> =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* LocationRegistry
      const mcp = yield* McpClientService
      const canonical = yield* SkillService
      const subagent = yield* SubAgentService
      const tracker = yield* ActiveTrackerService
      const memory = yield* MemoryService
      const repomap = yield* RepoMapService
      const scheduler = yield* SchedulerService
      const questionService = yield* QuestionService

      // Task 2.4: skill 工具直接消费 canonical SkillService + 回调
      const skill: SkillToolDeps = {
        canonical,
        readFile: skillCallbacks.readFile,
        yamlParse: skillCallbacks.yamlParse,
      }
      const deps: AdvancedToolDeps = {
        mcp,
        skill,
        subagent,
        tracker,
        memory,
        repomap,
        scheduler,
        questionService,
      }
      const allTools = makeAllAdvancedToolsV2(deps)
      for (const tool of allTools) {
        yield* registry.register(PROCESS_LOCATION, tool)
      }
    }),
  )

// ---------------------------------------------------------------------------
// 扩展工具集合（14 个自包含 V2 工具，无需 Service 注入）
// ---------------------------------------------------------------------------

import { NotebookEditToolV2 } from "./notebook-edit"
import { PowerShellToolV2 } from "./builtin/shell"
import { EnterPlanModeToolV2, ExitPlanModeToolV2 } from "./plan-mode"
import { EnterWorktreeToolV2, ExitWorktreeToolV2 } from "./worktree"
import { ListMcpResourcesToolV2, ReadMcpResourceToolV2, McpAuthToolV2 } from "./mcp-resources"
import { VerifyPlanExecutionToolV2 } from "./verify"
import { CtxInspectToolV2 } from "./ctx-inspect"
import { SnipToolV2 } from "./snip"
import { WorkflowToolV2 } from "./workflow"
import { SleepToolV2 } from "./sleep"
import { WebBrowserToolV2 } from "./web-browser"

// V2 re-exports（Task 16: 迁移到 Tool.make 工厂）
export { NotebookEditToolV2 } from "./notebook-edit"
export { PowerShellToolV2 } from "./builtin/shell"
export { EnterPlanModeToolV2, ExitPlanModeToolV2 } from "./plan-mode"
export { EnterWorktreeToolV2, ExitWorktreeToolV2 } from "./worktree"
export {
  ListMcpResourcesToolV2,
  ReadMcpResourceToolV2,
  McpAuthToolV2,
} from "./mcp-resources"
export { VerifyPlanExecutionToolV2 } from "./verify"
export { CtxInspectToolV2 } from "./ctx-inspect"
export { SnipToolV2 } from "./snip"
export { WorkflowToolV2 } from "./workflow"
export { SleepToolV2 } from "./sleep"
export { WebBrowserToolV2 } from "./web-browser"

/**
 * 全部 14 个 V2 扩展工具集合 — 自包含，无需 Service 注入。
 *
 * 包含: notebook_edit / power_shell / enter_plan_mode / exit_plan_mode
 *       / enter_worktree / exit_worktree / list_mcp_resources
 *       / read_mcp_resource / mcp_auth / verify_plan_execution
 *       / ctx_inspect / snip / workflow / sleep / web_browser
 */
export const allExtendedToolsV2: ReadonlyArray<ToolV2> = [
  NotebookEditToolV2,
  PowerShellToolV2,
  EnterPlanModeToolV2,
  ExitPlanModeToolV2,
  EnterWorktreeToolV2,
  ExitWorktreeToolV2,
  ListMcpResourcesToolV2,
  ReadMcpResourceToolV2,
  McpAuthToolV2,
  VerifyPlanExecutionToolV2,
  CtxInspectToolV2,
  SnipToolV2,
  WorkflowToolV2,
  SleepToolV2,
  WebBrowserToolV2,
]

/**
 * 注册全部 14 个 V2 扩展工具到 LocationRegistry（Task 1.7 / codebase-deep-slim-v2）。
 *
 * 这些工具均为自包含（无外部 Service 依赖），可直接注册。
 * 与原 V1 ExtendedToolsLayer 的区别：注册目标是 LocationRegistry（V2）而非
 * ToolRegistryService（V1）。
 *
 * 历史背景: V1 ExtendedToolsLayer 已删除（Task 1.7），本 Layer 是扩展工具的唯一注册路径。
 */
export const ExtendedToolsV2Layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* LocationRegistry
    for (const tool of allExtendedToolsV2) {
      yield* registry.register(PROCESS_LOCATION, tool)
    }
  }),
)

// 多智能体工具（Task 26: 5 个 V2 ToolV2，通过 LocationRegistry 注册）
export * from "./multi-agent"

// Task P1-3: ToolSearchService — 延迟工具检索（MCP defer_loading / auto:N 阈值）
export * from "./tool-search"
