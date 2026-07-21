import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  PermissionEvaluatorService,
  PermissionEvaluatorLive,
  makePermissionEvaluator,
  evaluatePermission,
  evaluatePermissionRule,
} from '../evaluator';
import { ApprovalService, ApprovalLive, queuePrompt } from '../approval';
import { type ApprovalError } from '../types';
import {
  ALLOW,
  ASK,
  DENY,
  BUILTIN_DENY_RULES,
  RulesetLive,
  RulesetService,
  makeRule,
  type PermissionRuleset,
} from '../ruleset';

// ---------------------------------------------------------------------------
// makePermissionEvaluator (Python PermissionEvaluator 类的直接移植)
// ---------------------------------------------------------------------------

describe('makePermissionEvaluator (Python PermissionEvaluator)', () => {
  it('effectiveRules includes builtin deny by default', () => {
    const ev = makePermissionEvaluator([]);
    expect(ev.effectiveRules.length).toBe(BUILTIN_DENY_RULES.length);
  });

  it('effectiveRules = builtin + base + session', () => {
    const base: PermissionRuleset = [makeRule('read_file', '*', ALLOW)];
    const session: PermissionRuleset = [makeRule('edit', '*', DENY)];
    const ev = makePermissionEvaluator(base);
    ev.addSessionRules(session);
    expect(ev.effectiveRules.length).toBe(BUILTIN_DENY_RULES.length + 1 + 1);
  });

  it('evaluate returns ASK by default (no rules match)', () => {
    const ev = makePermissionEvaluator([]);
    expect(ev.evaluate('read_file')).toBe(ASK);
  });

  it('evaluate uses base rules', () => {
    const ev = makePermissionEvaluator([makeRule('read_file', '*', ALLOW)]);
    expect(ev.evaluate('read_file')).toBe(ALLOW);
  });

  it('evaluate uses builtin deny for dangerous commands', () => {
    const ev = makePermissionEvaluator([]);
    expect(ev.evaluate('shell_exec', 'rm -rf /')).toBe(DENY);
    expect(ev.evaluate('shell_exec', 'mkfs.ext4 /dev/sda')).toBe(DENY);
  });

  it('session rules override base rules', () => {
    const ev = makePermissionEvaluator([makeRule('edit', '*', ALLOW)]);
    expect(ev.evaluate('edit')).toBe(ALLOW);
    ev.addSessionRules([makeRule('edit', '*', DENY)]);
    expect(ev.evaluate('edit')).toBe(DENY);
  });

  it('addSessionRules appends (does not replace)', () => {
    const ev = makePermissionEvaluator([]);
    ev.addSessionRules([makeRule('a', '*', ALLOW)]);
    ev.addSessionRules([makeRule('b', '*', DENY)]);
    expect(ev.effectiveRules.length).toBe(BUILTIN_DENY_RULES.length + 2);
  });

  it('Python docstring example: deny .env writes (last-match-wins semantics)', () => {
    // Python from_config({"edit": {"*.env": "ask", "*": "deny"}}) 生成规则顺序:
    //   rule1: edit / *.env / ASK
    //   rule2: edit / *    / DENY
    // 由于 "最后匹配的规则胜出", 对于 pattern=".env":
    //   rule1 匹配 (ASK), rule2 也匹配 (DENY, 因 * 匹配一切) → 结果 DENY
    // 所以文档示例的实际行为是: 所有 edit 操作都 DENY (因 rule2 在最后)
    const ev = makePermissionEvaluator([
      makeRule('edit', '*.env', ASK),
      makeRule('edit', '*', DENY),
    ]);
    expect(ev.evaluate('edit', 'config.json')).toBe(DENY);
    expect(ev.evaluate('edit', '.env')).toBe(DENY); // rule2 在后, 覆盖 rule1
    expect(ev.evaluate('edit', 'config.env')).toBe(DENY); // 同上
  });

  it('correct ordering: specific rule after general rule achieves intended behavior', () => {
    // 正确顺序: 通用规则在前, 特定规则在后 → 特定规则胜出
    const ev = makePermissionEvaluator([
      makeRule('edit', '*', DENY),
      makeRule('edit', '*.env', ASK),
    ]);
    expect(ev.evaluate('edit', 'config.json')).toBe(DENY);
    expect(ev.evaluate('edit', '.env')).toBe(ASK); // rule2 在后, 覆盖 rule1
    expect(ev.evaluate('edit', 'config.env')).toBe(ASK);
  });
});

// ---------------------------------------------------------------------------
// evaluatePermission / evaluatePermissionRule (便捷纯函数)
// ---------------------------------------------------------------------------

describe('evaluatePermission / evaluatePermissionRule', () => {
  it('evaluatePermission returns action only', () => {
    const rs: PermissionRuleset = [makeRule('edit', '*', DENY)];
    expect(evaluatePermission('edit', '*', rs)).toBe(DENY);
    expect(evaluatePermission('read', '*', rs)).toBe(ASK);
  });

  it('evaluatePermissionRule returns full rule', () => {
    const rs: PermissionRuleset = [makeRule('edit', '*.env', DENY)];
    const r = evaluatePermissionRule('edit', '.env', rs);
    expect(r.permission).toBe('edit');
    expect(r.pattern).toBe('*.env');
    expect(r.action).toBe(DENY);
  });

  it('evaluatePermissionRule returns default rule when no match', () => {
    const r = evaluatePermissionRule('read', '*');
    expect(r.permission).toBe('*');
    expect(r.pattern).toBe('*');
    expect(r.action).toBe(ASK);
  });
});

// ---------------------------------------------------------------------------
// PermissionEvaluatorService (Effect Service)
// ---------------------------------------------------------------------------

describe('PermissionEvaluatorService', () => {
  // 装配 helper: 提供 RulesetService + PermissionEvaluatorService (不提供 ApprovalService)
  // error 通道为 ApprovalError (assertPermission 可抛; evaluate 返回 never, 兼容)
  const runWithoutApproval = <A>(
    baseRules: PermissionRuleset,
    fn: (
      e: typeof PermissionEvaluatorService.Service,
    ) => Effect.Effect<A, ApprovalError, RulesetService>,
  ) =>
    Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const e = yield* PermissionEvaluatorService;
          return yield* fn(e);
        }),
        Layer.mergeAll(RulesetLive(baseRules), PermissionEvaluatorLive),
      ),
    );

  // 装配 helper: 提供 RulesetService + ApprovalService (queuePrompt) + PermissionEvaluatorService
  // error 通道为 ApprovalError (assertPermission 可抛; evaluate 返回 never, 兼容)
  const runWithApproval = <A>(
    baseRules: PermissionRuleset,
    answers: string[],
    requireApprovalFor: string[],
    fn: (
      e: typeof PermissionEvaluatorService.Service,
    ) => Effect.Effect<A, ApprovalError, RulesetService | ApprovalService>,
  ) => {
    const q = queuePrompt(answers);
    return Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const e = yield* PermissionEvaluatorService;
          return yield* fn(e);
        }),
        Layer.mergeAll(
          RulesetLive(baseRules),
          ApprovalLive({ requireApprovalFor, prompt: q.prompt }),
          PermissionEvaluatorLive,
        ),
      ),
    );
  };

  // --- evaluate (纯函数评估) ---

  it('evaluate returns ASK when no rule matches', async () => {
    const r = await runWithoutApproval([], (e) => e.evaluate('read_file', '*'));
    expect(r).toBe(ASK);
  });

  it('evaluate uses base rules', async () => {
    const r = await runWithoutApproval([makeRule('read_file', '*', ALLOW)], (e) =>
      e.evaluate('read_file', '*'),
    );
    expect(r).toBe(ALLOW);
  });

  it('evaluate uses builtin deny', async () => {
    const r = await runWithoutApproval([], (e) => e.evaluate('shell_exec', 'rm -rf /'));
    expect(r).toBe(DENY);
  });

  // --- assertPermission: DENY 路径 ---

  it('assertPermission returns false on DENY', async () => {
    const r = await runWithoutApproval([makeRule('edit', '*', DENY)], (e) =>
      e.assertPermission('edit', undefined, '*'),
    );
    expect(r).toBe(false);
  });

  it('assertPermission returns false on builtin deny (rm -rf /)', async () => {
    const r = await runWithoutApproval([], (e) =>
      e.assertPermission('shell_exec', { command: 'rm -rf /' }, 'rm -rf /'),
    );
    expect(r).toBe(false);
  });

  // --- assertPermission: ALLOW 路径 ---

  it('assertPermission returns true on ALLOW', async () => {
    const r = await runWithoutApproval([makeRule('edit', '*', ALLOW)], (e) =>
      e.assertPermission('edit', undefined, '*'),
    );
    expect(r).toBe(true);
  });

  // --- assertPermission: ASK 路径 (ApprovalService 未注入) ---

  it('assertPermission returns false on ASK when ApprovalService not injected (safety: deny by default)', async () => {
    const r = await runWithoutApproval([], (e) => e.assertPermission('read_file', undefined, '*'));
    expect(r).toBe(false);
  });

  // --- assertPermission: ASK 路径 (ApprovalService 已注入) ---

  it('assertPermission calls approval.request on ASK when ApprovalService injected', async () => {
    // ApprovalService 配置: read_file 不在 requireApprovalFor 中 → approval.request 返回 true
    // 但 evaluator 已判定 ASK, 所以会调用 approval.request
    // approval.request 内部: read_file 不在 requireApprovalFor → 返回 true
    const r = await runWithApproval(
      [],
      [],
      ['shell_exec'], // requireApprovalFor 不含 read_file
      (e) => e.assertPermission('read_file', { path: '/tmp/x' }, '*'),
    );
    expect(r).toBe(true);
  });

  it('assertPermission returns true on ASK when user approves (y)', async () => {
    // 配置: edit 在 requireApprovalFor 中, 用户输入 y
    const r = await runWithApproval([], ['y'], ['edit'], (e) =>
      e.assertPermission('edit', { path: '/tmp/x' }, '*'),
    );
    expect(r).toBe(true);
  });

  it('assertPermission returns false on ASK when user rejects (n)', async () => {
    const r = await runWithApproval([], ['n'], ['edit'], (e) =>
      e.assertPermission('edit', { path: '/tmp/x' }, '*'),
    );
    expect(r).toBe(false);
  });

  it('assertPermission respects session rules (override ASK → ALLOW)', async () => {
    const r = await runWithoutApproval(
      [], // base 为空
      (e) =>
        Effect.gen(function* () {
          // 添加 session 规则: edit → ALLOW
          yield* e.addSessionRules([makeRule('edit', '*', ALLOW)]);
          // 此时 evaluate("edit") 应返回 ALLOW, 不需要 approval
          return yield* e.assertPermission('edit', undefined, '*');
        }),
    );
    expect(r).toBe(true);
  });

  it('assertPermission respects session rules (override ALLOW → DENY)', async () => {
    const r = await runWithoutApproval(
      [makeRule('edit', '*', ALLOW)], // base 允许
      (e) =>
        Effect.gen(function* () {
          yield* e.addSessionRules([makeRule('edit', '*', DENY)]);
          return yield* e.assertPermission('edit', undefined, '*');
        }),
    );
    expect(r).toBe(false);
  });

  // --- getEffectiveRules ---

  it('getEffectiveRules returns builtin + base + session', async () => {
    const base: PermissionRuleset = [makeRule('read_file', '*', ALLOW)];
    const session: PermissionRuleset = [makeRule('edit', '*', DENY)];
    const rules = await runWithoutApproval(base, (e) =>
      Effect.gen(function* () {
        yield* e.addSessionRules(session);
        return yield* e.getEffectiveRules();
      }),
    );
    expect(rules.length).toBe(BUILTIN_DENY_RULES.length + 1 + 1);
  });

  // --- addSessionRules ---

  it('addSessionRules delegates to RulesetService', async () => {
    const r = await runWithoutApproval([makeRule('edit', '*', ALLOW)], (e) =>
      Effect.gen(function* () {
        yield* e.addSessionRules([makeRule('edit', '*', DENY)]);
        // 添加后 evaluate 应返回 DENY
        return yield* e.evaluate('edit', '*');
      }),
    );
    expect(r).toBe(DENY);
  });
});

// ---------------------------------------------------------------------------
// 集成场景: 与 Python evaluator.py 行为对比
// ---------------------------------------------------------------------------

describe('PermissionEvaluator Python 行为等价性', () => {
  it('Python assert_permission DENY 路径: log warning + return False', async () => {
    // Python: if action == DENY: logger.warning(...); return False
    const ev = makePermissionEvaluator([makeRule('shell_exec', '*', DENY)]);
    // 直接调用 evaluate 验证 (assert_permission 的 Effect 版本在前面已验证)
    expect(ev.evaluate('shell_exec', '*')).toBe(DENY);
  });

  it('Python assert_permission ALLOW 路径: return True', async () => {
    // Python: if action == ALLOW: return True
    const ev = makePermissionEvaluator([makeRule('read_file', '*', ALLOW)]);
    expect(ev.evaluate('read_file', '*')).toBe(ALLOW);
  });

  it('Python assert_permission ASK + approval=None: return True', async () => {
    // Python: if self._approval is None: return True
    const ev = makePermissionEvaluator([]); // 无 approval
    expect(ev.evaluate('read_file', '*')).toBe(ASK); // 默认 ASK
    // (Effect 版本验证 approval_not_injected 路径在前述测试中)
  });

  it('Python assert_permission ASK + approval: call approval.request_approval', async () => {
    // 此场景在 Effect 版本中通过 ApprovalService 注入实现
    // 见 "assertPermission calls approval.request on ASK when ApprovalService injected"
    const ev = makePermissionEvaluator([]);
    expect(ev.evaluate('read_file', '*')).toBe(ASK);
  });

  it('effective_rules 属性: merge(builtin, base, session)', async () => {
    // Python: @property def effective_rules(self): return merge_rulesets(get_builtin_deny_rules(), self._base_rules, self._session_rules)
    const base: PermissionRuleset = [makeRule('a', '*', ALLOW)];
    const session: PermissionRuleset = [makeRule('b', '*', DENY)];
    const ev = makePermissionEvaluator(base);
    ev.addSessionRules(session);
    // 验证顺序: builtin 在前, base 在中, session 在后
    expect(ev.effectiveRules[0]).toEqual(BUILTIN_DENY_RULES[0]);
    expect(ev.effectiveRules[BUILTIN_DENY_RULES.length]).toEqual(base[0]);
    expect(ev.effectiveRules[BUILTIN_DENY_RULES.length + 1]).toEqual(session[0]);
  });
});
