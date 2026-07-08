/**
 * TODO: extract the decodeInput pattern (Schema.decodeUnknownSync wrapped in
 * Effect.try) to a shared utility - it's currently duplicated across 12 files.
 * tracker: docs/migration/deferred-items-tracker.md#P3-D12.4.1-tool-index
 *
 * Tool module entry point.
 *
 * Architecture:
 * - `types.ts`      — ToolContext, ToolResult, ToolError, ToolDefinition
 * - `schema.ts`     — @effect/schema input schemas per built-in tool
 * - `service.ts`    — ToolService & ToolRegistryService Context.Tag services
 * - `registry.ts`   — ToolRegistryLive Layer (Ref<Map>-backed)
 * - `executor.ts`   — ToolExecutorService（带安全检查的工具执行器，T1.D.9）
 * - `builtin/`      — bash / read / write / edit / glob / grep / fetch tools
 *
 * ADR-024 (全盘 Effect-TS): all tool I/O is Effect-returning. Each tool's
 * execute(input, ctx) returns Effect.Effect<ToolResult, ToolError>. The
 * registry exposes register/get/list/execute as Effect-returning methods.
 */

export * from "./types"
export * from "./schema"
export * from "./service"
export * from "./registry"
export * from "./executor"
export * as BuiltinTools from "./builtin"
export { allBuiltins, BuiltinToolsLayer } from "./builtin"
export * from "./tools"