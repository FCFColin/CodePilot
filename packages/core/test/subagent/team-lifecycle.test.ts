// team-lifecycle.test.ts — SubTask 27.1: 团队创建与销毁集成测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 27 SubTask 27.1
//
// 测试策略：
// - 使用 makeSubAgentOrchestratorLive（团队 + 消息 + coordinator 完整实现）
// - mock provider/toolRegistry 仅满足类型签名（团队生命周期测试不触发 spawn）
// - Layer.provide + Effect.runPromise 模式（与 v2-session.test.ts 一致）
//
// 关联源文件:
// - packages/core/src/subagent/service.ts（SubAgentService + makeTeamMessageMethods）
// - packages/core/src/subagent/coordinator.ts（makeSubAgentOrchestratorLive）
// - packages/core/src/subagent/types.ts（SubAgentError）
import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { SubAgentService } from "../../src/subagent/service"
import { makeSubAgentOrchestratorLive } from "../../src/subagent/coordinator"
import { SubAgentError } from "../../src/subagent/types"
import type { Provider, ToolRegistry } from "../../src/agent/loop"

// ============================================================================
// 测试辅助：minimal mock provider + toolRegistry
// 团队生命周期测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
// ============================================================================

const mockProvider: Provider = {
  stream: () => Effect.die("mockProvider.stream not used in team-lifecycle tests"),
  formatAssistantMessage: () =>
    "mockProvider.formatAssistantMessage not used in team-lifecycle tests",
}

const mockToolRegistry: ToolRegistry = {
  get: () => undefined,
  list: () => [],
  filterByPolicy: () => [],
  formatToolsForLLM: () => [],
}

const SubAgentLive = makeSubAgentOrchestratorLive({
  provider: mockProvider,
  toolRegistry: mockToolRegistry,
})

// ============================================================================
// SubTask 27.1: 团队创建与销毁
// ============================================================================

describe("SubTask 27.1: 团队创建与销毁", () => {
  // --------------------------------------------------------------------------
  // createTeam
  // --------------------------------------------------------------------------

  it("createTeam: 创建团队返回 Team（含 teamId / leader / members）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "research-team",
          leader: "agent-1",
          members: ["agent-2", "agent-3"],
        })

        // 字段断言
        expect(typeof team.id).toBe("string")
        expect(team.id.length).toBeGreaterThan(0)
        expect(team.name).toBe("research-team")
        expect(team.leader).toBe("agent-1")
        expect(team.members).toEqual(["agent-2", "agent-3"])
        expect(team.status).toBe("active")
        expect(team.createdAt).toBeGreaterThan(0)
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("createTeam: 无 members 时默认空数组", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "solo",
          leader: "leader-1",
        })

        expect(team.members).toEqual([])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("createTeam: 重复 name 可创建多个团队（name 不要求唯一）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const t1 = yield* svc.createTeam({ name: "dupe", leader: "a" })
        const t2 = yield* svc.createTeam({ name: "dupe", leader: "b" })
        const t3 = yield* svc.createTeam({ name: "dupe", leader: "c" })

        expect(t1.id).not.toBe(t2.id)
        expect(t2.id).not.toBe(t3.id)
        expect(t1.id).not.toBe(t3.id)
        expect(t1.leader).toBe("a")
        expect(t2.leader).toBe("b")
        expect(t3.leader).toBe("c")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("createTeam: 多个团队 teamId 互不相同（UUID）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const ids = new Set<string>()
        for (let i = 0; i < 10; i++) {
          const t = yield* svc.createTeam({ name: `t-${i}`, leader: `l-${i}` })
          ids.add(t.id)
        }
        expect(ids.size).toBe(10)
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // getTeam
  // --------------------------------------------------------------------------

  it("getTeam: 查询存在的团队返回 Team", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const created = yield* svc.createTeam({
          name: "lookup",
          leader: "leader-x",
          members: ["m1"],
        })

        const got = yield* svc.getTeam(created.id)
        expect(got).toBeDefined()
        expect(got?.id).toBe(created.id)
        expect(got?.name).toBe("lookup")
        expect(got?.leader).toBe("leader-x")
        expect(got?.members).toEqual(["m1"])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("getTeam: 查询不存在的团队返回 undefined", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const got = yield* svc.getTeam("nonexistent-team-id")
        expect(got).toBeUndefined()
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("getTeam: disbanded 团队仍可查询（含 disbanded，便于历史查询）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const created = yield* svc.createTeam({
          name: "to-disband",
          leader: "l",
        })
        yield* svc.deleteTeam(created.id)

        const got = yield* svc.getTeam(created.id)
        expect(got).toBeDefined()
        expect(got?.status).toBe("disbanded")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // listTeams
  // --------------------------------------------------------------------------

  it("listTeams: 初始空团队列表", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const list = yield* svc.listTeams()
        expect(list).toEqual([])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("listTeams: 列出所有 active 团队", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        yield* svc.createTeam({ name: "a", leader: "1" })
        yield* svc.createTeam({ name: "b", leader: "2" })
        yield* svc.createTeam({ name: "c", leader: "3" })

        const list = yield* svc.listTeams()
        expect(list.length).toBe(3)
        expect(list.map((t) => t.name).sort()).toEqual(["a", "b", "c"])
        // 所有团队均为 active
        for (const t of list) {
          expect(t.status).toBe("active")
        }
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("listTeams: 过滤 disbanded 团队（仅返回 active）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const t1 = yield* svc.createTeam({ name: "keep", leader: "1" })
        const t2 = yield* svc.createTeam({ name: "disband", leader: "2" })
        yield* svc.createTeam({ name: "keep2", leader: "3" })

        yield* svc.deleteTeam(t2.id)

        const list = yield* svc.listTeams()
        expect(list.length).toBe(2)
        const names = list.map((t) => t.name).sort()
        expect(names).toEqual(["keep", "keep2"])
        // disbanded 不在列表
        expect(list.find((t) => t.id === t2.id)).toBeUndefined()
        // t1 仍在列表
        expect(list.find((t) => t.id === t1.id)).toBeDefined()
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // deleteTeam
  // --------------------------------------------------------------------------

  it("deleteTeam: 删除团队后 status 变为 disbanded", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({ name: "del", leader: "l" })

        yield* svc.deleteTeam(team.id)

        const got = yield* svc.getTeam(team.id)
        expect(got?.status).toBe("disbanded")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("deleteTeam: 幂等 — 删除已删除的团队不报错", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({ name: "idempotent", leader: "l" })

        yield* svc.deleteTeam(team.id)
        // 再次删除不抛错
        yield* svc.deleteTeam(team.id)
        yield* svc.deleteTeam(team.id)

        const got = yield* svc.getTeam(team.id)
        expect(got?.status).toBe("disbanded")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("deleteTeam: 删除不存在的团队抛 SubAgentError", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const result = yield* Effect.either(
          svc.deleteTeam("nonexistent-team-id"),
        )
        expect(result._tag).toBe("Left")
        if (result._tag === "Left") {
          expect(result.left).toBeInstanceOf(SubAgentError)
          expect(result.left.message).toContain("Team not found")
          expect(result.left.teamId).toBe("nonexistent-team-id")
        }
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("deleteTeam: 删除团队后该团队从 listTeams 中消失", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const t1 = yield* svc.createTeam({ name: "t1", leader: "l" })
        const t2 = yield* svc.createTeam({ name: "t2", leader: "l" })

        yield* svc.deleteTeam(t1.id)

        const list = yield* svc.listTeams()
        expect(list.length).toBe(1)
        expect(list[0].id).toBe(t2.id)
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // 综合场景
  // --------------------------------------------------------------------------

  it("综合: 创建 → 查询 → 列表 → 删除 → 列表 全流程", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService

        // 1. 创建 3 个团队
        const t1 = yield* svc.createTeam({ name: "team-a", leader: "L1", members: ["W1"] })
        const t2 = yield* svc.createTeam({ name: "team-b", leader: "L2", members: ["W2", "W3"] })
        const t3 = yield* svc.createTeam({ name: "team-c", leader: "L3" })

        // 2. listTeams 返回全部 3 个
        const list1 = yield* svc.listTeams()
        expect(list1.length).toBe(3)

        // 3. getTeam 查询 t2
        const got2 = yield* svc.getTeam(t2.id)
        expect(got2?.name).toBe("team-b")
        expect(got2?.members).toEqual(["W2", "W3"])

        // 4. 删除 t1
        yield* svc.deleteTeam(t1.id)

        // 5. listTeams 仅返回 2 个（t1 已 disbanded）
        const list2 = yield* svc.listTeams()
        expect(list2.length).toBe(2)
        expect(list2.find((t) => t.id === t1.id)).toBeUndefined()
        expect(list2.find((t) => t.id === t2.id)).toBeDefined()
        expect(list2.find((t) => t.id === t3.id)).toBeDefined()

        // 6. getTeam 仍能查询到 t1（disbanded 状态）
        const got1 = yield* svc.getTeam(t1.id)
        expect(got1?.status).toBe("disbanded")

        // 7. 删除剩余全部
        yield* svc.deleteTeam(t2.id)
        yield* svc.deleteTeam(t3.id)
        const list3 = yield* svc.listTeams()
        expect(list3).toEqual([])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("综合: 同一团队删除后状态不可恢复（active → disbanded 单向）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({ name: "one-way", leader: "L" })

        yield* svc.deleteTeam(team.id)
        // 再次删除（幂等）— 状态保持 disbanded
        yield* svc.deleteTeam(team.id)

        const got = yield* svc.getTeam(team.id)
        expect(got?.status).toBe("disbanded")

        // 不应出现在 active 列表
        const list = yield* svc.listTeams()
        expect(list.find((t) => t.id === team.id)).toBeUndefined()
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })
})
