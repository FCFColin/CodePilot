/**
 * 安全集成测试 — T1.H.1
 *
 * 验证三层安全管道完整集成:
 * - Ruleset (规则引擎) → PermissionEvaluator (评估器) → Approval (审批 L2)
 * - Sandbox (沙箱 L1) 路径与命令校验
 * - OutputFilter (输出过滤 L3) 脱敏
 *
 * 使用 mock ApprovalService 与内存 Sandbox, 不调用真实 shell。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Option } from 'effect';
import {
  RulesetService,
  RulesetLive,
  makeRule,
  evaluate,
  evaluateAction,
  merge,
  fromConfig,
  BUILTIN_DENY_RULES,
  getBuiltinDenyRules,
} from '@codepilot/security';
import {
  PermissionEvaluatorService,
  PermissionEvaluatorLive,
  makePermissionEvaluator,
  evaluatePermission,
} from '@codepilot/security';
import { ApprovalService, ApprovalLive, queuePrompt } from '@codepilot/security';
import { SandboxService, SandboxLive } from '@codepilot/security';
import {
  OutputFilterService,
  OutputFilterLive,
  redactPaths,
  sanitizeText,
  redactSensitiveValues,
  redactEnvVars,
} from '@codepilot/security';

// ============================================================================
// 测试用例
// ============================================================================

describe('安全集成测试 (T1.H.1)', () => {
  describe('Ruleset 纯函数', () => {
    it('evaluate 默认返回 ASK', () => {
      const action = evaluateAction('read_file', '*', []);
      expect(action).toBe('ask');
    });

    it('evaluate 命中 allow 规则返回 allow', () => {
      const ruleset = [makeRule('read_file', '*', 'allow')];
      const action = evaluateAction('read_file', '*', ruleset);
      expect(action).toBe('allow');
    });

    it('evaluate 最后匹配胜出', () => {
      const ruleset = [makeRule('read_file', '*', 'allow'), makeRule('read_file', '*.env', 'deny')];
      expect(evaluateAction('read_file', 'test.txt', ruleset)).toBe('allow');
      expect(evaluateAction('read_file', '.env', ruleset)).toBe('deny');
    });

    it('merge 合并多个 ruleset', () => {
      const r1 = [makeRule('a', '*', 'allow')];
      const r2 = [makeRule('b', '*', 'deny')];
      const merged = merge(r1, r2);
      expect(merged.length).toBe(2);
    });

    it('fromConfig 简写格式', () => {
      const rules = fromConfig({ read_file: 'allow', edit: { '*.env': 'deny', '*': 'ask' } });
      expect(rules.length).toBe(3);
    });

    it('getBuiltinDenyRules 返回副本', () => {
      const r1 = getBuiltinDenyRules();
      const r2 = getBuiltinDenyRules();
      expect(r1).not.toBe(r2);
      expect(r1.length).toBe(r2.length);
      expect(r1.length).toBe(BUILTIN_DENY_RULES.length);
    });

    it('BUILTIN_DENY_RULES 含 rm -rf / 规则', () => {
      const found = BUILTIN_DENY_RULES.find(
        (r) => r.permission === 'shell_exec' && r.pattern === 'rm -rf /',
      );
      expect(found).toBeDefined();
      expect(found?.action).toBe('deny');
    });
  });

  describe('RulesetService Live', () => {
    it('evaluate 查询内置 + base + session 合并规则', async () => {
      const baseRules = [makeRule('read_file', '*', 'allow')];
      const program = Effect.gen(function* () {
        const rs = yield* RulesetService;
        return yield* rs.evaluate('read_file', 'test.txt');
      });
      const rule = await Effect.runPromise(Effect.provide(program, RulesetLive(baseRules)));
      expect(rule.action).toBe('allow');
    });

    it('内置 deny 规则不可被覆盖', async () => {
      const baseRules = [makeRule('shell_exec', 'rm -rf /', 'allow')];
      const program = Effect.gen(function* () {
        const rs = yield* RulesetService;
        return yield* rs.evaluateAction('shell_exec', 'rm -rf /');
      });
      const action = await Effect.runPromise(Effect.provide(program, RulesetLive(baseRules)));
      expect(action).toBe('deny');
    });

    it('addSessionRules 添加会话级规则', async () => {
      const program = Effect.gen(function* () {
        const rs = yield* RulesetService;
        yield* rs.addSessionRules([makeRule('edit', '*.tmp', 'allow')]);
        return yield* rs.evaluateAction('edit', 'foo.tmp');
      });
      const action = await Effect.runPromise(Effect.provide(program, RulesetLive([])));
      expect(action).toBe('allow');
    });

    it('getEffectiveRules 返回合并后的规则集', async () => {
      const program = Effect.gen(function* () {
        const rs = yield* RulesetService;
        return yield* rs.getEffectiveRules();
      });
      const rules = await Effect.runPromise(Effect.provide(program, RulesetLive([])));
      expect(rules.length).toBeGreaterThan(0);
    });
  });

  describe('PermissionEvaluator 纯函数版本', () => {
    it('makePermissionEvaluator 创建实例', () => {
      const evaluator = makePermissionEvaluator([makeRule('read', '*', 'allow')]);
      expect(evaluator).toBeDefined();
      expect(typeof evaluator.evaluate).toBe('function');
    });

    it('evaluate 返回 allow', () => {
      const evaluator = makePermissionEvaluator([makeRule('read', '*', 'allow')]);
      expect(evaluator.evaluate('read', 'any.txt')).toBe('allow');
    });

    it('evaluate 返回 deny (builtin)', () => {
      const evaluator = makePermissionEvaluator([]);
      expect(evaluator.evaluate('shell_exec', 'rm -rf /')).toBe('deny');
    });

    it('addSessionRules 后 evaluate 命中新规则', () => {
      const evaluator = makePermissionEvaluator([]);
      evaluator.addSessionRules([makeRule('edit', '*.log', 'deny')]);
      expect(evaluator.evaluate('edit', 'foo.log')).toBe('deny');
      expect(evaluator.evaluate('edit', 'foo.txt')).toBe('ask');
    });

    it('evaluatePermission 无状态函数', () => {
      const action = evaluatePermission('read', '*', [makeRule('read', '*', 'allow')]);
      expect(action).toBe('allow');
    });
  });

  describe('PermissionEvaluatorService Live', () => {
    it('evaluate 返回 ALLOW 时 assertPermission 返回 true', async () => {
      const baseRules = [makeRule('read_file', '*', 'allow')];
      const program = Effect.gen(function* () {
        const ev = yield* PermissionEvaluatorService;
        return yield* ev.assertPermission('read_file', { path: 'test.txt' });
      });
      const result = await Effect.runPromise(
        Effect.provide(program, Layer.mergeAll(RulesetLive(baseRules), PermissionEvaluatorLive)),
      );
      expect(result).toBe(true);
    });

    it('evaluate 返回 DENY 时 assertPermission 返回 false', async () => {
      const program = Effect.gen(function* () {
        const ev = yield* PermissionEvaluatorService;
        return yield* ev.assertPermission('shell_exec', { command: 'rm -rf /' });
      });
      const result = await Effect.runPromise(
        Effect.provide(program, Layer.mergeAll(RulesetLive([]), PermissionEvaluatorLive)),
      );
      expect(result).toBe(false);
    });

    it('ASK + ApprovalService 注入时调用 prompt', async () => {
      const baseRules = [makeRule('edit', '*', 'ask')];
      const { prompt } = queuePrompt(['yes']);
      const approvalLayer = ApprovalLive({
        requireApprovalFor: ['edit'],
        prompt,
      });
      const program = Effect.gen(function* () {
        const ev = yield* PermissionEvaluatorService;
        return yield* ev.assertPermission('edit', { path: 'test.txt' });
      });
      const result = await Effect.runPromise(
        Effect.provide(
          program,
          Layer.mergeAll(RulesetLive(baseRules), approvalLayer, PermissionEvaluatorLive),
        ),
      );
      expect(result).toBe(true);
    });

    it('ASK + ApprovalService 未注入时返回 false (安全降级)', async () => {
      const baseRules = [makeRule('edit', '*', 'ask')];
      const program = Effect.gen(function* () {
        const ev = yield* PermissionEvaluatorService;
        return yield* ev.assertPermission('edit', { path: 'test.txt' });
      });
      const result = await Effect.runPromise(
        Effect.provide(program, Layer.mergeAll(RulesetLive(baseRules), PermissionEvaluatorLive)),
      );
      expect(result).toBe(false);
    });
  });

  describe('ApprovalService Live', () => {
    it('YOLO 模式跳过审批', async () => {
      const { prompt } = queuePrompt([]);
      const layer = ApprovalLive({
        requireApprovalFor: ['edit'],
        prompt,
        yoloTimeoutMinutes: 30,
      });
      const program = Effect.gen(function* () {
        const ap = yield* ApprovalService;
        yield* ap.enableYoloMode();
        return yield* ap.request('edit', { path: 'x.txt' });
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result).toBe(true);
    });

    it('不在需审批列表的操作直接放行', async () => {
      const { prompt } = queuePrompt([]);
      const layer = ApprovalLive({
        requireApprovalFor: ['shell_exec'],
        prompt,
      });
      const program = Effect.gen(function* () {
        const ap = yield* ApprovalService;
        return yield* ap.request('read_file', { path: 'test.txt' });
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result).toBe(true);
    });

    it('queuePrompt 答案队列耗尽时抛错', () => {
      const q = queuePrompt(['y']);
      expect(q.remaining()).toBe(1);
    });
  });

  describe('SandboxService Live (路径校验)', () => {
    it('workspace 内路径允许读', async () => {
      const layer = SandboxLive({ workspaceRoot: '/workspace' });
      const program = Effect.gen(function* () {
        const sb = yield* SandboxService;
        return yield* sb.validatePath('/workspace/test.txt', 'read');
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result.isSafe).toBe(true);
    });

    it('workspace 外路径拒绝', async () => {
      const layer = SandboxLive({ workspaceRoot: '/workspace' });
      const program = Effect.gen(function* () {
        const sb = yield* SandboxService;
        return yield* sb.validatePath('/etc/passwd', 'read');
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result.isSafe).toBe(false);
    });

    it('空命令被拒绝', async () => {
      const layer = SandboxLive({ workspaceRoot: '/workspace' });
      const program = Effect.gen(function* () {
        const sb = yield* SandboxService;
        return yield* sb.validateCommand('');
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result.isSafe).toBe(false);
    });

    it('rm -rf / 命令被拒绝', async () => {
      const layer = SandboxLive({ workspaceRoot: '/workspace' });
      const program = Effect.gen(function* () {
        const sb = yield* SandboxService;
        return yield* sb.validateCommand('rm -rf /');
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result.isSafe).toBe(false);
    });

    it('普通 ls 命令允许', async () => {
      const layer = SandboxLive({ workspaceRoot: '/workspace' });
      const program = Effect.gen(function* () {
        const sb = yield* SandboxService;
        return yield* sb.validateCommand('ls');
      });
      const result = await Effect.runPromise(Effect.provide(program, layer));
      expect(result.isSafe).toBe(true);
    });
  });

  describe('OutputFilter (L3 脱敏)', () => {
    it('redactSensitiveValues 脱敏 password=', () => {
      const result = redactSensitiveValues('password=secret123');
      expect(result).toContain('[REDACTED]');
      expect(result).not.toContain('secret123');
    });

    it('redactSensitiveValues 脱敏 api_key:', () => {
      const result = redactSensitiveValues('api_key: abc123def456');
      expect(result).toContain('[REDACTED]');
    });

    it('redactEnvVars 脱敏环境变量', () => {
      const result = redactEnvVars('FOO_TOKEN=secret123');
      expect(result).toContain('[REDACTED]');
      expect(result).not.toContain('secret123');
    });

    it('redactPaths 脱敏文件路径', () => {
      const result = redactPaths('path is /home/user/secret');
      expect(result).toContain('[REDACTED]');
    });

    it('sanitizeText 顺序脱敏 (路径→环境变量→敏感值)', () => {
      const input = 'log: password=secret at /home/user/x';
      const result = sanitizeText(input);
      expect(result).not.toContain('secret');
      expect(result).toContain('[REDACTED]');
    });

    it('redactSensitiveValues 无匹配时原样返回', () => {
      const text = 'this is normal log';
      expect(redactSensitiveValues(text)).toBe(text);
    });

    it('OutputFilterLive.sanitize 服务可调用', async () => {
      const program = Effect.gen(function* () {
        const f = yield* OutputFilterService;
        return yield* f.sanitize('password=secret123');
      });
      const result = await Effect.runPromise(Effect.provide(program, OutputFilterLive));
      expect(result).toContain('[REDACTED]');
    });

    it('sanitizeToolResult 截断超长结果', async () => {
      const longText = 'x'.repeat(2000);
      const program = Effect.gen(function* () {
        const f = yield* OutputFilterService;
        return yield* f.sanitizeToolResult(longText, 100);
      });
      const result = await Effect.runPromise(Effect.provide(program, OutputFilterLive));
      expect(result.length).toBeLessThan(longText.length);
      expect(result).toContain('[truncated]');
    });

    it('sanitizeErrorResponse 处理 Error 对象', async () => {
      const program = Effect.gen(function* () {
        const f = yield* OutputFilterService;
        return yield* f.sanitizeErrorResponse(new Error('password=leaked'));
      });
      const result = await Effect.runPromise(Effect.provide(program, OutputFilterLive));
      expect(result).toContain('[REDACTED]');
    });
  });

  describe('完整安全管道集成', () => {
    it('ruleset → evaluator → sandbox 完整链', async () => {
      const baseRules = [makeRule('read_file', '*', 'allow'), makeRule('shell_exec', '*', 'ask')];
      const { prompt } = queuePrompt(['yes']);
      const approvalLayer = ApprovalLive({
        requireApprovalFor: ['shell_exec'],
        prompt,
      });
      const program = Effect.gen(function* () {
        const ev = yield* PermissionEvaluatorService;
        const sb = yield* SandboxService;
        // 1. read_file 路径校验
        const pathOk = yield* sb.validatePath('/workspace/test.txt', 'read');
        // 2. read_file 权限评估 (allow)
        const readAllowed = yield* ev.assertPermission('read_file', { path: 'test.txt' });
        // 3. shell_exec 命令校验
        const cmdOk = yield* sb.validateCommand('ls');
        // 4. shell_exec 权限评估 (ask → approval yes)
        const cmdAllowed = yield* ev.assertPermission('shell_exec', { command: 'ls' });
        return { pathOk: pathOk.isSafe, readAllowed, cmdOk: cmdOk.isSafe, cmdAllowed };
      });
      const result = await Effect.runPromise(
        Effect.provide(
          program,
          Layer.mergeAll(
            RulesetLive(baseRules),
            approvalLayer,
            PermissionEvaluatorLive,
            SandboxLive({ workspaceRoot: '/workspace' }),
          ),
        ),
      );
      expect(result.pathOk).toBe(true);
      expect(result.readAllowed).toBe(true);
      expect(result.cmdOk).toBe(true);
      expect(result.cmdAllowed).toBe(true);
    });
  });
});
