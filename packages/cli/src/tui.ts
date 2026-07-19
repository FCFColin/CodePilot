// packages/cli/src/tui.ts
//
// 将 AppRuntime (已装配 AgentLoopService Layer) 与 @codepilot/tui 的 App 组件连接。
//
// - 启动完整 28 层 Provider 的 App 组件, 用户看到完整 TUI (ChatPanel + StatusBar)
// - 首次启动通过 SessionStore.create() 创建 session, 路由到 session 视图
// - InputBar.onSubmit → ChatPanel.onSendMessage → App.onSendMessage → tui.ts 回调
// - 回调内: AgentLoopService.run({ userInput, sessionId }) → Stream.runForEach 消费
//   text_delta → streamController.appendText (流式追加到 MessageList)
//   thinking_delta → streamController.appendThinking
//   turn_end → streamController.finalize (提交为 assistant 消息)
//   error → streamController.pushUserMessage (以 system 角色显示错误, 简化 MVP)
// - streamController 由 createMessageListController() 创建, 注入 App.streamController prop,
//   StreamProvider 透传给 MessageList (Context API)
// - exitOnCtrlC: true 确保 Ctrl+C 可退出 (keymap exit 未接入, 由 renderer 兜底)
// - 终端 resize 监听同步到 dimensions state

import { Effect, Stream } from "effect"
import { agent } from "@codepilot/core"
import {
  App,
  createTuiState,
  createKeymapState,
  createMessageListController,
  createGoalState,
  runTui as runTuiEffect,
} from "@codepilot/tui"
import type { AppRuntime } from "./app"

const { SessionStore, AgentLoopService } = agent

/**
 * 启动全屏 TUI 作为 CLI 默认入口。
 *
 * 渲染完整 App 组件 (28 层 Provider + ChatPanel + StatusBar)。
 * P2-2.2: InputBar.onSubmit 接入 AgentLoopService.run(), AI 流式回复显示在 MessageList。
 * 用户可通过 Ctrl+C 退出。
 */
export async function runTui(app: AppRuntime): Promise<void> {
  // 1. 创建 session (首次启动, 通过 AppRuntime.layer 提供 SessionStore)
  const sessionId = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const store = yield* SessionStore
        return yield* store.create()
      }),
      app.layer,
    ),
  )

  // 2. 创建 TUI 共享状态 (theme/dimensions/route/kv/exit/dialog/toast/local)
  //    createTuiState 一次性创建全部 8 个 state, route 初始指向 session 视图
  const state = createTuiState({
    themeMode: "dark",
    route: { type: "session", sessionID: sessionId },
  })
  // 同步当前终端尺寸 (createTuiState 默认 80x24)
  state.dimensions.setSize(process.stdout.columns ?? 80, process.stdout.rows ?? 24)

  // 3. 创建 keymap 状态 (默认装载 PALETTE_COMMANDS)
  const keymap = createKeymapState()

  // 4. P2-2.2: 创建 MessageList 流式 controller
  //    持有引用, 在 onSendMessage 回调中驱动 appendText/finalize/pushUserMessage
  //    注入 App.streamController → StreamProvider → MessageList (Context API)
  const streamController = createMessageListController()

  // P3-2.2: goal 模式状态 (tui.ts 持有引用, 注入 App → GoalProvider → StatusBar)
  const goalState = createGoalState()

  // P3-2.2: 普通消息运行 (提取为函数, 供 onSendMessage 调用)
  // ev 类型由 Stream.runForEach 从 svc.run 返回值自动推断, 无需显式标注
  const runAgent = (text: string): void => {
    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService
      const stream = yield* svc.run({ userInput: text, sessionId })
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            switch (ev.type) {
              case "text_delta":
                streamController.appendText(ev.text)
                break
              case "thinking_delta":
                streamController.appendThinking(ev.text)
                break
              case "turn_end":
                streamController.finalize()
                break
              case "error":
                streamController.pushUserMessage(`[error] ${ev.error}`)
                break
              case "goal_achieved":
                streamController.pushUserMessage(`✓ 目标达成: ${ev.text}`)
                break
            }
          }),
        ),
      )
    })
    Effect.runPromise(Effect.provide(program as unknown as Effect.Effect<void, never, never>, app.layer)).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e)
      streamController.pushUserMessage(`[fatal] ${msg}`)
    })
  }

  // P3-2.2: goal 模式运行 (调用 AgentLoopService goalMode=true, 持续循环直到目标完成)
  const runAgentGoal = (goal: string): void => {
    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService
      const stream = yield* svc.run({
        userInput: `目标: ${goal}`,
        sessionId,
        goalMode: true,
        goal,
      })
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            switch (ev.type) {
              case "text_delta":
                streamController.appendText(ev.text)
                break
              case "thinking_delta":
                streamController.appendThinking(ev.text)
                break
              case "turn_end":
                streamController.finalize()
                break
              case "error":
                streamController.pushUserMessage(`[error] ${ev.error}`)
                break
              case "goal_achieved":
                streamController.pushUserMessage(`✓ 目标达成: ${ev.text}`)
                break
            }
          }),
        ),
      )
    })
    Effect.runPromise(Effect.provide(program as unknown as Effect.Effect<void, never, never>, app.layer))
      .then(() => {
        goalState.setActive(false)
        goalState.setDescription("")
        streamController.pushUserMessage("✓ goal 模式结束")
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e)
        streamController.pushUserMessage(`[fatal] ${msg}`)
      })
  }

  // 5. P2-2.2 + P3-2.2: onSendMessage 回调 — 拦截 /goal /cancel, 其余触发 AgentLoopService
  const onSendMessage = (text: string): void => {
    // P3-2.2: 拦截 /goal <描述>
    if (text.startsWith("/goal ")) {
      const goal = text.slice(6).trim()
      if (!goal) {
        streamController.pushUserMessage("用法: /goal <目标描述>")
        return
      }
      goalState.setActive(true)
      goalState.setDescription(goal)
      streamController.pushUserMessage(`▶ 进入 goal 模式: ${goal}`)
      void runAgentGoal(goal)
      return
    }

    // P3-2.2: 拦截 /cancel (中断 goal 模式)
    if (text === "/cancel") {
      if (goalState.active()) {
        goalState.setActive(false)
        goalState.setDescription("")
        streamController.pushUserMessage("⚠ goal 模式已中断")
      } else {
        streamController.pushUserMessage("当前不在 goal 模式中")
      }
      return
    }

    // 普通消息: 立即推入 MessageList → 后台运行 AgentLoopService
    streamController.pushUserMessage(text)
    void runAgent(text)
  }

  // 6. 监听终端 resize, 同步到 dimensions state
  const onResize = () =>
    state.dimensions.setSize(process.stdout.columns ?? 80, process.stdout.rows ?? 24)
  process.stdout.on("resize", onResize)

  // 7. SolidJS 树工厂: 渲染完整 App (28 层 Provider 嵌套)
  //    App 是 SolidJS 组件, 此处直接调用返回 JSX 元素。
  //    @opentui/solid 的 render 会在 reactive root 内调用 treeFactory。
  //    类型注解为 () => unknown 以匹配 runTuiEffect 签名 (App 返回 JSX.Element,
  //    跨包类型解析可能不稳, 显式注解避免 JSX 命名空间解析问题)。
  //    P2-2.2: 传入 onSendMessage + streamController 接入 AgentLoopService
  const treeFactory: () => unknown = () =>
    App({
      state,
      keymap,
      args: { model: app.config.model, sessionID: sessionId },
      initialRoute: { type: "session", sessionID: sessionId },
      themeMode: "dark",
      onSendMessage,
      streamController,
      goalState,
    })

  // 8. 启动 TUI: 创建 renderer + 渲染树, 阻塞直到 destroy 信号 (Ctrl+C 触发)
  //    runTuiEffect 内部监听 renderer 'destroy' 事件并 resolve Deferred。
  //    Effect.scoped 提供 Scope (runTuiEffect 需要 Scope 以注册 finalizer → dispose)。
  try {
    await Effect.runPromise(
      Effect.scoped(
        runTuiEffect(treeFactory, {
          exitOnCtrlC: true,
          targetFps: 60,
        }),
      ),
    )
  } finally {
    process.stdout.off("resize", onResize)
  }
}
