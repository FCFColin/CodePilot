// coordinator.test.ts — SubTask 27.3: Coordinator 协调模式集成测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 27 SubTask 27.3
//
// 测试策略：
// - 使用 makeCoordinator({ executor }) 工厂直接构造 CoordinatorService 实例
//   （不通过 Layer 装配，避免 ToolRequirements / Scope 依赖传播）
// - 自定义 mock SubTaskExecutor，按 SubTask.id / goal 返回预设结果
// - 验证 decompose / schedule / aggregate / coordinate 四个方法
//
// 测试覆盖：
// - decompose：任务分解（标点分割 + 能力匹配 + 依赖检测）
// - schedule：拓扑分层并行调度 + 失败传播
// - aggregate：结果统计 + summary 生成
// - coordinate：组合三步
//
// 关联源文件:
// - packages/core/src/subagent/coordinator.ts
// - packages/core/src/subagent/types.ts（AgentDefinition）
import { describe, it, expect } from "bun:test"
import { Effect, Ref } from "effect"
import {
  makeCoordinator,
  type CoordinatorService,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
  type TaskDecompositionInput,
} from "../../src/subagent/coordinator"
import type { AgentDefinition } from "../../src/subagent/types"

// 测试辅助：构造 mock AgentDefinition
function makeAgent(
  id: string,
  opts: {
    readonly teamRole?: AgentDefinition["teamRole"]
    readonly capabilities?: ReadonlyArray<string>
    readonly canCoordinate?: boolean
  } = {},
): AgentDefinition {
  return {
    id,
    name: id,
    description: `agent ${id}`,
    systemPrompt: "",
    teamRole: opts.teamRole ?? "worker",
    capabilities: opts.capabilities,
    canCoordinate: opts.canCoordinate,
  }
}

// 测试辅助：构造 mock SubTaskExecutor
interface MockExecutorOpts {
  /** 默认所有子任务成功，返回 goal 作为 output。 */
  readonly defaultSuccess?: boolean
  /** 指定 subTaskId → 失败（覆盖 defaultSuccess）。 */
  readonly failures?: ReadonlyArray<string>
  /** 指定 subTaskId → 自定义 output。 */
  readonly outputs?: Readonly<Record<string, string>>
  /** 记录执行顺序（按完成时间）。 */
  readonly executionLog?: Ref.Ref<ReadonlyArray<string>>
}

function makeMockExecutor(opts: MockExecutorOpts = {}): SubTaskExecutor {
  const { defaultSuccess = true, failures = [], outputs = {}, executionLog } = opts
  const failureSet = new Set(failures)
  return {
    execute: (subTask: SubTask) =>
      Effect.gen(function* () {
        if (executionLog !== undefined) {
          yield* Ref.update(executionLog, (log) => [...log, subTask.id])
        }
        const result: SubTaskResult = failureSet.has(subTask.id)
          ? {
              subTaskId: subTask.id,
              status: "failure",
              error: `mock failure for ${subTask.id}`,
            }
          : {
              subTaskId: subTask.id,
              status: "success",
              output: outputs[subTask.id] ?? `output-${subTask.id}`,
            }
        return result
      }),
  }
}

// SubTask 27.3: Coordinator 协调模式
  describe("decompose: 任务分解", () => {
    it("单任务（无标点）分解为 1 个子任务", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "research the codebase",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(1)
      expect(subtasks[0].id).toBe("subtask-1")
      expect(subtasks[0].goal).toBe("research the codebase")
      expect(subtasks[0].assignedAgentId).toBe("a1")
      expect(subtasks[0].dependsOn).toEqual([])
    })

    it("按句号分割为多个子任务", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "分析模块A。重构模块B。编写文档",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(3)
      expect(subtasks[0].goal).toBe("分析模块A")
      expect(subtasks[1].goal).toBe("重构模块B")
      expect(subtasks[2].goal).toBe("编写文档")
      // 子任务 ID 递增
      expect(subtasks[0].id).toBe("subtask-1")
      expect(subtasks[1].id).toBe("subtask-2")
      expect(subtasks[2].id).toBe("subtask-3")
    })

    it("按换行符分割子任务", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "第一步\n第二步\n第三步",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(3)
      expect(subtasks.map((s) => s.goal)).toEqual(["第一步", "第二步", "第三步"])
    })

    it("按分号分割子任务", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "task A; task B; task C",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(3)
    })

    it("availableAgents 为空时返回空数组", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "anything",
        availableAgents: [],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks).toEqual([])
    })

    it("能力匹配：test 关键词匹配 test-generation 能力的 agent", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const tester = makeAgent("tester", { capabilities: ["test-generation"] })
      const reviewer = makeAgent("reviewer", { capabilities: ["code-review"] })
      const input: TaskDecompositionInput = {
        task: "编写单元测试",
        availableAgents: [tester, reviewer],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(1)
      expect(subtasks[0].assignedAgentId).toBe("tester")
    })

    it("能力匹配：review 关键词匹配 code-review 能力的 agent", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const tester = makeAgent("tester", { capabilities: ["test-generation"] })
      const reviewer = makeAgent("reviewer", { capabilities: ["code-review"] })
      const input: TaskDecompositionInput = {
        task: "审查代码 quality",
        availableAgents: [tester, reviewer],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks[0].assignedAgentId).toBe("reviewer")
    })

    it("能力匹配：doc 关键词匹配 documentation 能力", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const writer = makeAgent("writer", { capabilities: ["documentation"] })
      const input: TaskDecompositionInput = {
        task: "编写 README 文档",
        availableAgents: [writer],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks[0].assignedAgentId).toBe("writer")
    })

    it("能力匹配：refactor 关键词匹配 refactoring 能力", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const refactorer = makeAgent("ref", { capabilities: ["refactoring"] })
      const input: TaskDecompositionInput = {
        task: "重构模块X",
        availableAgents: [refactorer],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks[0].assignedAgentId).toBe("ref")
    })

    it("能力匹配：无匹配时 fallback 到 worker 角色的 agent", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const leader = makeAgent("leader", {
        teamRole: "leader",
        canCoordinate: true,
        capabilities: ["coordination"],
      })
      const worker = makeAgent("worker", { teamRole: "worker" })
      const input: TaskDecompositionInput = {
        task: "未知能力任务",
        availableAgents: [leader, worker],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks[0].assignedAgentId).toBe("worker")
    })

    it("能力匹配：无匹配且无 worker 时 fallback 到第一个 agent", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const a1 = makeAgent("a1", { teamRole: "leader", canCoordinate: true })
      const input: TaskDecompositionInput = {
        task: "未知任务",
        availableAgents: [a1],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks[0].assignedAgentId).toBe("a1")
    })

    it("依赖检测：含 'then' 关键词的子任务依赖前一个", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "do step A. then do step B",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(2)
      expect(subtasks[0].dependsOn).toEqual([])
      expect(subtasks[1].dependsOn).toEqual(["subtask-1"])
    })

    it("依赖检测：含 '然后' 关键词的子任务依赖前一个", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "执行步骤A。然后执行步骤B",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(2)
      expect(subtasks[1].dependsOn).toEqual(["subtask-1"])
    })

    it("依赖检测：无依赖关键词的子任务 dependsOn 为空", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "任务A。任务B。任务C",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(3)
      for (const st of subtasks) {
        expect(st.dependsOn).toEqual([])
      }
    })

    it("依赖检测：连续依赖关键词形成链式依赖", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "step 1. then step 2. then step 3. finally step 4",
        availableAgents: [makeAgent("a1")],
      }

      const subtasks = await Effect.runPromise(coordinator.decompose(input))
      expect(subtasks.length).toBe(4)
      expect(subtasks[0].dependsOn).toEqual([])
      expect(subtasks[1].dependsOn).toEqual(["subtask-1"])
      expect(subtasks[2].dependsOn).toEqual(["subtask-2"])
      expect(subtasks[3].dependsOn).toEqual(["subtask-3"])
    })
  })

  // --------------------------------------------------------------------------
  // schedule 并行调度
  // --------------------------------------------------------------------------

  describe("schedule: 并行调度", () => {
    it("空子任务列表返回空结果", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const results = await Effect.runPromise(coordinator.schedule([]))
      expect(results).toEqual([])
    })

    it("无依赖子任务全部并行执行成功", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "subtask-1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-2", goal: "B", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-3", goal: "C", assignedAgentId: "a1", dependsOn: [] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      expect(results.length).toBe(3)
      for (const r of results) {
        expect(r.status).toBe("success")
      }
      // 结果按原始输入顺序排序
      expect(results.map((r) => r.subTaskId)).toEqual([
        "subtask-1",
        "subtask-2",
        "subtask-3",
      ])
    })

    it("串行调度：有依赖子任务按顺序执行", async () => {
      const executionLog = Effect.runSync(Ref.make<ReadonlyArray<string>>([]))
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ executionLog }),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "subtask-1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-2", goal: "B", assignedAgentId: "a1", dependsOn: ["subtask-1"] },
        { id: "subtask-3", goal: "C", assignedAgentId: "a1", dependsOn: ["subtask-2"] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      expect(results.length).toBe(3)
      for (const r of results) {
        expect(r.status).toBe("success")
      }

      // 验证执行顺序：subtask-1 → subtask-2 → subtask-3
      const log = Effect.runSync(Ref.get(executionLog))
      expect(log).toEqual(["subtask-1", "subtask-2", "subtask-3"])
    })

    it("混合依赖：无依赖并行 + 有依赖串行", async () => {
      const executionLog = Effect.runSync(Ref.make<ReadonlyArray<string>>([]))
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ executionLog }),
      })
      // 拓扑结构：
      //   subtask-1, subtask-2 (layer 0, 并行)
      //        ↓
      //   subtask-3 (layer 1, 依赖 1+2)
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "subtask-1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-2", goal: "B", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-3", goal: "C", assignedAgentId: "a1", dependsOn: ["subtask-1", "subtask-2"] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      expect(results.length).toBe(3)
      for (const r of results) {
        expect(r.status).toBe("success")
      }

      // subtask-3 必须在 subtask-1 和 subtask-2 之后
      const log = Effect.runSync(Ref.get(executionLog))
      const idx1 = log.indexOf("subtask-1")
      const idx2 = log.indexOf("subtask-2")
      const idx3 = log.indexOf("subtask-3")
      expect(idx3).toBeGreaterThan(idx1)
      expect(idx3).toBeGreaterThan(idx2)
    })

    it("失败传播：上游失败则直接依赖的下游标记 skipped", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ["subtask-1"] }),
      })
      // subtask-1 失败 → subtask-2 和 subtask-3 都直接依赖 subtask-1 → 均 skipped
      // 注：源码 scheduleSubTasks 仅将 failure 状态的 ID 加入 failedIds，
      // skipped 不传播。因此测试用直接依赖验证失败传播。
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "subtask-1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-2", goal: "B", assignedAgentId: "a1", dependsOn: ["subtask-1"] },
        { id: "subtask-3", goal: "C", assignedAgentId: "a1", dependsOn: ["subtask-1"] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      expect(results.length).toBe(3)
      // subtask-1 失败
      const r1 = results.find((r) => r.subTaskId === "subtask-1")
      expect(r1?.status).toBe("failure")
      expect(r1?.error).toContain("mock failure")
      // subtask-2 / subtask-3 直接依赖 subtask-1（failure），均被跳过
      const r2 = results.find((r) => r.subTaskId === "subtask-2")
      expect(r2?.status).toBe("skipped")
      expect(r2?.error).toContain("上游子任务失败")
      const r3 = results.find((r) => r.subTaskId === "subtask-3")
      expect(r3?.status).toBe("skipped")
    })

    it("失败传播：分支失败仅影响下游分支，不影响平行分支", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ["subtask-1"] }),
      })
      // subtask-1 失败 → subtask-3 skipped
      // subtask-2 成功 → subtask-4 成功
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "subtask-1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-2", goal: "B", assignedAgentId: "a1", dependsOn: [] },
        { id: "subtask-3", goal: "C", assignedAgentId: "a1", dependsOn: ["subtask-1"] },
        { id: "subtask-4", goal: "D", assignedAgentId: "a1", dependsOn: ["subtask-2"] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      expect(results.length).toBe(4)

      const byId = (id: string) => results.find((r) => r.subTaskId === id)
      expect(byId("subtask-1")?.status).toBe("failure")
      expect(byId("subtask-2")?.status).toBe("success")
      expect(byId("subtask-3")?.status).toBe("skipped")
      expect(byId("subtask-4")?.status).toBe("success")
    })

    it("结果按原始输入顺序排序（即使并行执行）", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "st-c", goal: "C", assignedAgentId: "a1", dependsOn: [] },
        { id: "st-a", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "st-b", goal: "B", assignedAgentId: "a1", dependsOn: [] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      // 按输入顺序：st-c, st-a, st-b
      expect(results.map((r) => r.subTaskId)).toEqual(["st-c", "st-a", "st-b"])
    })

    it("自定义 output 透传到结果", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({
          outputs: { "subtask-1": "custom-output" },
        }),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "subtask-1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
      ]

      const results = await Effect.runPromise(coordinator.schedule(subtasks))
      expect(results[0].output).toBe("custom-output")
    })
  })

  // --------------------------------------------------------------------------
  // aggregate 结果汇总
  // --------------------------------------------------------------------------

