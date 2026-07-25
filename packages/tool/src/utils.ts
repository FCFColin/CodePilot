import path from "node:path"
import { Effect, Schema } from "effect"
import { ToolError, type ToolContext } from "./types"
import { SandboxService } from "@codepilot/security"

/** 解析工具路径 (相对路径基于 workdir) */
export function resolveToolPath(rawPath: string, ctx: ToolContext): string {
  const base = ctx.workdir ?? process.cwd()
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(base, rawPath)
}

/** 带沙箱校验的路径守卫（Task 1.4: SandboxService 为强依赖，不再 serviceOption 降级） */
export function guardPathWithSandbox(
  rawPath: string,
  ctx: ToolContext,
  operation: string,
  toolName: string,
): Effect.Effect<string, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const resolved = resolveToolPath(rawPath, ctx)
    const sandbox = yield* SandboxService
    const pathCheck = yield* sandbox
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
export function decodeInput<A>(
  toolName: string,
  schema: Schema.Schema<A, any, never>,
): (raw: unknown) => Effect.Effect<A, ToolError> {
  return (raw: unknown) =>
    Effect.try({
      try: () => Schema.decodeUnknownSync(schema)(raw),
      catch: (err) =>
        ToolError.validation(toolName, `Invalid ${toolName} input: ${String(err)}`),
    })
}
