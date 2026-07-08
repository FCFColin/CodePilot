import { Effect, Schema } from "effect"

/**
 * Tool module type definitions.
 *
 * Design notes:
 * - Follows ADR-024 (全盘 Effect-TS): all tool I/O is expressed via Effect.
 * - ToolService / ToolRegistryService live in service.ts (Context.Tag).
 * - This file holds plain types & error classes shared across the module.
 */

/** Branded-style tool name. Validated by validateToolName. */
export type ToolName = string

/** Pattern for valid tool names: ASCII letter start, alnum/underscore/dash body. */
export const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

export function validateToolName(name: string): boolean {
  return TOOL_NAME_PATTERN.test(name)
}

/**
 * Context passed to each tool execution. Mirrors the OpenCode Tool.Context
 * shape but uses plain strings for IDs (no schema-branding dependency here).
 */
export interface ToolContext {
  readonly sessionID: string
  readonly agentID: string
  readonly messageID: string
  readonly toolCallID: string
  /** Working directory hint for filesystem-aware tools. */
  readonly workdir?: string
  /** Optional permission ruleset names (integration point with security module). */
  readonly permissions?: ReadonlyArray<string>
  /** Caller-provided metadata bag (e.g. tool-call timing hints). */
  readonly metadata?: Readonly<Record<string, unknown>>
}

/** Rich content block returned by tools alongside the textual `output`. */
export type ToolContent =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "file"
      readonly data: string
      readonly mime: string
      readonly name?: string
    }

/** Result returned by a tool execution. */
export interface ToolResult {
  /** Primary model-facing textual output. */
  readonly output: string
  /** Optional structured payload (validated against the tool's output schema). */
  readonly structured?: unknown
  /** Optional rich content blocks (text/file). */
  readonly content?: ReadonlyArray<ToolContent>
  /** Marks this result as an error for the model conversation loop. */
  readonly isError?: boolean
  /** Optional metadata returned to the caller. */
  readonly metadata?: Readonly<Record<string, unknown>>
}

/** Discriminator for ToolError variants. */
export type ToolErrorTag =
  | "ToolNotFoundError"
  | "ToolValidationError"
  | "ToolExecutionError"
  | "ToolPermissionError"
  | "ToolRegistrationError"

/**
 * Unified tool error variants. Each variant is a separate Schema.TaggedError
 * class (ADR-024 全盘 Effect-TS), combined into the `ToolError` union type.
 * The `ToolError` const provides backward-compatible factory methods.
 */

export class ToolNotFoundError extends Schema.TaggedError<ToolNotFoundError>()("ToolNotFoundError", {
  toolName: Schema.optional(Schema.String),
  message: Schema.String,
}) {}

export class ToolValidationError extends Schema.TaggedError<ToolValidationError>()("ToolValidationError", {
  toolName: Schema.optional(Schema.String),
  message: Schema.String,
}) {}

export class ToolExecutionError extends Schema.TaggedError<ToolExecutionError>()("ToolExecutionError", {
  toolName: Schema.optional(Schema.String),
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

export class ToolPermissionError extends Schema.TaggedError<ToolPermissionError>()("ToolPermissionError", {
  toolName: Schema.optional(Schema.String),
  message: Schema.String,
}) {}

export class ToolRegistrationError extends Schema.TaggedError<ToolRegistrationError>()("ToolRegistrationError", {
  toolName: Schema.optional(Schema.String),
  message: Schema.String,
}) {}

/** Union type of all tool error variants. */
export type ToolError =
  | ToolNotFoundError
  | ToolValidationError
  | ToolExecutionError
  | ToolPermissionError
  | ToolRegistrationError

/** Backward-compatible factory methods - all existing call sites continue to work. */
export const ToolError = {
  notFound: (name: string): ToolNotFoundError =>
    new ToolNotFoundError({ message: `Tool not found: ${name}`, toolName: name }),
  validation: (name: string, message: string): ToolValidationError =>
    new ToolValidationError({ message, toolName: name }),
  execution: (name: string, message: string, cause?: unknown): ToolExecutionError =>
    new ToolExecutionError({ message, toolName: name, cause }),
  permission: (name: string, message: string): ToolPermissionError =>
    new ToolPermissionError({ message, toolName: name }),
  registration: (name: string, message: string): ToolRegistrationError =>
    new ToolRegistrationError({ message, toolName: name }),
}

/** Convenience constructors for ToolResult. */
export const textResult = (output: string, opts?: Partial<ToolResult>): ToolResult => ({
  output,
  ...opts,
})

export const errorResult = (message: string, opts?: Partial<ToolResult>): ToolResult => ({
  output: message,
  isError: true,
  ...opts,
})

/**
 * A self-contained tool definition. Each built-in tool is created via
 * `ToolService.of(ToolDefinition)` — i.e. the definition *is* the service
 * instance, so the registry can hold plain values without needing a Layer
 * per tool.
 */
export interface ToolDefinition {
  readonly name: string
  readonly description: string
  /** JSON Schema object describing expected input shape (for LLM tool discovery). */
  readonly inputSchema?: Record<string, unknown>
  readonly execute: (input: unknown, ctx: ToolContext) => Effect.Effect<ToolResult, ToolError>
}

/** Effect generator helper for tool bodies. */
export type ToolEffect<A> = Effect.Effect<A, ToolError>