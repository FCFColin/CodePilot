import { promises as fsPromises } from "node:fs"
import path from "node:path"
import { Effect, Schema } from "effect"
import { ReadInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"
import { isPathTraversal } from "../utils/path"
import { SandboxService } from "../../security/sandbox"

/**
 * Read tool — read a text file with optional offset/limit, or list a
 * directory page. Minimal V2 port of the OpenCode read tool; uses Node.js
 * fs/promises directly to avoid Layer dependencies in tests.
 */

export const name = "read"
const DEFAULT_LIMIT = 2000
const MAX_LINE_LENGTH = 2000

type ReadInputType = typeof ReadInput.Type

export const description = `Read a text file by absolute or relative path. Returns up to ${DEFAULT_LIMIT} lines starting from the given offset (1-based). If the path is a directory, lists its entries. Relative paths resolve from ctx.workdir or process.cwd().`

const resolvePath = (input: ReadInputType, ctx: ToolContext): string => {
  const base = ctx.workdir ?? process.cwd()
  return path.isAbsolute(input.path) ? input.path : path.resolve(base, input.path)
}

const decodeInput = (raw: unknown): Effect.Effect<ReadInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(ReadInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid read input: ${String(err)}`),
  })

const stat = (target: string): Effect.Effect<"file" | "directory" | "other", NodeJS.ErrnoException> =>
  Effect.gen(function* () {
    const stats = yield* Effect.tryPromise({
      try: () => fsPromises.stat(target),
      catch: (err) => err as NodeJS.ErrnoException,
    })
    if (stats.isFile()) return "file"
    if (stats.isDirectory()) return "directory"
    return "other"
  })

const readFile = (target: string, offset: number, limit: number): Effect.Effect<string, ToolError> =>
  Effect.gen(function* () {
    const content = yield* Effect.tryPromise({
      try: () => fsPromises.readFile(target, "utf8"),
      catch: (err) => ToolError.execution(name, `Unable to read ${target}: ${String(err)}`, err),
    })
    const lines = content.split("\n")
    const start = Math.max(0, (offset ?? 1) - 1)
    const end = Math.min(lines.length, start + (limit ?? DEFAULT_LIMIT))
    const slice = lines.slice(start, end)
    const formatted = slice
      .map((line, idx) => {
        const lineNo = start + idx + 1
        const truncated = line.length > MAX_LINE_LENGTH
          ? line.slice(0, MAX_LINE_LENGTH) + "..."
          : line
        return `${String(lineNo).padStart(6)}\t${truncated}`
      })
      .join("\n")
    const header = `${path.basename(target)} (lines ${start + 1}-${end} of ${lines.length})`
    const trailer = end < lines.length ? `\n... (${lines.length - end} more lines)` : ""
    return `${header}\n${formatted}${trailer}`
  })

const listDir = (target: string): Effect.Effect<string, ToolError> =>
  Effect.gen(function* () {
    const entries = yield* Effect.tryPromise({
      try: () => fsPromises.readdir(target, { withFileTypes: true }),
      catch: (err) => ToolError.execution(name, `Unable to list ${target}: ${String(err)}`, err),
    })
    const lines = entries.map((entry) => {
      const type = entry.isDirectory() ? "dir " : entry.isFile() ? "file" : "    "
      return `${type}\t${entry.name}`
    })
    return `${path.basename(target) || target} (${entries.length} entries)\n${lines.join("\n")}`
  })

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const target = resolvePath(input, ctx)

    if (isPathTraversal(input.path, ctx.workdir)) {
      return yield* Effect.fail(
        ToolError.permission(name, `Path traversal denied: ${input.path}`),
      )
    }

    // Task 3.1.4 (S7): SandboxService 集中路径校验（二次防御层）。
    // 未装配时跳过、降级为原有 isPathTraversal 内联检查。
    const sandboxOpt = yield* Effect.serviceOption(SandboxService)
    if (sandboxOpt._tag === "Some") {
      const pathCheck = yield* sandboxOpt.value
        .validatePath(target, "read")
        .pipe(
          Effect.catchAll((e) =>
            Effect.succeed({ isSafe: false, reason: e.message }),
          ),
        )
      if (!pathCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(
            name,
            `Path rejected by sandbox: ${pathCheck.reason}`,
          ),
        )
      }
    }

    const type = yield* stat(target).pipe(
      Effect.mapError((err) =>
        ToolError.execution(name, `Unable to stat ${target}: ${err.message}`, err),
      ),
    )

    if (type === "directory") {
      const output = yield* listDir(target)
      return textResult(output, { metadata: { type: "directory", path: target } })
    }
    if (type !== "file") {
      return yield* Effect.fail(
        ToolError.execution(name, `Path is neither file nor directory: ${target}`),
      )
    }

    const output = yield* readFile(target, input.offset ?? 1, input.limit ?? DEFAULT_LIMIT)
    return textResult(output, { metadata: { type: "file", path: target } })
  })
}

export const ReadTool: ToolDefinition = { name, description, inputSchema: toInputSchema(ReadInput), execute }