// P2-B-1: 三层安全模型集成测试
//
// 验证完整的安全流程: L1(sandbox) → L3(ruleset/evaluator) → L2(approval) + SSRF 防护
//
// 场景:
// 1. L1 路径遍历 / 危险命令拦截 (不进入 L2/L3)
// 2. L3 builtin deny 不可被 session ALLOW 覆盖
// 3. L3 ALLOW → 直接放行 (不触发 L2 prompt)
// 4. L3 ASK → L2 用户批准 / 拒绝 / always
// 5. SSRF 防护: 私有 IP / 非法 scheme / 非法端口被拦截
// 6. 完整三层流程: L1 通过 → L3 ASK → L2 批准 / L1 拒绝短路
import { describe, it, expect, afterAll } from 'bun:test';
import { Effect } from 'effect';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SecurityService, SecurityLive, queuePrompt } from '../layer';
import { makeRule, ALLOW, ASK } from '../ruleset';

// ---------------------------------------------------------------------------
// 测试夹具
// ---------------------------------------------------------------------------

const WORKSPACE = fs.mkdtempSync(path.join(os.tmpdir(), 'codepilot-integ-'));
fs.mkdirSync(path.join(WORKSPACE, 'src'), { recursive: true });
fs.writeFileSync(path.join(WORKSPACE, 'src', 'foo.ts'), 'export const x = 1;');

afterAll(() => {
  try {
    fs.rmSync(WORKSPACE, { recursive: true, force: true });
  } catch {}
});

/** 构建 SecurityLive layer + 可控 prompt 队列 */
const makeSecLayer = (answers: ReadonlyArray<string> = []) => {
  const qp = queuePrompt(answers);
  const layer = SecurityLive({
    sandbox: { workspaceRoot: WORKSPACE, blockedPaths: [] },
    approval: {
      requireApprovalFor: ['edit', 'write_file', 'shell_exec'],
      prompt: qp.prompt,
      autoApproveRead: true,
    },
  });
  return { layer, qp };
};

/** 在 SecurityService 上下文中运行，返回结果 */
const runSec = <A, E>(
  layer: ReturnType<typeof SecurityLive>,
  fn: (s: typeof SecurityService.Service) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* SecurityService;
        return yield* fn(s);
      }),
      layer,
    ),
  );

// ---------------------------------------------------------------------------
// L1: Sandbox 路径与命令拦截
// ---------------------------------------------------------------------------

describe('P2-B-1 集成: L1 sandbox 拦截', () => {
  it('路径遍历逃逸在 L1 被拦截', async () => {
    const { layer } = makeSecLayer();
    const r = await runSec(layer, (s) => s.validatePath('../../etc/passwd', 'read'));
    expect(r.isSafe).toBe(false);
  });

  it('workspace 内合法路径通过 L1', async () => {
    const { layer } = makeSecLayer();
    const r = await runSec(layer, (s) => s.validatePath('src/foo.ts', 'read'));
    expect(r.isSafe).toBe(true);
  });

  it('危险命令 rm -rf / 在 L1 被拦截', async () => {
    const { layer } = makeSecLayer();
    const r = await runSec(layer, (s) => s.validateCommand('rm -rf /'));
    expect(r.isSafe).toBe(false);
  });

  it('安全命令通过 L1', async () => {
    const { layer } = makeSecLayer();
    const r = await runSec(layer, (s) => s.validateCommand('echo hello'));
    expect(r.isSafe).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// L3 + L2: 权限评估与用户审批
// ---------------------------------------------------------------------------

describe('P2-B-1 集成: L3 规则 → L2 审批', () => {
  it('L3 builtin deny 不可被 session ALLOW 覆盖 (rm -rf /)', async () => {
    const { layer } = makeSecLayer();
    await runSec(layer, (s) => s.addSessionRules([makeRule('shell_exec', 'rm -rf /', ALLOW)]));
    const ok = await runSec(layer, (s) =>
      s.assertPermission('shell_exec', { command: 'rm -rf /' }, 'rm -rf /'),
    );
    expect(ok).toBe(false);
  });

  it('L3 ALLOW → 直接放行，不触发 L2 prompt', async () => {
    const { layer, qp } = makeSecLayer([]);
    await runSec(layer, (s) => s.addSessionRules([makeRule('read_file', '*', ALLOW)]));
    const ok = await runSec(layer, (s) =>
      s.assertPermission('read_file', { path: 'src/foo.ts' }, '*'),
    );
    expect(ok).toBe(true);
    expect(qp.remaining()).toBe(0);
  });

  it('L3 ASK → L2 用户批准 (yes)', async () => {
    const { layer, qp } = makeSecLayer(['yes']);
    await runSec(layer, (s) => s.addSessionRules([makeRule('edit', '*.ts', ASK)]));
    const ok = await runSec(layer, (s) =>
      s.assertPermission('edit', { path: 'src/foo.ts' }, '*.ts'),
    );
    expect(ok).toBe(true);
    expect(qp.remaining()).toBe(0);
  });

  it('L3 ASK → L2 用户拒绝 (no)', async () => {
    const { layer, qp } = makeSecLayer(['no']);
    await runSec(layer, (s) => s.addSessionRules([makeRule('edit', '*.ts', ASK)]));
    const ok = await runSec(layer, (s) =>
      s.assertPermission('edit', { path: 'src/foo.ts' }, '*.ts'),
    );
    expect(ok).toBe(false);
    expect(qp.remaining()).toBe(0);
  });

  it('L3 ASK → L2 always 批准后续同类操作', async () => {
    const { layer, qp } = makeSecLayer(['always', '']);
    const { ok1, ok2 } = await runSec(layer, (s) =>
      Effect.gen(function* () {
        yield* s.addSessionRules([makeRule('edit', '*.ts', ASK)]);
        const ok1 = yield* s.assertPermission('edit', { path: 'src/foo.ts' }, '*.ts');
        const ok2 = yield* s.assertPermission('edit', { path: 'src/bar.ts' }, '*.ts');
        return { ok1, ok2 };
      }),
    );
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(qp.remaining()).toBe(1);
  });
});



// ---------------------------------------------------------------------------
// SSRF 防护: 私有 IP / 非法 scheme / 非法端口
// ---------------------------------------------------------------------------

describe('P2-B-1 集成: SSRF 防护', () => {
  it('拒绝私有 IPv4 (10.0.0.1)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://10.0.0.1')),
    ).rejects.toThrow();
  });

  it('拒绝 loopback IPv4 (127.0.0.1)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://127.0.0.1')),
    ).rejects.toThrow();
  });

  it('拒绝私有 IPv4 (192.168.1.1)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://192.168.1.1')),
    ).rejects.toThrow();
  });

  it('拒绝私有 IPv4 (172.16.0.1)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://172.16.0.1')),
    ).rejects.toThrow();
  });

  it('拒绝 link-local IPv4 (169.254.1.1)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://169.254.1.1')),
    ).rejects.toThrow();
  });

  it('拒绝 IPv6 loopback ([::1])', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://[::1]')),
    ).rejects.toThrow();
  });

  it('拒绝非法 scheme (ftp://)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('ftp://example.com')),
    ).rejects.toThrow();
  });

  it('拒绝 file scheme (file:///etc/passwd)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('file:///etc/passwd')),
    ).rejects.toThrow();
  });

  it('拒绝非法端口 (8080 不在默认允许列表 80,443)', async () => {
    const { layer } = makeSecLayer();
    await expect(
      runSec(layer, (s) => s.validateUrlAgainstSsrf('http://example.com:8080')),
    ).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 完整三层流程: L1 拒绝短路 (不进入 L2/L3)
// ---------------------------------------------------------------------------

describe('P2-B-1 集成: 完整三层流程', () => {
  it('L1 拒绝短路: 路径遍历不触发 L2 prompt', async () => {
    const { layer, qp } = makeSecLayer(['yes']);
    const r = await runSec(layer, (s) => s.validatePath('../../etc/passwd', 'read'));
    expect(r.isSafe).toBe(false);
    expect(qp.remaining()).toBe(1);
  });

  it('L1 拒绝短路: 危险命令不触发 L2 prompt', async () => {
    const { layer, qp } = makeSecLayer(['yes']);
    const r = await runSec(layer, (s) => s.validateCommand('rm -rf /'));
    expect(r.isSafe).toBe(false);
    expect(qp.remaining()).toBe(1);
  });
});
