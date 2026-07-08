// PermissionEvaluatorService - 权限评估器 (DP-08: 全盘自研三层安全)
// 迁移自 codepilot_security/evaluator.py
//
// 职责 (连接规则引擎 ruleset 与用户审批 ApprovalService):
// 1. 持有 base_rules (系统默认) + session_rules (会话级覆盖)
// 2. evaluate(): 纯函数评估，返回动作类型
// 3. assertPermission(): 需要用户交互时调用 ApprovalService
//
// 组合使用方式:
//   const layer = Layer.mergeAll(
//     RulesetLive(baseRules),
//     ApprovalLive({ requireApprovalFor, prompt }),
//     PermissionEvaluatorLive,
//   )
//   // 在工具执行前:
//   const ok = yield* evaluator.assertPermission("edit", { path }, "*.env")
//   if (!ok) return "permission denied"
import { Context, Effect, Layer, Option } from "effect"
import { ApprovalService } from "./approval"
import { ApprovalError, type OperationDetails } from "./types"
import {
  ALLOW,
  ASK,
  DENY,
  type PermissionAction,
  type PermissionRule,
  type PermissionRuleset,
  RulesetService,
  getBuiltinDenyRules,
  merge,
  evaluate as rulesetEvaluate,
  evaluateAction as rulesetEvaluateAction,
} from "./ruleset"

// ---------------------------------------------------------------------------
// PermissionEvaluatorService Effect Service
// ---------------------------------------------------------------------------

/**
 * PermissionEvaluatorService - 连接规则引擎 (RulesetService) 与用户审批 (ApprovalService)。
 *
 * - evaluate(): 纯函数评估，不产生副作用，返回 PermissionAction
 * - assertPermission(): 评估并在需要时请求用户确认，返回 true=允许 / false=拒绝
 * - addSessionRules(): 添加会话级规则 (委托给 RulesetService)
 *
 * 环境依赖:
 * - RulesetService (必需): 提供规则评估
 * - ApprovalService (可选): 当 action=ASK 时调用；未注入时记录警告并默认允许
 *   (对应 Python `if self._approval is None: return True`)
 */
export class PermissionEvaluatorService extends Context.Tag("PermissionEvaluatorService")<
  PermissionEvaluatorService,
  {
    /** 纯函数评估，不产生副作用 (对应 Python PermissionEvaluator.evaluate) */
    readonly evaluate: (
      permission: string,
      pattern?: string,
    ) => Effect.Effect<PermissionAction, never, RulesetService>

    /**
     * 评估权限并在需要时请求用户确认 (对应 Python PermissionEvaluator.assert_permission)。
     *
     * 错误: ApprovalError - 仅在 ASK 路径且 ApprovalService 已注入时由 approval.request 抛出。
     * 环境: RulesetService - 用于规则评估 (ApprovalService 通过 serviceOption 可选获取)。
     */
    readonly assertPermission: (
      permission: string,
      details?: OperationDetails,
      pattern?: string,
    ) => Effect.Effect<
      boolean,
      ApprovalError,
      RulesetService
    >

    /** 添加会话级规则 (委托给 RulesetService) (对应 Python PermissionEvaluator.add_session_rules) */
    readonly addSessionRules: (
      rules: PermissionRuleset,
    ) => Effect.Effect<void, never, RulesetService>

    /** 返回当前有效规则集 (对应 Python PermissionEvaluator.effective_rules 属性) */
    readonly getEffectiveRules: () => Effect.Effect<PermissionRuleset, never, RulesetService>
  }
>() {}

// ---------------------------------------------------------------------------
// Live 实现
// ---------------------------------------------------------------------------

/**
 * PermissionEvaluatorLive - 默认实现。
 *
 * 行为契约 (与 Python PermissionEvaluator 等价):
 * - action=DENY: 记录 warning 日志，返回 false (拒绝)
 * - action=ALLOW: 返回 true (允许)
 * - action=ASK:
 *   - 若 ApprovalService 未注入: 记录 warning "approval_not_injected"，返回 true (允许)
 *   - 若 ApprovalService 已注入: 调用 approval.request(permission, details)，返回其结果
 */
export const PermissionEvaluatorLive = Layer.succeed(
  PermissionEvaluatorService,
  {
    evaluate: (permission, pattern = "*") =>
      Effect.gen(function* () {
        const rs = yield* RulesetService
        return yield* rs.evaluateAction(permission, pattern)
      }),

    assertPermission: (permission, details, pattern = "*") =>
      Effect.gen(function* () {
        const rs = yield* RulesetService
        const action = yield* rs.evaluateAction(permission, pattern)

        if (action === DENY) {
          yield* Effect.logWarning(
            `权限拒绝: permission=${permission} pattern=${pattern}`,
          )
          return false
        }

        if (action === ALLOW) {
          return true
        }

        // action === ASK: 需要用户确认
        const approvalOpt = yield* Effect.serviceOption(ApprovalService)
        if (Option.isNone(approvalOpt)) {
          yield* Effect.logError(
            `Security configuration error: ASK permission '${permission}' cannot be evaluated because ApprovalService is not injected. Defaulting to DENY for safety.`,
          )
          return false
        }

        return yield* approvalOpt.value.request(permission, details)
      }),

    addSessionRules: (rules) =>
      Effect.gen(function* () {
        const rs = yield* RulesetService
        yield* rs.addSessionRules(rules)
      }),

    getEffectiveRules: () =>
      Effect.gen(function* () {
        const rs = yield* RulesetService
        return yield* rs.getEffectiveRules()
      }),
  },
)

// ---------------------------------------------------------------------------
// 纯函数版本 (不依赖 Service，方便测试与无 Effect 上下文调用)
// ---------------------------------------------------------------------------

/**
 * 创建一个持有 base_rules + 可变 session_rules 的评估器实例 (纯函数式，无 Effect)。
 *
 * 这是 Python PermissionEvaluator 类的直接移植，便于在不方便装配 Effect Layer
 * 的场景下使用 (如 quick script / 测试断言)。
 *
 * 与 PermissionEvaluatorService 的行为一致: effective = merge(builtin, base, session)。
 */
export interface PermissionEvaluator {
  /** 当前的有效规则集 (builtin + base + session) */
  readonly effectiveRules: PermissionRuleset
  /** 纯函数评估，返回动作类型 */
  evaluate(permission: string, pattern?: string): PermissionAction
  /** 添加会话级规则 */
  addSessionRules(rules: PermissionRuleset): void
}

/** 创建 PermissionEvaluator 实例 (对应 Python PermissionEvaluator.__init__) */
export const makePermissionEvaluator = (
  baseRules: PermissionRuleset = [],
): PermissionEvaluator => {
  const sessionRules: PermissionRule[] = []
  return {
    get effectiveRules(): PermissionRuleset {
      return merge(getBuiltinDenyRules(), baseRules, sessionRules)
    },
    evaluate(permission: string, pattern: string = "*"): PermissionAction {
      return rulesetEvaluateAction(permission, pattern, this.effectiveRules)
    },
    addSessionRules(rules: PermissionRuleset): void {
      sessionRules.push(...rules)
    },
  }
}

// ---------------------------------------------------------------------------
// 便捷: 直接评估 (不依赖实例，等价于 Python ruleset.evaluate_action)
// ---------------------------------------------------------------------------

/**
 * 使用指定 rulesets 评估权限并返回动作 (无状态便捷函数)。
 * 等价于 Python ruleset.evaluate_action(permission, pattern, *rulesets)。
 */
export const evaluatePermission = (
  permission: string,
  pattern: string = "*",
  ...rulesets: ReadonlyArray<PermissionRuleset>
): PermissionAction => rulesetEvaluateAction(permission, pattern, ...rulesets)

/** 评估并返回完整规则 (含 permission/pattern/action) */
export const evaluatePermissionRule = (
  permission: string,
  pattern: string = "*",
  ...rulesets: ReadonlyArray<PermissionRuleset>
): PermissionRule => rulesetEvaluate(permission, pattern, ...rulesets)
