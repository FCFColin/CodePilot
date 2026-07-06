// Legacy UI DisplayManager 接口骨架 (对应 Python: codepilot/ui/display.py)
// 全盘 Effect-TS (ADR-024): DisplayManager → DisplayManagerService (Context.Tag)
// 用途: UI 显示管理器接口骨架 (实际渲染归 Phase 4)
//
// 设计原则:
// - 实现 ExtendedUICallback + Slash 命令显示方法
// - 内部用 Ref<DisplayManagerState> 维护累积状态 (Python 端用实例变量)
// - 委托 AssistantLivePanelService 处理 Live 流式显示
// - 委托 SlashCommandService 处理 slash 命令显示
// - 委托 panels.ts 纯函数构建各类 Panel
// - 不引入实际终端渲染 (归 Phase 4)

import { Context, Effect, Layer, Ref } from "effect"
import {
  LegacyUiError,
  type CompressionStats,
  type ExtendedUICallback,
  type RichConsole,
  type RichPanel,
  type TokenUsageDisplay,
} from "./types"
import {
  buildCompressionPanel,
  buildErrorPanel,
  buildSecurityBlockPanel,
  buildTokenUsagePanel,
  buildToolCallPanel,
  buildToolResultPanel,
  buildUserInputPanel,
} from "./panels"
import {
  AssistantLivePanelService,
  AssistantLivePanelLive,
  buildAssistantPanel,
  createInitialLivePanelState,
  type LivePanelState,
} from "./live-panel"
import {
  SlashCommandService,
  SlashCommandLive,
  type ConfigSummary,
  type MessageSummary,
  type SessionSummary,
} from "./slash"

// ---------------------------------------------------------------------------
// DisplayManager 配置 (对应 Python UIConfig)
// ---------------------------------------------------------------------------

/** DisplayManager 配置 (对应 Python codepilot/config.py:UIConfig) */
export interface DisplayManagerConfig {
  readonly showTokenUsage: boolean
  readonly showCostEstimate: boolean
  readonly showToolCalls: boolean
  readonly showThinking: boolean
  readonly maxDiffLines: number
  /** Provider 名称 (用于 /stats 显示) */
  readonly providerName?: string
  /** Model 名称 (用于 /stats 显示) */
  readonly modelName?: string
}

/** 创建默认 DisplayManagerConfig */
export function createDefaultDisplayConfig(): DisplayManagerConfig {
  return {
    showTokenUsage: true,
    showCostEstimate: true,
    showToolCalls: true,
    showThinking: true,
    maxDiffLines: 50,
  }
}

// ---------------------------------------------------------------------------
// DisplayManager 状态 (对应 Python DisplayManager 实例变量)
// ---------------------------------------------------------------------------

/** DisplayManager 运行时状态 (对应 Python DisplayManager 实例变量) */
export interface DisplayManagerState {
  /** 累计 input tokens (Python _cumulative_input) */
  readonly cumulativeInput: number
  /** 累计 output tokens (Python _cumulative_output) */
  readonly cumulativeOutput: number
  /** 当前 Live 面板状态 (复用 LivePanelState) */
  readonly livePanel: LivePanelState
}

/** 创建初始 DisplayManagerState */
export function createInitialState(
  showThinking: boolean = true,
): DisplayManagerState {
  return {
    cumulativeInput: 0,
    cumulativeOutput: 0,
    livePanel: createInitialLivePanelState(showThinking),
  }
}

// ---------------------------------------------------------------------------
// DisplayManagerService Effect Service (Context.Tag)
// ---------------------------------------------------------------------------

/**
 * DisplayManager Service。
 * 对应 Python codepilot/ui/display.py:DisplayManager 类。
 *
 * 实现 ExtendedUICallback + Slash 命令显示方法。
 *
 * 依赖:
 * - AssistantLivePanelService: 处理 Live 流式文本累积
 * - SlashCommandService: 处理 slash 命令显示
 *
 * 注意: 实际终端渲染 (console.print) 由 RichConsole 注入。
 */
export class DisplayManagerService extends Context.Tag("DisplayManagerService")<
  DisplayManagerService,
  ExtendedUICallback & {
    /** 显示用户输入面板 (Python on_user_input) */
    readonly onUserInput: (text: string) => Effect.Effect<void, LegacyUiError>
    /** 显示安全拒绝面板 (Python on_security_block) */
    readonly onSecurityBlock: (
      operation: string,
      reason: string,
    ) => Effect.Effect<void, LegacyUiError>
    /** 显示上下文压缩通知 (Python on_compression) */
    readonly onCompression: (
      stats: CompressionStats,
    ) => Effect.Effect<void, LegacyUiError>

    // --- Slash 命令显示方法 (委托给 SlashCommandService) ---

    readonly showStats: (
      stats: TokenUsageDisplay,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showConfig: (
      config: ConfigSummary,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showHistory: (
      messages: ReadonlyArray<MessageSummary>,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showHelp: (
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>
    readonly showSessions: (
      sessions: ReadonlyArray<SessionSummary>,
      console_: RichConsole,
    ) => Effect.Effect<void, LegacyUiError>

    // --- 状态访问 (用于测试 / 调试) ---

    /** 获取累计 token 用量 (Python _cumulative_input/_cumulative_output) */
    readonly getCumulativeTokens: () => Effect.Effect<
      { input: number; output: number },
      LegacyUiError
    >
    /** 获取当前 Live 面板状态 (用于测试) */
    readonly getLivePanelState: () => Effect.Effect<LivePanelState, LegacyUiError>
    /** 构建当前 assistant 面板 (用于测试, 不停止 Live) */
    readonly buildCurrentAssistantPanel: () => Effect.Effect<
      RichPanel,
      LegacyUiError
    >
  }
>() {}

// ---------------------------------------------------------------------------
// 默认 Live Layer
// ---------------------------------------------------------------------------

/**
 * DisplayManagerLive 默认实现。
 *
 * 依赖:
 * - AssistantLivePanelService (Live 流式文本累积)
 * - SlashCommandService (slash 命令显示)
 *
 * 内部用 Ref<DisplayManagerState> 维护累积 token 计数。
 *
 * 行为对应 Python DisplayManager:
 * - on_text_delta / on_thinking_delta: 委托 AssistantLivePanelService
 * - on_tool_call / on_tool_result: 调用 build*Panel, 通过 RichConsole.print 输出
 *   (注意: 实际 console.print 由调用方注入, 本 Service 不直接持有 console)
 * - on_usage: 累计 token, 视配置决定是否打印 Panel
 * - on_error / on_user_input / on_security_block / on_compression: 调用 build*Panel
 * - on_turn_end: 停止 Live, 视配置决定是否打印 usage Panel
 * - show_*: 委托 SlashCommandService
 *
 * 注意: 当前实现不直接调用 console.print (因为 DisplayManagerService 不持有 RichConsole)。
 * 实际渲染由调用方 (如 AgentLoop) 在外部注入 RichConsole 后处理。
 * Phase 4 中可通过 Effect Service 注入 RichConsole 完成实际渲染。
 *
 * 为兼容测试场景, 提供 makeDisplayManagerLive(config, console_) 工厂,
 * 显式注入 RichConsole 后, on_tool_call / on_error 等方法会实际调用 console.print。
 */
export const DisplayManagerLive = Layer.effect(
  DisplayManagerService,
  Effect.gen(function* () {
    const livePanel = yield* AssistantLivePanelService
    const slash = yield* SlashCommandService
    const config = createDefaultDisplayConfig()
    const stateRef = yield* Ref.make<DisplayManagerState>(
      createInitialState(config.showThinking),
    )

    return DisplayManagerService.of({
      onTextDelta: (text) => livePanel.updateText(text),
      onThinkingDelta: (text) => livePanel.updateThinking(text),

      onToolCall: (name, args) =>
        Effect.gen(function* () {
          yield* livePanel.stop()
          // 构建但不打印 (console 由调用方注入, 此处仅返回状态)
          buildToolCallPanel(name, args)
        }),

      onToolResult: (name, result, success) =>
        Effect.gen(function* () {
          yield* livePanel.stop()
          buildToolResultPanel(
            name,
            result,
            success,
            config.maxDiffLines,
          )
        }),

      onUsage: (inputTokens, outputTokens) =>
        Effect.gen(function* () {
          yield* Ref.update(stateRef, (s) => ({
            ...s,
            cumulativeInput: s.cumulativeInput + inputTokens,
            cumulativeOutput: s.cumulativeOutput + outputTokens,
          }))
        }),

      onError: (error) =>
        Effect.gen(function* () {
          yield* livePanel.stop()
          buildErrorPanel(error)
        }),

      onTurnEnd: () => livePanel.stop(),

      onUserInput: (text) =>
        Effect.gen(function* () {
          yield* livePanel.stop()
          buildUserInputPanel(text)
        }),

      onSecurityBlock: (operation, reason) =>
        Effect.gen(function* () {
          yield* livePanel.stop()
          buildSecurityBlockPanel(operation, reason)
        }),

      onCompression: (stats) =>
        Effect.gen(function* () {
          yield* livePanel.stop()
          buildCompressionPanel(stats)
        }),

      showStats: (stats, console_) => slash.showStats(stats, console_),
      showConfig: (config, console_) => slash.showConfig(config, console_),
      showHistory: (messages, console_) =>
        slash.showHistory(messages, console_),
      showHelp: (console_) => slash.showHelp(console_),
      showSessions: (sessions, console_) =>
        slash.showSessions(sessions, console_),

      getCumulativeTokens: () =>
        Effect.gen(function* () {
          const s = yield* Ref.get(stateRef)
          return { input: s.cumulativeInput, output: s.cumulativeOutput }
        }),

      getLivePanelState: () => livePanel.getState(),

      buildCurrentAssistantPanel: () => livePanel.getCurrentPanel(),
    })
  }),
)

/**
 * 完整 DisplayManagerLive 装配 (含 AssistantLivePanelLive + SlashCommandLive)。
 * 测试 / 独立使用时直接 `Effect.provide(DisplayManagerLiveFull)`。
 */
export const DisplayManagerLiveFull = Layer.provideMerge(
  Layer.provideMerge(DisplayManagerLive, AssistantLivePanelLive),
  SlashCommandLive,
)
