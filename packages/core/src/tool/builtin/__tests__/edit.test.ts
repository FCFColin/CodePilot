import { describe, it, expect, beforeAll, afterAll } from "bun:test"
import { Effect } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { EditTool, execute, name } from "../edit"
import { ToolContext } from "../../types"

let tmpDir: string
let ctx: ToolContext

beforeAll(async () => {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-edit-test-"))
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

const writeFile = async (rel: string, content: string): Promise<string> => {
  const full = nodePath.join(tmpDir, rel)
  await nodeFs.mkdir(nodePath.dirname(full), { recursive: true })
  await nodeFs.writeFile(full, content, "utf8")
  return full
}

describe("EditTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(EditTool.name).toBe("edit")
    expect(typeof EditTool.description).toBe("string")
    expect(EditTool.description.length).toBeGreaterThan(0)
    expect(typeof EditTool.execute).toBe("function")
    expect(EditTool.inputSchema).toBeDefined()
  })

  it("should export name constant", () => {
    expect(name).toBe("edit")
  })
})

describe("EditTool.execute", () => {
  it("should replace a single exact match successfully", async () => {
    const target = await writeFile("single.txt", "hello world\nfoo bar\n")
    const either = await run({ path: target, oldString: "foo bar", newString: "baz qux" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("Edited")
      expect(either.right.output).toContain("1 replacement")
      expect(either.right.metadata?.replacements).toBe(1)
      expect(either.right.metadata?.replaceAll).toBe(false)
      expect(either.right.metadata?.path).toBe(target)
    }
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("hello world\nbaz qux\n")
  })

  it("should replace multiple matches when replaceAll is true", async () => {
    const target = await writeFile("multi.txt", "x x x\n")
    const either = await run({
      path: target,
      oldString: "x",
      newString: "Y",
      replaceAll: true,
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.replacements).toBe(3)
      expect(either.right.metadata?.replaceAll).toBe(true)
    }
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("Y Y Y\n")
  })

  it("should fail when multiple matches found and replaceAll is not set", async () => {
    const target = await writeFile("multi-fail.txt", "x x x\n")
    const either = await run({ path: target, oldString: "x", newString: "Y" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toContain("3 exact matches")
    }
    // File should be unchanged
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("x x x\n")
  })

  it("should fail when oldString not found", async () => {
    const target = await writeFile("no-match.txt", "hello\n")
    const either = await run({ path: target, oldString: "missing", newString: "present" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toContain("Could not find oldString")
    }
  })

  it("should fail when oldString equals newString", async () => {
    const target = await writeFile("same.txt", "hello\n")
    const either = await run({ path: target, oldString: "hello", newString: "hello" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toContain("must differ")
    }
  })

  it("should fail when oldString is empty", async () => {
    const target = await writeFile("empty.txt", "hello\n")
    const either = await run({ path: target, oldString: "", newString: "x" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toContain("oldString must not be empty")
    }
  })

  it("should fail when file does not exist", async () => {
    const target = nodePath.join(tmpDir, "nonexistent.txt")
    const either = await run({ path: target, oldString: "a", newString: "b" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toContain("Unable to read")
    }
  })

  it("should reject path traversal", async () => {
    const traversalCtx: ToolContext = {
      ...ctx,
      workdir: tmpDir,
    }
    const either = await run(
      { path: "../../../etc/passwd", oldString: "a", newString: "b" },
      traversalCtx,
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
      expect(either.left.message).toContain("Path traversal denied")
    }
  })

  it("should fail with validation error when path is missing", async () => {
    const either = await run({ oldString: "a", newString: "b" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail with validation error when oldString is missing", async () => {
    const target = await writeFile("valid.txt", "hello\n")
    const either = await run({ path: target, newString: "b" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should resolve relative path from ctx.workdir", async () => {
    const target = await writeFile("rel.txt", "alpha\n")
    const relPath = "rel.txt"
    const workdirCtx: ToolContext = { ...ctx, workdir: tmpDir }
    const either = await run({ path: relPath, oldString: "alpha", newString: "beta" }, workdirCtx)
    expect(either._tag).toBe("Right")
    const after = await nodeFs.readFile(target, "utf8")
    expect(after).toBe("beta\n")
  })

  it("should include diff preview in output", async () => {
    const target = await writeFile("diff.txt", "old line\n")
    const either = await run({ path: target, oldString: "old line", newString: "new line" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("```diff")
      expect(either.right.output).toContain("-old line")
      expect(either.right.output).toContain("+new line")
    }
  })
})
