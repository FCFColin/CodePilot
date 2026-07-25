/**
 * ToolPluginRegistry — 基于配置的动态工具注册。
 *
 * 设计来源：OpenCode 的 plugin system + Claude Code 的 MCP tool discovery。
 *
 * 功能：
 * 1. 从配置中读取 mcp_servers 配置，动态注册 MCP 工具
 * 2. 从配置中读取 plugins 配置，动态加载插件工具
 * 3. 提供 /tools 命令查看已注册工具
 * 4. 支持运行时动态注册/注销工具
 *
 * 使用方式：
 * ```ts
 * const pluginLayer = ToolPluginRegistryLive({
 *   mcpServers: config.mcp_servers,
 *   plugins: config.plugins,
 * })
 * const fullLayer = Layer.mergeAll(baseLayer, pluginLayer)
 * ```
 */
import { Context, Effect, Layer, Ref } from "effect"
import { Schema } from "effect"
import type { ToolDefinition, ToolError } from "@codepilot/tool"
import { ToolRegistryService } from "@codepilot/tool"

// ============================================================================
// 类型
// ============================================================================

/** MCP 服务器配置 (插件注册用, 简化版 — 完整版见 @codepilot/mcp McpServerConfig) */
export interface PluginMcpServerConfig {
  readonly command: string
  readonly args?: ReadonlyArray<string>
  readonly env?: Readonly<Record<string, string>>
  readonly enabled?: boolean
}

/** 插件配置 */
export interface PluginConfig {
  readonly name: string
  readonly source: "npm" | "local" | "builtin"
  readonly path?: string
  readonly enabled?: boolean
  readonly config?: Readonly<Record<string, unknown>>
}

/** 工具插件注册配置 */
export interface ToolPluginRegistryConfig {
  readonly mcpServers?: Readonly<Record<string, PluginMcpServerConfig>>
  readonly plugins?: ReadonlyArray<PluginConfig>
}

// ============================================================================
// 错误类型
// ============================================================================

export class ToolPluginError extends Schema.TaggedError<ToolPluginError>()("ToolPluginError", {
  message: Schema.String,
  pluginName: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// ToolPluginRegistry Service
// ============================================================================

export interface ToolPluginRegistryInterface {
  /** 列出所有已注册的工具（从 ToolRegistryService 提取） */
  readonly listTools: () => Effect.Effect<ReadonlyArray<{ name: string; description: string }>, ToolError, ToolRegistryService>
  /** 获取工具详情 */
  readonly getTool: (name: string) => Effect.Effect<ToolDefinition | undefined, ToolError, ToolRegistryService>
  /** 动态注册一个工具 */
  readonly registerTool: (tool: ToolDefinition) => Effect.Effect<void, ToolError, ToolRegistryService>
  /** 注销一个工具 */
  readonly unregisterTool: (name: string) => Effect.Effect<void, ToolError, ToolRegistryService>
  /** 列出已注册的 MCP 服务器 */
  readonly listMcpServers: () => Effect.Effect<ReadonlyArray<string>>
}

export class ToolPluginRegistry extends Context.Tag("ToolPluginRegistry")<
  ToolPluginRegistry,
  ToolPluginRegistryInterface
>() {}

// ============================================================================
// Live 实现
// ============================================================================

export const ToolPluginRegistryLive = (
  config: ToolPluginRegistryConfig = {},
): Layer.Layer<ToolPluginRegistry, never, ToolRegistryService> =>
  Layer.effect(
    ToolPluginRegistry,
    Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      const registeredMcpServers = yield* Ref.make<Set<string>>(new Set())

      // 初始化 MCP 服务器（如果配置了）
      if (config.mcpServers) {
        for (const [name, serverConfig] of Object.entries(config.mcpServers)) {
          if (serverConfig.enabled === false) continue
          // MCP 服务器连接由 McpClientLive 处理，此处仅记录
          yield* Ref.update(registeredMcpServers, (s) => new Set(s).add(name)).pipe(
            Effect.catchAllCause(() => Effect.void),
          )
        }
      }

      // 初始化插件（如果配置了）
      if (config.plugins) {
        for (const plugin of config.plugins) {
          if (plugin.enabled === false) continue
          // 插件加载由 Plugin 系统处理，此处仅记录日志
          yield* Effect.logInfo(`[ToolPluginRegistry] 插件 ${plugin.name} 已配置 (source: ${plugin.source})`).pipe(
            Effect.catchAllCause(() => Effect.void),
          )
        }
      }

      return ToolPluginRegistry.of({
        listTools: () =>
          Effect.gen(function* () {
            const names = yield* registry.list()
            const tools: Array<{ name: string; description: string }> = []
            for (const name of names) {
              const tool = yield* registry.get(name)
              if (tool) {
                tools.push({ name: tool.name, description: tool.description })
              }
            }
            return tools
          }),

        getTool: (name: string) =>
          Effect.gen(function* () {
            return yield* registry.get(name)
          }),

        registerTool: (tool: ToolDefinition) =>
          Effect.gen(function* () {
            yield* registry.register(tool)
          }),

        unregisterTool: (name: string) =>
          Effect.gen(function* () {
            return yield* registry.unregister(name)
          }),

        listMcpServers: () =>
          Effect.gen(function* () {
            const servers = yield* Ref.get(registeredMcpServers)
            return Array.from(servers)
          }),
      })
    }),
  )
