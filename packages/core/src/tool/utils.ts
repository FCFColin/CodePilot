import path from "node:path"
import { Effect, Schema } from "effect"
import { ToolError, type ToolContext } from "./types"
import { SandboxService } from "../security"

/** 解析工具路径 (相对路径基于 workdir) */
export function resolveToolPath(rawPath: string, ctx: ToolContext): string {
  const base = ctx.workdir ?? process.cwd()
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(base, rawPath)
}

/** 带沙箱校验的路径守卫 */
export function guardPathWithSandbox(
  rawPath: string,
  ctx: ToolContext,
  operation: string,
  toolName: string,
): Effect.Effect<string, ToolError> {
  return Effect.gen(function* () {
    const resolved = resolveToolPath(rawPath, ctx)
    const sandboxOpt = yield* Effect.serviceOption(SandboxService)
    if (sandboxOpt._tag === "Some") {
      const pathCheck = yield* sandboxOpt.value
        .validatePath(resolved, operation)
        .pipe(
          Effect.catchAll((e) =>
            Effect.succeed({ isSafe: false, reason: e.message }),
          ),
        )
      if (!pathCheck.isSafe) {
        return yield* Effect.fail(
          ToolError.permission(toolName, `Path rejected by sandbox: ${pathCheck.reason}`),
        )
      }
    } else {
      // Fallback: isPathTraversal 内联检查（沙箱未装配时使用）
      if (isPathTraversal(rawPath, ctx.workdir)) {
        return yield* Effect.fail(
          ToolError.permission(toolName, `Path traversal denied: ${rawPath}`),
        )
      }
    }
    return resolved
  })
}

export function isPathTraversal(inputPath: string, workdir?: string): boolean {
  const base = workdir ?? process.cwd()
  const resolved = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(base, inputPath)
  const normalized = path.normalize(resolved)
  const baseNormalized = path.normalize(base)
  if (normalized === baseNormalized) return false
  const relative = path.relative(baseNormalized, normalized)
  return relative.startsWith("..") || path.isAbsolute(relative)
}

/**
 * Shared decodeInput utility — eliminates the duplicated
 * `Schema.decodeUnknownSync` + `Effect.try` + `ToolError.validation` pattern
 * that was repeated across 15+ tool files.
 */
export function decodeInput<T extends Schema.Schema<any, any, never>>(
  toolName: string,
  schema: T,
): (raw: unknown) => Effect.Effect<Schema.Type<T>, ToolError> {
  return (raw: unknown) =>
    Effect.try({
      try: () => Schema.decodeUnknownSync(schema)(raw),
      catch: (err) =>
        ToolError.validation(toolName, `Invalid ${toolName} input: ${String(err)}`),
    })
}
