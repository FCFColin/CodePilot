import { promises as fsPromises } from "node:fs"
import path from "node:path"
import { Effect, Schema } from "effect"
import { EditInput } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"

/**
 * Edit tool — replace exact text in a file. Mirrors OpenCode's edit tool
 * semantics: oldString must match exactly (including whitespace); if
 * multiple matches are found, replaceAll must be set or the call fails.
 * Uses Node.js fs/promises directly to keep tests Layer-free.
 */

export const name = "edit"
type EditInputType = typeof EditInput.Type

export const description = `Replace exact text in one file. oldString must match exactly (including whitespace and indentation). If multiple matches are found, set replaceAll=true or provide more surrounding context. Relative paths resolve from ctx.workdir or process.cwd().`

const resolvePath = (input: EditInputType, ctx: ToolContext): string => {
  const base = ctx.workdir ?? process.cwd()
  return path.isAbsolute(input.path) ? input.path : path.resolve(base, input.path)
}

const decodeInput = (raw: unknown): Effect.Effect<EditInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(EditInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid edit input: ${String(err)}`),
  })

const countOccurrences = (content: string, search: string): number => {
  if (search === "") return 0
  let count = 0
  let offset = 0
  while ((offset = content.indexOf(search, offset)) !== -1) {
    count++
    offset += search.length
  }
  return count
}

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    if (input.oldString === input.newString) {
      return yield* Effect.fail(
        ToolError.validation(name, "oldString and newString must differ"),
      )
    }
    if (input.oldString === "") {
      return yield* Effect.fail(
        ToolError.validation(name, "oldString must not be empty (use write to create a file)"),
      )
    }

    const target = resolvePath(input, ctx)

    const source = yield* Effect.tryPromise({
      try: () => fsPromises.readFile(target, "utf8"),
      catch: (err) => ToolError.execution(name, `Unable to read ${target}: ${String(err)}`, err),
    })

    const occurrences = countOccurrences(source, input.oldString)
    if (occurrences === 0) {
      return yield* Effect.fail(
        ToolError.execution(
          name,
          `Could not find oldString in ${target}. It must match exactly, including whitespace and indentation.`,
        ),
      )
    }
    if (occurrences > 1 && input.replaceAll !== true) {
      return yield* Effect.fail(
        ToolError.execution(
          name,
          `Found ${occurrences} exact matches for oldString in ${target}. Provide more surrounding context or set replaceAll=true.`,
        ),
      )
    }

    const updated =
      input.replaceAll === true
        ? source.split(input.oldString).join(input.newString)
        : source.replace(input.oldString, input.newString)

    yield* Effect.tryPromise({
      try: () => fsPromises.writeFile(target, updated, "utf8"),
      catch: (err) => ToolError.execution(name, `Unable to write ${target}: ${String(err)}`, err),
    })

    const preview = (text: string, prefix: string) => {
      const lines = text.split("\n").slice(0, 6)
      const shown = lines.map((line) => {
        const truncated = line.length > 240 ? line.slice(0, 240) + "..." : line
        return `${prefix}${truncated}`
      })
      return shown.join("\n")
    }

    const diff = [
      `Edited ${target} successfully (${occurrences} replacement${occurrences > 1 ? "s" : ""}).`,
      "```diff",
      preview(input.oldString, "-"),
      preview(input.newString, "+"),
      "```",
    ].join("\n")

    return textResult(diff, {
      metadata: {
        path: target,
        replacements: occurrences,
        replaceAll: input.replaceAll === true,
      },
    })
  })
}

export const EditTool: ToolDefinition = { name, description, execute }