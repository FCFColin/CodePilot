/**
 * Tool module entry point.
 *
 * Architecture:
 * - `types.ts`      — ToolContext, ToolResult, ToolError, ToolDefinition
 * - `schema.ts`     — @effect/schema input schemas per built-in tool
 * - `service.ts`    — ToolService & ToolRegistryService Context.Tag services
 * - `registry.ts`   — ToolRegistryLive Layer (Ref<Map>-backed)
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
export * as BuiltinTools from "./builtin"
export { allBuiltins, BuiltinToolsLayer } from "./builtin"