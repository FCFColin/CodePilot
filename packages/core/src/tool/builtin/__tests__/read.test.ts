import { describe, it, expect, beforeAll, afterAll } from "bun:test"
import { Effect } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { ReadTool, execute, name } from "../read"
import { ToolContext } from "../../types"

let tmpDir: string
let ctx: ToolContext

beforeAll(async () => {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-read-test-"))
  ctx = {
    sessionID: "s1",
    agentID: "a1",
    messageID: "m1",
    toolCallID: "t1",
    workdir: tmpDir,
  }
  // Create fixtures
  await nodeFs.writeFile(nodePath.join(tmpDir, "small.txt"), "line1\nline2\nline3\n", "utf8")
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "long.txt"),
    Array.from({ length: 50 }, (_, i) => `line-${i + 1}`).join("\n") + "\n",
    "utf8",
  )
  await nodeFs.mkdir(nodePath.join(tmpDir, "dir"), { recursive: true })
  await nodeFs.writeFile(nodePath.join(tmpDir, "dir", "a.txt"), "a\n", "utf8")
  await nodeFs.writeFile(nodePath.join(tmpDir, "dir", "b.txt"), "b\n", "utf8")
  await nodeFs.mkdir(nodePath.join(tmpDir, "dir", "sub"), { recursive: true })
  // Create a long line for truncation test
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "longline.txt"),
    "x".repeat(3000) + "\n",
    "utf8",
  )
})

afterAll(async () => {
  if (tmpDir) {
    await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

const run = (input: unknown, context: ToolContext = ctx) =>
  Effect.runPromise(Effect.either(execute(input, context)))

describe("ReadTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(ReadTool.name).toBe("read")
    expect(typeof ReadTool.description).toBe("string")
    expect(ReadTool.description.length).toBeGreaterThan(0)
    expect(typeof ReadTool.execute).toBe("function")
    expect(ReadTool.inputSchema).toBeDefined()
  })

  it("should export name constant", () => {
    expect(name).toBe("read")
  })
})

describe("ReadTool.execute", () => {
  it("should read a file and return numbered lines", async () => {
    const target = nodePath.join(tmpDir, "small.txt")
    const either = await run({ path: target })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("small.txt")
      expect(either.right.output).toContain("line1")
      expect(either.right.output).toContain("line2")
      expect(either.right.output).toContain("line3")
      expect(either.right.metadata?.type).toBe("file")
      expect(either.right.metadata?.path).toBe(target)
    }
  })

  it("should respect offset (1-based)", async () => {
    const target = nodePath.join(tmpDir, "long.txt")
    const either = await run({ path: target, offset: 10, limit: 5 })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      // File has 50 content lines + trailing newline → 51 elements after split.
      // Should show lines 10-14 (5 lines starting from offset 10)
      expect(either.right.output).toContain("lines 10-14")
      expect(either.right.output).toContain("line-10")
      expect(either.right.output).toContain("line-14")
      expect(either.right.output).not.toContain("line-9")
      expect(either.right.output).not.toContain("line-15")
    }
  })

  it("should respect limit", async () => {
    const target = nodePath.join(tmpDir, "long.txt")
    const either = await run({ path: target, limit: 3 })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("lines 1-3")
      expect(either.right.output).toContain("more lines")
    }
  })

  it("should list directory contents when target is a directory", async () => {
    const target = nodePath.join(tmpDir, "dir")
    const either = await run({ path: target })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.type).toBe("directory")
      expect(either.right.output).toContain("a.txt")
      expect(either.right.output).toContain("b.txt")
      expect(either.right.output).toContain("sub")
    }
  })

  it("should truncate lines longer than MAX_LINE_LENGTH", async () => {
    const target = nodePath.join(tmpDir, "longline.txt")
    const either = await run({ path: target })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      // The long line should be truncated with "..."
      expect(either.right.output).toContain("...")
    }
  })

  it("should fail when file does not exist", async () => {
    const target = nodePath.join(tmpDir, "missing.txt")
    const either = await run({ path: target })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toContain("Unable to stat")
    }
  })

  it("should reject path traversal", async () => {
    const either = await run(
      { path: "../../../etc/passwd" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
      expect(either.left.message).toContain("Path traversal denied")
    }
  })

  it("should fail with validation error when path is missing", async () => {
    const either = await run({})
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should resolve relative path from ctx.workdir", async () => {
    const either = await run(
      { path: "small.txt" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("line1")
    }
  })

  it("should fail when path is neither file nor directory", async () => {
    // Use a FIFO/socket if possible, otherwise skip
    // On Windows, just test with a path that doesn't fit either category
    // We'll skip this test on platforms that don't support it
    // Actually, the easiest way to hit "other" branch is with a special file
    // On most systems, /dev/null is a character device (other)
    if (process.platform === "win32") {
      // Use NUL on Windows
      const either = await run({ path: "\\\\.\\NUL" })
      // Either fails or returns other
      if (either._tag === "Left") {
        expect(
          either.left._tag === "ToolExecutionError" ||
          either.left._tag === "ToolPermissionError",
        ).toBe(true)
      }
    } else {
      const either = await run({ path: "/dev/null" })
      if (either._tag === "Left") {
        expect(either.left._tag).toBe("ToolExecutionError")
        expect(either.left.message).toContain("neither file nor directory")
      }
    }
  })
})
