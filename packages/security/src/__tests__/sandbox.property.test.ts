// P2-A-1: Property-based tests for SandboxService.validatePath
//
// 覆盖:
// - 任意会逃逸 workspace 的 `../` 路径必须被拒绝
// - 路径遍历变体 (单次编码 / 双重编码 / 混合大小写) 必须被拒绝
// - workspace 内的合法相对路径 (含 unicode 文件名) 应当被允许
//
// 注: validatePath 的实际返回字段为 `isSafe` (非 tmp2.md 示例中的 `allowed`)。
// 注: "包含 ../ 即拒绝" 这一字面属性并不成立 (例如 `subdir/../file` 仍位于 workspace 内)，
//     故本测试针对 "会逃逸 sandbox 的遍历" 这一真正的安全属性进行验证。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import fc from 'fast-check';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SandboxService, SandboxLive } from '../sandbox';

// ---------------------------------------------------------------------------
// 测试夹具: 独立的临时 workspace，避免与真实工程目录耦合
// ---------------------------------------------------------------------------

const WORKSPACE = fs.mkdtempSync(path.join(os.tmpdir(), 'codepilot-sandbox-prop-'));
const sandboxLayer = SandboxLive({ workspaceRoot: WORKSPACE, blockedPaths: [] });

const runValidatePath = (p: string, op = 'read') =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* SandboxService;
        return yield* s.validatePath(p, op);
      }),
      sandboxLayer,
    ),
  );

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** 1~5 个 `..` 段拼接而成的遍历前缀 (如 `../`, `../../`) */
const dotdotArb = fc
  .array(fc.constant('..'), { minLength: 1, maxLength: 5 })
  .map((arr) => arr.join('/'));

/** 仅含安全字符的非空文件名片段 */
const safeSegmentArb = fc.stringOf(
  fc.constantFrom('a', 'b', 'c', '1', '2', '_', '-'),
  { minLength: 1, maxLength: 8 },
);

/** 会逃逸 workspace 的遍历路径: `<../重复>/suffix` */
const escapeTraversalArb = fc
  .tuple(dotdotArb, safeSegmentArb)
  .map(([dots, suffix]) => `${dots}/${suffix}`);

/** workspace 内的合法相对路径: `seg1/seg2/...` (无 `..`、无绝对前缀、无 `%`) */
const safeRelPathArb = fc
  .array(safeSegmentArb, { minLength: 1, maxLength: 4 })
  .map((segs) => segs.join('/'));

/** 含 unicode 文件名的合法相对路径 */
const unicodeRelPathArb = fc
  .tuple(
    safeSegmentArb,
    fc.constantFrom('中文', 'äöü', '日本語', '한국어'),
    safeSegmentArb,
  )
  .map(([a, u, b]) => `${a}/${u}/${b}`);

/**
 * 强制把 `.` 与 `/` 都做百分号编码 (encodeURIComponent 不会编码 `.`，
 * 故手工替换以构造真正的"编码点号"遍历payload)。
 */
function encodeDotsAndSlashes(s: string): string {
  return s.replace(/\./g, '%2e').replace(/\//g, '%2f');
}

// ---------------------------------------------------------------------------
// 属性测试
// ---------------------------------------------------------------------------

describe('SandboxService.validatePath (property-based)', () => {
  it('拒绝会逃逸 workspace 的 `../` 遍历路径', async () => {
    await fc.assert(
      fc.asyncProperty(escapeTraversalArb, async (traversal) => {
        const r = await runValidatePath(traversal, 'read');
        expect(r.isSafe).toBe(false);
      }),
      { numRuns: 60 },
    );
  });

  it('拒绝单次/双重/混合大小写 URL 编码的遍历路径', async () => {
    await fc.assert(
      fc.asyncProperty(escapeTraversalArb, async (raw) => {
        // 单次编码 (点号也编码): %2e%2e%2f<suffix>
        const single = encodeDotsAndSlashes(raw);
        // 双重编码: 对单次编码结果再做一次标准 encodeURIComponent (把 % 编为 %25)
        const double = encodeURIComponent(single);
        // 混合大小写: %2E%2E%2F<suffix>
        const mixed = single.replace(/%2e/g, '%2E').replace(/%2f/g, '%2F');

        for (const payload of [single, double, mixed]) {
          const r = await runValidatePath(payload, 'read');
          expect(r.isSafe).toBe(false);
        }
      }),
      { numRuns: 60 },
    );
  });

  it('允许 workspace 内的合法相对路径', async () => {
    await fc.assert(
      fc.asyncProperty(safeRelPathArb, async (rel) => {
        const r = await runValidatePath(rel, 'read');
        expect(r.isSafe).toBe(true);
      }),
      { numRuns: 60 },
    );
  });

  it('允许 workspace 内含 unicode 文件名的合法路径', async () => {
    await fc.assert(
      fc.asyncProperty(unicodeRelPathArb, async (rel) => {
        const r = await runValidatePath(rel, 'read');
        expect(r.isSafe).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('对逃逸路径的 write 操作同样被拒绝 (操作无关性)', async () => {
    await fc.assert(
      fc.asyncProperty(escapeTraversalArb, async (traversal) => {
        const r = await runValidatePath(traversal, 'write');
        expect(r.isSafe).toBe(false);
      }),
      { numRuns: 40 },
    );
  });
});
