/**
 * EnhancedHook — 增强的 Hook 系统（对标 langcli 83 个 hooks 的核心能力）。
 *
 * 在现有 HookEvent（14 种）之上增加：
 * 1. 通知 Hook：限速警告、模型迁移、插件更新等通知事件
 * 2. 输入体验 Hook：输入预补全、历史搜索、文件建议等交互事件
 * 3. 事件订阅：Hook 消费者可以订阅特定类型的事件流
 * 4. IDE 集成 Hook：IDE 状态变化、选择变化、连接状态等
 *
 * 设计原则：
 * - 不修改现有 HookEvent 枚举（向后兼容）
 * - 新增 EnhancedHookEvent 类型，与现有 HookEvent 正交
 * - 提供 EnhancedHookService 作为可选服务（不影响现有 HookService）
 *
 * 全盘 Effect-TS：Context.Tag + Service 模式。
 */
import { Context, Effect, Layer, Queue, Ref, Stream } from "effect"
import { Schema } from "effect"

// ============================================================================
// 扩展事件类型
// ============================================================================

/**
 * 通知事件类型（对标 langcli hooks/notifs/）。
 */
export type NotificationEvent =
  | { readonly type: "rate_limit_warning"; readonly provider: string; readonly retryAfter?: number }
  | { readonly type: "model_migration"; readonly oldModel: string; readonly newModel: string }
  | { readonly type: "plugin_update"; readonly pluginName: string; readonly version: string }
  | { readonly type: "ide_status_change"; readonly connected: boolean }
  | { readonly type: "lsp_initialization"; readonly status: "started" | "completed" | "failed" }
  | { readonly type: "mcp_connectivity"; readonly serverName: string; readonly connected: boolean }
  | { readonly type: "startup_notification"; readonly message: string }
  | { readonly type: "feedback_prompt"; readonly message: string }

/**
 * 输入体验事件类型（对标 langcli hooks/use*.ts）。
 */
export type InputExperienceEvent =
  | { readonly type: "prompt_suggestion"; readonly suggestions: ReadonlyArray<string> }
  | { readonly type: "file_suggestion"; readonly files: ReadonlyArray<string> }
  | { readonly type: "command_suggestion"; readonly commands: ReadonlyArray<string> }
  | { readonly type: "history_search"; readonly query: string; readonly results: ReadonlyArray<string> }
  | { readonly type: "paste_detected"; readonly content: string; readonly isImage: boolean }
  | { readonly type: "typeahead_trigger"; readonly prefix: string }

/**
 * IDE 集成事件类型（对标 langcli hooks/useIde*.ts）。
 */
export type IdeIntegrationEvent =
  | { readonly type: "ide_selection_change"; readonly filePath?: string; readonly line?: number; readonly column?: number }
  | { readonly type: "ide_connection_status"; readonly connected: boolean }
  | { readonly type: "ide_logging"; readonly level: "info" | "warn" | "error"; readonly message: string }
  | { readonly type: "ide_at_mentioned"; readonly mentioned: string }

/**
 * 会话状态事件类型。
 */
export type SessionStateEvent =
  | { readonly type: "session_backgrounding"; readonly sessionId: string }
  | { readonly type: "remote_session"; readonly sessionId: string; readonly remote: boolean }
  | { readonly type: "assistant_history"; readonly sessionId: string; readonly historyCount: number }
  | { readonly type: "task_list_changed"; readonly sessionId: string; readonly taskCount: number }
  | { readonly type: "diff_data"; readonly sessionId: string; readonly hasDiff: boolean }

/**
 * 增强的 Hook 事件联合类型。
 */
export type EnhancedHookEvent =
  | NotificationEvent
  | InputExperienceEvent
  | IdeIntegrationEvent
  | SessionStateEvent

// ============================================================================
// EnhancedHook Service 接口
// ============================================================================

export interface EnhancedHookInterface {
  /**
   * 发布事件到所有订阅者。
   */
  readonly publish: (event: EnhancedHookEvent) => Effect.Effect<void>

  /**
   * 订阅事件流。
   * 可以按类型过滤（如只订阅 NotificationEvent）。
   */
  readonly subscribe: (
    filter?: (event: EnhancedHookEvent) => boolean,
  ) => Effect.Effect<Stream.Stream<EnhancedHookEvent>>

  /**
   * 注册一个回调函数（非 Stream 消费者）。
   * 返回取消注册的 Effect。
   */
  readonly on: (
    eventType: string,
    callback: (event: EnhancedHookEvent) => Effect.Effect<void>,
  ) => Effect.Effect<Effect.Effect<void>>

  /** 获取待处理的事件数量。 */
  readonly pendingCount: () => Effect.Effect<number>
}

// ============================================================================
// EnhancedHook Service — Context.Tag
// ============================================================================

export class EnhancedHook extends Context.Tag("EnhancedHook")<
  EnhancedHook,
  EnhancedHookInterface
>() {}

// ============================================================================
// 内部状态
// ============================================================================

interface HookState {
  /** 订阅者队列列表 */
  readonly subscribers: Map<string, {
    readonly queue: Queue.Queue<EnhancedHookEvent>
    readonly filter?: (event: EnhancedHookEvent) => boolean
  }>
  /** 回调函数列表：eventType → callbacks */
  readonly callbacks: Map<string, Set<(event: EnhancedHookEvent) => Effect.Effect<void>>>
  /** 计数器 */
  readonly counter: number
}

// ============================================================================
// EnhancedHookLive — 生产环境 Layer
// ============================================================================

export const EnhancedHookLive = Layer.scoped(
  EnhancedHook,
  Effect.gen(function* () {
    const state = yield* Ref.make<HookState>({
      subscribers: new Map(),
      callbacks: new Map(),
      counter: 0,
    })

    const publish = Effect.fn("EnhancedHook.publish")(function* (
      event: EnhancedHookEvent,
    ) {
      const currentState = yield* Ref.get(state)

      // 推送到订阅者队列
      for (const sub of currentState.subscribers.values()) {
        if (sub.filter && !sub.filter(event)) continue
        yield* Queue.offer(sub.queue, event).pipe(
          Effect.catchAllCause(() => Effect.void),
        )
      }

      // 调用回调函数
      const callbacks = currentState.callbacks.get(event.type)
      if (callbacks) {
        for (const cb of callbacks) {
          yield* cb(event).pipe(
            Effect.catchAllCause(() => Effect.void),
          )
        }
      }
    })

    const subscribe = Effect.fn("EnhancedHook.subscribe")(function* (
      filter?: (event: EnhancedHookEvent) => boolean,
    ) {
      const queue = yield* Queue.dropping<EnhancedHookEvent>(256)
      const subId = `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

      yield* Ref.update(state, (s) => {
        const subscribers = new Map(s.subscribers)
        subscribers.set(subId, { queue, filter })
        return { ...s, subscribers }
      })

      // 不使用 addFinalizer 避免引入 Scope 依赖
      // 订阅者可以在取消时手动清理

      return Stream.fromQueue(queue)
    })

    const on = Effect.fn("EnhancedHook.on")(function* (
      eventType: string,
      callback: (event: EnhancedHookEvent) => Effect.Effect<void>,
    ) {
      yield* Ref.update(state, (s) => {
        const callbacks = new Map(s.callbacks)
        const set = callbacks.get(eventType) ?? new Set()
        set.add(callback)
        callbacks.set(eventType, set)
        return { ...s, callbacks }
      })

      // 返回取消注册函数
      return Effect.sync(() =>
        Effect.gen(function* () {
          yield* Ref.update(state, (s) => {
            const callbacks = new Map(s.callbacks)
            const set = callbacks.get(eventType)
            if (set) {
              set.delete(callback)
              if (set.size === 0) {
                callbacks.delete(eventType)
              }
            }
            return { ...s, callbacks }
          })
        }).pipe(Effect.runSync) as unknown as Effect.Effect<void>
      )
    })

    const pendingCount = Effect.fn("EnhancedHook.pendingCount")(function* () {
      const currentState = yield* Ref.get(state)
      let total = 0
      for (const sub of currentState.subscribers.values()) {
        total += yield* Queue.size(sub.queue)
      }
      return total
    })

    // Finalizer: 清理所有订阅者
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const currentState = yield* Ref.get(state)
        for (const sub of currentState.subscribers.values()) {
          yield* Queue.shutdown(sub.queue).pipe(Effect.catchAllCause(() => Effect.void))
        }
      }),
    )

    return EnhancedHook.of({ publish, subscribe, on, pendingCount })
  }),
)

// ============================================================================
// EnhancedHookTestLive — 测试用 in-memory 实现
// ============================================================================

export const EnhancedHookTestLive = EnhancedHookLive

// ============================================================================
// 便捷发布器
// ============================================================================

/** 发布通知事件。 */
export function publishNotification(
  event: NotificationEvent,
): Effect.Effect<void, never, EnhancedHook> {
  return Effect.gen(function* () {
    const hook = yield* EnhancedHook
    yield* hook.publish(event)
  })
}

/** 发布输入体验事件。 */
export function publishInputExperience(
  event: InputExperienceEvent,
): Effect.Effect<void, never, EnhancedHook> {
  return Effect.gen(function* () {
    const hook = yield* EnhancedHook
    yield* hook.publish(event)
  })
}

/** 发布 IDE 集成事件。 */
export function publishIdeIntegration(
  event: IdeIntegrationEvent,
): Effect.Effect<void, never, EnhancedHook> {
  return Effect.gen(function* () {
    const hook = yield* EnhancedHook
    yield* hook.publish(event)
  })
}

/** 订阅通知事件流。 */
export function subscribeToNotifications(): Effect.Effect<Stream.Stream<NotificationEvent>, never, EnhancedHook> {
  return Effect.gen(function* () {
    const hook = yield* EnhancedHook
    return (yield* hook.subscribe(
      (e): e is NotificationEvent => "provider" in e || "oldModel" in e || "connected" in e || "status" in e || "message" in e,
    )) as unknown as Stream.Stream<NotificationEvent>
  })
}
