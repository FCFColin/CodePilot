// message-passing.test.ts — SubTask 27.2: 消息传递集成测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 27 SubTask 27.2
//
// 测试策略：
// - 使用 makeSubAgentOrchestratorLive（团队 + 消息完整实现）
// - mock provider/toolRegistry 仅满足类型签名（消息传递测试不触发 spawn）
// - Layer.provide + Effect.runPromise 模式
//
// 测试覆盖：
// - 点对点消息（from → to）
// - 广播消息（to="broadcast"，不含发送者）
// - getMessages 查询 + 过滤（teamId / since）
// - 错误场景（团队不存在 / 团队已解散）
//
// 关联源文件:
// - packages/core/src/subagent/service.ts（sendMessage + getMessages）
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
// 消息传递测试不触发 spawn，故 provider/toolRegistry 仅需满足类型签名。
// ============================================================================

const mockProvider: Provider = {
  stream: () => Effect.die("mockProvider.stream not used in message-passing tests"),
  formatAssistantMessage: () =>
    "mockProvider.formatAssistantMessage not used in message-passing tests",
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
// SubTask 27.2: 消息传递
// ============================================================================

describe("SubTask 27.2: 消息传递", () => {
  // --------------------------------------------------------------------------
  // sendMessage 点对点
  // --------------------------------------------------------------------------

  it("sendMessage: 点对点消息（from → to）写入目标 agent inbox", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "p2p",
          leader: "leader-1",
          members: ["worker-1"],
        })

        const msg = yield* svc.sendMessage({
          from: "leader-1",
          to: "worker-1",
          teamId: team.id,
          content: "hello worker",
        })

        // 返回的消息快照
        expect(msg.from).toBe("leader-1")
        expect(msg.to).toBe("worker-1")
        expect(msg.teamId).toBe(team.id)
        expect(msg.content).toBe("hello worker")
        expect(msg.delivered).toBe(true)
        expect(typeof msg.id).toBe("string")
        expect(msg.timestamp).toBeGreaterThan(0)

        // worker-1 的 inbox 应有该消息
        const inbox = yield* svc.getMessages("worker-1")
        expect(inbox.length).toBe(1)
        expect(inbox[0].content).toBe("hello worker")
        expect(inbox[0].from).toBe("leader-1")
        expect(inbox[0].to).toBe("worker-1")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("sendMessage: 点对点消息不写入发送者自己的 inbox", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "p2p-self",
          leader: "A",
          members: ["B"],
        })

        yield* svc.sendMessage({
          from: "A",
          to: "B",
          teamId: team.id,
          content: "to B only",
        })

        const aInbox = yield* svc.getMessages("A")
        expect(aInbox).toEqual([])

        const bInbox = yield* svc.getMessages("B")
        expect(bInbox.length).toBe(1)
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // sendMessage 广播
  // --------------------------------------------------------------------------

  it("sendMessage: 广播消息（to='broadcast'）投递到所有成员（不含发送者）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "broadcast",
          leader: "L",
          members: ["W1", "W2", "W3"],
        })

        const msg = yield* svc.sendMessage({
          from: "L",
          to: "broadcast",
          teamId: team.id,
          content: "team announcement",
        })

        expect(msg.to).toBe("broadcast")
        expect(msg.delivered).toBe(true)

        // 发送者 L 不应收到自己的广播
        const lInbox = yield* svc.getMessages("L")
        expect(lInbox).toEqual([])

        // 三个 worker 都应收到
        for (const w of ["W1", "W2", "W3"]) {
          const inbox = yield* svc.getMessages(w)
          expect(inbox.length).toBe(1)
          expect(inbox[0].content).toBe("team announcement")
          expect(inbox[0].from).toBe("L")
          expect(inbox[0].to).toBe("broadcast")
        }
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("sendMessage: 广播消息由 member 发送时，leader 和其他成员都收到（不含发送者）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "broadcast-from-member",
          leader: "L",
          members: ["W1", "W2"],
        })

        yield* svc.sendMessage({
          from: "W1",
          to: "broadcast",
          teamId: team.id,
          content: "from W1",
        })

        // W1 自己不应收到
        const w1Inbox = yield* svc.getMessages("W1")
        expect(w1Inbox).toEqual([])

        // L 和 W2 都应收到
        const lInbox = yield* svc.getMessages("L")
        expect(lInbox.length).toBe(1)
        expect(lInbox[0].from).toBe("W1")

        const w2Inbox = yield* svc.getMessages("W2")
        expect(w2Inbox.length).toBe(1)
        expect(w2Inbox[0].from).toBe("W1")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("sendMessage: 广播消息到无成员团队（仅 leader），leader 不收到自己", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "solo-broadcast",
          leader: "only-leader",
          members: [],
        })

        const msg = yield* svc.sendMessage({
          from: "only-leader",
          to: "broadcast",
          teamId: team.id,
          content: "anyone there?",
        })

        // 消息成功返回（即使无接收者）
        expect(msg.delivered).toBe(true)

        // leader 自己 inbox 仍为空
        const inbox = yield* svc.getMessages("only-leader")
        expect(inbox).toEqual([])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // getMessages 查询
  // --------------------------------------------------------------------------

  it("getMessages: 返回 agent 的完整 inbox（peek 语义，不删除）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "peek",
          leader: "A",
          members: ["B"],
        })

        yield* svc.sendMessage({ from: "A", to: "B", teamId: team.id, content: "msg-1" })
        yield* svc.sendMessage({ from: "A", to: "B", teamId: team.id, content: "msg-2" })
        yield* svc.sendMessage({ from: "A", to: "B", teamId: team.id, content: "msg-3" })

        // 第一次读取
        const inbox1 = yield* svc.getMessages("B")
        expect(inbox1.length).toBe(3)
        expect(inbox1.map((m) => m.content)).toEqual(["msg-1", "msg-2", "msg-3"])

        // 第二次读取（peek 语义，消息仍在）
        const inbox2 = yield* svc.getMessages("B")
        expect(inbox2.length).toBe(3)
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("getMessages: 按 teamId 过滤", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team1 = yield* svc.createTeam({
          name: "t1",
          leader: "L",
          members: ["W"],
        })
        const team2 = yield* svc.createTeam({
          name: "t2",
          leader: "L",
          members: ["W"],
        })

        yield* svc.sendMessage({ from: "L", to: "W", teamId: team1.id, content: "from-t1" })
        yield* svc.sendMessage({ from: "L", to: "W", teamId: team2.id, content: "from-t2" })
        yield* svc.sendMessage({ from: "L", to: "W", teamId: team1.id, content: "from-t1-again" })

        // 全部 inbox（无过滤）
        const all = yield* svc.getMessages("W")
        expect(all.length).toBe(3)

        // 仅 team1
        const t1Only = yield* svc.getMessages("W", { teamId: team1.id })
        expect(t1Only.length).toBe(2)
        expect(t1Only.every((m) => m.teamId === team1.id)).toBe(true)
        expect(t1Only.map((m) => m.content)).toEqual(["from-t1", "from-t1-again"])

        // 仅 team2
        const t2Only = yield* svc.getMessages("W", { teamId: team2.id })
        expect(t2Only.length).toBe(1)
        expect(t2Only[0].content).toBe("from-t2")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("getMessages: 按 since 时间戳过滤", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "since",
          leader: "A",
          members: ["B"],
        })

        yield* svc.sendMessage({ from: "A", to: "B", teamId: team.id, content: "old" })
        // 等待确保后续消息 timestamp 严格大于 "old" 的 timestamp
        // （Date.now() 精度为毫秒，快速连续操作可能返回相同值）
        yield* Effect.sleep("5 millis")
        const midTimestamp = Date.now()
        yield* svc.sendMessage({ from: "A", to: "B", teamId: team.id, content: "new-1" })
        yield* svc.sendMessage({ from: "A", to: "B", teamId: team.id, content: "new-2" })

        // since 过滤（保留 timestamp >= midTimestamp 的消息）
        const after = yield* svc.getMessages("B", { since: midTimestamp })
        expect(after.length).toBe(2)
        expect(after.map((m) => m.content)).toEqual(["new-1", "new-2"])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("getMessages: 不存在的 agent 返回空数组（不抛错）", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const inbox = yield* svc.getMessages("nonexistent-agent")
        expect(inbox).toEqual([])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("getMessages: 组合 teamId + since 过滤", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const t1 = yield* svc.createTeam({ name: "t1", leader: "L", members: ["W"] })
        const t2 = yield* svc.createTeam({ name: "t2", leader: "L", members: ["W"] })

        yield* svc.sendMessage({ from: "L", to: "W", teamId: t1.id, content: "t1-old" })
        // 等待确保后续消息 timestamp 严格大于 "t1-old" 的 timestamp
        // （Date.now() 精度为毫秒，快速连续操作可能返回相同值）
        yield* Effect.sleep("5 millis")
        const ts = Date.now()
        yield* svc.sendMessage({ from: "L", to: "W", teamId: t1.id, content: "t1-new" })
        yield* svc.sendMessage({ from: "L", to: "W", teamId: t2.id, content: "t2-new" })

        const filtered = yield* svc.getMessages("W", { teamId: t1.id, since: ts })
        expect(filtered.length).toBe(1)
        expect(filtered[0].content).toBe("t1-new")
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // 错误场景
  // --------------------------------------------------------------------------

  it("sendMessage: 团队不存在时抛 SubAgentError", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const result = yield* Effect.either(
          svc.sendMessage({
            from: "A",
            to: "B",
            teamId: "nonexistent-team",
            content: "x",
          }),
        )
        expect(result._tag).toBe("Left")
        if (result._tag === "Left") {
          expect(result.left).toBeInstanceOf(SubAgentError)
          expect(result.left.message).toContain("Team not found")
          expect(result.left.teamId).toBe("nonexistent-team")
        }
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("sendMessage: 团队已解散时抛 SubAgentError", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "disbanded",
          leader: "A",
          members: ["B"],
        })
        yield* svc.deleteTeam(team.id)

        const result = yield* Effect.either(
          svc.sendMessage({
            from: "A",
            to: "B",
            teamId: team.id,
            content: "after disband",
          }),
        )
        expect(result._tag).toBe("Left")
        if (result._tag === "Left") {
          expect(result.left).toBeInstanceOf(SubAgentError)
          expect(result.left.message).toContain("disbanded")
        }
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  // --------------------------------------------------------------------------
  // 综合场景
  // --------------------------------------------------------------------------

  it("综合: 多 agent 多消息混合场景", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "mixed",
          leader: "L",
          members: ["W1", "W2"],
        })

        // L → W1（点对点）
        yield* svc.sendMessage({
          from: "L",
          to: "W1",
          teamId: team.id,
          content: "task for W1",
        })
        // L 广播给全员
        yield* svc.sendMessage({
          from: "L",
          to: "broadcast",
          teamId: team.id,
          content: "team sync",
        })
        // W1 → W2（点对点）
        yield* svc.sendMessage({
          from: "W1",
          to: "W2",
          teamId: team.id,
          content: "W1 to W2",
        })

        // W1 inbox: 点对点 + 广播 = 2 条
        const w1Inbox = yield* svc.getMessages("W1")
        expect(w1Inbox.length).toBe(2)
        expect(w1Inbox.map((m) => m.content).sort()).toEqual(["task for W1", "team sync"])

        // W2 inbox: 广播 + W1→W2 = 2 条
        const w2Inbox = yield* svc.getMessages("W2")
        expect(w2Inbox.length).toBe(2)
        expect(w2Inbox.map((m) => m.content).sort()).toEqual(["W1 to W2", "team sync"])

        // L inbox: 空（自己发的消息不投递给自己）
        const lInbox = yield* svc.getMessages("L")
        expect(lInbox).toEqual([])
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })

  it("综合: 消息时间戳单调递增", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* SubAgentService
        const team = yield* svc.createTeam({
          name: "ts",
          leader: "A",
          members: ["B"],
        })

        for (let i = 0; i < 5; i++) {
          yield* svc.sendMessage({
            from: "A",
            to: "B",
            teamId: team.id,
            content: `msg-${i}`,
          })
        }

        const inbox = yield* svc.getMessages("B")
        expect(inbox.length).toBe(5)
        for (let i = 1; i < inbox.length; i++) {
          expect(inbox[i].timestamp).toBeGreaterThanOrEqual(inbox[i - 1].timestamp)
        }
      }).pipe(Effect.provide(SubAgentLive)),
    )
  })
})
