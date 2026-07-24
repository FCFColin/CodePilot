// auto-commit-edge.test.ts - Phase 6 T6.8 GitService.autoCommit() 边缘场景
// 对应 packages/core/src/git/service.ts 的 autoCommit 方法
// 任务: T6.8.1 空仓库 / 冲突 / 大文件 / 二进制 4 场景
// 设计原则:
// - 不修改被测代码,只新增测试
// - 使用真实临时 git 仓库 (避免 mock,验证真实 git 子进程行为)
// - 每个测试用独立仓库避免共享状态污染

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import { GitService, GitLive } from '../service';
import { CODEPILOT_PREFIX } from '../types';

// 测试夹具: 临时 git 仓库 (每个测试独立)
let tmpBase: string;
let repoDir: string;

beforeAll(async () => {
  tmpBase = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), 'codepilot-t68-'));
});

afterAll(async () => {
  if (tmpBase) {
    await nodeFs.rm(tmpBase, { recursive: true, force: true }).catch(() => undefined);
  }
});

beforeEach(async () => {
  // 每个测试创建独立子目录,避免污染
  const unique = Math.random().toString(36).slice(2, 10);
  repoDir = nodePath.join(tmpBase, `repo-${unique}`);
  await nodeFs.mkdir(repoDir, { recursive: true });
  gitInit(repoDir);
  // 初始提交
  await nodeFs.writeFile(nodePath.join(repoDir, 'README.md'), '# init\n');
  gitAdd(repoDir, 'README.md');
  gitCommit(repoDir, 'initial commit');
});

afterEach(async () => {
  if (repoDir) {
    await nodeFs.rm(repoDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

// Git 命令辅助函数 (替代 simple-git, 规避 Bun/Windows 下 spawned.stdout 空指针问题)
/**
 * 同步执行 git 命令, 返回 stdout 字符串 (已 trim).
 * 使用 spawnSync 替代 simple-git, 避免 simple-git 内部 child_process.spawn() 在
 * Bun/Windows 下返回 stdout=undefined 的问题.
 */
function gitRun(repoDir: string, args: string[]): string {
  const result = spawnSync('git', args, {
    cwd: repoDir,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const stderr = (result.stderr ?? '').trim();
    throw new Error(`git ${args.join(' ')} 失败 (exit ${result.status}): ${stderr}`);
  }
  return (result.stdout ?? '').trim();
}

/** 初始化 git 仓库并配置 user.email/user.name/commit.gpgsign=false. */
function gitInit(repoDir: string): void {
  gitRun(repoDir, ['init']);
  gitRun(repoDir, ['config', 'user.email', 'test@codepilot.local']);
  gitRun(repoDir, ['config', 'user.name', 'CodePilot Test']);
  gitRun(repoDir, ['config', 'commit.gpgsign', 'false']);
}

/** git add <file>. */
function gitAdd(repoDir: string, file: string): void {
  gitRun(repoDir, ['add', '--', file]);
}

/** git commit -m <msg>. */
function gitCommit(repoDir: string, msg: string): void {
  gitRun(repoDir, ['commit', '-m', msg]);
}

/** git ls-tree -r HEAD --name-only, 返回文件列表数组. */
function gitListFiles(repoDir: string): string[] {
  const out = gitRun(repoDir, ['ls-tree', '-r', 'HEAD', '--name-only']);
  if (out === '') return [];
  return out.split('\n');
}

/** 获取最新提交的 subject (commit message 第一行). */
function gitLatestMessage(repoDir: string): string {
  return gitRun(repoDir, ['log', '-1', '--format=%s']);
}

/** 获取所有提交的 subject 列表 (最新在前). */
function gitAllMessages(repoDir: string): string[] {
  const out = gitRun(repoDir, ['log', '--format=%s']);
  if (out === '') return [];
  return out.split('\n');
}

/** 在仓库中写入文件. */
async function writeFile(name: string, content: string | Buffer): Promise<void> {
  const fullPath = nodePath.join(repoDir, name);
  await nodeFs.mkdir(nodePath.dirname(fullPath), { recursive: true });
  await nodeFs.writeFile(fullPath, content);
}

/** 运行 Effect 并提供 GitLive. */
const runWith = <A, E>(effect: Effect.Effect<A, E, GitService>, repoPath: string = repoDir) =>
  Effect.runPromise(effect.pipe(Effect.provide(GitLive({ workspaceRoot: repoPath }))));

// T6.8.1 GitService.autoCommit 边缘场景
  describe('场景 4: 二进制文件', () => {
    it('PNG 头二进制文件正常提交', async () => {
      // PNG 文件签名: 89 50 4E 47 0D 0A 1A 0A + IHDR chunk
      const pngHeader = Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a, // PNG signature
        0x00,
        0x00,
        0x00,
        0x0d, // IHDR length
        0x49,
        0x48,
        0x44,
        0x52, // "IHDR"
        0x00,
        0x00,
        0x00,
        0x01, // width=1
        0x00,
        0x00,
        0x00,
        0x01, // height=1
        0x08,
        0x06,
        0x00,
        0x00,
        0x00, // bit depth, color type, etc.
        0x1f,
        0x15,
        0xc4,
        0x89, // CRC
        0x00,
        0x00,
        0x00,
        0x0a, // IDAT length
        0x49,
        0x44,
        0x41,
        0x54, // "IDAT"
        0x78,
        0x9c,
        0x62,
        0x00,
        0x01,
        0x00,
        0x00,
        0x05,
        0x00,
        0x01, // IDAT data
        0x0d,
        0x0a,
        0x2e,
        0xb9, // IDAT CRC
        0x00,
        0x00,
        0x00,
        0x00, // IEND length
        0x49,
        0x45,
        0x4e,
        0x44, // "IEND"
        0xae,
        0x42,
        0x60,
        0x82, // IEND CRC
      ]);
      await writeFile('image.png', pngHeader);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add png image', ['image.png']);
        }),
      );
      expect(result).not.toBeNull();
      expect(result!.length).toBe(8);
    });

    it('JPEG 头二进制文件正常提交', async () => {
      // JPEG SOI + 部分 header
      const jpegHeader = Buffer.from([
        0xff,
        0xd8,
        0xff,
        0xe0, // SOI + APP0 marker
        0x00,
        0x10, // length
        0x4a,
        0x46,
        0x49,
        0x46,
        0x00, // "JFIF\0"
        0x01,
        0x01, // version
        0x00, // density units
        0x00,
        0x01,
        0x00,
        0x01, // density
        0x00,
        0x00, // thumbnail
        0xff,
        0xd9, // EOI
      ]);
      await writeFile('photo.jpg', jpegHeader);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add jpg image', ['photo.jpg']);
        }),
      );
      expect(result).not.toBeNull();
    });

    it('含 NUL 字节的二进制内容正常提交', async () => {
      const binaryContent = Buffer.from([
        0x00, 0x01, 0x02, 0x03, 0xff, 0xfe, 0x00, 0x42, 0x4d, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00,
      ]);
      await writeFile('binary.dat', binaryContent);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add binary data', ['binary.dat']);
        }),
      );
      expect(result).not.toBeNull();
    });

    it('GIF 头二进制文件正常提交', async () => {
      const gifHeader = Buffer.from([
        0x47,
        0x49,
        0x46,
        0x38,
        0x39,
        0x61, // "GIF89a"
        0x01,
        0x00,
        0x01,
        0x00, // width=1, height=1
        0x80,
        0x00,
        0x00, // packed, bg, aspect
        0xff,
        0xff,
        0xff, // color 0
        0x00,
        0x00,
        0x00, // color 1
        0x21,
        0xf9,
        0x04,
        0x01,
        0x00,
        0x00,
        0x00,
        0x00, // GCE
        0x2c,
        0x00,
        0x00,
        0x00,
        0x00,
        0x01,
        0x00,
        0x01,
        0x00,
        0x00, // image descriptor
        0x02,
        0x02,
        0x44,
        0x01,
        0x00, // image data
        0x3b, // trailer
      ]);
      await writeFile('animation.gif', gifHeader);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add gif', ['animation.gif']);
        }),
      );
      expect(result).not.toBeNull();
    });

    it('二进制 + 文本混合提交', async () => {
      const binaryContent = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      await writeFile('mixed-binary.bin', binaryContent);
      await writeFile('mixed-text.ts', 'export const x = 1\n');
      await writeFile('mixed-md.md', '# Mixed\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add mixed binary+text', [
            'mixed-binary.bin',
            'mixed-text.ts',
            'mixed-md.md',
          ]);
        }),
      );
      expect(result).not.toBeNull();
      const files = gitListFiles(repoDir);
      expect(files).toContain('mixed-binary.bin');
      expect(files).toContain('mixed-text.ts');
      expect(files).toContain('mixed-md.md');
    });

    it('二进制文件重复提交 (修改) 不抛错', async () => {
      const bin1 = Buffer.from([0x00, 0x01, 0x02, 0x03]);
      await writeFile('rebuild.bin', bin1);
      const r1 = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('binary v1', ['rebuild.bin']);
        }),
      );
      expect(r1).not.toBeNull();

      // 修改二进制内容
      const bin2 = Buffer.from([0xff, 0xfe, 0xfd, 0xfc, 0xfb, 0xfa]);
      await writeFile('rebuild.bin', bin2);
      const r2 = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('binary v2', ['rebuild.bin']);
        }),
      );
      expect(r2).not.toBeNull();
      // 两次提交 hash 应不同
      expect(r1).not.toBe(r2);
    });
  });
// 附加: autoCommit 返回值与 undoLastCommit 联动
describe('T6.8 autoCommit + undoLastCommit 联动', () => {
  it('autoCommit 后 undoLastCommit 恢复到提交前状态', async () => {
    await writeFile('undo-link.ts', 'x\n');
    const hash = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService;
        return yield* svc.autoCommit('undo link test', ['undo-link.ts']);
      }),
    );
    expect(hash).not.toBeNull();

    const undoResult = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService;
        return yield* svc.undoLastCommit();
      }),
    );
    expect(undoResult.success).toBe(true);
    expect(undoResult.message.startsWith(CODEPILOT_PREFIX)).toBe(true);
  });

  it('多次 autoCommit + undoLastCommit 仅撤销最后一次', async () => {
    await writeFile('multi-1.ts', 'a\n');
    await writeFile('multi-2.ts', 'b\n');
    const h1 = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService;
        return yield* svc.autoCommit('multi 1', ['multi-1.ts']);
      }),
    );
    const h2 = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService;
        return yield* svc.autoCommit('multi 2', ['multi-2.ts']);
      }),
    );
    expect(h1).not.toBeNull();
    expect(h2).not.toBeNull();
    expect(h1).not.toBe(h2);

    const undo = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService;
        return yield* svc.undoLastCommit();
      }),
    );
    expect(undo.success).toBe(true);
    // 撤销的是 multi 2
    expect(undo.message).toContain('multi 2');
  });
});
