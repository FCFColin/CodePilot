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
  describe('场景 1: 空仓库 / 空 paths', () => {
    it('空 paths 数组返回 null (无变更可提交)', async () => {
      await writeFile('empty-paths.ts', 'export const x = 1\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('empty paths test', []);
        }),
      );
      expect(result).toBeNull();
    });

    it('非 git 仓库返回 null (空仓库场景)', async () => {
      const nonRepo = await nodeFs.mkdtemp(
        nodePath.join(nodeOs.tmpdir(), 'codepilot-nonrepo-t68-'),
      );
      try {
        const result = await runWith(
          Effect.gen(function* () {
            const svc = yield* GitService;
            return yield* svc.autoCommit('non repo test', ['x.ts']);
          }),
          nonRepo,
        );
        expect(result).toBeNull();
      } finally {
        await nodeFs.rm(nonRepo, { recursive: true, force: true }).catch(() => undefined);
      }
    });

    it('空提交信息也能自动添加 CODEPILOT_PREFIX', async () => {
      await writeFile('empty-msg.ts', 'x\n');
      const hash = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('', ['empty-msg.ts']);
        }),
      );
      // 应成功提交,且消息为 CODEPILOT_PREFIX + " " + ""
      expect(hash).not.toBeNull();
      expect(hash!.length).toBe(8);
      const message = gitLatestMessage(repoDir);
      // message 应以 CODEPILOT_PREFIX 开头
      expect(message.startsWith(CODEPILOT_PREFIX)).toBe(true);
    });

    it('已带 CODEPILOT_PREFIX 的消息不重复添加前缀', async () => {
      await writeFile('prefixed.ts', 'x\n');
      const hash = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit(`${CODEPILOT_PREFIX} custom message`, ['prefixed.ts']);
        }),
      );
      expect(hash).not.toBeNull();
      const message = gitLatestMessage(repoDir);
      // 不应出现 [codepilot] [codepilot]
      expect(message.startsWith(`${CODEPILOT_PREFIX} ${CODEPILOT_PREFIX}`)).toBe(false);
      expect(message.startsWith(CODEPILOT_PREFIX)).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 场景 2: 冲突 / 不存在路径
  // --------------------------------------------------------------------------

  describe('场景 2: 冲突 / 不存在路径', () => {
    it('不存在的文件路径 git add 失败返回 null', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('nonexistent file', ['does-not-exist.ts']);
        }),
      );
      // git add 不存在的文件会失败,runGit 返回 null,函数返回 null
      expect(result).toBeNull();
    });

    it('部分路径不存在时整体失败', async () => {
      await writeFile('exists.ts', 'x\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('mixed paths', [
            'exists.ts',
            'missing-1.ts',
            'missing-2.ts',
          ]);
        }),
      );
      // git add 多文件,任一不存在则整体失败
      expect(result).toBeNull();
    });

    it('已删除文件路径 autoCommit 不抛错', async () => {
      // 先创建并提交一个文件
      await writeFile('to-delete.ts', 'x\n');
      gitAdd(repoDir, 'to-delete.ts');
      gitCommit(repoDir, 'setup delete test');

      // 删除文件后,用 autoCommit 提交删除
      await nodeFs.unlink(nodePath.join(repoDir, 'to-delete.ts'));
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('delete file', ['to-delete.ts']);
        }),
      );
      // 删除文件 git add 不会失败,应正常提交
      expect(result).not.toBeNull();
      const message = gitLatestMessage(repoDir);
      expect(message.startsWith(CODEPILOT_PREFIX)).toBe(true);
    });

    it('中文路径文件正常提交', async () => {
      await writeFile('中文文件.ts', 'export const 中文 = true\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add 中文 file', ['中文文件.ts']);
        }),
      );
      expect(result).not.toBeNull();
      expect(result!.length).toBe(8);
    });

    it('含空格路径文件正常提交', async () => {
      await writeFile('dir with space/file.ts', 'x\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('spaced path', ['dir with space/file.ts']);
        }),
      );
      expect(result).not.toBeNull();
    });

    it('目录路径递归添加多个文件', async () => {
      await writeFile('module/a.ts', 'export const a = 1\n');
      await writeFile('module/b.ts', 'export const b = 2\n');
      await writeFile('module/nested/c.ts', 'export const c = 3\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add directory', ['module/']);
        }),
      );
      expect(result).not.toBeNull();
      const files = gitListFiles(repoDir);
      expect(files).toContain('module/a.ts');
      expect(files).toContain('module/b.ts');
      expect(files).toContain('module/nested/c.ts');
    });
  });

  // --------------------------------------------------------------------------
  // 场景 3: 大文件 (1MB+)
  // --------------------------------------------------------------------------

  describe('场景 3: 大文件', () => {
    it('1MB 文本文件正常提交', async () => {
      const largeContent = 'x'.repeat(1024 * 1024); // 1MB
      await writeFile('large-1mb.txt', largeContent);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add 1MB file', ['large-1mb.txt']);
        }),
      );
      expect(result).not.toBeNull();
      expect(result!.length).toBe(8);
    });

    it('5MB 文本文件正常提交', async () => {
      const largeContent = 'y'.repeat(5 * 1024 * 1024); // 5MB
      await writeFile('large-5mb.txt', largeContent);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add 5MB file', ['large-5mb.txt']);
        }),
      );
      expect(result).not.toBeNull();
    });

    it('多行大文件 (10K 行) 正常提交', async () => {
      const lines: string[] = [];
      for (let i = 0; i < 10_000; i++) {
        lines.push(`line ${i}: ${'abcdefghij'.repeat(20)}`);
      }
      await writeFile('large-many-lines.ts', lines.join('\n') + '\n');
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService;
          return yield* svc.autoCommit('add many lines file', ['large-many-lines.ts']);
        }),
      );
      expect(result).not.toBeNull();
    });

    it('连续多次 autoCommit 累积提交不抛错', async () => {
      for (let i = 0; i < 5; i++) {
        await writeFile(`batch-${i}.ts`, `export const v${i} = ${i}\n`);
        const result = await runWith(
          Effect.gen(function* () {
            const svc = yield* GitService;
            return yield* svc.autoCommit(`batch commit ${i}`, [`batch-${i}.ts`]);
          }),
        );
        expect(result).not.toBeNull();
        expect(result!.length).toBe(8);
      }
      // 验证最终有 5 个 batch-* 提交
      const messages = gitAllMessages(repoDir);
      const batchCommits = messages.filter((m) => m.includes('batch commit'));
      expect(batchCommits.length).toBe(5);
    });
  });

  // --------------------------------------------------------------------------
  // 场景 4: 二进制文件
  // --------------------------------------------------------------------------

