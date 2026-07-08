import { promises as fsPromises } from "node:fs"
import path from "node:path"
import { Effect, Schema } from "effect"
import { GlobInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"
import { isPathTraversal } from "../utils/path"
import { SandboxService } from "../../security/sandbox"

/**
 * Glob tool — find files by glob pattern. Minimal implementation using
 * Node.js fs/promises recursive readdir. Supports the most common glob
 * tokens: *, **, and {a,b} alternation.
 */

export const name = "glob"
const DEFAULT_LIMIT = 1000

type GlobInputType = typeof GlobInput.Type

export const description = `Find files by glob pattern. Supports *, ** (recursive), and {a,b} alternation. Returns concise relative file paths. Use a relative path to narrow the search root.`

const decodeInput = (raw: unknown): Effect.Effect<GlobInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(GlobInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid glob input: ${String(err)}`),
  })

/**
 * Convert a glob pattern to a RegExp. Supports:
 * - ** (matches anything including path separators)
 * - * (matches anything except path separators)
 * - {a,b,c} alternation
 * - literal chars
 * Escapes regex metacharacters in literal portions.
 */
const globToRegex = (pattern: string): RegExp => {
  let re = "^"
  let i = 0
  while (i < pattern.length) {
    const c = pattern[i]
    if (c === "*") {
      if (pattern[i + 1] === "*") {
        // ** — match anything including /
        re += ".*"
        i += 2
        if (pattern[i] === "/") i++
        continue
      }
      // * — match anything except /
      re += "[^/]*"
      i++
      continue
    }
    if (c === "{") {
      const end = pattern.indexOf("}", i)
      if (end !== -1) {
        const inner = pattern.slice(i + 1, end)
        const alts = inner.split(",").map((a) => a.trim()).filter(Boolean)
        re += `(?:${alts.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`
        i = end + 1
        continue
      }
    }
    if ("^$.+?()[]|\\".includes(c)) {
      re += "\\"
    }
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

const walk = (
  root: string,
  regex: RegExp,
  limit: number,
): Effect.Effect<string[], ToolError> =>
  Effect.gen(function* () {
    const results: string[] = []
    const stack: Array<{ dir: string; rel: string }> = [{ dir: root, rel: "" }]

    while (stack.length > 0 && results.length < limit) {
      const { dir, rel } = stack.pop()!
      const entries = yield* readDirSafe(dir)
      for (const entry of entries) {
        if (results.length >= limit) break
        const childRel = rel ? `${rel}/${entry.name}` : entry.name
        const childPath = path.join(dir, entry.name)
        if (entry.isFile() && regex.test(childRel)) {
          results.push(childRel)
        }
        if (entry.isDirectory()) {
          // skip common ignore dirs
          if (entry.name === "node_modules" || entry.name === ".git") continue
          stack.push({ dir: childPath, rel: childRel })
        }
      }
    }
    return results.sort()
  })

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    if (input.path && isPathTraversal(input.path, ctx.workdir)) {
      return yield* Effect.fail(
        ToolError.permission(name, `Path traversal denied: ${input.path}`),
      )
    }
    const base = input.path ?? ctx.workdir ?? process.cwd()
    const root = path.isAbsolute(base) ? base : path.resolve(base)
    const limit = input.limit ?? DEFAULT_LIMIT
    const regex = globToRegex(input.pattern)

    // Task 3.1.4 (S7): SandboxService 集中路径校验（二次防御层）。
    // 未装配时跳过、降级为原有 isPathTraversal 内联检查。
    const sandboxOpt = yield* Effect.serviceOption(SandboxService)
    if (sandboxOpt._tag === "Some") {
      const pathCheck = yield* sandboxOpt.value
        .validatePath(root, "read")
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

    const matches = yield* walk(root, regex, limit)
    const lines = matches.length === 0
      ? ["No files found"]
      : matches
    return textResult(lines.join("\n"), {
      metadata: { root, pattern: input.pattern, count: matches.length },
    })
  })
}

export const GlobTool: ToolDefinition = { name, description, inputSchema: toInputSchema(GlobInput), execute }