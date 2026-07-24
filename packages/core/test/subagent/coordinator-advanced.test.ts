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
  describe("aggregate: 结果汇总", () => {
    it("空结果列表生成 '无子任务执行' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const report = await Effect.runPromise(coordinator.aggregate([], []))

      expect(report.totalSubTasks).toBe(0)
      expect(report.successCount).toBe(0)
      expect(report.failureCount).toBe(0)
      expect(report.skippedCount).toBe(0)
      expect(report.summary).toBe("无子任务执行")
    })

    it("全部成功生成 '全部成功：N/N 子任务完成' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "s1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "s2", goal: "B", assignedAgentId: "a1", dependsOn: [] },
      ]
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: "s1", status: "success", output: "o1" },
        { subTaskId: "s2", status: "success", output: "o2" },
      ]

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks))
      expect(report.totalSubTasks).toBe(2)
      expect(report.successCount).toBe(2)
      expect(report.failureCount).toBe(0)
      expect(report.skippedCount).toBe(0)
      expect(report.summary).toBe("全部成功：2/2 子任务完成")
    })

    it("部分失败生成 '协调完成：共 N 子任务，...' summary", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "s1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "s2", goal: "B", assignedAgentId: "a1", dependsOn: [] },
        { id: "s3", goal: "C", assignedAgentId: "a1", dependsOn: [] },
      ]
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: "s1", status: "success", output: "o1" },
        { subTaskId: "s2", status: "failure", error: "err" },
        { subTaskId: "s3", status: "skipped", error: "upstream fail" },
      ]

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks))
      expect(report.totalSubTasks).toBe(3)
      expect(report.successCount).toBe(1)
      expect(report.failureCount).toBe(1)
      expect(report.skippedCount).toBe(1)
      expect(report.summary).toContain("协调完成")
      expect(report.summary).toContain("成功 1")
      expect(report.summary).toContain("失败 1")
      expect(report.summary).toContain("跳过 1")
    })

    it("全部失败 summary 仅含失败统计", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "s1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
        { id: "s2", goal: "B", assignedAgentId: "a1", dependsOn: [] },
      ]
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: "s1", status: "failure", error: "e1" },
        { subTaskId: "s2", status: "failure", error: "e2" },
      ]

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks))
      expect(report.successCount).toBe(0)
      expect(report.failureCount).toBe(2)
      expect(report.skippedCount).toBe(0)
      expect(report.summary).toContain("失败 2")
      expect(report.summary).not.toContain("成功")
    })

    it("report 包含完整 subtasks 和 results 字段", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const subtasks: ReadonlyArray<SubTask> = [
        { id: "s1", goal: "A", assignedAgentId: "a1", dependsOn: [] },
      ]
      const results: ReadonlyArray<SubTaskResult> = [
        { subTaskId: "s1", status: "success", output: "o1" },
      ]

      const report = await Effect.runPromise(coordinator.aggregate(results, subtasks))
      expect(report.subtasks).toBe(subtasks)
      expect(report.results).toBe(results)
    })
  })

  // --------------------------------------------------------------------------
  // coordinate 组合三步
  // --------------------------------------------------------------------------

  describe("coordinate: 组合三步（decompose → schedule → aggregate）", () => {
    it("空 availableAgents 返回空报告", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "anything",
        availableAgents: [],
      }

      const report = await Effect.runPromise(coordinator.coordinate(input))
      expect(report.totalSubTasks).toBe(0)
      expect(report.results).toEqual([])
      expect(report.summary).toBe("无子任务执行")
    })

    it("单任务单 agent 全流程成功", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "research the codebase",
        availableAgents: [makeAgent("a1")],
      }

      const report = await Effect.runPromise(coordinator.coordinate(input))
      expect(report.totalSubTasks).toBe(1)
      expect(report.successCount).toBe(1)
      expect(report.failureCount).toBe(0)
      expect(report.summary).toBe("全部成功：1/1 子任务完成")
      expect(report.subtasks[0].assignedAgentId).toBe("a1")
      expect(report.results[0].output).toBe("output-subtask-1")
    })

    it("多任务全流程：分解 → 并行执行 → 汇总", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const tester = makeAgent("tester", { capabilities: ["test-generation"] })
      const writer = makeAgent("writer", { capabilities: ["documentation"] })
      const input: TaskDecompositionInput = {
        task: "编写单元测试。编写文档",
        availableAgents: [tester, writer],
      }

      const report = await Effect.runPromise(coordinator.coordinate(input))
      expect(report.totalSubTasks).toBe(2)
      expect(report.successCount).toBe(2)
      // 验证能力匹配
      const testTask = report.subtasks.find((s) => s.goal.includes("测试"))
      const docTask = report.subtasks.find((s) => s.goal.includes("文档"))
      expect(testTask?.assignedAgentId).toBe("tester")
      expect(docTask?.assignedAgentId).toBe("writer")
      expect(report.summary).toBe("全部成功：2/2 子任务完成")
    })

    it("含依赖的全流程：分解 → 串行执行 → 汇总", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "step A. then step B. finally step C",
        availableAgents: [makeAgent("a1")],
      }

      const report = await Effect.runPromise(coordinator.coordinate(input))
      expect(report.totalSubTasks).toBe(3)
      expect(report.successCount).toBe(3)
      // 验证依赖链
      expect(report.subtasks[0].dependsOn).toEqual([])
      expect(report.subtasks[1].dependsOn).toEqual(["subtask-1"])
      expect(report.subtasks[2].dependsOn).toEqual(["subtask-2"])
      expect(report.summary).toBe("全部成功：3/3 子任务完成")
    })

    it("含失败的全流程：分解 → 执行（部分失败 + 跳过）→ 汇总", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor({ failures: ["subtask-1"] }),
      })
      const input: TaskDecompositionInput = {
        task: "step A. then step B. finally step C",
        availableAgents: [makeAgent("a1")],
      }

      const report = await Effect.runPromise(coordinator.coordinate(input))
      expect(report.totalSubTasks).toBe(3)
      // 链式依赖：subtask-1 → subtask-2 → subtask-3
      // subtask-1 失败 → subtask-2 跳过（直接依赖 subtask-1，在 failedIds 中）
      // subtask-3 依赖 subtask-2（skipped 不在 failedIds 中）→ 执行成功
      // 注：源码 scheduleSubTasks 仅将 failure 状态 ID 加入 failedIds，skipped 不传播
      expect(report.successCount).toBe(1)
      expect(report.failureCount).toBe(1)
      expect(report.skippedCount).toBe(1)
      expect(report.summary).toContain("失败 1")
      expect(report.summary).toContain("跳过 1")
    })

    it("全流程保持 subtasks 与 results 一一对应", async () => {
      const coordinator = makeCoordinator({
        executor: makeMockExecutor(),
      })
      const input: TaskDecompositionInput = {
        task: "A。B。C。D",
        availableAgents: [makeAgent("a1")],
      }

      const report = await Effect.runPromise(coordinator.coordinate(input))
      expect(report.subtasks.length).toBe(4)
      expect(report.results.length).toBe(4)
      // 每个 subtask 都有对应 result
      for (const st of report.subtasks) {
        const r = report.results.find((r) => r.subTaskId === st.id)
        expect(r).toBeDefined()
        expect(r?.status).toBe("success")
      }
    })
  })

  // --------------------------------------------------------------------------
  // makeCoordinatorLive（Layer 装配）— 验证 Layer 工厂可用
  // --------------------------------------------------------------------------

  describe("makeCoordinatorLive: Layer 装配", () => {
    it("通过 Layer 装配可用（Coordinator Tag 解析）", async () => {
      const { Layer, Effect } = await import("effect")
      const { Coordinator, makeCoordinatorLive } = await import(
        "../../src/subagent/coordinator"
      )
      const CoordinatorLive = makeCoordinatorLive({
        executor: makeMockExecutor(),
      })

      await Effect.runPromise(
        Effect.gen(function* () {
          const coord = yield* Coordinator
          const subtasks = yield* coord.decompose({
            task: "simple task",
            availableAgents: [makeAgent("a1")],
          })
          expect(subtasks.length).toBe(1)
        }).pipe(Effect.provide(CoordinatorLive)),
      )
    })
  })
