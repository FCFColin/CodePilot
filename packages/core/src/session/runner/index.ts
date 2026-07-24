/**
 * SessionRunner — V2 durable Session 主循环服务（bridge-benchmark-gaps-v1 Task 3.1）。
 *
 * 职责：drain 一个 local continuation —— 从已记录的 Session 历史运行一次 provider 尝试，
 * 处理 steer/queue promotion，循环直到无 pending 工具调用与输入。
 *
 * 设计参考：opencode/packages/core/src/session/runner/index.ts
 * CodePilot 化简：
 * - Service 用 Context.Tag("SessionRunner")<Self, Interface>() 模式（AGENTS.md）。
 * - Live 用 Layer.effect（注入 SessionStore / SessionContextEpoch / SessionRunnerModel /
 *   DrizzleDbService / AgentEventBus / SessionSnapshots / SessionHistory）。
 * - 主循环实现见 ./llm.ts（buildSessionRunnerInternals）；模型解析见 ./model.ts。
 * - P0-4 SubTask 4.4: SessionRunner 已接入 AgentLoopService（V2 架构：SessionRunner
 *   → AgentEventBus → AgentLoopService.run 订阅消费 Stream）。V2 为唯一生产路径。
 *
 * - 错误用 Schema.TaggedError（RunError）
 * - 错误通道类型显式声明
 */
import { Context, Effect, Layer, Schema } from 'effect';
import { DrizzleDbService } from '../../database';
import type { ToolRequirements } from '../../tool-framework';
import { SessionStore } from '../store';
import { SessionSnapshots } from '../snapshot';
import { SessionHistory } from '../history';
import { SessionContextEpoch } from '../../memory/system-context/epoch';
import { AgentEventBus } from '../../agent/event-bus';
import { SessionRunnerModel } from './model';
import { buildSessionRunnerInternals, type SessionRunnerConfig, SessionRunnerError } from './llm';

// Re-export SessionRunnerConfig / SessionRunnerLLM / SessionRunnerToolRegistry
// Task 1.9: ToolRegistry interface 替换为 V2 等价类型 SessionRunnerToolRegistry
export type { SessionRunnerConfig, SessionRunnerLLM, SessionRunnerToolRegistry } from './llm';

// ============================================================================
// RunError — Schema.TaggedError
// ============================================================================

/** SessionRunner.run 失败（聚合内部 SessionRunnerError，含 sessionId 与 cause）。 */
export class RunError extends Schema.TaggedError<RunError>()('RunError', {
  message: Schema.String,
  sessionId: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// SessionRunner Service（SubTask 3.1）
// ============================================================================

/**
 * SessionRunner Service — V2 durable Session 主循环。
 *
 * `run({ sessionID, force })`:
 * - force=true: 即使无 pending 输入也执行一次 provider 尝试。
 * - force=false: 仅当有 pending steer/queue 输入时才运行。
 *
 * 返回 `Effect<void, RunError, ToolRequirements>`（R 通道含 ToolRequirements，
 * 由调用方环境提供安全 Service：SandboxService / PinnedDnsService / McpClientService 等）。
 */
export class SessionRunner extends Context.Tag('SessionRunner')<
  SessionRunner,
  {
    readonly run: (opts: {
      readonly sessionID: string;
      readonly force?: boolean;
      /** 透传 goalMode（覆盖 config.goalMode，支持 per-run 控制）。 */
      readonly goalMode?: boolean;
      /** 透传 goal（覆盖 config.goal，支持 per-run 控制）。 */
      readonly goal?: string;
    }) => Effect.Effect<void, RunError, ToolRequirements>;
  }
>() {}

// ============================================================================
// SessionRunnerLive — Layer.effect 工厂（config 注入 + 环境依赖）
// ============================================================================

/**
 * 构造 SessionRunner Live Layer。
 *
 * 与 makeAgentLoopLive(config) 风格一致：config 提供 provider / toolRegistry / executeTool /
 * 默认模型；环境提供 SessionStore / SessionContextEpoch / SessionRunnerModel / DrizzleDbService /
 * AgentEventBus / SessionSnapshots / SessionHistory。
 *
 * Layer.effect 内部：
 * 1. 调用 buildSessionRunnerInternals(config) 解析依赖并组装 run 函数。
 * 2. 将内部 SessionRunnerError 映射为 RunError（Service 对外契约）。
 *
 * Layer 依赖（R）: SessionStore | SessionContextEpoch | SessionRunnerModel | DrizzleDbService |
 * AgentEventBus | SessionSnapshots | SessionHistory。
 *
 * v2-cleanup-activate-v1 阶段 1：新增 AgentEventBus 依赖，SessionRunner 内部将
 * AgentEvent / tool_result / turn_end 事件发布到 bus，供 AgentLoopService.run
 * 订阅者消费（V2 架构：SessionRunner → bus → Stream）。
 *
 * Task P0-7：新增 SessionSnapshots 依赖，runSessionLoop 启动时调用 snapshots.restore
 * 实现中断恢复检查点（失败安全：restore 失败 fallback 到新会话）。
 */
export function makeSessionRunnerLive(
  config: SessionRunnerConfig,
): Layer.Layer<
  SessionRunner,
  never,
  | SessionStore
  | SessionContextEpoch
  | SessionRunnerModel
  | DrizzleDbService
  | AgentEventBus
  | SessionSnapshots
  | SessionHistory
> {
  return Layer.effect(
    SessionRunner,
    Effect.gen(function* () {
      const internals = yield* buildSessionRunnerInternals(config);
      return SessionRunner.of({
        run: (opts) =>
          internals.run(opts).pipe(
            Effect.mapError(
              (e: SessionRunnerError) =>
                new RunError({
                  message: e.message,
                  sessionId: e.sessionId,
                  cause: e.cause,
                }),
            ),
          ),
      });
    }),
  );
}
