import { Context, Effect } from "effect"
import type { ToolContext, ToolDefinition, ToolError, ToolResult, ToolRequirements } from "./types"
import type { ToolInfo } from "./tool-def"

/**
 * ToolService — abstract service Tag for a single tool.
 *
 * ADR-024 (全盘 Effect-TS): each tool is exposed as a Context.Tag service
 * whose `execute` returns an Effect. Concrete tools are plain values
 * satisfying `ToolDefinition`; they are registered with ToolRegistryService.
 *
 * NOTE on the `Context.Tag` pattern (Effect 3.21.x): the type `ToolService`
 * (the Tag identifier) does NOT expose the interface methods when used as a
 * parameter type — only `yield* ToolService` does. We therefore use
 * `ToolDefinition` (the interface) for all value types in the registry and
 * builtins, and reserve `ToolService` for context-based access in callers
 * that want a "current tool" capability.
 */
export class ToolService extends Context.Tag("ToolService")<
  ToolService,
  ToolDefinition
>() {}

/**
 * ToolRegistryService — registry of named tools.
 *
 * Mirrors the OpenCode ToolRegistry.Interface shape but uses the project's
 * existing `Context.Tag("Name")<S, I>()` convention (see ToolService above).
 * The registry is the single integration point between the
 * agent conversation loop and the tool implementations.
 *
 * Value types in the interface use `ToolDefinition` (the interface) rather
 * than `ToolService` (the Tag) so that `.name` / `.description` / `.execute`
 * are statically visible — see the note on ToolService above.
 */
export interface ToolRegistryInterface {
  /** Register a tool under its `name`. Replaces existing registrations. */
  readonly register: (tool: ToolDefinition) => Effect.Effect<void, ToolError>
  /** Remove a tool by name. No-op if not registered. */
  readonly unregister: (name: string) => Effect.Effect<void, ToolError>
  /** Get a tool by name (fails with ToolNotFoundError). */
  readonly get: (name: string) => Effect.Effect<ToolDefinition, ToolError>
  /** List all registered tool names. */
  readonly list: () => Effect.Effect<ReadonlyArray<string>, ToolError>
  /**
   * @deprecated 改用 `ToolExecutorService.execute`（见 `./executor.ts`）。
   *
   * 此方法已被 `ToolExecutorService.execute` 取代。原因：
   * `ToolExecutorService.execute` 在执行链上自动获得以下安全/可观测能力，
   * 而 `ToolRegistryService.execute` 直接调用工具实现，无任何安全检查：
   * - `SecurityService.assertPermission`（权限检查）
   * - `SecurityService.validateCommand`（命令过滤，shell 类工具兜底）
   * - `SecurityService.sanitizeToolResult`（输出过滤）
   * - `recordToolCallMetric`（Telemetry metric）
   * - `auditLogEvent`（AuditLog）
   *
   * 调用方应通过 `ToolExecutorService.execute` 执行工具，以确保安全策略一致。
   * 本方法仅保留向后兼容，Task 1.7+ 将进一步评估。
   *
   * Execute a registered tool by name. Fails with ToolNotFoundError if missing.
   */
  readonly execute: (
    name: string,
    input: unknown,
    ctx: ToolContext,
  ) => Effect.Effect<ToolResult, ToolError, ToolRequirements>
  /** List lazy ToolInfo metadata for all registered tools (no execute fn). */
  readonly listInfo: () => Effect.Effect<ReadonlyArray<ToolInfo>, ToolError>
}

export class ToolRegistryService extends Context.Tag("ToolRegistryService")<
  ToolRegistryService,
  ToolRegistryInterface
>() {}