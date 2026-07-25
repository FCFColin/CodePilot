// SandboxTestLive — In-Memory SandboxService 实现（测试与开发用）
//
// 设计要点 (对齐 SessionStoreTestLive 命名与实现模式):
// - 提供最小可用的 SandboxService 实现, 供测试装配
// - 命令过滤: 基础危险模式检测 (rm -rf /, sudo, 命令替换)
// - 路径校验: 基于 workspaceRoot 的简单边界校验 (不走 realpathSync, 避免测试对 fs 的依赖)
// - 与 SandboxLive 的区别: 不读 fs.realpathSync (测试可能用不存在的路径),
//   不展开 ~ (测试无 home 目录依赖), 配置为空 workspaceRoot + 默认黑名单
//
// 使用方式:
//   const layer = Layer.mergeAll(AgentLoopLive, SessionStoreTestLive, SandboxTestLive)
// 或通过 SecurityServiceTestLive 一次性装配全部安全 Service。
import { Effect, Layer } from "effect"
import * as path from "node:path"
import { SandboxService } from "./sandbox"
import type { ValidationResult } from "./types"

/**
 * 简化的 in-memory 命令过滤 (用于测试)。
 *
 * 仅检查最基础的危险模式 (rm -rf /, sudo, 命令替换), 不做完整的黑名单匹配。
 * 测试场景下, 完整的过滤逻辑由 SandboxLive 提供 (测试可自行替换)。
 */
function testValidateCommand(command: string): ValidationResult {
  if (!command || !command.trim()) return { isSafe: false, reason: "empty command" }
  const cmdLower = command.toLowerCase()
  // 基础危险模式 (与 DEFAULT_COMMAND_BLACKLIST 对齐的最小子集)
  if (/\brm\s+-rf?\s+\/(\s|$)/.test(cmdLower)) {
    return { isSafe: false, reason: "destructive rm command not allowed in test" }
  }
  if (/^\s*sudo\b/.test(cmdLower)) {
    return { isSafe: false, reason: "privilege escalation not allowed in test" }
  }
  if (command.includes("$(") || command.includes("`")) {
    return { isSafe: false, reason: "command substitution not allowed in test" }
  }
  return { isSafe: true, reason: "OK" }
}

/**
 * 简化的 in-memory 路径校验 (用于测试)。
 *
 * 不走 fs.realpathSync (测试可能用不存在的路径), 仅做基础边界检查。
 */
function testValidatePath(p: string, operation: string, workspaceRoot: string): ValidationResult {
  if (!p || !p.trim()) return { isSafe: false, reason: "empty path" }
  if (p.includes("\x00") || p.includes("%00")) return { isSafe: false, reason: "null byte in path" }
  const resolved = path.isAbsolute(p) ? p : path.resolve(workspaceRoot, p)
  const normalized = path.normalize(resolved)
  const wsNormalized = path.normalize(workspaceRoot)
  // 基础 workspace 边界检查
  if (normalized !== wsNormalized && !normalized.startsWith(wsNormalized + path.sep)) {
    return { isSafe: false, reason: `path escapes workspace root (test): ${normalized}` }
  }
  return { isSafe: true, reason: "OK" }
}

/**
 * SandboxTestLive — In-memory SandboxService 实现（测试与开发用）。
 *
 * 提供:
 * - validatePath: 基于 workspaceRoot 的边界校验 (不走 fs.realpathSync)
 * - validateCommand: 基础危险模式检测 (rm -rf /, sudo, 命令替换)
 *
 * 与 SandboxLive 的区别: 不依赖 fs.realpathSync, 不展开 ~, 配置简化。
 * 测试需要完整过滤逻辑时, 应直接使用 SandboxLive({ workspaceRoot: ... })。
 */
export const SandboxTestLive = (
  workspaceRoot: string = process.cwd(),
): Layer.Layer<SandboxService> =>
  Layer.effect(
    SandboxService,
    Effect.gen(function* () {
      return SandboxService.of({
        validatePath: (p, operation = "read") =>
          Effect.sync(() => testValidatePath(p, operation, workspaceRoot)),
        validateCommand: (command) =>
          Effect.sync(() => testValidateCommand(command)),
      })
    }),
  )
