import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { BashTool, execute } from "../bash"
import { ToolContext } from "../../types"

const ctx: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
}

const run = (input: unknown, context: ToolContext = ctx) =>
  Effect.runPromise(Effect.either(execute(input, context)))

describe("BashTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(BashTool.name).toBe("bash")
    expect(typeof BashTool.description).toBe("string")
    expect(BashTool.description.length).toBeGreaterThan(0)
    expect(typeof BashTool.execute).toBe("function")
  })
})

describe("BashTool.execute", () => {
  it("should execute a successful command and capture stdout", async () => {
    const either = await run({ command: "node -e \"console.log('hello world')\"" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("hello world")
      expect(either.right.isError).toBeFalsy()
      expect(either.right.metadata?.exit).toBe(0)
      expect(either.right.metadata?.timeout).toBe(false)
    }
  })

  it("should handle non-zero exit codes as error result", async () => {
    const either = await run({ command: "node -e \"process.exit(1)\"" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.metadata?.exit).toBe(1)
    }
  })

  it("should capture both stdout and stderr", async () => {
    const either = await run({
      command: "node -e \"console.log('out-line'); console.error('err-line')\"",
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("out-line")
      expect(either.right.output).toContain("err-line")
      expect(either.right.output).toContain("[stderr]")
    }
  })

  it("should time out long-running commands", async () => {
    const either = await run({
      command: "node -e \"setTimeout(() => {}, 10000)\"",
      timeout: 200,
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.metadata?.timeout).toBe(true)
    }
  })

  it("should report (no output) when command produces nothing", async () => {
    const either = await run({ command: "node -e \"\"" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toBe("(no output)")
      expect(either.right.metadata?.exit).toBe(0)
    }
  })

  it("should fail with ToolValidationError when input is missing command", async () => {
    const either = await run({})
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.toolName).toBe("bash")
    }
  })

  it("should fail with ToolValidationError when command is not a string", async () => {
    const either = await run({ command: 123 })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail with ToolValidationError when timeout is invalid", async () => {
    const either = await run({ command: "ls", timeout: -1 })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should use ctx.workdir when workdir not provided in input", async () => {
    const cwd = process.cwd()
    const either = await run(
      { command: "node -e \"console.log(process.cwd())\"" },
      { ...ctx, workdir: cwd },
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain(cwd)
    }
  })
})