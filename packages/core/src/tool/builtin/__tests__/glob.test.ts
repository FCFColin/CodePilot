import { describe, it, expect, beforeAll, afterAll } from "bun:test"
import { Effect } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import { GlobTool, execute, name } from "../glob"
import { ToolContext } from "../../types"

let tmpDir: string
let ctx: ToolContext

beforeAll(async () => {
  tmpDir = await nodeFs.mkdtemp(nodePath.join(nodeOs.tmpdir(), "codepilot-glob-test-"))
  ctx = {
    sessionID: "s1",
    agentID: "a1",
    messageID: "m1",
    toolCallID: "t1",
    workdir: tmpDir,
  }
  // Build a fixture tree:
  // tmpDir/
  //   a.ts
  //   b.ts
  //   c.txt
  //   sub/
  //     d.ts
  //     e.json
  //     deep/
  //       f.ts
  //   nested/
  //     g.ts
  //     h.tsx
  await nodeFs.writeFile(nodePath.join(tmpDir, "a.ts"), "export const a = 1\n", "utf8")
  await nodeFs.writeFile(nodePath.join(tmpDir, "b.ts"), "export const b = 2\n", "utf8")
  await nodeFs.writeFile(nodePath.join(tmpDir, "c.txt"), "text\n", "utf8")
  await nodeFs.mkdir(nodePath.join(tmpDir, "sub"), { recursive: true })
  await nodeFs.writeFile(nodePath.join(tmpDir, "sub", "d.ts"), "d\n", "utf8")
  await nodeFs.writeFile(nodePath.join(tmpDir, "sub", "e.json"), "{}\n", "utf8")
  await nodeFs.mkdir(nodePath.join(tmpDir, "sub", "deep"), { recursive: true })
  await nodeFs.writeFile(nodePath.join(tmpDir, "sub", "deep", "f.ts"), "f\n", "utf8")
  await nodeFs.mkdir(nodePath.join(tmpDir, "nested"), { recursive: true })
  await nodeFs.writeFile(nodePath.join(tmpDir, "nested", "g.ts"), "g\n", "utf8")
  await nodeFs.writeFile(nodePath.join(tmpDir, "nested", "h.tsx"), "h\n", "utf8")
})

afterAll(async () => {
  if (tmpDir) {
    await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

const run = (input: unknown, context: ToolContext = ctx) =>
  Effect.runPromise(Effect.either(execute(input, context)))

describe("GlobTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(GlobTool.name).toBe("glob")
    expect(typeof GlobTool.description).toBe("string")
    expect(GlobTool.description.length).toBeGreaterThan(0)
    expect(typeof GlobTool.execute).toBe("function")
    expect(GlobTool.inputSchema).toBeDefined()
  })

  it("should export name constant", () => {
    expect(name).toBe("glob")
  })
})

describe("GlobTool.execute", () => {
  it("should find files matching *.ts in root", async () => {
    const either = await run({ pattern: "*.ts", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      const lines = either.right.output.split("\n")
      expect(lines).toContain("a.ts")
      expect(lines).toContain("b.ts")
      expect(lines).not.toContain("c.txt")
      expect(either.right.metadata?.count).toBe(2)
      expect(either.right.metadata?.pattern).toBe("*.ts")
    }
  })

  it("should find files recursively with **", async () => {
    const either = await run({ pattern: "**/*.ts", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      const out = either.right.output
      expect(out).toContain("a.ts")
      expect(out).toContain("b.ts")
      expect(out).toContain("sub/d.ts")
      expect(out).toContain("sub/deep/f.ts")
      expect(out).toContain("nested/g.ts")
      expect(either.right.metadata?.count).toBe(5)
    }
  })

  it("should support {a,b} alternation", async () => {
    const either = await run({ pattern: "*.{ts,txt}", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      const lines = either.right.output.split("\n")
      expect(lines).toContain("a.ts")
      expect(lines).toContain("b.ts")
      expect(lines).toContain("c.txt")
      expect(either.right.metadata?.count).toBe(3)
    }
  })

  it("should return 'No files found' when nothing matches", async () => {
    const either = await run({ pattern: "*.nonexistent", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("No files found")
      expect(either.right.metadata?.count).toBe(0)
    }
  })

  it("should respect the limit parameter", async () => {
    const either = await run({ pattern: "**/*.ts", path: tmpDir, limit: 2 })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      // count should be capped at limit
      expect(either.right.metadata?.count).toBeLessThanOrEqual(2)
    }
  })

  it("should reject path traversal", async () => {
    const either = await run(
      { pattern: "*.ts", path: "../../../etc" },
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
      { pattern: "*.ts" },
      { ...ctx, workdir: tmpDir },
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.metadata?.count).toBe(2)
    }
  })

  it("should handle nonexistent directory gracefully (empty result)", async () => {
    const either = await run({
      pattern: "*.ts",
      path: nodePath.join(tmpDir, "does-not-exist"),
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("No files found")
    }
  })

  it("should match files with specific name pattern in nested dirs", async () => {
    const either = await run({ pattern: "sub/*.ts", path: tmpDir })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("sub/d.ts")
      expect(either.right.output).not.toContain("sub/deep/f.ts")
    }
  })
})
