// Legacy UI AssistantLivePanel 接口骨架 (对应 Python: codepilot/ui/_live_panel.py)
// 全盘 Effect-TS (ADR-024): 接口骨架 + 状态管理纯函数
// 用途: Live 实时显示接口骨架 (实际渲染归 Phase 4)
//
// 设计原则:
// - 仅定义 AssistantLivePanel 的接口契约 + 状态管理纯函数
// - 不引入 @opentui/solid 实际渲染 (归 Phase 4)
// - 状态更新 (累积文本/thinking) 用 Effect Service 抽象
// - Panel 构建逻辑 (build_assistant_panel) 复用纯函数 buildAssistantPanel

import { Context, Effect, Layer, Ref } from "effect"
import {
  assembleText,
  makePanel,
  plainText,
  styledText,
  type RichPanel,
} from "./types"
import { LegacyUiError } from "./types"

// ---------------------------------------------------------------------------
// AssistantLivePanel 状态 (对应 Python _live_panel.py 实例变量)
// ---------------------------------------------------------------------------

/** Live 面板运行时状态 (对应 Python AssistantLivePanel 的实例变量) */
export interface LivePanelState {
  /** 累积的 assistant 文本 (Python _current_text) */
  readonly currentText: string
  /** 累积的思考过程文本 (Python _current_thinking) */
  readonly currentThinking: string
  /** 思考是否已结束 (Python _thinking_finalized) */
  readonly thinkingFinalized: boolean
  /** Live 是否已启动 (Python _live is not None) */
  readonly liveStarted: boolean
  /** 是否显示思考过程 (Python _show_thinking) */
  readonly showThinking: boolean
}

/** 创建初始 LivePanelState */
export function createInitialLivePanelState(
  showThinking: boolean = true,
): LivePanelState {
  return {
    currentText: "",
    currentThinking: "",
    thinkingFinalized: false,
    liveStarted: false,
    showThinking,
  }
}

// ---------------------------------------------------------------------------
// build_assistant_panel (对应 Python _live_panel.py _build_assistant_panel)
// ---------------------------------------------------------------------------

/**
 * 构建 assistant 回复面板。
 * 对应 Python codepilot/ui/_live_panel.py:_build_assistant_panel。
 *
 * 内容规则:
 * 1. 若 currentThinking 非空且 showThinking=true → 显示思考 (dim italic)
 *    - 若同时有 currentText, 中间加分隔线 (\n─×40\n)
 * 2. 若 currentText 非空 → 显示文本
 * 3. 若两者都空 → 显示 "..." (dim italic)
 *
 * Panel 边框: green, 标题: "Assistant", padding (0, 1)
 */
export function buildAssistantPanel(state: LivePanelState): RichPanel {
  const parts = []

  if (state.currentThinking && state.showThinking) {
    parts.push(styledText(state.currentThinking, "dim italic"))
    if (state.currentText) {
      parts.push(styledText("\n" + "─".repeat(40) + "\n", "dim"))
    }
  }

  if (state.currentText) {
    parts.push(plainText(state.currentText))
  }

  if (parts.length === 0) {
    parts.push(styledText("...", "dim italic"))
  }

  return makePanel(assembleText(...parts), {
    title: "Assistant",
    borderStyle: "green",
    padding: { vertical: 0, horizontal: 1 },
  })
}

// ---------------------------------------------------------------------------
// AssistantLivePanelService Effect Service (Context.Tag)
// ---------------------------------------------------------------------------

/**
 * Assistant Live Panel Service。
 * 对应 Python codepilot/ui/_live_panel.py:AssistantLivePanel 类。
 *
 * 所有方法返回 Effect.Effect<void, LegacyUiError>。
 * 内部用 Ref<LivePanelState> 维护状态 (Effect 推荐的可变状态模式)。
 *
 * 注意: 实际渲染 (Live.start/update/stop) 归 Phase 4。
 * 本 Service 仅提供状态管理 + Panel 构建的纯逻辑。
 */
export class AssistantLivePanelService extends Context.Tag(
  "AssistantLivePanelService",
)<
  AssistantLivePanelService,
  {
    /** 启动 Live (Python start) */
    readonly start: () => Effect.Effect<void, LegacyUiError>
    /** 累积文本 delta 并触发更新 (Python update_text) */
    readonly updateText: (text: string) => Effect.Effect<void, LegacyUiError>
    /** 累积思考 delta 并触发更新 (Python update_thinking) */
    readonly updateThinking: (
      text: string,
    ) => Effect.Effect<void, LegacyUiError>
    /** 停止 Live, 返回最终 Panel (Python stop) */
    readonly stop: () => Effect.Effect<RichPanel | null, LegacyUiError>
    /** 获取当前状态 (用于测试 / 调试) */
    readonly getState: () => Effect.Effect<LivePanelState, LegacyUiError>
    /** 获取当前 Panel (不停止 Live, 用于测试 / 调试) */
    readonly getCurrentPanel: () => Effect.Effect<RichPanel, LegacyUiError>
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer (基于 Ref 状态管理, 不含实际渲染)
// ---------------------------------------------------------------------------

/**
 * AssistantLivePanelLive 默认实现。
 *
 * 内部用 Ref<LivePanelState> 维护累积文本状态。
 * start/updateText/updateThinking 仅更新状态, 不触发实际渲染 (归 Phase 4)。
 * stop 返回最终 Panel (调用 buildAssistantPanel)。
 *
 * 用法:
 * ```ts
 * const program = Effect.gen(function* () {
 *   const panel = yield* AssistantLivePanelService
 *   yield* panel.start()
 *   yield* panel.updateText("hello")
 *   const final = yield* panel.stop()
 * })
 * Effect.runPromise(Effect.provide(program, AssistantLivePanelLive))
 * ```
 */
export const AssistantLivePanelLive = Layer.effect(
  AssistantLivePanelService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<LivePanelState>(
      createInitialLivePanelState(true),
    )

    const readState = Effect.gen(function* () {
      return yield* Ref.get(stateRef)
    })

    return AssistantLivePanelService.of({
      start: () =>
        Effect.gen(function* () {
          yield* Ref.update(stateRef, (s) => ({
            ...s,
            currentText: "",
            currentThinking: "",
            thinkingFinalized: false,
            liveStarted: true,
          }))
        }),

      updateText: (text) =>
        Effect.gen(function* () {
          yield* Ref.update(stateRef, (s) => ({
            ...s,
            // 若 thinking 累积未结束, 标记为已结束 (Python update_text 行为)
            thinkingFinalized:
              s.thinkingFinalized || (s.currentThinking !== "" ? true : false),
            currentText: s.currentText + text,
          }))
        }),

      updateThinking: (text) =>
        Effect.gen(function* () {
          yield* Ref.update(stateRef, (s) => {
            if (!s.showThinking) return s
            return { ...s, currentThinking: s.currentThinking + text }
          })
        }),

      stop: () =>
        Effect.gen(function* () {
          const state = yield* readState
          yield* Ref.update(stateRef, (s) => ({
            ...s,
            currentText: "",
            currentThinking: "",
            thinkingFinalized: false,
            liveStarted: false,
          }))
          // Live 启动过或有累积文本 → 返回 Panel
          if (state.liveStarted || state.currentText) {
            return buildAssistantPanel(state)
          }
          return null
        }),

      getState: () => readState,

      getCurrentPanel: () =>
        Effect.gen(function* () {
          const state = yield* readState
          return buildAssistantPanel(state)
        }),
    })
  }),
)
