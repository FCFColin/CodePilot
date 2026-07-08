import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { SkillToolError, SkillToolService, makeSkillTool, type SkillActivation, type SkillInfo } from "../skill"
import { ToolContext } from "../../types"

const ctx: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
}

const makeMockSkill = (overrides: {
  get?: (name: string) => Effect.Effect<SkillInfo | null, SkillToolError>
  list?: () => Effect.Effect<ReadonlyArray<SkillInfo>, SkillToolError>
  loadInstructions?: (name: string) => Effect.Effect<string | null, SkillToolError>
  activate?: (
    name: string,
    args?: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<SkillActivation | null, SkillToolError>
} = {}): typeof SkillToolService.Service => ({
  get: overrides.get ?? (() => Effect.succeed(null)),
  list: overrides.list ?? (() => Effect.succeed([])),
  loadInstructions: overrides.loadInstructions ?? (() => Effect.succeed(null)),
  activate: overrides.activate ?? (() => Effect.succeed(null)),
})

const run = (skill: typeof SkillToolService.Service, input: unknown) =>
  Effect.runPromise(Effect.either(makeSkillTool({ skill }).execute(input, ctx)))

describe("makeSkillTool — definition", () => {
  it("should produce a valid ToolDefinition", () => {
    const tool = makeSkillTool({ skill: makeMockSkill() })
    expect(tool.name).toBe("skill")
    expect(typeof tool.description).toBe("string")
    expect(tool.description.length).toBeGreaterThan(0)
    expect(typeof tool.execute).toBe("function")
  })

  it("should mention 'activate' and 'instructions' in description", () => {
    const tool = makeSkillTool({ skill: makeMockSkill() })
    expect(tool.description).toMatch(/activate/i)
    expect(tool.description).toMatch(/instructions/i)
  })
})

describe("makeSkillTool.execute — input validation", () => {
  it("should fail when skillName is missing", async () => {
    const either = await run(makeMockSkill(), {})
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toMatch(/skillName/i)
    }
  })

  it("should fail when skillName is empty", async () => {
    const either = await run(makeMockSkill(), { skillName: "  " })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })
})

describe("makeSkillTool.execute — activation", () => {
  it("should activate skill and return instructions", async () => {
    const mockSkill = makeMockSkill({
      activate: () =>
        Effect.succeed({
          skill: {
            name: "writing-tests",
            description: "Test writing skill",
            source: "~/.codepilot/skills/writing-tests.md",
          },
          instructions: "Always write tests for new features.",
        }),
    })
    const either = await run(mockSkill, { skillName: "writing-tests" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Skill 'writing-tests' activated/)
      expect(either.right.output).toContain("Always write tests for new features.")
      expect(either.right.metadata?.skillName).toBe("writing-tests")
      expect(either.right.metadata?.source).toBe("~/.codepilot/skills/writing-tests.md")
      expect(either.right.metadata?.instructionsLength).toBeGreaterThan(0)
    }
  })

  it("should return error result with available skills when not found", async () => {
    const mockSkill = makeMockSkill({
      activate: () => Effect.succeed(null),
      list: () =>
        Effect.succeed([
          { name: "skill-a", description: "A", source: "a" },
          { name: "skill-b", description: "B", source: "b" },
        ]),
    })
    const either = await run(mockSkill, { skillName: "nonexistent" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toMatch(/not found/i)
      expect(either.right.output).toContain("skill-a")
      expect(either.right.output).toContain("skill-b")
    }
  })

  it("should return error result with 'no skills' when none available", async () => {
    const mockSkill = makeMockSkill({
      activate: () => Effect.succeed(null),
      list: () => Effect.succeed([]),
    })
    const either = await run(mockSkill, { skillName: "nonexistent" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toMatch(/no skills/i)
    }
  })

  it("should map SkillToolError to ToolExecutionError", async () => {
    const mockSkill = makeMockSkill({
      activate: () =>
        Effect.fail(
          new SkillToolError({
            message: "Skill loading error",
            skillName: "broken-skill",
          }),
        ),
    })
    const either = await run(mockSkill, { skillName: "broken-skill" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toMatch(/Skill activation failed/)
    }
  })

  it("should pass args to activate when provided", async () => {
    let receivedArgs: Record<string, unknown> | undefined
    const mockSkill = makeMockSkill({
      activate: (_name: string, args?: Readonly<Record<string, unknown>>) => {
        receivedArgs = args as Record<string, unknown> | undefined
        return Effect.succeed({
          skill: { name: "test", description: "d", source: "s" },
          instructions: "instructions",
        })
      },
    })
    await run(mockSkill, { skillName: "test", args: { foo: "bar" } })
    expect(receivedArgs).toEqual({ foo: "bar" })
  })
})
