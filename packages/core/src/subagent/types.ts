// SubAgent 模块类型定义。
//
// - base.py: Subagent Protocol → SubAgentProtocol interface
// - orchestrator.py: SubAgentTask / SubAgentResult dataclass → readonly interface
// - tracker.py: RunInfo dataclass → readonly interface
//
// 全盘 Effect-TS（ADR-024）：
// - 所有数据类型为 readonly interface（对应 Python @dataclass）
// - 错误用 Schema.TaggedErrorClass（带 _tag 判别字段，支持 Effect.catchTag）
// - SubAgentProtocol 替代 Python Protocol（structural typing）
import { Data, Schema, type Effect, type Scope } from "effect"
import type { ToolRequirements } from "@codepilot/tool"
import type { CacheSafeParams } from "@codepilot/llm"

// ============================================================================
// 限额常量（对应 Python SubAgentTask 的 Field 默认值）
// ============================================================================

/** 子代理默认最大工具调用数（对应 Python max_tool_calls=10）。 */
export const DEFAULT_MAX_TOOL_CALLS = 10 as const

/** 子代理默认最大迭代数（对应 Python max_iterations=15）。 */
export const DEFAULT_MAX_ITERATIONS = 15 as const

/** 子代理默认上下文窗口 token 数（对应 Python max_context_tokens=32000）。 */
export const DEFAULT_MAX_CONTEXT_TOKENS = 32000 as const

/**
 * 默认只读工具集（对应 Python DEFAULT_READONLY_TOOLS）。
 *
 * 子代理默认只有只读权限，避免误修改文件。
 */
export const DEFAULT_READONLY_TOOLS: ReadonlyArray<string> = [
  "read_file",
  "list_files",
  "search_code",
  "web_fetch",
  "get_context",
]

/**
 * 默认子代理 system prompt（对应 Python _create_agent_loop 中的 fallback）。
 *
 * 不修改文件除非显式要求；保持简洁聚焦。
 */
export const DEFAULT_SUBAGENT_SYSTEM_PROMPT =
  "You are a subagent. Focus on the assigned task and provide " +
  "a concise, focused result. Use available tools as needed. " +
  "Do not modify files unless explicitly required."

/**
 * 研究子代理 system prompt（对应 Python research.py _RESEARCH_SYSTEM_PROMPT）。
 */
export const RESEARCH_SYSTEM_PROMPT =
  "You are a research subagent. Your job is to investigate the codebase " +
  "and answer questions concisely.\n\n" +
  "Use read-only tools (read_file, search_code, list_files, web_fetch) to " +
  "gather information. Do NOT modify any files.\n\n" +
  "When you have enough information, provide a focused answer. " +
  "Be concise and cite specific file paths and line numbers."

// ============================================================================
// 任务与结果（对应 Python SubAgentTask / SubAgentResult dataclass）
// ============================================================================

/**
 * 子代理任务定义（对应 Python SubAgentTask dataclass）。
 *
 * 由主 Agent 通过 spawn 工具构造，描述子代理需要执行的任务及其限额。
 */
export interface SubAgentTask {
  /** 任务描述（必填）。 */
  readonly task: string
  /** 自定义系统提示，空则使用 DEFAULT_SUBAGENT_SYSTEM_PROMPT。 */
  readonly systemPrompt?: string
  /**
   * 工具池限制（空=只读工具集 DEFAULT_READONLY_TOOLS）。
   * 对应 Python tool_names。
   */
  readonly toolNames?: ReadonlyArray<string>
  /** 最大工具调用数（默认 DEFAULT_MAX_TOOL_CALLS=10）。 */
  readonly maxToolCalls?: number
  /** 最大迭代数（默认 DEFAULT_MAX_ITERATIONS=15）。 */
  readonly maxIterations?: number
  /** 子代理上下文窗口 token 数（默认 DEFAULT_MAX_CONTEXT_TOKENS=32000）。 */
  readonly maxContextTokens?: number
  /**
   * 父 agent 的 prompt cache 安全参数（Task P1-5）。
   *
   * fork agent 时由父 agent 提取并注入，子 agent 用其构造 LLMRequest，
   * 确保 Anthropic 5min/1h ephemeral prompt cache 命中父的前缀。
   * 未提供时子 agent 用自身配置（无 cache 共享）。
   */
  readonly cacheSafeParams?: CacheSafeParams
}

/**
 * 子代理执行结果（对应 Python SubAgentResult dataclass）。
 *
 * spawn 总是返回此结构（内部错误被捕获并标记 success=false），
 * 与 Python 版语义一致。
 */
export interface SubAgentResult {
  /** 原始任务描述。 */
  readonly task: string
  /** 是否成功。 */
  readonly success: boolean
  /** 输出文本（成功时为最终回复，失败时为空串）。 */
  readonly output: string
  /** 错误信息（失败时填）。 */
  readonly error?: string
}

// ============================================================================
// SubAgentProtocol（对应 Python base.py Subagent Protocol）
// ============================================================================

/**
 * 子代理协议（对应 Python base.py Subagent Protocol）。
 *
 * 任何实现了 name + description + run 的对象都是子代理。
 * Python 用 Protocol（structural typing），TS 用 interface。
 */
export interface SubAgentProtocol {
  /** 子代理名称（唯一标识）。 */
  readonly name: string
  /** 子代理描述。 */
  readonly description: string
  /** 执行任务并返回结果文本（可能失败 SubAgentError）。 */
  readonly run: (task: string) => Effect.Effect<string, SubAgentError, ToolRequirements | Scope.Scope>
}

// ============================================================================
// RunInfo（对应 Python tracker.py RunInfo dataclass）
// ============================================================================

/**
 * 子代理运行快照（对应 Python RunInfo dataclass）。
 *
 * 由 ActiveTrackerService 维护，用于 UI 展示当前运行中的子代理。
 */
export interface RunInfo {
  /** 子代理名称（spawn 时生成的 subagent-XXXX）。 */
  readonly name: string
  /** 启动时间戳（Date.now() 毫秒）。 */
  readonly startedAt: number
}

// ============================================================================
// 错误类型
// ============================================================================

/**
 * 子代理错误（用 Effect.fail 抛出）。
 *
 * 注意：spawn 内部会捕获 agent loop 的错误并转为 SubAgentResult(success=false)，
 * 此错误类型用于配置错误或服务装配失败等不可恢复场景。
 *
 * Task 22 扩展：新增 teamId / agentId 可选字段，用于团队生命周期 + 消息传递
 * 场景下的错误定位（对应 langcli Team/SendMessage 错误上下文）。
 */
export class SubAgentError extends Schema.TaggedError<SubAgentError>()("SubAgentError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
  teamId: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
}) {}
