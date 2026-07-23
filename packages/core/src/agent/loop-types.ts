/**
 * AgentLoop 类型定义 — 从 loop.ts 拆出（codebase-slim-v3 Phase 6 Task 6.1）。
 *
 * 聚合 AgentLoop 模块的对外契约类型：
 * - Provider / ToolRegistry: V2 SessionRunner 类型别名（渐进式迁移保留名称）
 * - AgentLoopConfig: AgentLoop 配置对象
 *
 * loop.ts 通过 `import type` + `export type` 重新导出，保持公共 API 不变。
 */
import type { AgentModeName, UICallback } from './types';
import type {
  SessionRunnerLLM,
  SessionRunnerToolRegistry,
} from '../session/runner';
import type { ToolSearchServiceInterface } from '../tools/tool-search';

// ============================================================================
// 外部依赖接口类型别名
// ============================================================================

/**
 * Provider 类型别名 — V2 迁移后统一为 SessionRunnerLLM（P2-3）。
 *
 * 原独立 Provider interface（stream 返回 Effect<Stream<AgentEvent>, AgentLoopError>）
 * 已删除：adaptLLMProvider 双重适配链由 adaptLLMClientToRunner 直接映射替代，
 * 错误通道从 AgentLoopError 收窄为 never（V2 LLMError 内联为 AgentEvent.error 事件）。
 *
 * 保留 Provider 别名供渐进式迁移：测试 mock 与 subagent 可继续引用 Provider 名称，
 * 语义等价 SessionRunnerLLM。
 */
export type Provider = SessionRunnerLLM;

/**
 * 工具注册表类型别名 — 委托到 V2 SessionRunnerToolRegistry。
 *
 * Task 1.9: 删除 loop.ts 内部 ToolRegistry interface（与 tool 包的 ToolRegistryService 不同），
 * 替换为 V2 等价类型 SessionRunnerToolRegistry 的别名。结构等价（get / list /
 * filterByPolicy / formatToolsForLLM），保留 ToolRegistry 名称用于 AgentLoopConfig
 * 与测试 mock 的类型引用，避免大规模重命名。
 */
export type ToolRegistry = SessionRunnerToolRegistry;

// ============================================================================
// AgentLoopConfig
// ============================================================================

/** AgentLoop 的配置。 */
export interface AgentLoopConfig {
  readonly provider: Provider;
  readonly toolRegistry: ToolRegistry;
  readonly uiCallback?: UICallback;
  readonly maxToolCallsPerTurn?: number;
  readonly maxIterations?: number;
  readonly maxSessionTokens?: number;
  readonly defaultMode?: AgentModeName;
  readonly systemPrompt?: string;
  /** 指定使用哪个 Agent 定义。默认 "code"。 */
  readonly agentId?: string;
  /**
   * 工作目录（ADR-009: 透传到 ToolContext.workdir，避免 streaming-tool-executor
   * 与 v2-bridge 回退到 process.cwd() 破坏 V2 Location 语义）。
   * 缺失时工具层回退到 process.cwd()（保留 TODO 注释）。
   */
  readonly workdir?: string;
  /** 自动模式：跳过所有权限检查（对应 Claude Code 的 --dangerously-skip-permissions）。 */
  readonly autoMode?: boolean;
  /** 是否启用自动压缩（默认 true）。 */
  readonly enableCompaction?: boolean;
  /** 是否启用 Hooks（默认 true）。 */
  readonly enableHooks?: boolean;
  /**
   * Task P1-17: 是否启用 Stop Hooks（默认 true）。
   *
   * Stop Hooks 是独立阶段（stop_pre_sample / stop_post_sample / stop_final），
   * 与 HookEvent.TurnEnd 并存。stop_pre_sample 可返回 shouldContinue=true 中断停止。
   * stop_post_sample 可注入 progress/attachment 消息。
   */
  readonly enableStopHooks?: boolean;
  /** Headless 模式：不触发 UI callback，输出到 stdout。 */
  readonly headless?: boolean;
  /** 输出格式（headless 模式下使用）。 */
  readonly outputFormat?: 'text' | 'json' | 'stream-json';
  /** v2-cleanup-activate-v1 阶段 1：默认模型 ID（供 SessionRunner 模型解析）。 */
  readonly modelId?: string;
  /** v2-cleanup-activate-v1 阶段 1：默认模型变体（供 SessionRunner variant 解析）。 */
  readonly modelVariant?: string;
  /**
   * Task P1-3: 可选 ToolSearchService 句柄。
   *
   * 注入后 SessionRunner 在 prompt 准备阶段调用 shouldAutoSearch，触发时把
   * deferred pool 中 top-N 相关工具元数据合并到 LLM request 的 tools 数组。
   * 缺失则保持原行为（全部工具 upfront 注入）。
   *
   * 调用方通常通过 Effect.serviceOption(ToolSearchService) 解析后注入；
   * 也可以显式构造 ToolSearchLive 后注入（用于测试或独立装配）。
   *
   * 注：类型为 ToolSearchServiceInterface（非 Tag 本身），否则 TS 无法解析方法签名。
   */
  readonly toolSearch?: ToolSearchServiceInterface;
  /**
   * Goal Mode 默认配置（可被 AgentRequest.goalMode per-run 覆盖）。
   * - goalMode=true 时启用目标驱动循环（持续多轮直到 GOAL_ACHIEVED_MARKER）。
   * - goal 为目标描述，由 buildGoalSystemPromptSuffix 注入 system prompt。
   */
  readonly goalMode?: boolean;
  readonly goal?: string;
}
