// ContextService Effect Service
// 全盘 Effect-TS（ADR-024）：Context.Tag Service，方法返回 Effect
import { Context, Effect, Schema } from 'effect';
import type { PinnedDnsService } from '@codepilot/security';
import type {
  BuildContext,
  CompressionStats,
  ContextError,
  ContextRuntimeConfig,
  ContextStats,
  Message,
  SystemContextProvider,
} from './types';

/**
 * ContextService — 上下文管理核心服务。
 *
 * 对应 Python ContextManager：
 * - 维护对话历史与累计 token 用量
 * - 在达到压缩阈值时触发压缩（build/maybeCompress）
 * - 支持插件式 SystemContext 提供者
 * - 数据持久化由 Layer 实现（Drizzle SQLite，ADR-027）
 *
 * 设计参考 OpenCode SystemContext algebra（context-epoch.ts），
 * 但保留 CodePilot 的压缩策略（summary/truncate/hybrid/layered）。
 */
export class ContextService extends Context.Tag('ContextService')<
  ContextService,
  {
    /**
     * 从消息列表构建上下文（对应 Python get_context）。
     * 可能触发自动压缩，加载 SystemContext 提供者内容。
     */
    readonly build: (
      messages: ReadonlyArray<Message>,
    ) => Effect.Effect<BuildContext, ContextError, PinnedDnsService>;

    /**
     * 压缩上下文（对应 Python force_compress）。
     * 返回压缩后的 BuildContext；无需压缩时原样返回。
     */
    readonly compress: (
      context: BuildContext,
    ) => Effect.Effect<BuildContext, ContextError, PinnedDnsService>;

    /** 检查是否需要压缩，需要则触发（对应 Python maybe_compress）。 */
    readonly maybeCompress: () => Effect.Effect<
      CompressionStats | null,
      ContextError,
      PinnedDnsService
    >;

    /** 强制触发压缩（对应 Python force_compress）。 */
    readonly forceCompress: () => Effect.Effect<
      CompressionStats | null,
      ContextError,
      PinnedDnsService
    >;

    /** 添加消息到上下文（对应 Python add_message）。 */
    readonly addMessage: (
      role: string,
      content: Message['content'],
    ) => Effect.Effect<void, ContextError>;

    /** 添加 Message 对象（对应 Python add_message_obj）。 */
    readonly addMessageObj: (message: Message) => Effect.Effect<void, ContextError>;

    /** 获取当前上下文统计（对应 Python get_stats）。 */
    readonly getStats: () => Effect.Effect<ContextStats, ContextError>;

    /** 更新累计用量（对应 Python update_usage）。 */
    readonly updateUsage: (
      inputTokens: number,
      outputTokens: number,
    ) => Effect.Effect<void, ContextError>;

    /** 截断消息历史到指定轮次（对应 Python truncate_to_turn）。 */
    readonly truncateToTurn: (turn: number) => Effect.Effect<number, ContextError>;

    /** 清空对话历史，保留 system_prompt（对应 Python clear）。 */
    readonly clear: () => Effect.Effect<void, ContextError>;

    /** 刷新 SystemContext 提供者缓存（对应 Python refresh_system_context）。 */
    readonly refreshSystemContext: () => Effect.Effect<void, ContextError, PinnedDnsService>;

    /** 注册上下文提供者（对应 SystemContext.register）。 */
    readonly registerProvider: (
      provider: SystemContextProvider,
    ) => Effect.Effect<void, ContextError>;

    /** 注销上下文提供者（对应 SystemContext.unregister）。 */
    readonly unregisterProvider: (name: string) => Effect.Effect<void, ContextError>;

    /** 获取当前运行时配置。 */
    readonly getConfig: () => ContextRuntimeConfig;
  }
>() {}

/**
 * Context 模块装配错误（Layer 构建失败时使用）。
 */
export class ContextLayerError extends Schema.TaggedError<ContextLayerError>()(
  'ContextLayerError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}
