import { promises as fsPromises } from "node:fs"
import path from "node:path"
import { Effect, Ref } from "effect"
import { GrepInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"
import { decodeInput as makeDecoder, guardPathWithSandbox } from "../utils"

/**
 * Grep tool — search file contents by regular expression. Minimal
 * implementation: walks the root directory, reads each matching file,
 * and emits per-line matches with line numbers. The include glob filters
 * files by basename.
 */

export const name = "grep"
const DEFAULT_LIMIT = 1000
const MAX_FILE_BYTES = 5 * 1024 * 1024 // 5 MB per file

export const description = `Search file contents by regular expression within a directory tree. Returns concise file paths, line numbers, and bounded line previews. Use include to filter by file glob (e.g. "*.ts").`

const decodeInput = makeDecoder(name, GrepInput)

interface Match {
  file: string
  line: number
  text: string
}

const globToRegex = (pattern: string): RegExp => {
  let re = "^"
  let i = 0
  while (i < pattern.length) {
    const c = pattern[i]
    if (c === "*") {
      re += "[^/]*"
      i++
      continue
    }
    if ("^$.+?()[]|\\".includes(c)) re += "\\"
    re += c
    i++
  }
  re += "$"
  return new RegExp(re)
}

const readDirSafe = (dir: string): Effect.Effect<import("node:fs").Dirent[]> =>
  Effect.tryPromise(() => fsPromises.readdir(dir, { withFileTypes: true })).pipe(
    Effect.catchAll(() => Effect.succeed([] as import("node:fs").Dirent[])),
  )

const searchFile = (
  file: string,
  regex: RegExp,
  failuresRef: Ref.Ref<number>,
): Effect.Effect<Match[]> =>
  Effect.gen(function* () {
    const content = yield* Effect.tryPromise(() => fsPromises.readFile(file, "utf8")).pipe(
      Effect.catchAll(() => {
        return Effect.gen(function* () {
          yield* Ref.update(failuresRef, (n) => n + 1)
          return ""
        })
      }),
    )
    if (!content || Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
      return []
    }
    const lines = content.split("\n")
    const matches: Match[] = []
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) {
        const text = lines[i].length > 240 ? lines[i].slice(0, 240) + "..." : lines[i]
        matches.push({ file, line: i + 1, text })
      }
    }
    return matches
  })

const searchDir = (
  root: string,
  regex: RegExp,
  includeRegex: RegExp | null,
  limit: number,
  failuresRef: Ref.Ref<number>,
): Effect.Effect<Match[], ToolError> =>
  Effect.gen(function* () {
    const allMatches: Match[] = []
    const stack: string[] = [root]

    while (stack.length > 0 && allMatches.length < limit) {
      const dir = stack.pop()!
      const entries = yield* readDirSafe(dir)
      for (const entry of entries) {
        if (allMatches.length >= limit) break
        const childPath = path.join(dir, entry.name)
        if (entry.isFile()) {
          if (includeRegex && !includeRegex.test(entry.name)) continue
          const matches = yield* searchFile(childPath, regex, failuresRef)
          for (const m of matches) {
            if (allMatches.length >= limit) break
            allMatches.push(m)
          }
        } else if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name === ".git") continue
          stack.push(childPath)
        }
      }
    }
    return allMatches
  })

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const rawPath = input.path ?? ctx.workdir ?? process.cwd()
    const root = yield* guardPathWithSandbox(rawPath, ctx, "read", name)
    const limit = input.limit ?? DEFAULT_LIMIT
    let regex: RegExp
    try {
      regex = new RegExp(input.pattern)
    } catch (err) {
      return yield* Effect.fail(
        ToolError.validation(name, `Invalid regex pattern: ${String(err)}`),
      )
    }
    const failuresRef = yield* Ref.make(0)
    const includeRegex = input.include ? globToRegex(input.include) : null
    const matches = yield* searchDir(root, regex, includeRegex, limit, failuresRef)
    const failureCount = yield* Ref.get(failuresRef)
    const failureNote =
      failureCount > 0 ? `\n[warning: ${failureCount} files could not be read]` : ""

    if (matches.length === 0) {
      return textResult(`No matches found${failureNote}`, {
        metadata: { root, pattern: input.pattern, count: 0 },
      })
    }

    const lines: string[] = [`Found ${matches.length} matches`]
    let current = ""
    for (const match of matches) {
      const rel = path.relative(root, match.file).replace(/\\/g, "/")
      if (current !== rel) {
        if (current) lines.push("")
        current = rel
        lines.push(`${rel}:`)
      }
      const truncated = match.text.length > 200 ? match.text.slice(0, 200) + "..." : match.text
      lines.push(`  Line ${match.line}: ${truncated}`)
    }
    return textResult(`${lines.join("\n")}${failureNote}`, {
      metadata: { root, pattern: input.pattern, count: matches.length },
    })
  })
}

export const GrepTool: ToolDefinition = { name, description, inputSchema: toInputSchema(GrepInput), execute }