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
import { Cause, Context, Effect, Layer } from 'effect';
import { ToolRegistryService } from './service';
import {
  type ToolContext,
  type ToolResult,
  type ToolDefinition,
  type ToolRequirements,
  type ValidationResult,
  ToolError,
  DEFAULT_MAX_RESULT_SIZE_CHARS,
} from './types';
import { SecurityService } from '@codepilot/security';
import { TelemetryService, AuditLogService, type AuditLogEvent } from './telemetry';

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
export class ToolExecutorService extends Context.Tag('ToolExecutorService')<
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
     * 错误契约（V2 对齐，Task 1.1）：错误通道为 `never`。
     * Live 实现内部仍会产生 `ToolError`（notFound / permission / validation / execution），
     * 但在 Live 边界通过 `Effect.catchAllCause` 折叠为 `{ output: msg, isError: true }` 的 ToolResult，
     * 与 `core/src/agent/loop.ts` 中 `executeTool` 适配器模式一致。
     */
    readonly execute: (
      name: string,
      input: unknown,
      ctx: ToolContext,
    ) => Effect.Effect<ToolResult, never, ToolRegistryService | SecurityService | ToolRequirements>;
    /**
     * 批量执行工具（按顺序，非并行）。
     * 任一工具失败则停止后续执行（除非 isError=true，则继续）。
     */
    readonly executeBatch: (
      calls: ReadonlyArray<{
        readonly name: string;
        readonly input: unknown;
        readonly ctx: ToolContext;
      }>,
    ) => Effect.Effect<
      ReadonlyArray<ToolResult>,
      ToolError,
      ToolRegistryService | SecurityService | ToolRequirements
    >;
    /**
     * 列出可用工具（委托给 ToolRegistryService）。
     */
    readonly listTools: () => Effect.Effect<ReadonlyArray<string>, ToolError, ToolRegistryService>;
    /**
     * 获取工具定义（委托给 ToolRegistryService）。
     */
    readonly getTool: (
      name: string,
    ) => Effect.Effect<ToolDefinition, ToolError, ToolRegistryService>;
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
    const opt = yield* Effect.serviceOption(TelemetryService);
    if (opt._tag === 'Some') {
      yield* opt.value
        .recordToolCall({ name, durationMs, error })
        .pipe(
          Effect.catchAllCause((cause) =>
            Effect.logWarning('[ToolExecutor] telemetry.recordToolCall 失败', cause),
          ),
        );
    }
  });
}

/** 记录安全拦截 metric (Task 1.8, 可选, Telemetry 未装配时 no-op)。 */
function recordSecurityBlockMetric(blockType: string): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService);
    if (opt._tag === 'Some') {
      yield* opt.value
        .recordSecurityBlock(blockType)
        .pipe(
          Effect.catchAllCause((cause) =>
            Effect.logWarning('[ToolExecutor] telemetry.recordSecurityBlock 失败', cause),
          ),
        );
    }
  });
}

/** 写入审计日志 (Task 1.9, 可选, AuditLogService 未装配时 no-op)。 */
function auditLogEvent(event: AuditLogEvent): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(AuditLogService);
    if (opt._tag === 'Some') {
      yield* opt.value.log(event);
    }
  });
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
    // Task 1.4: SecurityService 为强依赖（不再 serviceOption 降级）
    yield* ToolRegistryService;

    // 闭包捕获 service 实例（executeBatch 复用 execute，避免 yield* ToolExecutorService 循环依赖）
    const service = ToolExecutorService.of({
      execute: (name, input, ctx) =>
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService;
          // Task 1.4: SecurityService 为强依赖
          const security = yield* SecurityService;

          // 1. 权限检查
          const allowed = yield* security
            .assertPermission(`tool:${name}`, {
              toolName: name,
              arguments: input as Record<string, unknown>,
              sessionID: ctx.sessionID,
            })
            .pipe(Effect.catchAll(() => Effect.succeed(false)));
          if (!allowed) {
            // P1-D10.2.1: 权限拒绝日志
            yield* Effect.logWarning('[ToolExecutor] permission denied', {
              toolName: name,
              arguments: input as Record<string, unknown>,
            });
            // Task 1.8: 记录安全拦截 metric (Telemetry 未装配时 no-op)
            yield* recordSecurityBlockMetric('permission_denied');
            // Task 1.9: 审计日志 (AuditLogService 未装配时 no-op)
            yield* auditLogEvent({
              type: 'security.block',
              level: 'warn',
              details: { toolName: name, arguments: input as Record<string, unknown> },
              result: 'permission_denied',
              error: `工具 ${name} 执行被拒绝：权限不足`,
            });
            return yield* Effect.fail(
              ToolError.permission(name, `工具 ${name} 执行被拒绝：权限不足`),
            );
          }

          // 1b. Task 3.1.3 (S7): 命令过滤二次防御层。对 shell 类工具（bash）
          // 通过 SecurityService.validateCommand（委托 SandboxService/CommandFilter）
          // 校验命令字符串。主防御在 bash.ts 内部，此处为兜底（P2-D9.4.2）。
          if (name === 'bash') {
            const cmd = (input as Record<string, unknown> | null)?.command;
            if (typeof cmd === 'string') {
              const cmdCheck = yield* security.validateCommand(cmd);
              if (!cmdCheck.isSafe) {
                // P1-D10.2.1: 命令过滤拒绝日志
                yield* Effect.logWarning('[ToolExecutor] permission denied (command filter)', {
                  toolName: name,
                  command: cmd,
                  reason: cmdCheck.reason,
                });
                // Task 1.8: 记录安全拦截 metric (Telemetry 未装配时 no-op)
                yield* recordSecurityBlockMetric('command_filter');
                // Task 1.9: 审计日志 (AuditLogService 未装配时 no-op)
                yield* auditLogEvent({
                  type: 'security.block',
                  level: 'warn',
                  details: { toolName: name, command: cmd, reason: cmdCheck.reason },
                  result: 'command_filter',
                  error: `Command rejected by security filter: ${cmdCheck.reason}`,
                });
                return yield* Effect.fail(
                  ToolError.permission(
                    name,
                    `Command rejected by security filter: ${cmdCheck.reason}`,
                  ),
                );
              }
            }
          }

          // 2. Phase 3: 输入校验 (validateInput) — 在 execute 前调用
          const tool = yield* registry.get(name);
          if (tool.validateInput) {
            const validationResult = yield* tool
              .validateInput(input, ctx)
              .pipe(
                Effect.catchAllCause(() => Effect.succeed({ result: true } as ValidationResult)),
              );
            if (validationResult.result === false) {
              yield* recordSecurityBlockMetric('validation_failed');
              return yield* Effect.fail(ToolError.validation(name, validationResult.message));
            }
          }

          // 3. 执行工具 (Task 1.3.6: 记录 tool metric, 成功/失败均记录, Telemetry 未装配时 no-op)
          const toolStart = Date.now();
          const result = yield* tool.execute(input, ctx).pipe(
            Effect.matchEffect({
              onFailure: (err: ToolError) =>
                Effect.gen(function* () {
                  // P1-D10.2.2: 工具执行失败日志
                  yield* Effect.logError('[ToolExecutor] tool execution failed', {
                    toolName: name,
                    cause: String(err),
                  });
                  yield* recordToolCallMetric(name, Date.now() - toolStart, true);
                  // Task 1.9: 审计日志 (工具执行失败)
                  yield* auditLogEvent({
                    type: 'tool.execute',
                    level: 'error',
                    details: { toolName: name, durationMs: Date.now() - toolStart },
                    result: 'error',
                    error: String(err),
                  });
                  return yield* Effect.fail(err);
                }),
              onSuccess: (res: ToolResult) =>
                Effect.gen(function* () {
                  yield* recordToolCallMetric(name, Date.now() - toolStart, Boolean(res.isError));
                  // Task 1.9: 审计日志 (工具执行成功)
                  yield* auditLogEvent({
                    type: 'tool.execute',
                    level: res.isError ? 'warn' : 'info',
                    details: { toolName: name, durationMs: Date.now() - toolStart },
                    result: res.isError ? 'tool_error' : 'success',
                  });
                  return res;
                }),
            }),
          );

          // 4. Phase 3: 输出截断 — 超过 maxResultSizeChars 时截断
          const maxSize = tool.maxResultSizeChars ?? DEFAULT_MAX_RESULT_SIZE_CHARS;
          let finalResult = result;
          if (!result.isError && result.output.length > maxSize) {
            finalResult = {
              ...result,
              output:
                result.output.slice(0, maxSize) +
                '\n\n[... 输出超长已截断，原始 ' +
                result.output.length +
                ' 字符 ...]',
              metadata: { ...result.metadata, truncated: true, originalSize: result.output.length },
            };
          }

          // 5. 输出过滤
          if (!finalResult.isError) {
            const sanitized = yield* security
              .sanitizeToolResult(finalResult.output)
              .pipe(Effect.catchAll(() => Effect.succeed(finalResult.output)));
            return { ...finalResult, output: sanitized };
          }

          return finalResult;
        }).pipe(
          // Task 1.1 (V2 对齐): 在 Live 边界折叠 ToolError / Die 为 isError=true 的 ToolResult，
          // 对齐 core/src/agent/loop.ts:307-315 的 executeTool 适配器模式。
          // 内部 ToolError 产生逻辑（notFound / permission / validation / execution）保持不变。
          Effect.catchAllCause((cause) => {
            const failure = Cause.failureOption(cause);
            const err = failure._tag === 'Some' ? failure.value : null;
            const msg = err instanceof Error ? err.message : 'Tool execution failed';
            const inputSummary = JSON.stringify(input).slice(0, 200);
            return Effect.succeed({
              output: `[ToolExecutor] ${name} failed: ${msg}. Input: ${inputSummary}`,
              isError: true,
            } as ToolResult);
          }),
        ),

      executeBatch: (calls) =>
        Effect.gen(function* () {
          const results: ToolResult[] = [];
          for (const call of calls) {
            // 复用闭包内的 service.execute（避免 yield* ToolExecutorService 引入循环依赖）
            const result = yield* service.execute(call.name, call.input, call.ctx);
            results.push(result);
            // isError=true 不中断批量执行（仅 ToolError 中断）
          }
          return results;
        }),

      listTools: () =>
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService;
          return yield* registry.list();
        }),

      getTool: (name) =>
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService;
          return yield* registry.get(name);
        }),
    });
    return service;
  }),
);
