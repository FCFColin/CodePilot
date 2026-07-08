// project-instructions.test.ts - Phase 3 T3.5: project_instructions 迁移测试
// 迁移自 legacy/python/codepilot/context/project_instructions.py

import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import {
  INSTRUCTION_FILENAME,
  GLOBAL_INSTRUCTION_DIR,
  PROJECT_OVERRIDE_DIR,
  getInstructionPaths,
  readInstructionFile,
  loadProjectInstructions,
  getLoadedInstructionFiles,
  InstructionService,
  InstructionLive,
  makeInstructionLayer,
} from "../project-instructions"

// ---------------------------------------------------------------------------
// 常量验证
// ---------------------------------------------------------------------------

describe("project-instructions.ts - 常量 (与 Python 一致)", () => {
  it("INSTRUCTION_FILENAME = CODEPILOT.md", () => {
    expect(INSTRUCTION_FILENAME).toBe("CODEPILOT.md")
  })

  it("GLOBAL_INSTRUCTION_DIR = .codepilot", () => {
    expect(GLOBAL_INSTRUCTION_DIR).toBe(".codepilot")
  })

  it("PROJECT_OVERRIDE_DIR = .codepilot", () => {
    expect(PROJECT_OVERRIDE_DIR).toBe(".codepilot")
  })
})

// ---------------------------------------------------------------------------
// getInstructionPaths
// ---------------------------------------------------------------------------

describe("getInstructionPaths - 计算 3 个指令文件路径", () => {
  it("返回 3 个路径 (与 Python 顺序一致)", () => {
    const paths = getInstructionPaths("/workspace")
    expect(paths.length).toBe(3)
  })

  it("第 1 个路径: ~/.codepilot/CODEPILOT.md (全局)", () => {
    const paths = getInstructionPaths("/workspace")
    expect(paths[0]!.sectionTitle).toBe("[Global Instructions]")
    expect(paths[0]!.path).toContain(GLOBAL_INSTRUCTION_DIR)
    expect(paths[0]!.path).toContain(INSTRUCTION_FILENAME)
  })

  it("第 2 个路径: {workspace}/CODEPILOT.md (项目根)", () => {
    const paths = getInstructionPaths("/my/project")
    expect(paths[1]!.sectionTitle).toBe("[Project Instructions]")
    expect(paths[1]!.path).toBe(join("/my/project", INSTRUCTION_FILENAME))
  })

  it("第 3 个路径: {workspace}/.codepilot/CODEPILOT.md (项目覆盖)", () => {
    const paths = getInstructionPaths("/my/project")
    expect(paths[2]!.sectionTitle).toBe("[Project Override Instructions]")
    expect(paths[2]!.path).toBe(join("/my/project", PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME))
  })

  it("不同 workspaceRoot 产生不同路径 (第 2, 3 项)", () => {
    const a = getInstructionPaths("/a")
    const b = getInstructionPaths("/b")
    // 第 1 个 (全局) 相同
    expect(a[0]!.path).toBe(b[0]!.path)
    // 第 2, 3 个不同
    expect(a[1]!.path).not.toBe(b[1]!.path)
    expect(a[2]!.path).not.toBe(b[2]!.path)
  })
})

// ---------------------------------------------------------------------------
// readInstructionFile (使用临时目录)
// ---------------------------------------------------------------------------

describe("readInstructionFile - 单文件读取", () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "codepilot-test-"))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it("读取存在的文件返回内容 (trim 后)", async () => {
    const filePath = join(tempDir, "test.md")
    await writeFile(filePath, "  hello world  \n")
    const result = await Effect.runPromise(readInstructionFile(filePath))
    expect(result).toBe("hello world")
  })

  it("读取不存在的文件返回 undefined (不抛错)", async () => {
    const result = await Effect.runPromise(readInstructionFile(join(tempDir, "nonexistent.md")))
    expect(result).toBeUndefined()
  })

  it("空内容文件 trim 后返回 undefined", async () => {
    const filePath = join(tempDir, "empty.md")
    await writeFile(filePath, "   \n\n  ")
    const result = await Effect.runPromise(readInstructionFile(filePath))
    expect(result).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// loadProjectInstructions (使用临时目录模拟 3 个文件)
// ---------------------------------------------------------------------------

describe("loadProjectInstructions - 加载并合并指令文件", () => {
  let tempWorkspace: string
  let tempHome: string

  beforeEach(async () => {
    tempWorkspace = await mkdtemp(join(tmpdir(), "codepilot-ws-"))
    tempHome = await mkdtemp(join(tmpdir(), "codepilot-home-"))
    // mock homedir() 通过 monkey-patch
    ;(globalThis as { __homedir?: string }).__homedir = tempHome
  })

  afterEach(async () => {
    ;(globalThis as { __homedir?: string }).__homedir = undefined
    await Promise.all([
      rm(tempWorkspace, { recursive: true, force: true }),
      rm(tempHome, { recursive: true, force: true }),
    ])
  })

  it("无任何指令文件返回空字符串", async () => {
    const result = await Effect.runPromise(loadProjectInstructions(tempWorkspace))
    expect(result).toBe("")
  })

  it("只有项目根目录 CODEPILOT.md 时返回 [Project Instructions]", async () => {
    await writeFile(join(tempWorkspace, INSTRUCTION_FILENAME), "Project root instructions")
    const result = await Effect.runPromise(loadProjectInstructions(tempWorkspace))
    expect(result).toContain("[Project Instructions]")
    expect(result).toContain("Project root instructions")
    expect(result).not.toContain("[Global Instructions]")
    expect(result).not.toContain("[Project Override Instructions]")
  })

  it("只有 .codepilot/CODEPILOT.md 时返回 [Project Override Instructions]", async () => {
    await mkdir(join(tempWorkspace, PROJECT_OVERRIDE_DIR), { recursive: true })
    await writeFile(
      join(tempWorkspace, PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME),
      "Override instructions",
    )
    const result = await Effect.runPromise(loadProjectInstructions(tempWorkspace))
    expect(result).toContain("[Project Override Instructions]")
    expect(result).toContain("Override instructions")
  })

  it("3 个文件都存在时全部包含, 以 \\n\\n 分隔", async () => {
    // 注意: 全局路径使用真实 homedir(), 测试中难以 mock
    // 改用 makeInstructionLayer + mock 验证 3 文件合并逻辑 (见 InstructionService 测试)
    await writeFile(join(tempWorkspace, INSTRUCTION_FILENAME), "Project content")
    await mkdir(join(tempWorkspace, PROJECT_OVERRIDE_DIR), { recursive: true })
    await writeFile(
      join(tempWorkspace, PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME),
      "Override content",
    )
    const result = await Effect.runPromise(loadProjectInstructions(tempWorkspace))
    // 应包含项目根 + 项目覆盖 (全局因路径不在 tempHome, 不会读取)
    expect(result).toContain("[Project Instructions]")
    expect(result).toContain("Project content")
    expect(result).toContain("[Project Override Instructions]")
    expect(result).toContain("Override content")
    // 两个部分以 \n\n 分隔
    expect(result).toContain("Project content\n\n[Project Override Instructions]")
  })

  it("空内容文件被跳过 (Python: if content:)", async () => {
    await writeFile(join(tempWorkspace, INSTRUCTION_FILENAME), "   \n\n  ")
    const result = await Effect.runPromise(loadProjectInstructions(tempWorkspace))
    expect(result).toBe("")
  })
})

// ---------------------------------------------------------------------------
// getLoadedInstructionFiles
// ---------------------------------------------------------------------------

describe("getLoadedInstructionFiles - 返回已找到的文件路径列表", () => {
  let tempWorkspace: string

  beforeEach(async () => {
    tempWorkspace = await mkdtemp(join(tmpdir(), "codepilot-files-"))
  })

  afterEach(async () => {
    await rm(tempWorkspace, { recursive: true, force: true })
  })

  it("无文件时返回空数组", async () => {
    const result = await Effect.runPromise(getLoadedInstructionFiles(tempWorkspace))
    expect(result.length).toBe(0)
  })

  it("只有项目根目录文件时返回 1 个路径", async () => {
    await writeFile(join(tempWorkspace, INSTRUCTION_FILENAME), "content")
    const result = await Effect.runPromise(getLoadedInstructionFiles(tempWorkspace))
    expect(result.length).toBe(1)
    expect(result[0]).toBe(join(tempWorkspace, INSTRUCTION_FILENAME))
  })

  it("项目根 + .codepilot 都存在时返回 2 个路径", async () => {
    await writeFile(join(tempWorkspace, INSTRUCTION_FILENAME), "root")
    await mkdir(join(tempWorkspace, PROJECT_OVERRIDE_DIR), { recursive: true })
    await writeFile(
      join(tempWorkspace, PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME),
      "override",
    )
    const result = await Effect.runPromise(getLoadedInstructionFiles(tempWorkspace))
    expect(result.length).toBe(2)
  })

  it("返回的路径顺序与 Python 一致 (global, project, override)", async () => {
    // 只验证项目根和覆盖 (全局路径依赖 homedir)
    await writeFile(join(tempWorkspace, INSTRUCTION_FILENAME), "root")
    await mkdir(join(tempWorkspace, PROJECT_OVERRIDE_DIR), { recursive: true })
    await writeFile(
      join(tempWorkspace, PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME),
      "override",
    )
    const result = await Effect.runPromise(getLoadedInstructionFiles(tempWorkspace))
    // 项目根应该在覆盖之前
    const rootIdx = result.findIndex((p) => p === join(tempWorkspace, INSTRUCTION_FILENAME))
    const overrideIdx = result.findIndex(
      (p) => p === join(tempWorkspace, PROJECT_OVERRIDE_DIR, INSTRUCTION_FILENAME),
    )
    expect(rootIdx).toBeLessThan(overrideIdx)
    expect(rootIdx).toBeGreaterThanOrEqual(0)
    expect(overrideIdx).toBeGreaterThanOrEqual(0)
  })
})

// ---------------------------------------------------------------------------
// InstructionService (Effect Service + Layer)
// ---------------------------------------------------------------------------

describe("InstructionService - Effect Service 集成测试", () => {
  // 辅助: 创建 mock 文件读取函数 (模拟真实 readInstructionFile 的 trim + 空内容→undefined 行为)
  function mockReadFile(fileMap: Record<string, string | undefined>) {
    return (path: string) =>
      Effect.sync(() => {
        const raw = fileMap[path]
        if (raw === undefined) return undefined
        const trimmed = raw.trim()
        return trimmed || undefined
      })
  }

  it("load 通过 Service 调用返回合并内容", async () => {
    const paths = getInstructionPaths("/ws")
    const fileMap: Record<string, string | undefined> = {
      [paths[0]!.path]: "Global content",
      [paths[1]!.path]: "Project content",
      [paths[2]!.path]: "Override content",
    }
    const layer = makeInstructionLayer({ readFileMock: mockReadFile(fileMap) })
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* InstructionService
        return yield* svc.load("/ws")
      }).pipe(Effect.provide(layer)),
    )
    expect(result).toContain("[Global Instructions]")
    expect(result).toContain("Global content")
    expect(result).toContain("[Project Instructions]")
    expect(result).toContain("Project content")
    expect(result).toContain("[Project Override Instructions]")
    expect(result).toContain("Override content")
  })

  it("load 3 部分以 \\n\\n 分隔", async () => {
    const paths = getInstructionPaths("/ws")
    const fileMap: Record<string, string | undefined> = {
      [paths[0]!.path]: "G",
      [paths[1]!.path]: "P",
      [paths[2]!.path]: "O",
    }
    const layer = makeInstructionLayer({ readFileMock: mockReadFile(fileMap) })
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* InstructionService
        return yield* svc.load("/ws")
      }).pipe(Effect.provide(layer)),
    )
    const parts = result.split("\n\n")
    expect(parts.length).toBe(3)
    expect(parts[0]).toContain("[Global Instructions]")
    expect(parts[1]).toContain("[Project Instructions]")
    expect(parts[2]).toContain("[Project Override Instructions]")
  })

  it("listFiles 通过 Service 返回路径列表", async () => {
    const paths = getInstructionPaths("/ws")
    const fileMap: Record<string, string | undefined> = {
      [paths[1]!.path]: "P",
      [paths[2]!.path]: "O",
    }
    const layer = makeInstructionLayer({ readFileMock: mockReadFile(fileMap) })
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* InstructionService
        return yield* svc.listFiles("/ws")
      }).pipe(Effect.provide(layer)),
    )
    expect(result.length).toBe(2)
    expect(result).toContain(paths[1]!.path)
    expect(result).toContain(paths[2]!.path)
  })

  it("InstructionLive 默认实现可运行", async () => {
    // 使用临时目录验证默认 InstructionLive (基于真实 node:fs)
    const tempDir = await mkdtemp(join(tmpdir(), "codepilot-live-"))
    try {
      await writeFile(join(tempDir, INSTRUCTION_FILENAME), "Test content")
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* InstructionService
          return yield* svc.load(tempDir)
        }).pipe(Effect.provide(InstructionLive)),
      )
      expect(result).toContain("[Project Instructions]")
      expect(result).toContain("Test content")
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it("空文件被跳过 (Python: if content:)", async () => {
    const paths = getInstructionPaths("/ws")
    const fileMap: Record<string, string | undefined> = {
      [paths[0]!.path]: "   ",
      [paths[1]!.path]: "valid",
      [paths[2]!.path]: "",
    }
    const layer = makeInstructionLayer({ readFileMock: mockReadFile(fileMap) })
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* InstructionService
        return yield* svc.load("/ws")
      }).pipe(Effect.provide(layer)),
    )
    expect(result).toContain("[Project Instructions]")
    expect(result).toContain("valid")
    expect(result).not.toContain("[Global Instructions]")
    expect(result).not.toContain("[Project Override Instructions]")
  })
})

// ---------------------------------------------------------------------------
// 默认导出验证
// ---------------------------------------------------------------------------

describe("默认导出", () => {
  it("InstructionService 是 Context.Tag", () => {
    expect(InstructionService).toBeDefined()
    expect(["function", "object"]).toContain(typeof InstructionService)
  })

  it("InstructionLive 是 Layer", () => {
    expect(InstructionLive).toBeDefined()
  })

  it("makeInstructionLayer 是函数", () => {
    expect(typeof makeInstructionLayer).toBe("function")
  })

  it("getInstructionPaths 是函数", () => {
    expect(typeof getInstructionPaths).toBe("function")
  })

  it("loadProjectInstructions 是函数", () => {
    expect(typeof loadProjectInstructions).toBe("function")
  })

  it("getLoadedInstructionFiles 是函数", () => {
    expect(typeof getLoadedInstructionFiles).toBe("function")
  })

  it("readInstructionFile 是函数", () => {
    expect(typeof readInstructionFile).toBe("function")
  })
})
