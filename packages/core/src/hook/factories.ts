// @codepilot/core — Hook 工厂函数（P1-8）
//
// 设计要点:
// - 提供 shellHook() / promptHook() / agentHook() 三个便利构造器
//   对应 spec 中的 "bash command hook + prompt hook + agent hook 三种类型"
// - shellHook(): 自动生成 execute（调用 runShellHook），用户只需提供 command + shell
// - promptHook(): 强制 domain="prompt"，监听 UserPromptSubmit
// - agentHook(): 强制 domain="agent"，监听 agent 事件（默认全部 4 个）
// - 所有工厂函数返回完整 HookDef，可直接传给 HookService.register
// - 保持 HookDef.execute 必填（向后兼容现有类型契约与测试）
//
// 与 OpenCode v2 hooks.json 的对应关系:
// - { type: "command", command: "..." }    → shellHook({ command, shell: "bash" })
// - { event: "user_prompt_submit" }        → promptHook({ execute })
// - { event: "agent_start" }               → agentHook({ execute })

import { Effect } from "effect"
import { defaultShellType, runShellHook } from "./shell-exec"
import {
  DEFAULT_SHELL_HOOK_TIMEOUT_MS,
  HookAction,
  HookEvent,
  type HookDef,
  type HookError,
  type HookInput,
  type HookResult,
  type ShellType,
} from "./types"

// ============================================================================
// 通用辅助：构造 pass 结果
// ============================================================================

function passResult(input: HookInput, output?: string): HookResult {
  return {
    hookName: "", // 由 HookServiceLive 在执行时填充
    event: input.event,
    domain: input.domain,
    action: HookAction.pass(output),
  }
}

// ============================================================================
// shellHook — bash command hook 工厂函数
// ============================================================================

/** shellHook 输入参数（用户无需提供 execute）。 */
export interface ShellHookOptions {
  /** 唯一 hook 名称。 */
  readonly name: string
  /** shell 命令模板（支持 $EVENT / $TOOL_NAME / $PATH / $RESULT 变量插值）。 */
  readonly command: string
  /** shell 类型（默认按 process.platform 选择：Windows→powershell，其他→bash）。 */
  readonly shell?: ShellType
  /** 触发事件（默认 [ToolCallAfter]，可与 domain 不一致时显式指定）。 */
  readonly events?: ReadonlyArray<HookEvent>
  /** 优先级（默认 100）。 */
  readonly priority?: number
  /** 超时（默认 30000ms，比普通 hook 更宽松）。 */
  readonly timeoutMs?: number
  /** if 条件过滤（P1-8）。 */
  readonly when?: HookDef["when"]
  /** once 语义（P1-8）。 */
  readonly once?: boolean
  /** async 语义（P1-8）。 */
  readonly async?: boolean
}

/**
 * 创建 bash/powershell command hook（P1-8 三种类型之一）。
 *
 * 自动生成 execute 函数：
 * 1. 调用 runShellHook 执行 command（带变量插值）
 * 2. 命令成功（exit 0）→ 返回 pass(output)
 * 3. 命令失败/超时/notFound → 返回 pass(output)（与 Python "禁止抛异常" 一致，不阻塞主流程）
 *
 * 如需基于 shell 命令结果触发短路（cancel/retry），用户应直接构造 HookDef
 * 并提供自定义 execute。
 *
 * @example
 * ```ts
 * const hook = shellHook({
 *   name: "post-edit-notify",
 *   command: "echo 'edited $PATH' >> /tmp/edit.log",
 *   shell: "bash",
 *   events: [HookEvent.ToolCallAfter],
 *   when: { toolName: ["write_file", "edit_file"] },
 * })
 * HookService.register(hook)
 * ```
 */
export function shellHook(options: ShellHookOptions): HookDef {
  const shell: ShellType = options.shell ?? defaultShellType()
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHELL_HOOK_TIMEOUT_MS
  return {
    name: options.name,
    domain: "tool", // shell hook 默认 tool 域；events 字段决定实际触发事件
    events: options.events ?? [HookEvent.ToolCallAfter],
    priority: options.priority,
    timeoutMs,
    kind: "shell",
    when: options.when,
    once: options.once,
    async: options.async,
    command: options.command,
    shell,
    execute: (input: HookInput): Effect.Effect<HookResult, HookError> =>
      Effect.gen(function* () {
        const outcome = yield* runShellHook(
          options.command,
          shell,
          input,
          timeoutMs,
        )
        // shell hook 不基于 exit code 触发短路（与 OpenCode hooks.json 行为一致：
        // 命令失败仅记日志，不阻塞 agent loop）
        return passResult(input, outcome.output || undefined)
      }),
  }
}

// ============================================================================
// promptHook — prompt 域 hook 工厂函数
// ============================================================================

/** promptHook 输入参数（用户必须提供 execute）。 */
export interface PromptHookOptions {
  /** 唯一 hook 名称。 */
  readonly name: string
  /**
   * execute 实现：接收 HookInput（event=UserPromptSubmit），返回 HookResult。
   *
   * 典型用例:
   * - 消毒：返回 modify_input 重写用户输入
   * - 注入：返回 modify_context 注入额外上下文
   * - 拦截：返回 cancel 阻止本次提交
   * - pass：仅观察/记录
   */
  readonly execute: (input: HookInput) => Effect.Effect<HookResult, HookError>
  /** 优先级（默认 100）。 */
  readonly priority?: number
  /** 超时（默认 3000ms）。 */
  readonly timeoutMs?: number
  /** if 条件过滤（P1-8）。 */
  readonly when?: HookDef["when"]
  /** once 语义（P1-8）。 */
  readonly once?: boolean
  /** async 语义（P1-8）。 */
  readonly async?: boolean
}

/**
 * 创建 prompt hook（P1-8 三种类型之一）。
 *
 * 强制:
 * - domain = "prompt"
 * - events = [UserPromptSubmit]
 * - kind = "prompt"
 *
 * 用户输入提交前触发（如消毒 / 注入 / 拦截）。
 *
 * @example
 * ```ts
 * const hook = promptHook({
 *   name: "sanitize-prompt",
 *   execute: (input) => Effect.succeed({
 *     ...passResult(input),
 *     action: HookAction.modifyInput({ prompt: sanitize(input.context.prompt) }),
 *   }),
 * })
 * ```
 */
export function promptHook(options: PromptHookOptions): HookDef {
  return {
    name: options.name,
    domain: "prompt",
    events: [HookEvent.UserPromptSubmit],
    priority: options.priority,
    timeoutMs: options.timeoutMs,
    kind: "prompt",
    when: options.when,
    once: options.once,
    async: options.async,
    execute: options.execute,
  }
}

// ============================================================================
// agentHook — agent 域 hook 工厂函数
// ============================================================================

/** agent hook 监听的 agent 事件（默认全部 4 个）。 */
export const ALL_AGENT_EVENTS: ReadonlyArray<HookEvent> = Object.freeze([
  HookEvent.AgentStart,
  HookEvent.AgentEnd,
  HookEvent.AgentError,
  HookEvent.AgentAbort,
])

/** agentHook 输入参数（用户必须提供 execute）。 */
export interface AgentHookOptions {
  /** 唯一 hook 名称。 */
  readonly name: string
  /**
   * execute 实现：接收 HookInput（event ∈ Agent*），返回 HookResult。
   *
   * 典型用例:
   * - AgentStart 时记录启动日志 / 注入系统提示
   * - AgentEnd 时清理资源 / 触发通知
   * - AgentError 时上报错误 / 触发恢复
   * - AgentAbort 时取消进行中的副作用
   */
  readonly execute: (input: HookInput) => Effect.Effect<HookResult, HookError>
  /** 监听的 agent 事件（默认全部 4 个）。 */
  readonly events?: ReadonlyArray<HookEvent>
  /** 优先级（默认 100）。 */
  readonly priority?: number
  /** 超时（默认 3000ms）。 */
  readonly timeoutMs?: number
  /** if 条件过滤（P1-8）。 */
  readonly when?: HookDef["when"]
  /** once 语义（P1-8）。 */
  readonly once?: boolean
  /** async 语义（P1-8）。 */
  readonly async?: boolean
}

/**
 * 创建 agent hook（P1-8 三种类型之一）。
 *
 * 强制:
 * - domain = "agent"
 * - events = options.events ?? ALL_AGENT_EVENTS
 * - kind = "agent"
 *
 * 在 agent 启动 / 停止 / 错误 / 中止时触发。
 *
 * @example
 * ```ts
 * const hook = agentHook({
 *   name: "agent-startup-log",
 *   events: [HookEvent.AgentStart],
 *   execute: (input) => {
 *     console.log("agent started")
 *     return Effect.succeed(passResult(input))
 *   },
 * })
 * ```
 */
export function agentHook(options: AgentHookOptions): HookDef {
  return {
    name: options.name,
    domain: "agent",
    events: options.events ?? ALL_AGENT_EVENTS,
    priority: options.priority,
    timeoutMs: options.timeoutMs,
    kind: "agent",
    when: options.when,
    once: options.once,
    async: options.async,
    execute: options.execute,
  }
}

export { passResult }
