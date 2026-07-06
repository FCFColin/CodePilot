import { Context, Effect } from "effect"
import type { ToolContext, ToolDefinition, ToolError, ToolResult } from "./types"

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
 * existing `Context.Tag("Name")<S, I>()` convention (see LoggerService /
 * DbService). The registry is the single integration point between the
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
  /** Convenience: execute a tool by name. Tool-level errors are wrapped. */
  readonly execute: (
    name: string,
    input: unknown,
    ctx: ToolContext,
  ) => Effect.Effect<ToolResult, ToolError>
}

export class ToolRegistryService extends Context.Tag("ToolRegistryService")<
  ToolRegistryService,
  ToolRegistryInterface
>() {}