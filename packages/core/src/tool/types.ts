import { Effect } from "effect"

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
 * Unified tool error. Uses a `_tag` discriminator (matches the project's
 * existing `DbError` / `ConfigError` convention) instead of @effect/schema's
 * TaggedErrorClass so the registry tests stay simple.
 */
export class ToolError {
  readonly _tag: ToolErrorTag
  readonly toolName?: string
  readonly cause?: unknown
  readonly message: string

  constructor(
    _tag: ToolErrorTag,
    message: string,
    opts?: { toolName?: string; cause?: unknown },
  ) {
    this._tag = _tag
    this.message = message
    this.toolName = opts?.toolName
    this.cause = opts?.cause
  }

  static notFound(name: string): ToolError {
    return new ToolError("ToolNotFoundError", `Tool not found: ${name}`, { toolName: name })
  }
  static validation(name: string, message: string): ToolError {
    return new ToolError("ToolValidationError", message, { toolName: name })
  }
  static execution(name: string, message: string, cause?: unknown): ToolError {
    return new ToolError("ToolExecutionError", message, { toolName: name, cause })
  }
  static permission(name: string, message: string): ToolError {
    return new ToolError("ToolPermissionError", message, { toolName: name })
  }
  static registration(name: string, message: string): ToolError {
    return new ToolError("ToolRegistrationError", message, { toolName: name })
  }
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
  readonly execute: (input: unknown, ctx: ToolContext) => Effect.Effect<ToolResult, ToolError>
}

/** Effect generator helper for tool bodies. */
export type ToolEffect<A> = Effect.Effect<A, ToolError>