// MCP 沙箱代理 — 为 MCP 工具调用提供路径/命令校验
// 迁移自 src/codepilot/mcp/sandbox_proxy.py 的 MCPSandboxProxy
//
// 与 Python 等价行为:
// 1. 扫描 arguments dict 中的路径键 (path/file_path/file/...)
// 2. 对每个路径字符串调用 sandbox.validate_path(operation="read")
// 3. 扫描命令键 (command/cmd/shell/...)
// 4. 对每个命令字符串调用 sandbox.validate_command()
// 5. 任意校验失败立即返回；全过则返回 { isSafe: true, reason: "OK" }
import { Context, Effect, Layer } from 'effect';
import { SandboxService } from '@codepilot/security';
import { MCP_COMMAND_KEYS, MCP_PATH_KEYS, type McpValidationResult } from './types';

// ---------------------------------------------------------------------------
// 服务接口
// ---------------------------------------------------------------------------

export interface McpSandboxProxyInterface {
  /** 校验 MCP 工具参数 (路径 + 命令)。任意不安全则返回失败。 */
  readonly validateArguments: (
    toolName: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<McpValidationResult, never, never>;
}

export class McpSandboxProxyService extends Context.Tag('McpSandboxProxyService')<
  McpSandboxProxyService,
  McpSandboxProxyInterface
>() {}

// ---------------------------------------------------------------------------
// Live Layer
// ---------------------------------------------------------------------------

export const McpSandboxProxyLive: Layer.Layer<McpSandboxProxyService, never, SandboxService> =
  Layer.effect(
    McpSandboxProxyService,
    Effect.gen(function* () {
      const sandbox = yield* SandboxService;
      return McpSandboxProxyService.of({
        validateArguments: (_toolName, args) =>
          Effect.gen(function* () {
            // 路径键校验
            for (const key of MCP_PATH_KEYS) {
              const v = args[key];
              if (typeof v === 'string' && v) {
                const r = yield* Effect.either(sandbox.validatePath(v, 'read'));
                if (r._tag === 'Left') {
                  return { isSafe: false, reason: r.left.message };
                }
                if (!r.right.isSafe) {
                  return { isSafe: false, reason: r.right.reason };
                }
              }
            }
            // 命令键校验
            for (const key of MCP_COMMAND_KEYS) {
              const v = args[key];
              if (typeof v === 'string' && v) {
                const r = yield* Effect.either(sandbox.validateCommand(v));
                if (r._tag === 'Left') {
                  return { isSafe: false, reason: r.left.message };
                }
                if (!r.right.isSafe) {
                  return { isSafe: false, reason: r.right.reason };
                }
              }
            }
            return { isSafe: true, reason: 'OK' };
          }),
      });
    }),
  );

// ---------------------------------------------------------------------------
// 工具方法 — 不依赖 Layer 的纯函数版本 (供单测使用)
// ---------------------------------------------------------------------------

/**
 * 直接基于一个 SandboxService 实例构造 proxy。
 * 用于无法提供 Layer 的场景。
 */
export function makeMcpSandboxProxy(
  sandbox: typeof SandboxService.Service,
): McpSandboxProxyInterface {
  return {
    validateArguments: (_toolName, args) =>
      Effect.gen(function* () {
        for (const key of MCP_PATH_KEYS) {
          const v = args[key];
          if (typeof v === 'string' && v) {
            const r = yield* Effect.either(sandbox.validatePath(v, 'read'));
            if (r._tag === 'Left') {
              return { isSafe: false, reason: r.left.message };
            }
            if (!r.right.isSafe) {
              return { isSafe: false, reason: r.right.reason };
            }
          }
        }
        for (const key of MCP_COMMAND_KEYS) {
          const v = args[key];
          if (typeof v === 'string' && v) {
            const r = yield* Effect.either(sandbox.validateCommand(v));
            if (r._tag === 'Left') {
              return { isSafe: false, reason: r.left.message };
            }
            if (!r.right.isSafe) {
              return { isSafe: false, reason: r.right.reason };
            }
          }
        }
        return { isSafe: true, reason: 'OK' };
      }),
  };
}
