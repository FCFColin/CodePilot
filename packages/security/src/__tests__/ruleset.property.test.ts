// P2-A-3: Ruleset 单调性 / 优先级 property-based 测试
//
// 覆盖 evaluate / merge / fromConfig / RulesetLive 的核心安全属性:
// - builtin deny 不可被任意 base/session 规则覆盖 (安全单调性 — RulesetLive 将 builtin 最后合并)
// - 单 ruleset 内同 (permission, pattern) 最后匹配规则胜出 (last-match-wins 语义)
// - session 规则覆盖 base 规则 (同 perm/pattern)
// - 无规则匹配时默认 ASK (fail-safe)
// - merge 保持顺序、不修改输入、满足结合律
// - fromConfig 字符串简写等价于 { perm: { "*": action } }
// - evaluate 是纯函数 (相同输入相同输出)
// - 通配权限 '*' 匹配任意工具
//
// 注: evaluate 的实际语义是 "last-match-wins"，而非字面 "DENY > ASK > ALLOW" 优先级。
// 安全单调性通过 RulesetLive 的合并顺序 (merge(base, session, builtin_deny)) 保证:
// builtin deny 最后追加，不可被 base/session 覆盖。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import fc from 'fast-check';
import {
  ALLOW,
  ASK,
  DENY,
  makeRule,
  matchGlob,
  evaluate,
  evaluateAction,
  merge,
  fromConfig,
  RulesetService,
  RulesetLive,
  type PermissionAction,
  type PermissionRule,
  type PermissionRuleset,
} from '../ruleset';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const actionArb: fc.Arbitrary<PermissionAction> = fc.constantFrom('allow', 'ask', 'deny');

const permissionArb = fc.constantFrom(
  'read_file',
  'write_file',
  'edit',
  'shell_exec',
  'bash',
  'web_fetch',
  '*',
);

const patternArb = fc.oneof(
  fc.constant('*'),
  fc.constant('*.env'),
  fc.constant('*.ts'),
  fc.constant('rm -rf *'),
  fc.constant('foo.txt'),
  fc.stringOf(fc.constantFrom('a', 'b', '1', '_', '.'), { minLength: 1, maxLength: 6 }),
);

const ruleArb: fc.Arbitrary<PermissionRule> = fc
  .tuple(permissionArb, patternArb, actionArb)
  .map(([p, pat, a]) => makeRule(p, pat, a));

const rulesetArb: fc.Arbitrary<PermissionRuleset> = fc.array(ruleArb, { maxLength: 6 });

// 仅含非 shell_exec 权限 (确保不命中 builtin deny，便于测试默认/覆盖行为)
const safePermArb = fc.constantFrom('read_file', 'write_file', 'edit', 'bash', 'web_fetch');

// ---------------------------------------------------------------------------
// RulesetLive 辅助
// ---------------------------------------------------------------------------

const runWithRules = (
  base: PermissionRuleset,
  session: PermissionRuleset,
  perm: string,
  pat: string,
): Promise<PermissionAction> =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* RulesetService;
        if (session.length > 0) yield* s.addSessionRules(session);
        return yield* s.evaluateAction(perm, pat);
      }),
      RulesetLive(base),
    ),
  );

// ---------------------------------------------------------------------------
// 属性测试: evaluate / merge / fromConfig 纯函数
// ---------------------------------------------------------------------------

describe('Ruleset evaluate / merge / fromConfig (property-based)', () => {
  it('evaluate 是纯函数 (相同输入 → 相同输出)', () => {
    fc.assert(
      fc.property(
        permissionArb,
        patternArb,
        rulesetArb,
        rulesetArb,
        (perm, pat, base, session) => {
          const r1 = evaluate(perm, pat, base, session);
          const r2 = evaluate(perm, pat, base, session);
          expect(r1).toEqual(r2);
        },
      ),
    );
  });

  it('无规则匹配时默认 ASK (fail-safe)', () => {
    fc.assert(
      fc.property(permissionArb, patternArb, (perm, pat) => {
        expect(evaluateAction(perm, pat)).toBe(ASK);
      }),
    );
  });

  it("通配权限 '*' 匹配任意工具", () => {
    fc.assert(
      fc.property(
        permissionArb,
        fc.string({ minLength: 1, maxLength: 10 }),
        actionArb,
        (tool, val, action) => {
          const rs: PermissionRuleset = [makeRule('*', '*', action)];
          expect(evaluateAction(tool, val, rs)).toBe(action);
        },
      ),
    );
  });

  it('单 ruleset 内同 (permission, pattern) 后者覆盖前者 (last-match-wins)', () => {
    fc.assert(
      fc.property(actionArb, actionArb, (a1, a2) => {
        const rs: PermissionRuleset = [makeRule('edit', '*.ts', a1), makeRule('edit', '*.ts', a2)];
        expect(evaluateAction('edit', 'foo.ts', rs)).toBe(a2);
      }),
    );
  });

  it('session 规则覆盖 base 规则 (同 perm/pattern)', () => {
    fc.assert(
      fc.property(actionArb, actionArb, (baseAction, sessionAction) => {
        const base: PermissionRuleset = [makeRule('edit', '*.ts', baseAction)];
        const session: PermissionRuleset = [makeRule('edit', '*.ts', sessionAction)];
        expect(evaluateAction('edit', 'foo.ts', base, session)).toBe(sessionAction);
      }),
    );
  });

  it('merge 保持顺序且不修改输入', () => {
    fc.assert(
      fc.property(rulesetArb, rulesetArb, (a, b) => {
        const aCopy = [...a];
        const bCopy = [...b];
        const merged = merge(a, b);
        expect(merged).toEqual([...a, ...b]);
        expect(a).toEqual(aCopy);
        expect(b).toEqual(bCopy);
      }),
    );
  });

  it('merge 满足结合律: merge(merge(a,b),c) === merge(a,merge(b,c))', () => {
    fc.assert(
      fc.property(rulesetArb, rulesetArb, rulesetArb, (a, b, c) => {
        const left = merge(merge(a, b), c);
        const right = merge(a, merge(b, c));
        expect(left).toEqual(right);
      }),
    );
  });

  it('fromConfig 字符串简写等价于 { perm: { "*": action } }', () => {
    fc.assert(
      fc.property(permissionArb, actionArb, (perm, action) => {
        const rs1 = fromConfig({ [perm]: action });
        const rs2 = fromConfig({ [perm]: { '*': action } });
        expect(rs1).toEqual(rs2);
      }),
    );
  });

  it('matchGlob "*" 匹配任意字符串 (含空串)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (s) => {
        expect(matchGlob('*', s)).toBe(true);
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// 安全单调性: builtin deny 不可被覆盖 (RulesetLive)
// ---------------------------------------------------------------------------

describe('RulesetLive builtin deny 安全单调性 (property-based)', () => {
  // 显式 ALLOW 所有操作 — 模拟最强绕过意图
  const allowAll: PermissionRuleset = [makeRule('*', '*', ALLOW)];

  it('builtin deny 不可被任意 base/session ALLOW 覆盖 (rm -rf /)', async () => {
    await fc.assert(
      fc.asyncProperty(rulesetArb, rulesetArb, async (base, session) => {
        const action = await runWithRules(
          [...base, ...allowAll],
          [...session, ...allowAll],
          'shell_exec',
          'rm -rf /',
        );
        expect(action).toBe(DENY);
      }),
      { numRuns: 40 },
    );
  });

  it('builtin deny 不可被任意 base/session ALLOW 覆盖 (mkfs*)', async () => {
    await fc.assert(
      fc.asyncProperty(rulesetArb, rulesetArb, async (base, session) => {
        const action = await runWithRules(
          [...base, ...allowAll],
          [...session, ...allowAll],
          'shell_exec',
          'mkfs.ext4 /dev/sda',
        );
        expect(action).toBe(DENY);
      }),
      { numRuns: 40 },
    );
  });

  it('非 builtin deny 命令遵循 session 规则 (session 覆盖 base)', async () => {
    await fc.assert(
      fc.asyncProperty(actionArb, async (sessionAction) => {
        const base: PermissionRuleset = [makeRule('read_file', '*', ASK)];
        const session: PermissionRuleset = [makeRule('read_file', '*', sessionAction)];
        const action = await runWithRules(base, session, 'read_file', 'foo.txt');
        expect(action).toBe(sessionAction);
      }),
      { numRuns: 30 },
    );
  });

  it('未匹配 builtin deny 的命令无 base/session 规则时默认 ASK', async () => {
    await fc.assert(
      fc.asyncProperty(safePermArb, patternArb, async (perm, pat) => {
        const action = await runWithRules([], [], perm, pat);
        expect(action).toBe(ASK);
      }),
      { numRuns: 30 },
    );
  });
});
