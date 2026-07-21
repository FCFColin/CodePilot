/**
 * SessionRunner LLM 主循环模块入口（由 llm.ts 拆分）。
 *
 * 职责：re-export 全部公开 API，保持 `import { ... } from ".../runner/llm"` 调用方零改动。
 *
 * 模块结构（Task 3.3 合并 9 → 4 文件）：
 * - `types`: 类型 / 错误 / 配置接口（SessionRunnerLLM / SessionRunnerToolRegistry /
 *   ContinueAfterCompaction / ContinueAfterOverflowCompaction / SessionRunnerError /
 *   TurnOutcome / Promotion / SessionRunnerConfig / SessionRunnerInternals）。
 * - `compact`: 压缩 / Promotion / 工具物化工厂（makeCompactIfNeeded +
 *   makeHandlePromotion + makeToolMaterialization，含 CompactIfNeededFn /
 *   HandlePromotionFn / ToolMaterialization 类型）。
 * - `session-loop`: 主循环 + 单轮 Turn 工厂（makeRunSessionLoop + makeRunTurnAttempt，
 *   含 RunSessionLoopFn / RunTurnAttemptFn 类型）。
 * - `internals`: buildSessionRunnerInternals 编排（装配各工厂 + run 对外句柄）+
 *   纯函数辅助（getPendingInputs / markPromoted / renderSystemPrompt）。
 *
 * 原设计参考：opencode/packages/core/src/session/runner/llm.ts
 * CodePilot 化简：
 * - LLM 接入：v2-cleanup-activate-v1 阶段 1 移除对 agent/loop 的 Provider import 依赖，
 *   改为本地定义 SessionRunnerLLM 接口（结构与 V1 Provider 兼容，便于 V1 入口直接传入）。
 *   v2-cleanup-activate-v1 阶段 2 在 packages/llm/src/index.ts 中将 createProviderFromConfig
 *   委托给 makeLLMClient（Route 四轴），LLMClient 经 adaptLLMClientToRunner 直接适配为 SessionRunnerLLM，
 *   再作为 SessionRunnerLLM 注入 SessionRunner — 至此 SessionRunner 实际走 Route LLM 路径。
 * - SessionHistory.entriesForRunner: 独立 history 模块（P0-4 SubTask 4.3），委托 SessionStore.context()。
 * - compactIfNeeded: 真实 extractive 压缩策略（P0-4 SubTask 4.2），超阈值时保留近 4 轮原文 + 旧消息摘要；
 *   Task P1-16 升级为 snipCompactIfNeeded（PreservedSegment + 物理释放）。
 * - snapshots.capture: 真实快照捕获（P0-4 SubTask 4.1），委托 SessionSnapshots 服务。
 * - toolMaterialization.settle 的 ToolDefinition 暂用 @codepilot/tool 现有定义（Task 13 改造为 opaque）。
 * - AgentEventBus 发布：每个 AgentEvent 同步发布到 bus，供 AgentLoopService.run 订阅者消费
 *   （V2 架构：SessionRunner 生产事件 → bus → AgentLoopService.run 消费 Stream）。
 */

// 公开 API（类型 / 错误 / 配置接口）
export {
  ContinueAfterCompaction,
  ContinueAfterOverflowCompaction,
  SessionRunnerError,
} from './types';
export type {
  Promotion,
  SessionRunnerConfig,
  SessionRunnerInternals,
  SessionRunnerLLM,
  SessionRunnerToolRegistry,
  TurnOutcome,
} from './types';

// 公开 API（主装配入口）
export { buildSessionRunnerInternals } from './internals';
