import { describe, it, expect, beforeAll, afterAll } from "bun:test"
import { Effect } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { GrepTool, execute, name } from "../grep"
import { ToolContext } from "../../types"

let tmpDir: string
let ctx: ToolContext

beforeAll(async () => {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-grep-test-"))
  ctx = {
    sessionID: "s1",
    agentID: "a1",
    messageID: "m1",
    toolCallID: "t1",
    workdir: tmpDir,
  }
  // Build fixtures:
  // tmpDir/
  //   a.ts -> "export const foo = 1\n// TODO: fix foo\n"
  //   b.ts -> "function bar() { return 'foo' }\n"
  //   c.txt -> "foo bar baz\nqux\n"
  //   sub/
  //     d.ts -> "const foo = 'sub'\n"
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "a.ts"),
    "export const foo = 1\n// TODO: fix foo\n",
    "utf8",
  )
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "b.ts"),
    "function bar() { return 'foo' }\n",
    "utf8",
  )
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "c.txt"),
    "foo bar baz\nqux\n",
    "utf8",
  )
  await nodeFs.mkdir(nodePath.join(tmpDir, "sub"), { recursive: true })
  await nodeFs.writeFile(
    nodePath.join(tmpDir, "sub", "d.ts"),
    "const foo = 'sub'\n",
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

describe("GrepTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(GrepTool.name).toBe("grep")
    expect(typeof GrepTool.description).toBe("string")
    expect(GrepTool.description.length).toBeGreaterThan(0)
    expect(typeof GrepTool.execute).toBe("function")
    expect(GrepTool.inputSchema).toBeDefined()
  })

  it("should export name constant", () => {
    expect(name).toBe("grep")
  })
})

describe("GrepTool.execute", () => {
  it("should find matches across multiple files", async () => {
    const either = await run({ pattern: "foo", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("Found")
      expect(either.right.output).toContain("a.ts:")
      expect(either.right.output).toContain("b.ts:")
      expect(either.right.output).toContain("c.txt:")
      expect(either.right.output).toContain("sub/d.ts:")
      expect(either.right.metadata?.count).toBeGreaterThan(0)
    }
  })

  it("should return 'No matches found' when nothing matches", async () => {
    const either = await run({ pattern: "zzz-not-found", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("No matches found")
      expect(either.right.metadata?.count).toBe(0)
    }
  })

  it("should support regex patterns", async () => {
    const either = await run({ pattern: "fo{2}", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.count).toBeGreaterThan(0)
    }
  })

  it("should respect the include filter", async () => {
    const either = await run({ pattern: "foo", path: tmpDir, include: "*.ts" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("a.ts:")
      expect(either.right.output).toContain("b.ts:")
      expect(either.right.output).not.toContain("c.txt:")
      // .ts files only
    }
  })

  it("should include line numbers in output", async () => {
    const either = await run({ pattern: "TODO", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("Line 2")
    }
  })

  it("should fail with validation error for invalid regex pattern", async () => {
    const either = await run({ pattern: "(", path: tmpDir })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toContain("Invalid regex pattern")
    }
  })

  it("should reject path traversal", async () => {
    const either = await run(
      { pattern: "foo", path: "../../../etc" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolPermissionError")
      expect(either.left.message).toContain("Path traversal denied")
    }
  })

  it("should fail with validation error when pattern is missing", async () => {
    const either = await run({ path: tmpDir })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should default root to ctx.workdir when path not given", async () => {
    const either = await run(
      { pattern: "foo" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.count).toBeGreaterThan(0)
    }
  })

  it("should respect the limit parameter", async () => {
    const either = await run({ pattern: "foo", path: tmpDir, limit: 1 })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.count).toBeLessThanOrEqual(1)
    }
  })

  it("should handle nonexistent directory gracefully (no matches)", async () => {
    const either = await run({
      pattern: "foo",
      path: nodePath.join(tmpDir, "does-not-exist"),
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("No matches found")
    }
  })
})
