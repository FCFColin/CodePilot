// RulesetService - 权限规则引擎 (DP-08: 全盘自研三层安全)
// 迁移自 codepilot_security/ruleset.py
//
// 设计思路 (参考 Kilo Code 的 Permission Ruleset):
// - 每条规则是一个 (permission, pattern, action) 三元组
// - 规则按优先级排序，最后匹配的规则胜出
// - 未匹配任何规则时默认 ask (需要用户确认)
// - 纯函数 evaluate() 可在测试中无副作用验证
//
// 迁移路径:
// 1. ruleset 引擎 (本文件)
// 2. PermissionEvaluator 在工具执行前评估 (evaluator.ts)
// 3. CommandFilter 内置黑名单转为内置 deny 规则
// 4. ApprovalManager.require_approval_for 转为 Ruleset 配置
import { Context, Effect, Layer } from "effect"

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

/**
 * 权限动作 (对应 Python PermissionAction 枚举):
 * - "allow": 自动允许，不询问用户
 * - "ask":   需要用户确认
 * - "deny":  系统级拒绝
 */
export type PermissionAction = "allow" | "ask" | "deny"

export const ALLOW: PermissionAction = "allow"
export const ASK: PermissionAction = "ask"
export const DENY: PermissionAction = "deny"

/** 单条权限规则 (对应 Python PermissionRule) */
export interface PermissionRule {
  readonly permission: string
  readonly pattern: string
  readonly action: PermissionAction
}

/** 权限规则集 (对应 Python PermissionRuleset = list[PermissionRule]) */
export type PermissionRuleset = ReadonlyArray<PermissionRule>

/** 创建 PermissionRule 的便捷工厂 (对应 Python PermissionRule.__init__) */
export const makeRule = (
  permission: string,
  pattern: string = "*",
  action: PermissionAction = ASK,
): PermissionRule => ({ permission, pattern, action })

// ---------------------------------------------------------------------------
// glob 风格匹配 (对应 Python _match / fnmatch.fnmatch)
// ---------------------------------------------------------------------------

/**
 * glob 风格匹配，支持通配符 * 和 ? (对应 Python _match)。
 *
 * - pattern="*" 匹配所有
 * - pattern="*.env" 匹配 .env、.env.local 等
 * - pattern="edit" 精确匹配工具名
 *
 * 注: Python fnmatch.fnmatch 在 Linux 上区分大小写，在 Windows 上不区分。
 * 此处统一区分大小写以保证跨平台行为一致 (与 Linux 部署目标对齐)。
 */
export function matchGlob(pattern: string, value: string): boolean {
  if (pattern === "*") return true
  return globToRegex(pattern).test(value)
}

/** 将 glob pattern 转为正则 (支持 * / ? / [seq] / [!seq]) */
function globToRegex(pattern: string): RegExp {
  let re = "^"
  let i = 0
  const n = pattern.length
  while (i < n) {
    const ch = pattern[i]
    if (ch === "*") {
      re += ".*"
      i++
    } else if (ch === "?") {
      re += "."
      i++
    } else if (ch === "[") {
      // 字符类: 找到匹配的 ]
      let cls = "["
      i++
      if (i < n && pattern[i] === "!") {
        cls += "^"
        i++
      }
      while (i < n && pattern[i] !== "]") {
        cls += pattern[i]
        i++
      }
      if (i < n && pattern[i] === "]") {
        cls += "]"
        i++
        re += cls
      } else {
        // 未闭合的 [ 当作字面量
        re += "\\["
      }
    } else {
      re += ch.replace(/[.+^${}()|\\]/g, "\\$&")
      i++
    }
  }
  re += "$"
  return new RegExp(re)
}

// ---------------------------------------------------------------------------
// 纯函数: 评估 / 合并 / 从配置生成 (对应 Python evaluate/merge/from_config)
// ---------------------------------------------------------------------------

/**
 * 评估权限。按顺序遍历所有 ruleset，返回最后匹配的规则。
 *
 * @param permission 工具 ID (如 "read_file"、"write_file")，支持 "*" 通配
 * @param pattern    glob 模式 (如 "*.env")，默认为 "*"
 * @param rulesets   按优先级从低到高排列的 ruleset (后面的覆盖前面的)
 * @returns 匹配到的 PermissionRule，默认返回 Rule("*", "*", ASK)
 */
export function evaluate(
  permission: string,
  pattern: string = "*",
  ...rulesets: ReadonlyArray<PermissionRuleset>
): PermissionRule {
  let matched: PermissionRule = makeRule("*", "*", ASK)
  for (const ruleset of rulesets) {
    for (const rule of ruleset) {
      if (matchGlob(rule.permission, permission) && matchGlob(rule.pattern, pattern)) {
        matched = rule
      }
    }
  }
  return matched
}

/** 仅返回动作类型，便捷方法 (对应 Python evaluate_action) */
export function evaluateAction(
  permission: string,
  pattern: string = "*",
  ...rulesets: ReadonlyArray<PermissionRuleset>
): PermissionAction {
  return evaluate(permission, pattern, ...rulesets).action
}

/**
 * 合并多个 ruleset。后面的规则追加到结果后面 (更高的优先级)。
 * (对应 Python merge)
 */
export function merge(
  ...rulesets: ReadonlyArray<PermissionRuleset>
): PermissionRuleset {
  const result: PermissionRule[] = []
  for (const ruleset of rulesets) {
    result.push(...ruleset)
  }
  return result
}

/**
 * 从配置字典生成 Ruleset (对应 Python from_config)。
 *
 * 格式:
 *   { "read_file": "allow", "write_file": "ask", "edit": { "*.env": "ask", "*": "deny" } }
 *
 * 简写:
 *   { "read_file": "allow" } 等价于 { "read_file": { "*": "allow" } }
 */
export function fromConfig(
  config: Readonly<Record<string, string | Readonly<Record<string, string>>>>,
): PermissionRuleset {
  const rules: PermissionRule[] = []
  for (const [perm, value] of Object.entries(config)) {
    if (typeof value === "string") {
      rules.push(makeRule(perm, "*", parseAction(value)))
    } else if (value !== null && typeof value === "object") {
      for (const [pat, act] of Object.entries(value)) {
        if (act != null) {
          rules.push(makeRule(perm, pat, parseAction(act)))
        }
      }
    }
  }
  return rules
}

/** 解析动作字符串 (允许大小写宽容) */
function parseAction(raw: string): PermissionAction {
  const lower = raw.toLowerCase()
  if (lower === "allow") return ALLOW
  if (lower === "ask") return ASK
  if (lower === "deny") return DENY
  throw new Error(`invalid PermissionAction: ${raw} (expected allow/ask/deny)`)
}

// ---------------------------------------------------------------------------
// 内置安全规则 (系统级 deny，不可被用户配置覆盖)
// 这些规则替代 CommandFilter 的内置黑名单
// (对应 Python _BUILTIN_DENY_RULES + get_builtin_deny_rules)
// ---------------------------------------------------------------------------

export const BUILTIN_DENY_RULES: PermissionRuleset = [
  makeRule("shell_exec", "rm -rf /", DENY),
  makeRule("shell_exec", "rm -rf /*", DENY),
  makeRule("shell_exec", "mkfs*", DENY),
  makeRule("shell_exec", "dd if=*", DENY),
  makeRule("shell_exec", "shutdown*", DENY),
  makeRule("shell_exec", "reboot*", DENY),
  makeRule("shell_exec", "init 0*", DENY),
  makeRule("shell_exec", "wget * | bash", DENY),
  makeRule("shell_exec", "curl * | sh", DENY),
  makeRule("shell_exec", "chmod -R 777 /*", DENY),
  makeRule("shell_exec", ":(){ :|:& };:*", DENY),
]

/** 返回内置安全规则的副本 (不可被用户配置覆盖) */
export function getBuiltinDenyRules(): PermissionRuleset {
  return [...BUILTIN_DENY_RULES]
}

// ---------------------------------------------------------------------------
// RulesetService Effect Service
// ---------------------------------------------------------------------------

/**
 * RulesetService - 持有 base_rules (系统默认) + session_rules (会话级覆盖)，
 * 提供 Effect 风格的评估接口。
 *
 * 有效规则集 = merge(builtin_deny, base_rules, session_rules)
 * session_rules 优先级最高 (后追加)。
 */
export class RulesetService extends Context.Tag("RulesetService")<
  RulesetService,
  {
    /** 评估权限，返回匹配的规则 (默认 Rule("*", "*", ASK)) */
    readonly evaluate: (
      permission: string,
      pattern?: string,
    ) => Effect.Effect<PermissionRule>
    /** 评估权限，仅返回动作类型 */
    readonly evaluateAction: (
      permission: string,
      pattern?: string,
    ) => Effect.Effect<PermissionAction>
    /** 返回当前有效规则集 (builtin + base + session) */
    readonly getEffectiveRules: () => Effect.Effect<PermissionRuleset>
    /** 添加会话级规则 (如用户临时允许的操作) */
    readonly addSessionRules: (
      rules: PermissionRuleset,
    ) => Effect.Effect<void>
  }
>() {}

/**
 * 创建 RulesetLive (factory: 接受 baseRules)。
 * baseRules 优先级低于 sessionRules，高于 builtin deny (实际等于: builtin < base < session)。
 */
export const RulesetLive = (
  baseRules: PermissionRuleset = [],
): Layer.Layer<RulesetService> =>
  Layer.sync(RulesetService, () => {
    // 会话级规则 (可变) - 对应 Python PermissionEvaluator._session_rules
    const sessionRules: PermissionRule[] = []

    // 内置 deny 规则最后合并（last-match-wins 确保不可被 session/base 覆盖）
    const effectiveRules = (): PermissionRuleset =>
      merge(baseRules, sessionRules, getBuiltinDenyRules())

    return {
      evaluate: (permission, pattern = "*") =>
        Effect.sync(() => evaluate(permission, pattern, effectiveRules())),
      evaluateAction: (permission, pattern = "*") =>
        Effect.sync(() => evaluateAction(permission, pattern, effectiveRules())),
      getEffectiveRules: () => Effect.sync(() => effectiveRules()),
      addSessionRules: (rules) =>
        Effect.sync(() => {
          sessionRules.push(...rules)
        }),
    }
  })
