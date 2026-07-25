// SecurityServiceTestLive — In-Memory SecurityService 实现（测试与开发用）
//
// 设计要点 (对齐 SessionStoreTestLive 命名与实现模式):
// - 提供最小可用的 SecurityService 实现, 供测试装配
// - 不依赖 6 个子 Service (Sandbox/Approval/OutputFilter/PinnedDns/Ruleset/PermissionEvaluator)
// - 所有方法返回简化结果:
//   - validatePath/validateCommand: 委托 SandboxTestLive 的简化逻辑
//   - checkPermission/assertPermission: 默认 "allow" (测试不阻塞)
//   - sanitizeErrorResponse/sanitizeToolResult: 原样返回 (无脱敏)
//   - resolveAndPin: 返回空数组 (无 DNS 解析)
//   - validateUrlAgainstSsrf: 默认通过 (仅校验 scheme)
//   - getEffectiveRules/addSessionRules: 空规则集 (in-memory Map)
//
// 使用方式:
//   const layer = Layer.mergeAll(AgentLoopLive, SessionStoreTestLive, SecurityServiceTestLive)
//
// 与 SecurityLive(config) 的区别:
// - SecurityLive 装配 6 个子 Service + SecurityServiceLive 聚合
// - SecurityServiceTestLive 直接实现 SecurityService 接口 (无需子 Service)
// - 测试需要完整安全能力时, 应使用 SecurityLive({ sandbox: { workspaceRoot: ... } })
import { Effect, Layer, Ref } from "effect"
import { SecurityService } from "./layer"
import { SandboxService } from "./sandbox"
import { SandboxTestLive } from "./sandbox-test-live"
import { SsrfError, type ValidationResult } from "./types"
import type { PermissionAction, PermissionRuleset } from "./ruleset"

/**
 * SecurityServiceTestLive — In-memory SecurityService 实现（测试与开发用）。
 *
 * 直接实现 SecurityService 接口 (无需 6 个子 Service), 通过 SandboxTestLive
 * 复用简化的路径/命令校验逻辑。其余方法返回 "allow"/原样结果, 不阻塞测试流程。
 *
 * @param workspaceRoot Sandbox 校验的 workspace 根目录 (默认 process.cwd())
 */
export const SecurityServiceTestLive = (
  workspaceRoot: string = process.cwd(),
): Layer.Layer<SecurityService | SandboxService> => {
  // SandboxTestLive 提供 SandboxService (供 bash.ts / power-shell.ts 等工具直接消费)
  const sandboxLayer = SandboxTestLive(workspaceRoot)

  // SecurityServiceTestLive 实现 SecurityService 聚合接口
  const securityLayer = Layer.effect(
    SecurityService,
    Effect.gen(function* () {
      // 复用 SandboxService (从 sandboxLayer 提供) 做路径/命令校验
      const sandboxSvc = yield* SandboxService
      // in-memory 规则集 (空, 测试可 addSessionRules 注入)
      const rulesRef = yield* Ref.make<PermissionRuleset>([])

      return SecurityService.of({
        validatePath: (p, operation) =>
          sandboxSvc.validatePath(p, operation).pipe(
            Effect.catchAll((e) =>
              Effect.succeed({ isSafe: false, reason: e.message } as ValidationResult),
            ),
          ),
        validateCommand: (command) =>
          sandboxSvc.validateCommand(command).pipe(
            Effect.catchAll((e) =>
              Effect.succeed({ isSafe: false, reason: e.message } as ValidationResult),
            ),
          ),
        // 测试默认 allow 所有权限 (不阻塞工具执行)
        checkPermission: (_permission, _pattern) =>
          Effect.succeed("allow" as PermissionAction),
        // 测试默认 approve 所有权限请求 (不触发用户交互)
        assertPermission: (_permission, _details, _pattern) =>
          Effect.succeed(true),
        // 测试不脱敏 (原样返回, 便于断言)
        sanitizeErrorResponse: (error, _includeTraceback) =>
          Effect.succeed(typeof error === "string" ? error : error.message),
        sanitizeToolResult: (result, _maxLength) =>
          Effect.succeed(result),
        // 测试不解析 DNS (返回空数组, 不触发网络)
        resolveAndPin: (_hostname) =>
          Effect.succeed([]),
        // 测试默认通过 SSRF 校验 (仅校验 scheme, 不查 DNS)
        validateUrlAgainstSsrf: (url) =>
          Effect.gen(function* () {
            try {
              const u = new URL(url)
              if (u.protocol !== "http:" && u.protocol !== "https:") {
                return yield* Effect.fail(
                  new SsrfError(`test: disallowed scheme: ${u.protocol}`),
                )
              }
            } catch {
              return yield* Effect.fail(
                new SsrfError(`test: invalid URL: ${url}`),
              )
            }
          }),
        getEffectiveRules: () =>
          Effect.gen(function* () {
            return yield* Ref.get(rulesRef)
          }),
        addSessionRules: (rules) =>
          Effect.gen(function* () {
            yield* Ref.update(rulesRef, (existing) => [...existing, ...rules])
          }),
      })
    }),
  )

  // 合并 SandboxService + SecurityService (测试装配一次到位)
  return Layer.mergeAll(sandboxLayer, securityLayer) as unknown as Layer.Layer<SandboxService | SecurityService>
}
