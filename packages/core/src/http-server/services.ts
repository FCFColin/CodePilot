/**
 * Server 本地 Service Tag — 解耦 core/db 业务依赖。
 *
 * 设计要点（server-decouple-pure-v1）：
 * - server 包定义为纯 HTTP 框架，零 @codepilot 业务依赖
 * - 所有业务能力通过本文件定义的 Context.Tag 暴露
 * - 调用方（cli/commands/server.ts、desktop/sidecar-layer.ts）负责
 *   构建适配 Layer，把 core/db 的 Service 实现桥接到这些 Tag
 * - Context.Tag identifier 在整个项目中唯一（AGENTS.md 约定）
 *
 * 5 个 Service Tag：
 * - ServerSessionStore — 会话 CRUD
 * - ServerAgentRunner — Agent 运行（返回 Stream）
 * - ServerConfigStore — 配置读写
 * - ServerProviderRegistry — Provider 列表/测试
 * - ServerToolRegistry — 工具列表
 */
import { Context, Effect, Schema, Stream } from 'effect';

// ============================================================================
// 通用错误
// ============================================================================

/** Server 层统一错误（适配层把 core/db 错误统一包装为此类型）。 */
export class ServerError extends Schema.TaggedError<ServerError>()('ServerError', {
  message: Schema.String,
}) {}

// ============================================================================
// Session
// ============================================================================

/** 会话元信息（list/get 返回）。 */
export interface ServerSessionInfo {
  readonly id: string;
  readonly title: string | null;
  readonly createdAt: string | number;
  readonly updatedAt: string | number;
}

/** 会话消息（messages 返回，形状由调用方决定）。 */
export interface ServerSessionMessage {
  readonly [key: string]: unknown;
}

/**
 * ServerSessionStore — 会话存储 Service Tag。
 *
 * 对应 core 的 `agent.SessionStore` + 部分 `DrizzleDbService` 直接访问。
 * 适配层负责把 SessionStore.create/get/context 与 schema.session 直接查询
 * 桥接为本 Tag 的方法。
 */
export class ServerSessionStore extends Context.Tag('ServerSessionStore')<
  ServerSessionStore,
  {
    /** 列出全部会话（按 updatedAt 降序）。 */
    readonly list: () => Effect.Effect<ReadonlyArray<ServerSessionInfo>, ServerError>;
    /** 创建新会话，返回 sessionId。 */
    readonly create: () => Effect.Effect<string, ServerError>;
    /** 获取会话元信息，不存在返回 null。 */
    readonly get: (id: string) => Effect.Effect<ServerSessionInfo | null, ServerError>;
    /** 更新会话标题。 */
    readonly update: (id: string, title: string) => Effect.Effect<void, ServerError>;
    /** 删除会话（级联删除消息/文件/权限/工具调用）。 */
    readonly remove: (id: string) => Effect.Effect<void, ServerError>;
    /** 获取会话消息历史（按 seq 升序）。 */
    readonly messages: (
      id: string,
    ) => Effect.Effect<ReadonlyArray<ServerSessionMessage>, ServerError>;
  }
>() {}

// ============================================================================
// Agent
// ============================================================================

/** Agent 运行输入。 */
export interface ServerAgentRunInput {
  readonly userInput: string;
  readonly sessionId: string;
  readonly goalMode?: boolean;
  readonly goal?: string;
}

/** Agent 事件（形状由调用方决定，server 仅做透传）。 */
export type ServerAgentEvent = unknown;

/**
 * ServerAgentRunner — Agent 运行 Service Tag。
 *
 * 对应 core 的 `agent.AgentLoopService.run`。
 * 适配层负责在内部提供 SessionStore/AgentEventBus/ToolRequirements 依赖，
 * 返回的 Stream 不再需要额外 R 依赖（server handler 直接 Stream.runForEach）。
 */
export class ServerAgentRunner extends Context.Tag('ServerAgentRunner')<
  ServerAgentRunner,
  {
    /** 运行 Agent，返回事件流。 */
    readonly run: (
      input: ServerAgentRunInput,
    ) => Effect.Effect<Stream.Stream<ServerAgentEvent, never, never>, ServerError>;
  }
>() {}

// ============================================================================
// Config
// ============================================================================

/**
 * ServerConfigStore — 配置存储 Service Tag。
 *
 * 对应 core 的 `ConfigManager`。
 * getCurrent 失败时适配层应返回 null（handler 兼容此语义）。
 */
export class ServerConfigStore extends Context.Tag('ServerConfigStore')<
  ServerConfigStore,
  {
    /** 获取当前已加载配置（未加载时返回 null）。 */
    readonly getCurrent: () => Effect.Effect<unknown, ServerError>;
    /** 设置单个配置项（点路径）。 */
    readonly set: (key: string, value: unknown) => Effect.Effect<void, ServerError>;
    /** 重新加载配置。 */
    readonly reload: () => Effect.Effect<void, ServerError>;
  }
>() {}

// ============================================================================
// Provider
// ============================================================================

/** Provider 测试结果。 */
export interface ServerProviderTestResult {
  readonly ok: boolean;
  readonly provider: string;
  readonly error?: string;
}

/**
 * ServerProviderRegistry — Provider 注册表 Service Tag。
 *
 * 对应 core 的 `provider.LLMProviderRegistry`。
 * test 方法返回 ServerProviderTestResult（不抛错），适配层在内部
 * 把 ProviderUnavailableError / generate 错误转成 `{ ok: false, error }`。
 */
export class ServerProviderRegistry extends Context.Tag('ServerProviderRegistry')<
  ServerProviderRegistry,
  {
    /** 列出已注册 provider 名。 */
    readonly list: () => Effect.Effect<ReadonlyArray<string>, ServerError>;
    /** 测试 provider（name 为空时测试 active provider）。 */
    readonly test: (
      name: string | undefined,
    ) => Effect.Effect<ServerProviderTestResult, ServerError>;
  }
>() {}

// ============================================================================
// Tool
// ============================================================================

/**
 * ServerToolRegistry — 工具注册表 Service Tag。
 *
 * 对应 core 的 `ToolRegistryService`。
 */
export class ServerToolRegistry extends Context.Tag('ServerToolRegistry')<
  ServerToolRegistry,
  {
    /** 列出已注册工具名。 */
    readonly list: () => Effect.Effect<ReadonlyArray<string>, ServerError>;
  }
>() {}

// ============================================================================
// 聚合类型 — 所有 server 业务 Tag 的并集
// ============================================================================

/** server handler 所需的全部 Service Tag。 */
export type ServerServices =
  | ServerSessionStore
  | ServerAgentRunner
  | ServerConfigStore
  | ServerProviderRegistry
  | ServerToolRegistry;
