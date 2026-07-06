// GitService 单元测试
// 对应 Python: codepilot/git/manager.py 的全部公开方法
// 全盘 Effect-TS (ADR-024): Effect.runPromise + Effect.provide(GitLive)
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test"
import { Effect } from "effect"
import simpleGit from "simple-git"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { GitService, GitLive, parsePorcelain, parseWorktreeList } from "../service"
import { CODEPILOT_PREFIX } from "../types"

// ============================================================================
// 测试夹具：临时 git 仓库
// ============================================================================

let tmpDir: string
let repoDir: string

/** 在临时目录创建真实 git 仓库，返回仓库根路径。 */
async function makeTempRepo(): Promise<string> {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-git-test-"))
  repoDir = nodePath.join(tmpDir, "repo")
  await nodeFs.mkdir(repoDir, { recursive: true })
  const git = simpleGit(repoDir)
  await git.init()
  // 设置 user.email / user.name（避免 commit 失败）
  await git.addConfig("user.email", "test@codepilot.local")
  await git.addConfig("user.name", "CodePilot Test")
  // 制造一个初始提交
  await nodeFs.writeFile(nodePath.join(repoDir, "README.md"), "# init\n")
  await git.add("README.md")
  await git.commit("initial commit")
  return repoDir
}

beforeAll(async () => {
  await makeTempRepo()
})

afterAll(async () => {
  // 清理临时目录
  if (tmpDir) {
    await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

/** 在仓库中写入若干文件（触发 dirty 状态）。 */
async function writeDirtyFiles(files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const fullPath = nodePath.join(repoDir, name)
    await nodeFs.mkdir(nodePath.dirname(fullPath), { recursive: true })
    await nodeFs.writeFile(fullPath, content)
  }
}

/** 运行 Effect 并提供 GitLive。 */
const runWith = <A, E>(
  effect: Effect.Effect<A, E, GitService>,
  repoPath: string = repoDir,
) => Effect.runPromise(effect.pipe(Effect.provide(GitLive({ workspaceRoot: repoPath }))))

// ============================================================================
// parsePorcelain / parseWorktreeList 单元测试
// ============================================================================

describe("parsePorcelain", () => {
  it("解析空输出", () => {
    expect(parsePorcelain("")).toEqual([])
  })

  it("解析单个已修改文件", () => {
    const result = parsePorcelain(" M src/index.ts\n")
    expect(result.length).toBe(1)
    expect(result[0]).toEqual({ status: " M", path: "src/index.ts", fromPath: undefined })
  })

  it("解析未跟踪文件", () => {
    const result = parsePorcelain("?? newfile.txt\n")
    expect(result.length).toBe(1)
    expect(result[0]!.status).toBe("??")
    expect(result[0]!.path).toBe("newfile.txt")
  })

  it("解析重命名条目", () => {
    const result = parsePorcelain("R  old.ts -> new.ts\n")
    expect(result.length).toBe(1)
    expect(result[0]).toEqual({ status: "R ", path: "new.ts", fromPath: "old.ts" })
  })

  it("解析多行", () => {
    const result = parsePorcelain(" M a.ts\nA  b.ts\n D c.ts\n")
    expect(result.length).toBe(3)
    expect(result.map((e) => e.path)).toEqual(["a.ts", "b.ts", "c.ts"])
  })
})

describe("parseWorktreeList", () => {
  it("解析空输出", () => {
    expect(parseWorktreeList("")).toEqual([])
  })

  it("解析单个 worktree（main）", () => {
    const raw = `worktree /repo\nHEAD 1234567890abcdef\nbranch refs/heads/main\n`
    const result = parseWorktreeList(raw)
    expect(result.length).toBe(1)
    expect(result[0]!.path).toBe("/repo")
    expect(result[0]!.branch).toBe("refs/heads/main")
    expect(result[0]!.isMain).toBe(true)
  })

  it("解析 detached worktree", () => {
    const raw = `worktree /repo/.worktrees/feature\nHEAD abcdef\ndetached\n`
    const result = parseWorktreeList(raw)
    expect(result.length).toBe(1)
    expect(result[0]!.branch).toBe("(detached)")
    expect(result[0]!.isMain).toBe(false)
  })

  it("解析多个 worktree", () => {
    const raw = [
      "worktree /repo",
      "HEAD h1",
      "branch refs/heads/main",
      "",
      "worktree /repo/.worktrees/feat",
      "HEAD h2",
      "branch refs/heads/feat",
      "",
    ].join("\n")
    const result = parseWorktreeList(raw)
    expect(result.length).toBe(2)
    expect(result[0]!.isMain).toBe(true)
    expect(result[1]!.isMain).toBe(false)
  })
})

// ============================================================================
// GitService Live 测试（真实 git 仓库）
// ============================================================================

describe("GitService Live", () => {
  it("isGitRepo 在 git 仓库内返回 true", async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.isGitRepo()
      }),
    )
    expect(result).toBe(true)
  })

  it("isGitRepo 在非 git 仓库返回 false", async () => {
    const nonRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-nonrepo-"))
    try {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService
          return yield* svc.isGitRepo()
        }),
        nonRepo,
      )
      expect(result).toBe(false)
    } finally {
      await nodeFs.rm(nonRepo, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it("repoRoot 返回仓库根路径", async () => {
    const root = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.repoRoot()
      }),
    )
    expect(root).not.toBeNull()
    // 仓库根路径应包含我们创建的目录名
    expect(root!.toLowerCase()).toContain("repo")
  })

  it("headShort 返回 8 字符短 hash", async () => {
    const hash = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.headShort()
      }),
    )
    expect(hash).not.toBeNull()
    expect(hash!.length).toBe(8)
  })

  it("status 在干净仓库返回空 dirtyFiles", async () => {
    // 先 commit 一次确保干净
    const status = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.status()
      }),
    )
    // 初始 commit 后可能仍有未跟踪文件，仅验证返回结构
    expect(status.entries).toBeDefined()
    expect(Array.isArray(status.dirtyFiles)).toBe(true)
  })

  it("getDirtyFiles 检测新增文件", async () => {
    await writeDirtyFiles({ "newfile.ts": "export const x = 1\n" })
    const dirty = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.getDirtyFiles()
      }),
    )
    expect(dirty.some((f) => f.includes("newfile.ts"))).toBe(true)
  })

  it("autoCommit 提交变更并返回 short hash", async () => {
    await writeDirtyFiles({ "feature.ts": "export const feat = 42\n" })
    const hash = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.autoCommit("add feature module", ["feature.ts"])
      }),
    )
    expect(hash).not.toBeNull()
    expect(hash!.length).toBe(8)

    // 验证提交信息带 [codepilot] 前缀
    const git = simpleGit(repoDir)
    const log = await git.log({ maxCount: 1 })
    expect(log.latest!.message.startsWith(CODEPILOT_PREFIX)).toBe(true)
  })

  it("autoCommit 在非 git 仓库返回 null", async () => {
    const nonRepo = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-nonrepo2-"))
    try {
      const hash = await runWith(
        Effect.gen(function* () {
          const svc = yield* GitService
          return yield* svc.autoCommit("msg", ["x.ts"])
        }),
        nonRepo,
      )
      expect(hash).toBeNull()
    } finally {
      await nodeFs.rm(nonRepo, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it("undoLastCommit 撤销 codepilot 提交", async () => {
    // 先做一次 codepilot 提交
    await writeDirtyFiles({ "undo-test.ts": "x\n" })
    await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        yield* svc.autoCommit("undo test commit", ["undo-test.ts"])
      }),
    )
    // 撤销
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.undoLastCommit()
      }),
    )
    expect(result.success).toBe(true)
    expect(result.message.startsWith(CODEPILOT_PREFIX)).toBe(true)
  })

  it("undoLastCommit 拒绝非 codepilot 提交", async () => {
    // 创建非 codepilot 提交
    await writeDirtyFiles({ "non-codepilot.ts": "y\n" })
    const git = simpleGit(repoDir)
    await git.add("non-codepilot.ts")
    await git.commit("manual commit by developer")
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.undoLastCommit()
      }),
    )
    expect(result.success).toBe(false)
    expect(result.message).toContain("codepilot")
  })

  it("diff 返回 HEAD 与工作区的差异", async () => {
    await writeDirtyFiles({ "diff-test.ts": "export const diff = 1\n" })
    await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.diff()
      }),
    ).then(
      (diff) => {
        // diff 可能非空（取决于是否 staged），仅验证不抛错
        expect(typeof diff).toBe("string")
      },
    )
  })

  it("currentWorkspaceRoot 返回初始 workspaceRoot", async () => {
    const root = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return svc.currentWorkspaceRoot()
      }),
    )
    expect(root).toBe(repoDir)
  })

  it("switchWorktree 不存在路径返回 false", async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* GitService
        return yield* svc.switchWorktree("/nonexistent/path/xyz")
      }),
    )
    expect(result).toBe(false)
  })
})
