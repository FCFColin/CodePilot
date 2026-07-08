/**
 * ToolExecutorService — 工具执行器 Service（T1.D.9）。
 *
 * 集成 ToolRegistryService + SecurityService，提供带安全检查的工具执行。
 *
 * 执行流程：
 * 1. 获取工具 → 2. 权限检查 → 3. 执行工具 → 4. 输出过滤
 *
 * 权限被拒绝时通过 Effect.fail(ToolError.permission) 抛出异常。
 *
 * 全盘 Effect-TS（ADR-024）：Context.Tag + Layer.effect。
 *
 * 依赖关系：
 * - ToolRegistryService（工具注册表）
 * - SecurityService（安全检查，T1.D.9 已创建聚合 Tag）
 */
import { Context, Effect, Layer } from "effect"
import { ToolRegistryService } from "./service"
import { type ToolContext, type ToolResult, ToolError, type ToolDefinition } from "./types"
import { SecurityService } from "../security/layer"
// Task 1.3.6 (S3 可观测性修复): 工具执行后记录 telemetry metric
import { TelemetryService } from "../telemetry/service"

// ============================================================================
// ToolExecutorService Context.Tag
// ============================================================================

/**
 * ToolExecutorService — 带安全检查的工具执行器（T1.D.9）。
 *
 * 与 ToolRegistryService.execute 的区别：
 * - ToolRegistryService.execute：直接执行工具，无安全检查
 * - ToolExecutorService.execute：执行前进行权限检查，执行后过滤输出
 *
 * 上层（AgentLoopService）应使用 ToolExecutorService 而非直接调用
 * ToolRegistryService.execute，以确保安全策略一致。
 */
export class ToolExecutorService extends Context.Tag("ToolExecutorService")<
  ToolExecutorService,
  {
    /**
     * 执行工具（带安全检查）。
     *
     * 流程：
     * 1. 从 ToolRegistryService 获取工具
     * 2. 通过 SecurityService.assertPermission 检查 "tool:<name>" 权限
     * 3. 执行工具
     * 4. 通过 SecurityService.sanitizeToolResult 过滤输出
     *
     * 权限被拒绝时通过 Effect.fail(ToolError.permission) 抛出异常。
     */
    readonly execute: (
      name: string,
      input: unknown,
      ctx: ToolContext,
    ) => Effect.Effect<ToolResult, ToolError, ToolRegistryService | SecurityService>
    /**
     * 批量执行工具（按顺序，非并行）。
     * 任一工具失败则停止后续执行（除非 isError=true，则继续）。
     */
    readonly executeBatch: (
      calls: ReadonlyArray<{ readonly name: string; readonly input: unknown; readonly ctx: ToolContext }>,
    ) => Effect.Effect<ReadonlyArray<ToolResult>, ToolError, ToolRegistryService | SecurityService>
    /**
     * 列出可用工具（委托给 ToolRegistryService）。
     */
    readonly listTools: () => Effect.Effect<ReadonlyArray<string>, ToolError, ToolRegistryService>
    /**
     * 获取工具定义（委托给 ToolRegistryService）。
     */
    readonly getTool: (name: string) => Effect.Effect<ToolDefinition, ToolError, ToolRegistryService>
  }
>() {}

// ============================================================================
// Task 1.3.6 (S3 可观测性): 工具调用 telemetry 记录辅助
// 通过 Effect.serviceOption 获取 TelemetryService, 未装配时返回 None (no-op)。
// telemetry 调用失败不阻断工具执行 (catchAllCause 降级为 logWarning)。
// ============================================================================

/** 记录工具调用 metric (可选, Telemetry 未装配时 no-op)。 */
function recordToolCallMetric(
  name: string,
  durationMs: number,
  error: boolean,
): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService)
    if (opt._tag === "Some") {
      yield* opt.value.recordToolCall({ name, durationMs, error }).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("[ToolExecutor] telemetry.recordToolCall 失败", cause),
        ),
      )
    }
  })
}

// ============================================================================
// ToolExecutorServiceLive Layer
// ============================================================================

/**
 * ToolExecutorServiceLive — 默认实现。
 *
 * 依赖：ToolRegistryService + SecurityService（需通过 Layer.provide 注入）。
 */
export const ToolExecutorServiceLive = Layer.effect(
  ToolExecutorService,
  Effect.gen(function* () {
    // 触发 ToolRegistryService 初始化（SecurityService 可选，通过 serviceOption 获取）
    yield* ToolRegistryService

    // 闭包捕获 service 实例（executeBatch 复用 execute，避免 yield* ToolExecutorService 循环依赖）
    const service = ToolExecutorService.of({
      execute: (name, input, ctx) =>
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService
          // SecurityService 可选注入（未注入时跳过安全检查，仅记录日志）
          const securityOpt = yield* Effect.serviceOption(SecurityService)

          // 1. 权限检查
          if (securityOpt._tag === "Some") {
            const security = securityOpt.value
            const allowed = yield* security
              .assertPermission(`tool:${name}`, {
                toolName: name,
                arguments: input as Record<string, unknown>,
                sessionID: ctx.sessionID,
              })
              .pipe(Effect.catchAll(() => Effect.succeed(false)))
            if (!allowed) {
              // P1-D10.2.1: 权限拒绝日志
              yield* Effect.logWarning("[ToolExecutor] permission denied", {
                toolName: name,
                arguments: input as Record<string, unknown>,
              })
              return yield* Effect.fail(
                ToolError.permission(name, `工具 ${name} 执行被拒绝：权限不足`),
              )
            }
          }

          // 1b. Task 3.1.3 (S7): 命令过滤二次防御层。对 shell 类工具（bash）
          // 通过 SecurityService.validateCommand（委托 SandboxService/CommandFilter）
          // 校验命令字符串。SecurityService 未装配时跳过（降级）。
          // 主防御在 bash.ts 内部，此处为兜底（P2-D9.4.2）。
          if (securityOpt._tag === "Some" && name === "bash") {
            const cmd = (input as Record<string, unknown> | null)?.command
            if (typeof cmd === "string") {
              const cmdCheck = yield* securityOpt.value.validateCommand(cmd)
              if (!cmdCheck.isSafe) {
                // P1-D10.2.1: 命令过滤拒绝日志
                yield* Effect.logWarning("[ToolExecutor] permission denied (command filter)", {
                  toolName: name,
                  command: cmd,
                  reason: cmdCheck.reason,
                })
                return yield* Effect.fail(
                  ToolError.permission(
                    name,
                    `Command rejected by security filter: ${cmdCheck.reason}`,
                  ),
                )
              }
            }
          }

          // 2. 执行工具 (Task 1.3.6: 记录 tool metric, 成功/失败均记录, Telemetry 未装配时 no-op)
          // 直接调用 tool.execute，绕过已废弃的 registry.execute
          const tool = yield* registry.get(name)
          const toolStart = Date.now()
          const result = yield* tool.execute(input, ctx).pipe(
            Effect.matchEffect({
              onFailure: (err: ToolError) =>
                Effect.gen(function* () {
                  // P1-D10.2.2: 工具执行失败日志
                  yield* Effect.logError("[ToolExecutor] tool execution failed", {
                    toolName: name,
                    cause: String(err),
                  })
                  yield* recordToolCallMetric(name, Date.now() - toolStart, true)
                  return yield* Effect.fail(err)
                }),
              onSuccess: (res: ToolResult) =>
                recordToolCallMetric(name, Date.now() - toolStart, Boolean(res.isError)).pipe(
                  Effect.andThen(Effect.succeed(res)),
                ),
            }),
          )

          // 3. 输出过滤
          if (securityOpt._tag === "Some" && !result.isError) {
            const security = securityOpt.value
            const sanitized = yield* security
              .sanitizeToolResult(result.output)
              .pipe(Effect.catchAll(() => Effect.succeed(result.output)))
            return { ...result, output: sanitized }
          }

          return result
        }),

      executeBatch: (calls) =>
        Effect.gen(function* () {
          const results: ToolResult[] = []
          for (const call of calls) {
            // 复用闭包内的 service.execute（避免 yield* ToolExecutorService 引入循环依赖）
            const result = yield* service.execute(call.name, call.input, call.ctx)
            results.push(result)
            // isError=true 不中断批量执行（仅 ToolError 中断）
          }
          return results
        }),

      listTools: () =>
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService
          return yield* registry.list()
        }),

      getTool: (name) =>
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService
          return yield* registry.get(name)
        }),
    })
    return service
  }),
)
