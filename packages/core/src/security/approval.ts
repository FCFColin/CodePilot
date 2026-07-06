// ApprovalService (Layer 2) - 用户审批管理器 Y/N/A/! 四态 + YOLO
// 迁移自 codepilot_security/approval.py
import { Context, Effect, Layer } from "effect"
import {
  ApprovalError,
  ApprovalChoice,
  OperationType,
  OperationDetails,
  DEFAULT_YOLO_TIMEOUT_MINUTES,
  YOLO_CONFIRMATION_TEXT,
} from "./types"

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

/** 提示函数: 向用户展示提示并返回输入 */
export type PromptFn = (message: string) => Effect.Effect<string, ApprovalError>

export interface ApprovalConfig {
  /** 需要审批的操作类型 */
  readonly requireApprovalFor?: ReadonlyArray<OperationType | string>
  /** 读操作自动批准 (默认 true) */
  readonly autoApproveRead?: boolean
  /** YOLO 模式超时 (分钟, 默认 30) */
  readonly yoloTimeoutMinutes?: number
  /** 提示函数 (从用户读取输入) */
  readonly prompt: PromptFn
}

// ---------------------------------------------------------------------------
// ApprovalService Effect Service (Layer 2)
// ---------------------------------------------------------------------------

export class ApprovalService extends Context.Tag("ApprovalService")<
  ApprovalService,
  {
    /** 请求用户审批操作, 返回 true=批准/false=拒绝 */
    readonly request: (
      operation: string,
      details?: OperationDetails,
    ) => Effect.Effect<boolean, ApprovalError>
    /** 开启 YOLO 模式 */
    readonly enableYoloMode: () => Effect.Effect<void, ApprovalError>
    /** 是否处于 YOLO 模式 (检查超时) */
    readonly isYoloMode: () => Effect.Effect<boolean, ApprovalError>
    /** 通过确认文本开启 YOLO 模式 */
    readonly confirmYoloMode: (text: string) => Effect.Effect<boolean, ApprovalError>
    /** 关闭 YOLO 模式 */
    readonly disableYoloMode: () => Effect.Effect<void, ApprovalError>
  }
>() {}

// 操作类型中文映射
const OPERATION_LABELS: Record<string, string> = {
  file_write: "文件写入",
  file_edit: "文件编辑",
  shell_exec: "Shell 执行",
  mcp_tool: "MCP 工具调用",
}

/** 创建 ApprovalLive (factory: 接受 ApprovalConfig) */
export const ApprovalLive = (config: ApprovalConfig): Layer.Layer<ApprovalService> =>
  Layer.sync(ApprovalService, () => {
    const requireSet = new Set<string>(config.requireApprovalFor ?? [])
    const autoApproveRead = config.autoApproveRead ?? true
    const timeoutMin = config.yoloTimeoutMinutes ?? DEFAULT_YOLO_TIMEOUT_MINUTES
    const prompt = config.prompt

    // 可变状态
    let yoloMode = false
    let yoloEnabledAt: number | null = null
    const autoApproved = new Set<string>()
    const autoRejected = new Set<string>()

    const checkYoloTimeout = (): boolean => {
      if (!yoloMode) return false
      if (yoloEnabledAt !== null && Date.now() - yoloEnabledAt > timeoutMin * 60 * 1000) {
        yoloMode = false
        yoloEnabledAt = null
        autoApproved.clear()
        return false
      }
      return true
    }

    const renderPrompt = (operation: string, details: OperationDetails | undefined): string => {
      const label = OPERATION_LABELS[operation] ?? operation
      const lines: string[] = [`操作: ${label} (${operation})`]
      if (details?.path) lines.push(`路径: ${details.path}`)
      if (details?.command) lines.push(`命令: ${details.command}`)
      if (details?.toolName) lines.push(`MCP 工具: ${details.toolName}`)
      if (details?.content) {
        const c = details.content.length > 2000 ? details.content.slice(0, 2000) + "...[truncated]" : details.content
        lines.push(`内容: ${c}`)
      }
      if (details?.diff) {
        const d = details.diff.length > 2000 ? details.diff.slice(0, 2000) + "...[truncated]" : details.diff
        lines.push(`Diff: ${d}`)
      }
      return lines.join("\n") + "\n批准? [Y]es / [N]o / [A]lways / [!]YOLO > "
    }

    const parseChoice = (raw: string): ApprovalChoice | null => {
      const c = raw.trim().toLowerCase()
      if (c === "y" || c === "yes") return "yes"
      if (c === "n" || c === "no") return "no"
      if (c === "a" || c === "always") return "always"
      if (c === "never") return "never"
      if (c === "!") return "yolo"
      return null
    }

    const request = (operation: string, details?: OperationDetails): Effect.Effect<boolean, ApprovalError> =>
      Effect.gen(function* () {
        // 1. YOLO 模式: 全部放行
        if (checkYoloTimeout()) {
          return true
        }
        // 2. 不在需审批列表: 放行
        if (!requireSet.has(operation)) {
          return true
        }
        // 3. 本会话已自动批准: 放行
        if (autoApproved.has(operation)) {
          return true
        }
        // 4. 本会话已自动拒绝: 拒绝
        if (autoRejected.has(operation)) {
          return false
        }
        // 5. 读操作自动批准
        if (operation === "read" && autoApproveRead) {
          return true
        }
        // 6. 提示用户
        const message = renderPrompt(operation, details)
        while (true) {
          const raw = yield* prompt(message)
          const choice = parseChoice(raw)
          if (choice === null) {
            // 无效选择: 重新显示主提示 (不消耗额外答案)
            continue
          }
          switch (choice) {
            case "yes":
              return true
            case "no":
              return false
            case "always":
              autoApproved.add(operation)
              return true
            case "never":
              autoRejected.add(operation)
              return false
            case "yolo": {
              // 需要二次确认
              const confirmRaw = yield* prompt(
                "请输入 'I UNDERSTAND THE RISKS' 以确认开启 YOLO 模式:\n> ",
              )
              if (confirmRaw.trim() === YOLO_CONFIRMATION_TEXT) {
                yoloMode = true
                yoloEnabledAt = Date.now()
                return true
              }
              // 确认失败: 重新显示主提示 (不消耗额外答案)
              continue
            }
          }
        }
      })

    return {
      request,
      enableYoloMode: () =>
        Effect.sync(() => {
          yoloMode = true
          yoloEnabledAt = Date.now()
        }),
      isYoloMode: () => Effect.sync(() => checkYoloTimeout()),
      confirmYoloMode: (text: string) =>
        Effect.sync(() => {
          if (text.trim() === YOLO_CONFIRMATION_TEXT) {
            yoloMode = true
            yoloEnabledAt = Date.now()
            return true
          }
          return false
        }),
      disableYoloMode: () =>
        Effect.sync(() => {
          yoloMode = false
          yoloEnabledAt = null
          autoApproved.clear()
          autoRejected.clear()
        }),
    }
  })

// ---------------------------------------------------------------------------
// 默认 Console 提示函数 (使用 readline)
// ---------------------------------------------------------------------------

export const consolePrompt: PromptFn = (message: string) =>
  Effect.async<string, ApprovalError>((resume) => {
    import("node:readline").then(({ createInterface }) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      rl.question(message, (answer) => {
        rl.close()
        resume(Effect.succeed(answer))
      })
    }).catch((e) => {
      resume(Effect.fail(new ApprovalError(`console prompt failed: ${String(e)}`)))
    })
  })

// ---------------------------------------------------------------------------
// 测试用: 内存队列提示函数
// ---------------------------------------------------------------------------

/** 创建一个从预定义答案队列读取的 prompt 函数 (用于测试) */
export const queuePrompt = (answers: ReadonlyArray<string>): { prompt: PromptFn; remaining: () => number } => {
  const queue = [...answers]
  return {
    prompt: (_msg: string) =>
      Effect.sync(() => {
        if (queue.length === 0) {
          throw new Error("queuePrompt: no more answers")
        }
        return queue.shift()!
      }),
    remaining: () => queue.length,
  }
}