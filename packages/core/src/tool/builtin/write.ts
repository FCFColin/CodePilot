import { promises as fsPromises } from "node:fs"
import path from "node:path"
import { Effect, Schema } from "effect"
import { WriteInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"
import { isPathTraversal } from "../utils/path"
import { SandboxService } from "../../security/sandbox"

/**
 * Write tool — write content to a file, creating parent directories if
 * requested. Minimal V2 port of the OpenCode write tool.
 */

export const name = "write"
type WriteInputType = typeof WriteInput.Type

export const description = `Write content to a file. Relative paths resolve from ctx.workdir or process.cwd(). Parent directories are created by default. Overwrites existing files.`

const resolvePath = (input: WriteInputType, ctx: ToolContext): string => {
  const base = ctx.workdir ?? process.cwd()
  return path.isAbsolute(input.path) ? input.path : path.resolve(base, input.path)
}

const decodeInput = (raw: unknown): Effect.Effect<WriteInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(WriteInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid write input: ${String(err)}`),
  })

const fileExists = (target: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: async () => {
        await fsPromises.access(target)
        return true
      },
      catch: () => false,
    })
    return result
  }).pipe(
    Effect.catchAll(() => Effect.succeed(false)),
  )

const ensureDir = (target: string): Effect.Effect<void, NodeJS.ErrnoException> =>
  Effect.tryPromise({
    try: async () => {
      await fsPromises.mkdir(path.dirname(target), { recursive: true })
    },
    catch: (err) => err as NodeJS.ErrnoException,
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
        .validatePath(target, "write")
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

    const existed = yield* fileExists(target)
    const createDirs = input.createDirs ?? true

    if (createDirs) {
      yield* ensureDir(target).pipe(
        Effect.mapError((err) =>
          ToolError.execution(name, `Unable to create directory for ${target}: ${err.message}`, err),
        ),
      )
    }

    yield* Effect.tryPromise({
      try: () => fsPromises.writeFile(target, input.content, "utf8"),
      catch: (err) => ToolError.execution(name, `Unable to write ${target}: ${String(err)}`, err),
    })

    return textResult(
      `${existed ? "Wrote" : "Created"} file successfully: ${target}`,
      { metadata: { operation: "write", target, existed, bytes: Buffer.byteLength(input.content, "utf8") } },
    )
  })
}

export const WriteTool: ToolDefinition = { name, description, inputSchema: toInputSchema(WriteInput), execute }