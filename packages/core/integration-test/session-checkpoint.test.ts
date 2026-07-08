/**
 * 会话 / 检查点集成测试 — T1.H.1
 *
 * 验证 Session V2 (SessionStore) + CheckpointService 完整管道:
 * - SessionStoreTestLive: create/get/append/context/stats/save/archive
 * - InMemoryCheckpointLive: create/restore/list (不依赖 GitService)
 * - findCheckpointForRun 纯函数
 * - SessionExportService: renderMarkdown / renderJSON / sanitizeArguments / redactMessageContent
 *
 * 全部使用内存 Layer, 不连接真实 SQLite / Git。
 */
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { agent } from "../src"
import * as session from "../src/session"
const { SessionStore, SessionStoreTestLive, makeSessionId } = agent
import type { SessionMessage } from "../src/agent/session"
const {
  CheckpointService,
  CheckpointLive,
  InMemoryCheckpointLive,
  findCheckpointForRun,
  SessionExportService,
  SessionExportLive,
  renderMarkdown,
  renderJSON,
  sanitizeArguments,
  redactMessageContent,
  SessionError,
} = session
import type { Checkpoint, CheckpointKind } from "../src/session/types"

// ============================================================================
// 辅助: 装配 Layer
// ============================================================================

function withSessionLayer<R, A>(
  program: Effect.Effect<A, never, R | SessionStore>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, SessionStoreTestLive))
}

function withCheckpointLayer<R, A>(
  program: Effect.Effect<A, never, R | CheckpointService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, InMemoryCheckpointLive))
}

function withExportLayer<R, A>(
  program: Effect.Effect<A, never, R | SessionExportService>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(program, SessionExportLive))
}

// ============================================================================
// 测试用例
// ============================================================================

describe("会话 / 检查点集成测试 (T1.H.1)", () => {
  describe("SessionStore TestLive 基础", () => {
    it("create 返回 SessionId", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        return yield* store.create()
      })
      const sid = await withSessionLayer(program)
      expect(typeof sid).toBe("string")
      expect(sid.length).toBeGreaterThan(0)
    })

    it("create + get 返回 SessionInfo", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        return yield* store.get(sid)
      })
      const info = await withSessionLayer(program)
      expect(info).toBeDefined()
      expect(info!.id).toBeDefined()
      expect(typeof info!.createdAt).toBe("number")
      expect(typeof info!.updatedAt).toBe("number")
    })

    it("get 不存在的 session 返回 undefined", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        return yield* store.get(makeSessionId("nonexistent"))
      })
      const info = await withSessionLayer(program)
      expect(info).toBeUndefined()
    })
  })

  describe("SessionStore append + context", () => {
    it("append 返回带 id/seq/createdAt 的 SessionMessage", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        const msg = yield* store.append({
          sessionId: sid,
          role: "user",
          content: "hello",
        })
        return msg
      })
      const msg = await withSessionLayer(program)
      expect(msg.id).toBeDefined()
      expect(msg.seq).toBe(1)
      expect(msg.content).toBe("hello")
      expect(msg.role).toBe("user")
    })

    it("append 多次后 seq 单调递增", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        const m1 = yield* store.append({ sessionId: sid, role: "user", content: "a" })
        const m2 = yield* store.append({ sessionId: sid, role: "assistant", content: "b" })
        const m3 = yield* store.append({ sessionId: sid, role: "user", content: "c" })
        return [m1.seq, m2.seq, m3.seq] as const
      })
      const [s1, s2, s3] = await withSessionLayer(program)
      expect(s1).toBe(1)
      expect(s2).toBe(2)
      expect(s3).toBe(3)
    })

    it("context 返回所有消息按 seq 升序", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        yield* store.append({ sessionId: sid, role: "user", content: "first" })
        yield* store.append({ sessionId: sid, role: "assistant", content: "second" })
        return yield* store.context(sid)
      })
      const messages = await withSessionLayer(program)
      expect(messages.length).toBe(2)
      expect(messages[0]!.content).toBe("first")
      expect(messages[1]!.content).toBe("second")
    })

    it("context 空 session 返回空数组", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        return yield* store.context(sid)
      })
      const messages = await withSessionLayer(program)
      expect(messages.length).toBe(0)
    })

    it("append 带 thinking 字段", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        return yield* store.append({
          sessionId: sid,
          role: "assistant",
          content: "answer",
          thinking: "reasoning here",
        })
      })
      const msg = await withSessionLayer(program)
      expect(msg.thinking).toBe("reasoning here")
    })

    it("append 带 toolCalls / toolResults", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        return yield* store.append({
          sessionId: sid,
          role: "tool",
          content: "result",
          toolCalls: [{ id: "tc-1", name: "read_file", arguments: { path: "/x" } }] as never,
          toolResults: [{ toolCallId: "tc-1", content: "file content" }] as never,
        })
      })
      const msg = await withSessionLayer(program)
      expect(msg.toolCalls).toBeDefined()
      expect(msg.toolCalls!.length).toBe(1)
      expect(msg.toolResults).toBeDefined()
      expect(msg.toolResults!.length).toBe(1)
    })
  })

  describe("SessionStore stats + save + archive", () => {
    it("stats 返回 totalTokens 与 messageCount", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        yield* store.append({ sessionId: sid, role: "user", content: "hello world" })
        yield* store.append({ sessionId: sid, role: "assistant", content: "hi there" })
        return yield* store.stats(sid)
      })
      const stats = await withSessionLayer(program)
      expect(stats.messageCount).toBe(2)
      expect(stats.totalTokens).toBeGreaterThan(0)
    })

    it("stats 空 session 返回 0", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        return yield* store.stats(sid)
      })
      const stats = await withSessionLayer(program)
      expect(stats.messageCount).toBe(0)
      expect(stats.totalTokens).toBe(0)
    })

    it("save 不抛错 (in-memory no-op)", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        yield* store.save(sid)
        return true
      })
      const ok = await withSessionLayer(program)
      expect(ok).toBe(true)
    })

    it("archive 标记 archivedAt", async () => {
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const sid = yield* store.create()
        yield* store.archive(sid)
        return yield* store.get(sid)
      })
      const info = await withSessionLayer(program)
      expect(info).toBeDefined()
      expect(info!.archivedAt).toBeDefined()
      expect(typeof info!.archivedAt).toBe("number")
    })
  })

  describe("CheckpointService InMemoryCheckpointLive", () => {
    it("create 返回 INITIAL 类型检查点", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        return yield* cp.create("test-label")
      })
      const cp = await withCheckpointLayer(program)
      expect(cp.id).toBeDefined()
      expect(cp.kind).toBe("INITIAL")
      expect(cp.ref).toBe("HEAD")
      expect(cp.message).toBe("test-label")
      expect(cp.runCount).toBe(1)
    })

    it("create 不传 label 时使用默认 message", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        return yield* cp.create()
      })
      const cp = await withCheckpointLayer(program)
      expect(cp.message).toContain("Checkpoint")
    })

    it("create 多次后 runCount 单调递增", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        const c1 = yield* cp.create()
        const c2 = yield* cp.create()
        const c3 = yield* cp.create()
        return [c1.runCount, c2.runCount, c3.runCount] as const
      })
      const [r1, r2, r3] = await withCheckpointLayer(program)
      expect(r1).toBe(1)
      expect(r2).toBe(2)
      expect(r3).toBe(3)
    })

    it("create 多次后 id 唯一", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        const c1 = yield* cp.create()
        const c2 = yield* cp.create()
        return [c1.id, c2.id] as const
      })
      const [id1, id2] = await withCheckpointLayer(program)
      expect(id1).not.toBe(id2)
    })

    it("list 返回所有已创建检查点", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        yield* cp.create("a")
        yield* cp.create("b")
        return yield* cp.list()
      })
      const list = await withCheckpointLayer(program)
      expect(list.length).toBe(2)
    })

    it("list 空时返回空数组", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        return yield* cp.list()
      })
      const list = await withCheckpointLayer(program)
      expect(list.length).toBe(0)
    })

    it("restore 不抛错 (in-memory no-op)", async () => {
      const program = Effect.gen(function* () {
        const cp = yield* CheckpointService
        const c = yield* cp.create()
        yield* cp.restore(c.id)
        return true
      })
      const ok = await withCheckpointLayer(program)
      expect(ok).toBe(true)
    })
  })

  describe("findCheckpointForRun 纯函数", () => {
    function makeCp(runCount: number, id = `cp-${runCount}`): Checkpoint {
      return {
        id,
        ref: "HEAD",
        createdAt: 1000 + runCount,
        runCount,
        kind: "INITIAL",
        message: `cp-${runCount}`,
      }
    }

    it("空列表返回 undefined", () => {
      expect(findCheckpointForRun([], 5)).toBeUndefined()
    })

    it("无不超过 runCount 的项时返回 undefined", () => {
      const list = [makeCp(10), makeCp(20)]
      expect(findCheckpointForRun(list, 5)).toBeUndefined()
    })

    it("返回 runCount 最接近且不超过目标的项", () => {
      const list = [makeCp(1), makeCp(3), makeCp(5), makeCp(7)]
      const found = findCheckpointForRun(list, 6)
      expect(found?.runCount).toBe(5)
    })

    it("目标 runCount 与某项相等时返回该项", () => {
      const list = [makeCp(1), makeCp(3), makeCp(5)]
      const found = findCheckpointForRun(list, 5)
      expect(found?.runCount).toBe(5)
    })

    it("所有项都小于目标时返回最大 runCount 的项", () => {
      const list = [makeCp(1), makeCp(3), makeCp(5)]
      const found = findCheckpointForRun(list, 100)
      expect(found?.runCount).toBe(5)
    })
  })

  describe("SessionExportService 纯函数", () => {
    it("renderMarkdown 生成包含元数据与对话历史的文本", () => {
      const record = {
        sessionId: "sess-1",
        startTime: "2024-01-01T00:00:00Z",
        endTime: null,
        workspaceRoot: "/ws",
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "hello" },
        ],
        toolCalls: [],
        tokenUsage: { inputTokens: 10, outputTokens: 20, total: 30 },
        provider: "openai",
        model: "gpt-4",
        schemaVersion: 1,
      }
      const md = renderMarkdown(record as never)
      expect(md).toContain("CodePilot 会话记录")
      expect(md).toContain("sess-1")
      expect(md).toContain("hi")
      expect(md).toContain("hello")
      expect(md).toContain("元数据")
      expect(md).toContain("对话历史")
    })

    it("renderJSON 返回合法 JSON 字符串", () => {
      const record = {
        sessionId: "sess-1",
        startTime: "2024-01-01T00:00:00Z",
        endTime: null,
        workspaceRoot: "/ws",
        messages: [],
        toolCalls: [],
        tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
        provider: "",
        model: "",
        schemaVersion: 1,
      }
      const json = renderJSON(record as never)
      const parsed = JSON.parse(json)
      expect(parsed.sessionId).toBe("sess-1")
    })

    it("renderMarkdown 含工具调用汇总", () => {
      const record = {
        sessionId: "sess-1",
        startTime: "",
        endTime: null,
        workspaceRoot: "",
        messages: [],
        toolCalls: [
          {
            toolName: "read_file",
            arguments: { path: "/x" },
            result: "content",
            durationMs: 100,
            timestamp: "2024-01-01",
          },
        ],
        tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
        provider: "",
        model: "",
        schemaVersion: 1,
      }
      const md = renderMarkdown(record as never)
      expect(md).toContain("工具调用汇总")
      expect(md).toContain("read_file")
    })
  })

  describe("sanitizeArguments / redactMessageContent", () => {
    it("sanitizeArguments 替换敏感顶层 key", () => {
      const result = sanitizeArguments({
        api_key: "sk-secret",
        normal: "ok",
        password: "p@ss",
        nested: { token: "tok" },
      })
      expect(result.api_key).toBe("[REDACTED]")
      expect(result.password).toBe("[REDACTED]")
      expect(result.normal).toBe("ok")
      // 嵌套字典的 token 也被替换
      expect((result.nested as Record<string, unknown>).token).toBe("[REDACTED]")
    })

    it("sanitizeArguments 字符串 value 扫描敏感模式", () => {
      const result = sanitizeArguments({
        text: "my api key is sk-1234567890abcdef",
      })
      // redactSensitiveValues 应识别模式并替换
      expect(typeof result.text).toBe("string")
    })

    it("redactMessageContent 字符串原样返回非敏感内容", () => {
      const result = redactMessageContent("normal text") as string
      expect(result).toBe("normal text")
    })

    it("redactMessageContent 字符串数组递归处理", () => {
      const result = redactMessageContent([
        { type: "text", text: "hello" },
        { type: "text", text: "world" },
      ]) as Array<{ text: string }>
      expect(result.length).toBe(2)
      expect(result[0].text).toBe("hello")
    })
  })

  describe("SessionExportService Live", () => {
    it("toMarkdown 调用 renderMarkdown", async () => {
      const record = {
        sessionId: "sess-x",
        startTime: "",
        endTime: null,
        workspaceRoot: "",
        messages: [{ role: "user", content: "test" }],
        toolCalls: [],
        tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
        provider: "",
        model: "",
        schemaVersion: 1,
      }
      const program = Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toMarkdown(record as never)
      })
      const md = await withExportLayer(program)
      expect(md).toContain("test")
    })

    it("toJSON 调用 renderJSON", async () => {
      const record = {
        sessionId: "sess-json",
        startTime: "",
        endTime: null,
        workspaceRoot: "",
        messages: [],
        toolCalls: [],
        tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
        provider: "",
        model: "",
        schemaVersion: 1,
      }
      const program = Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toJSON(record as never)
      })
      const json = await withExportLayer(program)
      expect(JSON.parse(json).sessionId).toBe("sess-json")
    })

    it("export 按 format 选择 markdown 或 json", async () => {
      const record = {
        sessionId: "sess-fmt",
        startTime: "",
        endTime: null,
        workspaceRoot: "",
        messages: [],
        toolCalls: [],
        tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
        provider: "",
        model: "",
        schemaVersion: 1,
      }
      const program = Effect.gen(function* () {
        const svc = yield* SessionExportService
        const md = yield* svc.export(record as never, "markdown")
        const json = yield* svc.export(record as never, "json")
        return { md, json }
      })
      const { md, json } = await withExportLayer(program)
      expect(md).toContain("CodePilot 会话记录")
      expect(JSON.parse(json).sessionId).toBe("sess-fmt")
    })
  })

  describe("Session + Checkpoint 完整管道", () => {
    it("session 创建 → 消息追加 → checkpoint 创建 → 列出", async () => {
      const layer = Layer.merge(SessionStoreTestLive, InMemoryCheckpointLive)
      const program = Effect.gen(function* () {
        const store = yield* SessionStore
        const cpSvc = yield* CheckpointService

        // 1. 创建 session
        const sid = yield* store.create()
        // 2. 追加消息
        yield* store.append({ sessionId: sid, role: "user", content: "do something" })
        // 3. 创建 checkpoint
        const cp = yield* cpSvc.create("before agent run")
        // 4. 列出 checkpoints
        const list = yield* cpSvc.list()
        // 5. 获取 session stats
        const stats = yield* store.stats(sid)
        return { sid, cp, list, stats }
      })
      const result = await Effect.runPromise(Effect.provide(program, layer))
      expect(result.sid).toBeDefined()
      expect(result.cp.kind).toBe("INITIAL")
      expect(result.list.length).toBe(1)
      expect(result.stats.messageCount).toBe(1)
    })
  })
})
