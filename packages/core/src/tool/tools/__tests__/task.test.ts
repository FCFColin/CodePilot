import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { SchedulerError, type ScheduleTaskDef, type ScheduledTask } from "../../../scheduler/types"
import { SchedulerService } from "../../../scheduler/service"
import { makeTaskTool } from "../task"
import { ToolContext } from "../../types"

const ctx: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
}

const SAMPLE_TASK: ScheduledTask = {
  id: "abc12345",
  name: "daily-summary",
  cron: "0 9 * * *",
  expression: null,
  taskPrompt: "Generate daily summary",
  triggerType: "cron",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastRun: null,
  nextRun: "2026-01-02T09:00:00.000Z",
  runCount: 0,
  enabled: true,
  leaseSeconds: 300,
  leaseUntil: null,
}

const makeMockScheduler = (overrides: {
  schedule?: (task: ScheduleTaskDef) => Effect.Effect<string, SchedulerError>
  cancel?: (id: string) => Effect.Effect<void, SchedulerError>
  list?: () => Effect.Effect<ReadonlyArray<ScheduledTask>, SchedulerError>
  getTask?: (id: string) => Effect.Effect<ScheduledTask | null, SchedulerError>
  enable?: (id: string) => Effect.Effect<void, SchedulerError>
  disable?: (id: string) => Effect.Effect<void, SchedulerError>
  start?: () => Effect.Effect<void, SchedulerError>
  stop?: () => Effect.Effect<void, SchedulerError>
} = {}): typeof SchedulerService.Service => ({
  schedule: overrides.schedule ?? (() => Effect.succeed("abc12345") as unknown as Effect.Effect<string, SchedulerError>),
  cancel: overrides.cancel ?? (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>),
  list: overrides.list ?? (() => Effect.succeed([]) as unknown as Effect.Effect<ReadonlyArray<ScheduledTask>, SchedulerError>),
  getTask: overrides.getTask ?? (() => Effect.succeed(null) as unknown as Effect.Effect<ScheduledTask | null, SchedulerError>),
  enable: overrides.enable ?? (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>),
  disable: overrides.disable ?? (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>),
  start: overrides.start ?? (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>),
  stop: overrides.stop ?? (() => Effect.succeed(undefined) as unknown as Effect.Effect<void, SchedulerError>),
})

const run = (scheduler: typeof SchedulerService.Service, input: unknown) =>
  Effect.runPromise(Effect.either(makeTaskTool({ scheduler }).execute(input, ctx)))

describe("makeTaskTool — definition", () => {
  it("should produce a valid ToolDefinition", () => {
    const tool = makeTaskTool({ scheduler: makeMockScheduler() })
    expect(tool.name).toBe("task")
    expect(typeof tool.description).toBe("string")
    expect(tool.description.length).toBeGreaterThan(0)
    expect(typeof tool.execute).toBe("function")
  })

  it("should mention all actions and cron in description", () => {
    const tool = makeTaskTool({ scheduler: makeMockScheduler() })
    expect(tool.description).toMatch(/create/)
    expect(tool.description).toMatch(/list/)
    expect(tool.description).toMatch(/cancel/)
    expect(tool.description).toMatch(/enable/)
    expect(tool.description).toMatch(/disable/)
    expect(tool.description).toMatch(/cron/i)
  })
})

describe("makeTaskTool.execute — input validation", () => {
  it("should fail when action is missing", async () => {
    const either = await run(makeMockScheduler(), {})
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail when action is invalid", async () => {
    const either = await run(makeMockScheduler(), { action: "execute" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })
})

describe("makeTaskTool.execute — create action", () => {
  it("should call sched.schedule and return task id", async () => {
    let receivedTask: {
      name: string
      cron: string
      taskPrompt: string
    } | null = null
    const mockSched = makeMockScheduler({
      schedule: (task: {
        name: string
        cron: string
        taskPrompt: string
      }) => {
        receivedTask = {
          name: task.name,
          cron: task.cron,
          taskPrompt: task.taskPrompt,
        }
        return Effect.succeed("new-id-1234")
      },
    })
    const either = await run(
      mockSched,
      {
        action: "create",
        name: "weekly-report",
        cronExpr: "0 9 * * 1",
        taskPrompt: "Generate weekly report",
      },
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Scheduled task created/)
      expect(either.right.output).toContain("new-id-1234")
      expect(either.right.output).toContain("weekly-report")
      expect(either.right.output).toContain("0 9 * * 1")
      expect(either.right.metadata?.action).toBe("create")
      expect(either.right.metadata?.taskId).toBe("new-id-1234")
    }
    expect((receivedTask as any).name).toBe("weekly-report")
    expect((receivedTask as any).cron).toBe("0 9 * * 1")
    expect((receivedTask as any).taskPrompt).toBe("Generate weekly report")
  })

  it("should fail when name is missing", async () => {
    const either = await run(
      makeMockScheduler(),
      { action: "create", cronExpr: "0 9 * * *", taskPrompt: "x" },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toMatch(/name/i)
    }
  })

  it("should fail when cronExpr is missing", async () => {
    const either = await run(
      makeMockScheduler(),
      { action: "create", name: "x", taskPrompt: "y" },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toMatch(/cronExpr/i)
    }
  })

  it("should fail when taskPrompt is missing", async () => {
    const either = await run(
      makeMockScheduler(),
      { action: "create", name: "x", cronExpr: "0 9 * * *" },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toMatch(/taskPrompt/i)
    }
  })

  it("should map SchedulerError to ToolExecutionError", async () => {
    const mockSched = makeMockScheduler({
      schedule: () =>
        Effect.fail(new (SchedulerError as any)({ message: "invalid cron" })),
    })
    const either = await run(
      mockSched,
      { action: "create", name: "x", cronExpr: "bad", taskPrompt: "y" },
    )
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolExecutionError")
      expect(either.left.message).toMatch(/Task create failed/)
    }
  })
})

describe("makeTaskTool.execute — list action", () => {
  it("should return empty message when no tasks", async () => {
    const either = await run(makeMockScheduler(), { action: "list" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/No scheduled tasks/)
      expect(either.right.metadata?.count).toBe(0)
    }
  })

  it("should list tasks with cron and run count", async () => {
    const mockSched = makeMockScheduler({
      list: () => Effect.succeed([SAMPLE_TASK]),
    })
    const either = await run(mockSched, { action: "list" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("abc12345")
      expect(either.right.output).toContain("daily-summary")
      expect(either.right.output).toContain("0 9 * * *")
      expect(either.right.metadata?.count).toBe(1)
    }
  })
})

describe("makeTaskTool.execute — get action", () => {
  it("should return task details when found", async () => {
    const mockSched = makeMockScheduler({
      getTask: () => Effect.succeed(SAMPLE_TASK),
    })
    const either = await run(mockSched, { action: "get", taskId: "abc12345" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toContain("daily-summary")
      expect(either.right.output).toContain("abc12345")
      expect(either.right.output).toContain("0 9 * * *")
      expect(either.right.output).toContain("Generate daily summary")
      expect(either.right.metadata?.action).toBe("get")
      expect(either.right.metadata?.taskId).toBe("abc12345")
    }
  })

  it("should return error result when not found", async () => {
    const either = await run(
      makeMockScheduler(),
      { action: "get", taskId: "missing" },
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toMatch(/not found/i)
    }
  })

  it("should fail when taskId is missing", async () => {
    const either = await run(makeMockScheduler(), { action: "get" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })
})

describe("makeTaskTool.execute — cancel action", () => {
  it("should call sched.cancel and return success", async () => {
    let cancelledId: string | null = null
    const mockSched = makeMockScheduler({
      cancel: (id: string) => {
        cancelledId = id
        return Effect.succeed(undefined)
      },
    })
    const either = await run(mockSched, { action: "cancel", taskId: "to-cancel" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/cancelled/i)
    }
    expect(cancelledId!).toBe("to-cancel")
  })

  it("should fail when taskId is missing", async () => {
    const either = await run(makeMockScheduler(), { action: "cancel" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })
})

describe("makeTaskTool.execute — enable/disable actions", () => {
  it("should enable task", async () => {
    let enabledId: string | null = null
    const mockSched = makeMockScheduler({
      enable: (id: string) => {
        enabledId = id
        return Effect.succeed(undefined)
      },
    })
    const either = await run(mockSched, { action: "enable", taskId: "t1" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/enabled/i)
    }
    expect(enabledId!).toBe("t1")
  })

  it("should disable task", async () => {
    let disabledId: string | null = null
    const mockSched = makeMockScheduler({
      disable: (id: string) => {
        disabledId = id
        return Effect.succeed(undefined)
      },
    })
    const either = await run(mockSched, { action: "disable", taskId: "t2" })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/disabled/i)
    }
    expect(disabledId!).toBe("t2")
  })

  it("should fail when taskId is missing for enable", async () => {
    const either = await run(makeMockScheduler(), { action: "enable" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail when taskId is missing for disable", async () => {
    const either = await run(makeMockScheduler(), { action: "disable" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })
})
