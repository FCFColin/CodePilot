import { describe, it, expect, beforeAll, afterAll } from "bun:test"
import { Effect } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { WriteTool, execute, name } from "../write"
import { ToolContext } from "../../types"

let tmpDir: string
let ctx: ToolContext

beforeAll(async () => {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-write-test-"))
  ctx = {
    sessionID: "s1",
    agentID: "a1",
    messageID: "m1",
    toolCallID: "t1",
    workdir: tmpDir,
  }
})

afterAll(async () => {
  if (tmpDir) {
    await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

const run = (input: unknown, context: ToolContext = ctx) =>
  Effect.runPromise(Effect.either(execute(input, context)))

const exists = (p: string): Promise<boolean> =>
  nodeFs
    .access(p)
    .then(() => true)
    .catch(() => false)

describe("WriteTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(WriteTool.name).toBe("write")
    expect(typeof WriteTool.description).toBe("string")
    expect(WriteTool.description.length).toBeGreaterThan(0)
    expect(typeof WriteTool.execute).toBe("function")
    expect(WriteTool.inputSchema).toBeDefined()
  })

  it("should export name constant", () => {
    expect(name).toBe("write")
  })
})

describe("WriteTool.execute", () => {
  it("should create a new file with given content", async () => {
    const target = nodePath.join(tmpDir, "new.txt")
    const either = await run({ path: target, content: "hello world\n" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("Created file successfully")
      expect(either.right.metadata?.operation).toBe("write")
      expect(either.right.metadata?.existed).toBe(false)
      expect(either.right.metadata?.bytes).toBe(Buffer.byteLength("hello world\n", "utf8"))
    }
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("hello world\n")
  })

  it("should overwrite an existing file", async () => {
    const target = nodePath.join(tmpDir, "overwrite.txt")
    await nodeFs.writeFile(target, "old\n", "utf8")
    const either = await run({ path: target, content: "new\n" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("Wrote file successfully")
      expect(either.right.metadata?.existed).toBe(true)
    }
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("new\n")
  })

  it("should create parent directories by default", async () => {
    const target = nodePath.join(tmpDir, "nested", "deep", "dir", "file.txt")
    expect(await exists(target)).toBe(false)
    const either = await run({ path: target, content: "nested\n" })
    expect(either._tag).toBe("Right")
    expect(await exists(target)).toBe(true)
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("nested\n")
  })

  it("should respect createDirs=false (no parent creation)", async () => {
    const target = nodePath.join(tmpDir, "no-create", "missing.txt")
    // parent dir does not exist → write should fail
    const either = await run({ path: target, content: "x\n", createDirs: false })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
    }
  })

  it("should reject path traversal", async () => {
    const either = await run(
      { path: "../../../tmp/codepilot-evil.txt", content: "evil\n" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
      expect(either.left.message).toContain("Path traversal denied")
    }
  })

  it("should fail with validation error when path is missing", async () => {
    const either = await run({ content: "x\n" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail with validation error when content is missing", async () => {
    const target = nodePath.join(tmpDir, "no-content.txt")
    const either = await run({ path: target })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should resolve relative path from ctx.workdir", async () => {
    const relPath = "rel-write.txt"
    const either = await run(
      { path: relPath, content: "relative\n" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Right")
    const after = await nodeFs.readFile(nodePath.join(tmpDir, relPath), "utf8")
    expect(after).toBe("relative\n")
  })

  it("should write empty content", async () => {
    const target = nodePath.join(tmpDir, "empty.txt")
    const either = await run({ path: target, content: "" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.bytes).toBe(0)
    }
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("")
  })

  it("should write multi-byte UTF-8 content", async () => {
    const target = nodePath.join(tmpDir, "utf8.txt")
    const content = "héllo 世界 🌍\n"
    const either = await run({ path: target, content })
    expect(either._tag).toBe("Right")
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe(content)
  })
})
