// @codepilot/core — Hook 模块类型定义
//
// 设计要点:
// - 14 HookEvent 保留原枚举值（兼容 Python 语义）
// - 8 HookDomain (transform 域): 14 事件按语义分组到 8 域
//   tool / session / compact / turn / prompt / agent / error / transform
// - HookResult 重新设计: 用 HookAction 判别联合替代 Python 多 bool 字段
//   (should_retry/retry_message → retry; override_input → modify_input;
//    review → review_required; cancel → cancel; context_modification → modify_context)
// - HookError 用 Schema.TaggedErrorClass，与 GitError/CommitGenError 一致
// - P1-8 增强: HookKind (transform/shell/prompt/agent) + ShellType (bash/powershell)
//   + HookCondition (if 过滤) + HookSemantics (once/async)

import { Schema, Effect } from "effect"

// ============================================================================
// HookEvent 枚举（14 种事件，对应 Python HookEvent）
// ============================================================================

/**
 * Hook 事件类型（14 种，对应 Python HookEvent enum）。
 *
 * 保留所有 14 个事件以兼容 Python 行为；执行时通过 EVENT_TO_DOMAIN
 * 映射到 8 个 transform 域进行路由分发。
 */
export enum HookEvent {
  // --- 工具调用（2）---
  ToolCallBefore = "tool_call_before",
  ToolCallAfter = "tool_call_after",
  // --- 单轮 / 会话（4）---
  TurnEnd = "turn_end",
  SessionStart = "session_start",
  SessionEnd = "session_end",
  SessionShutdown = "session_shutdown",
  // --- 错误（1）---
  Error = "error",
  // --- 压缩（2）---
  PreCompact = "pre_compact",
  PostCompact = "post_compact",
  // --- 用户输入（1）---
  UserPromptSubmit = "user_prompt_submit",
  // --- Agent 生命周期（4）---
  AgentStart = "agent_start",
  AgentEnd = "agent_end",
  AgentError = "agent_error",
  AgentAbort = "agent_abort",
}

/** 全部 HookEvent 值列表（用于校验）。 */
export const ALL_HOOK_EVENTS: ReadonlyArray<HookEvent> = Object.freeze([
  HookEvent.ToolCallBefore,
  HookEvent.ToolCallAfter,
  HookEvent.TurnEnd,
  HookEvent.SessionStart,
  HookEvent.SessionEnd,
  HookEvent.SessionShutdown,
  HookEvent.Error,
  HookEvent.PreCompact,
  HookEvent.PostCompact,
  HookEvent.UserPromptSubmit,
  HookEvent.AgentStart,
  HookEvent.AgentEnd,
  HookEvent.AgentError,
  HookEvent.AgentAbort,
])

// ============================================================================
// HookDomain — 8 个 transform 域
// ============================================================================

/**
 * Hook transform 域（8 个）。
 *
 * 14 个 HookEvent 按语义分组到 8 个域，Hook 注册时声明所属域，
 * Service 执行时按域过滤分发。这样：
 * - 减少注册样板（一个 hook 接收同域内所有事件）
 * - 简化路由表（8 域 vs 14 事件）
 * - 与 OpenCode v2 PluginCapabilities 的 9 个 hook 名近似（合并 pre/post_tool_use → tool）
 *
 * 8 域定义:
 * 1. tool      — 工具调用前后（tool_call_before + tool_call_after）
 * 2. session   — 会话生命周期（session_start + session_end + session_shutdown）
 * 3. compact   — 上下文压缩前后（pre_compact + post_compact）
 * 4. turn      — 单轮结束（turn_end）
 * 5. prompt    — 用户输入提交（user_prompt_submit）
 * 6. agent     — Agent 生命周期（agent_start + agent_end + agent_error + agent_abort）
 * 7. error     — 错误事件（error）
 * 8. transform — 通用数据转换（messages/tools/system_prompt，对应 OpenCode v2 transform_* hook）
 */
export type HookDomain =
  | "tool"
  | "session"
  | "compact"
  | "turn"
  | "prompt"
  | "agent"
  | "error"
  | "transform"

/** 全部 HookDomain 列表。 */
export const ALL_HOOK_DOMAINS: ReadonlyArray<HookDomain> = Object.freeze([
  "tool",
  "session",
  "compact",
  "turn",
  "prompt",
  "agent",
  "error",
  "transform",
])

/**
 * 14 事件 → 8 域映射表。
 *
 * Hook 执行时按此表查找事件所属域，再按域路由到已注册 hook。
 */
export const EVENT_TO_DOMAIN: Readonly<Record<HookEvent, HookDomain>> = Object.freeze({
  [HookEvent.ToolCallBefore]: "tool",
  [HookEvent.ToolCallAfter]: "tool",
  [HookEvent.SessionStart]: "session",
  [HookEvent.SessionEnd]: "session",
  [HookEvent.SessionShutdown]: "session",
  [HookEvent.PreCompact]: "compact",
  [HookEvent.PostCompact]: "compact",
  [HookEvent.TurnEnd]: "turn",
  [HookEvent.UserPromptSubmit]: "prompt",
  [HookEvent.AgentStart]: "agent",
  [HookEvent.AgentEnd]: "agent",
  [HookEvent.AgentError]: "agent",
  [HookEvent.AgentAbort]: "agent",
  [HookEvent.Error]: "error",
})

/** 将事件映射到所属域。未注册事件返回 null。 */
export function domainOf(event: HookEvent): HookDomain {
  return EVENT_TO_DOMAIN[event]
}

// ============================================================================
// HookError — 标签化错误（Schema.TaggedErrorClass）
// ============================================================================

/**
 * Hook 执行错误。
 *
 * - Execution: hook 抛异常或返回失败结果（对应 Python HookResult.success=False）
 * - NotFound: hook 名称未注册
 * - Registration: 注册参数非法（对应 Python validate 失败）
 * - Timeout: hook 执行超时
 */
export class HookError extends Schema.TaggedError<HookError>()("HookError", {
  message: Schema.String,
  hookName: Schema.optional(Schema.String),
  domain: Schema.optional(Schema.String),
  event: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {
  static execution(hookName: string, message: string, cause?: unknown): HookError {
    return new HookError({ message, hookName, cause })
  }
  static notFound(name: string): HookError {
    return new HookError({ message: `Hook not found: ${name}`, hookName: name })
  }
  static registration(name: string, message: string): HookError {
    return new HookError({ message, hookName: name })
  }
  static timeout(hookName: string, timeoutMs: number): HookError {
    return new HookError({
      message: `Hook timeout after ${timeoutMs}ms: ${hookName}`,
      hookName,
    })
  }
}

// ============================================================================
// HookAction — 判别联合（重新设计的 HookResult 核心）
// ============================================================================

/**
 * Hook 动作判别联合（替代 Python HookResult 多 bool 字段）。
 *
 * Python 原版字段映射:
 * - should_retry + retry_message       → { kind: "retry"; message }
 * - override_input                     → { kind: "modify_input"; input }
 * - context_modification               → { kind: "modify_context"; patch }
 * - review                             → { kind: "review_required"; reason }
 * - cancel                             → { kind: "cancel"; reason? }
 * - 无任何标志位 (success=True)        → { kind: "pass" }
 *
 * 短路语义: cancel / retry / modify_input / review_required 触发时停止执行后续 hook；
 * pass / modify_context 不短路，继续执行后续 hook（modify_context 累积合并 patch）。
 */
export type HookAction =
  | { readonly kind: "pass"; readonly output?: string }
  | { readonly kind: "cancel"; readonly reason?: string; readonly output?: string }
  | { readonly kind: "modify_input"; readonly input: Record<string, unknown>; readonly output?: string }
  | {
      readonly kind: "modify_context"
      readonly patch: Record<string, unknown>
      readonly output?: string
    }
  | { readonly kind: "retry"; readonly message: string; readonly output?: string }
  | { readonly kind: "review_required"; readonly reason: string; readonly output?: string }

/** 是否触发短路（停止后续 hook 执行）。 */
export function isShortCircuit(action: HookAction): boolean {
  return (
    action.kind === "cancel" ||
    action.kind === "retry" ||
    action.kind === "modify_input" ||
    action.kind === "review_required"
  )
}

/** 便捷构造器（对应 Python HookResult 各字段组合的常见形态）。 */
export const HookAction = {
  pass: (output?: string): HookAction => ({ kind: "pass", output }),
  cancel: (reason?: string, output?: string): HookAction => ({ kind: "cancel", reason, output }),
  modifyInput: (input: Record<string, unknown>, output?: string): HookAction => ({
    kind: "modify_input",
    input,
    output,
  }),
  modifyContext: (patch: Record<string, unknown>, output?: string): HookAction => ({
    kind: "modify_context",
    patch,
    output,
  }),
  retry: (message: string, output?: string): HookAction => ({ kind: "retry", message, output }),
  reviewRequired: (reason: string, output?: string): HookAction => ({
    kind: "review_required",
    reason,
    output,
  }),
}

// ============================================================================
// HookResult — hook 执行结果
// ============================================================================

/**
 * Hook 执行结果。
 *
 * Python HookResult 8 字段重新设计:
 * - success / output → 通过 Effect success/fail 表达；output 保留为可选
 * - should_retry / retry_message / override_input / review / cancel / context_modification
 *   → 统一收敛到 HookAction 判别联合
 *
 * 单 hook 的 Effect 失败（Effect.fail）会被 HookService 捕获并转为
 * `{ action: { kind: "pass" } }` + warning 日志（与 Python "禁止抛异常" 语义一致）。
 */
export interface HookResult {
  /** hook 名称（运行时由 Service 填充）。 */
  readonly hookName: string
  /** 触发事件（运行时由 Service 填充）。 */
  readonly event: HookEvent
  /** 所属域（运行时由 Service 填充）。 */
  readonly domain: HookDomain
  /** hook 输出的动作（核心字段）。 */
  readonly action: HookAction
}

// ============================================================================
// HookInput — hook 执行输入上下文
// ============================================================================

/**
 * Hook 执行输入（对应 Python on_event 的 context 参数）。
 *
 * 字段:
 * - event / domain: 触发事件与所属域
 * - toolName / path / arguments / result: 工具调用上下文（仅 tool 域有值）
 * - context: 通用上下文 bag（对应 Python context 的其他字段）
 */
export interface HookInput {
  readonly event: HookEvent
  readonly domain: HookDomain
  /** 工具名（仅 tool 域有值，对应 Python context["tool_name"]）。 */
  readonly toolName?: string
  /** 文件路径（仅 tool 域有值，对应 Python context["path"]）。 */
  readonly path?: string
  /** 工具参数（tool_call_before 有值，对应 Python context["arguments"]）。 */
  readonly arguments?: Record<string, unknown>
  /** 工具执行结果文本（tool_call_after 有值，对应 Python context["result"]）。 */
  readonly result?: string
  /** 通用上下文 bag（对应 Python context 的其他字段）。 */
  readonly context: Readonly<Record<string, unknown>>
}

// ============================================================================
// HookDef — hook 定义（注册接口）
// ============================================================================

/** Hook 名称校验模式（与 ToolName / PluginName 一致）。 */
export const HOOK_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/** 校验 hook 名称合法性。 */
export function validateHookName(name: string): boolean {
  return HOOK_NAME_PATTERN.test(name)
}

/** 默认 hook 优先级（数字小先执行）。 */
export const DEFAULT_HOOK_PRIORITY = 100

// ============================================================================
// P1-8: HookKind — hook 实现形式分类
// ============================================================================

/**
 * Hook 实现形式（P1-8）。
 *
 * - transform: plugin transform 形态（默认，向后兼容；通过 execute 函数实现）
 * - shell: 通过 shell 命令实现（bash / powershell，对应 spec 中的 "bash command hook"）
 * - prompt: prompt 域专用 hook（监听 UserPromptSubmit，对用户输入做消毒/注入/拦截）
 * - agent: agent 域专用 hook（监听 AgentStart/End/Error/Abort，对 agent 生命周期做反应）
 *
 * 注意: kind 仅描述实现形式与场景归类，不替代 domain 字段；domain 仍由 EVENT_TO_DOMAIN 路由。
 * - kind="prompt" 时建议 domain="prompt"
 * - kind="agent" 时建议 domain="agent"
 * - kind="shell" 时 domain 可为任意（按 events 字段触发）
 * - kind="transform"（默认）保持原有 plugin transform 语义
 */
export type HookKind = "transform" | "shell" | "prompt" | "agent"

// ============================================================================
// P1-8: ShellType — shell 命令类型
// ============================================================================

/**
 * Shell 命令类型（P1-8）。
 *
 * - bash: 类 Unix 系统默认（/bin/bash -c <command>）
 * - powershell: Windows 系统（powershell.exe -NoProfile -Command <command>）
 *
 * ShellType 仅在 HookKind="shell" 时生效；其他 kind 忽略此字段。
 */
export type ShellType = "bash" | "powershell"

// ============================================================================
// P1-8: HookCondition — if 条件过滤
// ============================================================================

/**
 * Hook 条件过滤（P1-8 的 `if` 语义，对应 spec 中的 if 条件过滤）。
 *
 * 所有字段都为 AND 关系；任一字段不匹配则跳过该 hook。
 * 字段为空/未指定表示不限制。
 *
 * 设计:
 * - 结构化字段（event/toolName/pathPattern）可序列化（配置文件场景）
 * - predicate 字段为运行时函数（代码注册场景，不可序列化）
 *
 * 与 HookDef.events 的关系:
 * - events 是粗粒度事件白名单（注册时确定）
 * - when 是细粒度条件（运行时基于 HookInput 判断）
 * - 两者叠加：events 先过滤 → when 再过滤
 */
export interface HookCondition {
  /** 事件过滤（与 events 互补；为空表示不限）。 */
  readonly event?: HookEvent | ReadonlyArray<HookEvent>
  /** 工具名过滤（仅 tool 域有效；字符串相等或数组包含）。 */
  readonly toolName?: string | ReadonlyArray<string>
  /**
   * 路径 glob 过滤（仅 tool 域有效；支持 * 和 ** 通配符）。
   * 如 "*.ts" 匹配所有 .ts 文件；"src/**" 匹配 src/ 下所有文件。
   */
  readonly pathPattern?: string
  /** 自定义断言（运行时函数；不可序列化；返回 false 跳过该 hook）。 */
  readonly predicate?: (input: HookInput) => boolean
}

// ============================================================================
// P1-8: HookSemantics — once / async 语义
// ============================================================================

/**
 * Hook 执行语义选项（P1-8）。
 *
 * 这些字段直接放在 HookDef 上（而非独立接口），保持 HookDef 单一入口。
 * 详见 HookDef.once / HookDef.async 字段说明。
 */
export interface HookSemantics {
  /**
   * once 语义：仅执行一次。
   *
   * HookServiceLive 内部维护 Ref<Set<hookName>>；首次执行后记录 name，
   * 后续触发直接跳过（返回 pass 结果）。适用于初始化、首次提示等场景。
   */
  readonly once?: boolean
  /**
   * async 语义：fire-and-forget。
   *
   * 通过 Effect.fork 在后台执行，不阻塞主流程；async hook 不参与短路
   * （其结果无法被同步等待）。适用于日志、通知、缓存预热等场景。
   *
   * 注意: async hook 即使返回 cancel/retry/modify_input 也不会触发短路。
   */
  readonly async?: boolean
}

/** 默认 shell 命令超时（毫秒，比普通 hook 更宽松）。 */
export const DEFAULT_SHELL_HOOK_TIMEOUT_MS = 30_000

/**
 * Hook 定义（注册接口）。
 *
 * 内置 LintHook / GitCommitHook 通过此接口注册（plugin transform 形态）。
 *
 * 字段:
 * - name: 唯一标识（与 Python BaseHook.name() 一致）
 * - domain: 所属 transform 域（8 选 1）
 * - events: 同域内仅在这些事件触发（不指定则全域事件都触发）
 * - priority: 优先级，数字小先执行（默认 100）
 * - timeoutMs: 单 hook 执行超时（默认 3000ms，对应 PluginManifest.hook_timeout_ms）
 * - execute: Effect 实现（接收 HookInput，返回 HookResult 或失败为 HookError）
 *
 * P1-8 新增字段:
 * - kind: hook 实现形式（默认 "transform"，向后兼容）
 * - when: if 条件过滤（结构化字段 + predicate，运行时基于 HookInput 判断）
 * - once: 仅执行一次（首次后跳过）
 * - async: fire-and-forget（Effect.fork，不阻塞主流程）
 * - command: shell 命令字符串（仅 kind="shell" 时有效）
 * - shell: shell 类型 bash/powershell（仅 kind="shell" 时有效）
 *
 * kind="shell" 时若未提供 execute，HookServiceLive 会用 command+shell 自动执行；
 * 若同时提供 execute，则 execute 优先（用户自定义执行逻辑）。
 */
export interface HookDef {
  readonly name: string
  readonly domain: HookDomain
  readonly events?: ReadonlyArray<HookEvent>
  readonly priority?: number
  readonly timeoutMs?: number
  readonly execute: (
    input: HookInput,
  ) => Effect.Effect<HookResult, HookError>
  /** P1-8: hook 实现形式（默认 "transform"，向后兼容）。 */
  readonly kind?: HookKind
  /** P1-8: if 条件过滤（对 events 过滤后的 hook 再次过滤）。 */
  readonly when?: HookCondition
  /** P1-8: once 语义（仅执行一次）。 */
  readonly once?: boolean
  /** P1-8: async 语义（fire-and-forget，不阻塞主流程）。 */
  readonly async?: boolean
  /** P1-8: shell 命令字符串（仅 kind="shell" 时有效）。 */
  readonly command?: string
  /** P1-8: shell 类型（仅 kind="shell" 时有效，默认按 process.platform 选择）。 */
  readonly shell?: ShellType
}

/** 默认 hook 超时（毫秒，对应 PluginManifest.hook_timeout_ms=3000）。 */
export const DEFAULT_HOOK_TIMEOUT_MS = 3000
