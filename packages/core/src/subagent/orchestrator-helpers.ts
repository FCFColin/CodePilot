// Orchestrator 辅助函数 — 工具过滤 + 流收集 + 子 AgentLoop 运行 + 错误转换。
//
// 从 coordinator.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
// 被 orchestrator-live.ts 依赖（runIsolatedAgentLoop / toSubAgentError / toSubAgentResult）。
//
// 职责：
// - filterToolRegistry：创建工具注册表的过滤视图（公共 API）
// - collectFinalText：收集 AgentEvent 流中的 text_delta（内部）
// - runIsolatedAgentLoop：在独立 Layer 中运行子 AgentLoop（内部）
// - toSubAgentError / toSubAgentResult：错误与结果适配（内部）
import { Effect, Either, Layer, type Scope, Stream } from 'effect';

import type { ToolRequirements } from '@codepilot/tool';
import {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStore,
  type Provider,
  type ToolRegistry,
  type AgentEvent,
} from '../agent';
import { SessionStoreTestLive } from '../session/store';
import { AgentEventBusTestLive } from '../agent/event-bus';
import { makeDrizzleDbLive } from '@codepilot/db';
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_READONLY_TOOLS,
  DEFAULT_SUBAGENT_SYSTEM_PROMPT,
  SubAgentError,
  type SubAgentResult,
} from './types';

// ============================================================================
// 工具注册表过滤视图
// ============================================================================

/** 创建工具注册表的过滤视图（对应 Python ToolRegistry.subset），仅暴露 allowedNames 中的工具。 */
export function filterToolRegistry(
  registry: ToolRegistry,
  allowedNames: ReadonlyArray<string>,
): ToolRegistry {
  const allowed = new Set(allowedNames);
  return {
    get: (name: string) => (allowed.has(name) ? registry.get(name) : undefined),
    list: () => registry.list().filter((t) => allowed.has(t.name)),
    filterByPolicy: (opts: { readonly readonly: boolean }) =>
      registry.filterByPolicy(opts).filter((t) => allowed.has(t.name)),
    formatToolsForLLM: () =>
      registry
        .list()
        .filter((t) => allowed.has(t.name))
        .map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: { type: 'object', properties: {} },
        })),
  };
}

// ============================================================================
// 流收集 + 子 AgentLoop 运行
// ============================================================================

/** 收集 AgentEvent 流中的 text_delta 事件，拼接为最终文本。遇到 error 事件且无 text → 抛 SubAgentError。 */
function collectFinalText(
  stream: Stream.Stream<AgentEvent, never, ToolRequirements>,
): Effect.Effect<string, SubAgentError, ToolRequirements> {
  return Effect.gen(function* () {
    let text = '';
    let errorMsg: string | null = null;
    yield* stream.pipe(
      Stream.runForEach((ev: AgentEvent) =>
        Effect.sync(() => {
          switch (ev.type) {
            case 'text_delta':
              text += ev.text;
              break;
            case 'error':
              errorMsg = ev.error;
              break;
            default:
              break;
          }
        }),
      ),
    );
    if (errorMsg !== null && text === '') {
      return yield* Effect.fail(new SubAgentError({ message: errorMsg }));
    }
    return text;
  });
}

interface SubAgentRunConfig {
  readonly provider: Provider;
  readonly toolRegistry: ToolRegistry;
  readonly modelId?: string;
}

interface SubAgentRunTask {
  readonly task: string;
  readonly systemPrompt?: string;
  readonly toolNames?: ReadonlyArray<string>;
  readonly maxToolCalls?: number;
  readonly maxIterations?: number;
}

/**
 * 在独立 Layer 中运行子 AgentLoop：构造 SessionStore + AgentEventBus + DrizzleDbService
 * deps，调用 svc.run + collectFinalText，返回最终文本。
 *
 * error 通道声明为 unknown：subProgram 失败可能来自 SessionStore/AgentLoopService/DrizzleDb 等，
 * 类型不固定。spawnImpl/spawnWithoutTracker 用 Effect.either 捕获；
 * makeResearchSubagent.run 用 Effect.mapError 转换为 SubAgentError。
 */
export function runIsolatedAgentLoop(
  config: SubAgentRunConfig,
  taskDef: SubAgentRunTask,
): Effect.Effect<string, unknown, ToolRequirements | Scope.Scope> {
  return Effect.gen(function* () {
    const toolNames = taskDef.toolNames ?? DEFAULT_READONLY_TOOLS;
    const filteredTools = filterToolRegistry(config.toolRegistry, toolNames);
    const subConfig = {
      provider: config.provider,
      toolRegistry: filteredTools,
      maxToolCallsPerTurn: taskDef.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
      maxIterations: taskDef.maxIterations ?? DEFAULT_MAX_ITERATIONS,
      systemPrompt: taskDef.systemPrompt ?? DEFAULT_SUBAGENT_SYSTEM_PROMPT,
      // P1-18: 透传 modelId，避免 SessionRunner "No model is selected"
      modelId: config.modelId ?? 'deepseek-chat',
    };

    // P1-19: Layer.provide（非 mergeAll）以将 SessionStore/AgentEventBus/DrizzleDbService
    // 注入 SubAgentLoopLive 构建期；mergeAll 不解析层间依赖，会导致 Service not found。
    const SubAgentLoopLive = makeAgentLoopLive(subConfig);
    const subDeps = Layer.mergeAll(
      SessionStoreTestLive,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );
    const subLayer = Layer.mergeAll(Layer.provide(SubAgentLoopLive, subDeps), subDeps);

    const subProgram = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: taskDef.task, sessionId: sid });
      return yield* collectFinalText(stream);
    });

    return yield* subProgram.pipe(Effect.provide(subLayer));
  });
}

// ============================================================================
// 错误与结果适配
// ============================================================================

/** 将非 SubAgentError 错误转换为 SubAgentError（保留原错误为 cause）。 */
export function toSubAgentError(e: unknown): SubAgentError {
  return e instanceof SubAgentError
    ? e
    : new SubAgentError({
        message: e instanceof Error ? e.message : String(e),
        cause: e,
      });
}

/** 将 Effect.either 结果适配为 SubAgentResult（success/failure 二选一）。 */
export function toSubAgentResult(task: string, result: Either.Either<string, unknown>): SubAgentResult {
  return result._tag === 'Left'
    ? {
        task,
        success: false,
        output: '',
        error: (result.left as { message?: string }).message ?? String(result.left),
      }
    : { task, success: true, output: result.right };
}
