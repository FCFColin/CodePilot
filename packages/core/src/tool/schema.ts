import { Schema } from "effect"

/**
 * Tool input/output schemas.
 *
 * Each built-in tool exposes its input Schema here so the registry can
 * validate raw input before invoking `execute`, and so external callers
 * (MCP, REST) can derive a JSON schema for tool discovery.
 *
 * Schemas use @effect/schema 0.75.x API (Schema.Struct, Schema.optional,
 * Schema.annotations for descriptions).
 */

/** Positive integer >0. */
export const PositiveInt = Schema.Number.pipe(
  Schema.int(),
  Schema.greaterThan(0),
)

/** Non-negative integer >=0. */
export const NonNegInt = Schema.Number.pipe(
  Schema.int(),
  Schema.greaterThanOrEqualTo(0),
)

/** Bounded positive int used for line offsets / limits. */
export const Limit = Schema.Number.pipe(
  Schema.int(),
  Schema.greaterThan(0),
  Schema.lessThanOrEqualTo(10_000),
)

/** Bash tool input. */
export const BashInput = Schema.Struct({
  command: Schema.String.annotations({ description: "Shell command string to execute" }),
  workdir: Schema.String.pipe(Schema.optional).annotations({
    description: "Working directory. Defaults to ctx.workdir or process cwd.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(10 * 60 * 1000),
    Schema.optional,
  ).annotations({
    description: "Timeout in milliseconds (max 600000). Defaults to 120000.",
  }),
})

/** Read tool input. */
export const ReadInput = Schema.Struct({
  path: Schema.String.annotations({ description: "Absolute or relative file path to read" }),
  offset: NonNegInt.pipe(Schema.optional).annotations({
    description: "1-based line offset to start reading from. Defaults to 1.",
  }),
  limit: Limit.pipe(Schema.optional).annotations({
    description: "Maximum number of lines to return. Defaults to 2000.",
  }),
})

/** Write tool input. */
export const WriteInput = Schema.Struct({
  path: Schema.String.annotations({ description: "File path to write" }),
  content: Schema.String.annotations({ description: "Content to write to the file" }),
  createDirs: Schema.Boolean.pipe(Schema.optional).annotations({
    description: "Create parent directories if missing. Defaults to true.",
  }),
})

/** Edit tool input. */
export const EditInput = Schema.Struct({
  path: Schema.String.annotations({ description: "File path to edit" }),
  oldString: Schema.String.annotations({ description: "Exact text to replace" }),
  newString: Schema.String.annotations({
    description: "Replacement text. Must differ from oldString.",
  }),
  replaceAll: Schema.Boolean.pipe(Schema.optional).annotations({
    description: "Replace all occurrences (default false).",
  }),
})

/** Glob tool input. */
export const GlobInput = Schema.Struct({
  pattern: Schema.String.annotations({
    description: "Glob pattern (e.g. **/*.ts). Supports *, **, and {a,b}.",
  }),
  path: Schema.String.pipe(Schema.optional).annotations({
    description: "Root directory. Defaults to ctx.workdir or process cwd.",
  }),
  limit: Limit.pipe(Schema.optional).annotations({
    description: "Maximum number of results. Defaults to 1000.",
  }),
})

/** Grep tool input. */
export const GrepInput = Schema.Struct({
  pattern: Schema.String.annotations({
    description: "Regular expression pattern to search for",
  }),
  path: Schema.String.pipe(Schema.optional).annotations({
    description: "Root directory or single file. Defaults to ctx.workdir or process cwd.",
  }),
  include: Schema.String.pipe(Schema.optional).annotations({
    description: "Glob filter for files to include (e.g. *.ts).",
  }),
  limit: Limit.pipe(Schema.optional).annotations({
    description: "Maximum number of matches. Defaults to 1000.",
  }),
})

/** Fetch tool input. */
export const FetchInput = Schema.Struct({
  url: Schema.String.annotations({
    description: "HTTP or HTTPS URL to fetch",
  }),
  format: Schema.Literal("text", "markdown", "html").pipe(Schema.optional).annotations({
    description: "Output format. Defaults to markdown.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(120),
    Schema.optional,
  ).annotations({
    description: "Timeout in seconds (max 120). Defaults to 30.",
  }),
})

/** Namespace re-exports for ergonomic imports (`ToolSchema.BashInput`). */
export namespace ToolSchemas {
  export type Bash = typeof BashInput.Type
  export type Read = typeof ReadInput.Type
  export type Write = typeof WriteInput.Type
  export type Edit = typeof EditInput.Type
  export type Glob = typeof GlobInput.Type
  export type Grep = typeof GrepInput.Type
  export type Fetch = typeof FetchInput.Type
}