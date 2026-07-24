/**
 * 工具共享工具函数。
 *
 * 提供：
 * - decodeInput: 从 Effect Schema 构造输入解码器
 * - guardPathWithSandbox: 路径安全校验（双模式兼容）
 * - isPathTraversal: re-export 自 @codepilot/tool
 *
 * 注意：@codepilot/tool 亦提供 resolveToolPath / guardPathWithSandbox / decodeInput，
 * 但签名与行为不同（非真重复）：
 * - tool 版 guardPathWithSandbox 依赖 SandboxService 做完整沙箱校验，失败返回 ToolPermissionError；
 *   core 版做简单路径遍历检查，失败返回 ToolValidationError，且保留双模式兼容签名。
 * - tool 版 decodeInput 用英文错误消息；core 版用中文错误消息。
 * - tool 版 resolveToolPath 接受 ToolContext；core 版已移除（原接受 string workdir），
 *   路径解析逻辑内联到 guardPathWithSandbox。
 */
import { Effect, Schema } from 'effect';
import { ToolError } from './tool-framework';
import { resolve, normalize, isAbsolute, relative } from 'node:path';

// re-export isPathTraversal 自 @codepilot/tool（消除重复定义，core 版无独立实现）
export { isPathTraversal } from './tool-framework';

// ============================================================================
// decodeInput — 从 Effect Schema 构造输入解码器
// ============================================================================

/**
 * 构造一个输入解码器函数。
 *
 * 使用 Effect Schema 的 decodeUnknownEither 验证输入，
 * 验证失败时返回 ToolError.validation（中文错误消息）。
 *
 * 注意：@codepilot/tool 亦提供 decodeInput，但用 decodeUnknownSync + 英文错误消息。
 * core 版保持中文错误消息以维持现有行为（20+ 调用方依赖此消息格式）。
 *
 * @param name 工具名称（用于错误消息）
 * @param schema Effect Schema 定义
 * @returns 解码器函数 (input: unknown) => Effect<DecodedType, ToolError>
 */
export function decodeInput<S extends Schema.Schema<any>>(
  name: string,
  schema: S,
): (input: unknown) => Effect.Effect<Schema.Schema.Type<S>, ToolError> {
  const decode = Schema.decodeUnknownEither(schema);
  return (input: unknown) =>
    Effect.gen(function* () {
      const result = yield* Effect.either(decode(input));
      if (result._tag === 'Left') {
        return yield* Effect.fail(
          ToolError.validation(name, `输入校验失败: ${String(result.left)}. Received: ${JSON.stringify(input).slice(0, 200)}`),
        );
      }
      return result.right;
    });
}

// ============================================================================
// guardPathWithSandbox — 路径安全校验（双模式兼容，包装 tool 版逻辑）
// ============================================================================

/**
 * 路径安全校验（基础版，双模式兼容）。
 *
 * 检查：
 * 1. 解析后的路径在工作目录内（防止路径遍历攻击）
 * 2. 路径不包含 .. 组件
 *
 * 兼容两种调用方式:
 * 1. guardPathWithSandbox(path, workdir: string)
 * 2. guardPathWithSandbox(path, ctx: ToolContext, operation: string, toolName: string)
 *
 * 注意：@codepilot/tool 亦提供 guardPathWithSandbox，但签名与行为不同：
 * - tool 版：(rawPath, ctx: ToolContext, operation, toolName) → Effect<string, ToolError, SandboxService>
 *   使用 SandboxService.validatePath 做完整沙箱校验，失败返回 ToolPermissionError
 * - core 版：(path, ctxOrWorkdir: unknown, operation?, toolName?) → Effect<string, ToolError>
 *   做简单路径遍历检查，失败返回 ToolValidationError
 * core 版保留双模式签名供 notebook-edit 等调用方使用（行为不变）。
 *
 * @param path 输入路径
 * @param ctxOrWorkdir 工作目录字符串或 ToolContext
 * @param operation 操作类型（可选）
 * @param toolName 工具名称（可选，用于错误消息）
 * @returns 校验通过返回 resolved path，否则抛出 ToolError
 */
export function guardPathWithSandbox(
  path: string,
  ctxOrWorkdir: unknown,
  operation?: string,
  toolName?: string,
): Effect.Effect<string, ToolError> {
  return Effect.gen(function* () {
    const workdir =
      typeof ctxOrWorkdir === 'string'
        ? ctxOrWorkdir
        : ((ctxOrWorkdir as { workdir?: string })?.workdir ?? process.cwd());

    // 内联路径解析逻辑（core 版不再导出 resolveToolPath；
    // tool 版 resolveToolPath 签名不同：接受 ToolContext 而非 string workdir）
    const resolved = isAbsolute(path) ? normalize(path) : normalize(resolve(workdir, path));
    const rel = relative(workdir, resolved);

    // 如果相对路径以 .. 开头，说明路径在工作目录外
    if (rel.startsWith('..') || isAbsolute(rel)) {
      return yield* Effect.fail(
        ToolError.validation(
          toolName ?? 'path_guard',
          `路径 "${path}" 超出工作目录范围 "${workdir}"`,
        ),
      );
    }

    return resolved;
  });
}
