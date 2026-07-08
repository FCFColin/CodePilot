import { describe, it, expect } from "bun:test"
import { Effect, Schema } from "effect"
import {
  AgentEvent,
  ContentBlock,
  Done,
  Message,
  MessageRole,
  ProtocolError,
  TextDelta,
  ThinkingDelta,
  ToolCall,
  ToolCallResult,
  Usage,
  type ProviderProtocol,
  type StreamResult,
} from "../types"

describe("MessageRole 字面量", () => {
  it("接受 system/user/assistant/tool/developer", () => {
    for (const r of ["system", "user", "assistant", "tool", "developer"] as const) {
      expect(Schema.decodeSync(MessageRole)(r)).toBe(r)
    }
  })

  it("拒绝未知角色", () => {
    expect(() => Schema.decodeSync(MessageRole)("unknown" as any)).toThrow()
  })
})

describe("Usage Schema", () => {
  it("解码必填字段", () => {
    const u = Schema.decodeSync(Usage)({
      input_tokens: 100,
      output_tokens: 50,
    })
    expect(u.input_tokens).toBe(100)
    expect(u.output_tokens).toBe(50)
    expect(u.cache_read_tokens).toBeUndefined()
  })

  it("解码可选缓存字段", () => {
    const u = Schema.decodeSync(Usage)({
      input_tokens: 1,
      output_tokens: 2,
      cache_read_tokens: 3,
      cache_write_tokens: 4,
    })
    expect(u.cache_read_tokens).toBe(3)
    expect(u.cache_write_tokens).toBe(4)
  })
})

describe("Message Schema", () => {
  it("解码字符串 content", () => {
    const m = Schema.decodeSync(Message)({
      role: "user",
      content: "hello",
    })
    expect(m.role).toBe("user")
    expect(typeof m.content).toBe("string")
    expect(m.content).toBe("hello")
  })

  it("解码数组 content (text block)", () => {
    const m = Schema.decodeSync(Message)({
      role: "assistant",
      content: [{ type: "text", text: "hi" }],
    })
    expect(Array.isArray(m.content)).toBe(true)
    expect(m.content[0]).toMatchObject({ type: "text", text: "hi" })
  })
})

describe("ToolCall / ToolCallResult Schema", () => {
  it("ToolCall 解码", () => {
    const tc = Schema.decodeSync(ToolCall)({
      id: "call_1",
      name: "bash",
      arguments: { cmd: "ls" },
    })
    expect(tc.id).toBe("call_1")
    expect(tc.name).toBe("bash")
    expect(tc.arguments).toMatchObject({ cmd: "ls" })
  })

  it("ToolCallResult 解码", () => {
    const r = Schema.decodeSync(ToolCallResult)({
      id: "call_1",
      name: "bash",
      content: "file1.txt\nfile2.txt",
    })
    expect(r.id).toBe("call_1")
    expect(r.content).toContain("file1")
    expect(r.is_error).toBeUndefined()
  })

  it("ToolCallResult 解码 is_error", () => {
    const r = Schema.decodeSync(ToolCallResult)({
      id: "x",
      name: "x",
      content: "boom",
      is_error: true,
    })
    expect(r.is_error).toBe(true)
  })
})

describe("Delta / Done Schema", () => {
  it("TextDelta 解码", () => {
    const d = Schema.decodeSync(TextDelta)({ type: "text", delta: "chunk" })
    expect(d.type).toBe("text")
    expect(d.delta).toBe("chunk")
  })

  it("ThinkingDelta 解码", () => {
    const d = Schema.decodeSync(ThinkingDelta)({ type: "thinking", delta: "thought" })
    expect(d.type).toBe("thinking")
  })

  it("Done 解码携带 usage", () => {
    const d = Schema.decodeSync(Done)({
      type: "done",
      usage: { input_tokens: 100, output_tokens: 20 },
    })
    expect(d.type).toBe("done")
    expect(d.usage.input_tokens).toBe(100)
    expect(d.finish_reason).toBeUndefined()
  })

  it("Done 解码 finish_reason", () => {
    const d = Schema.decodeSync(Done)({
      type: "done",
      usage: { input_tokens: 1, output_tokens: 1 },
      finish_reason: "stop",
    })
    expect(d.finish_reason).toBe("stop")
  })
})

describe("AgentEvent 联合解码", () => {
  it("TextDelta 命中", () => {
    const e = Schema.decodeSync(AgentEvent)({ type: "text", delta: "x" })
    expect(e).toMatchObject({ type: "text", delta: "x" })
  })

  it("ThinkingDelta 命中", () => {
    const e = Schema.decodeSync(AgentEvent)({ type: "thinking", delta: "y" })
    expect(e).toMatchObject({ type: "thinking" })
  })

  it("ToolCall 命中", () => {
    const e = Schema.decodeSync(AgentEvent)({
      id: "1",
      name: "n",
      arguments: {},
    })
    expect(e).toMatchObject({ id: "1", name: "n" })
  })

  it("Done 命中", () => {
    const e = Schema.decodeSync(AgentEvent)({
      type: "done",
      usage: { input_tokens: 1, output_tokens: 1 },
    })
    expect(e).toMatchObject({ type: "done" })
  })
})

describe("ProviderProtocol (类型契约)", () => {
  it("可构造符合协议的最小对象", () => {
    const provider: ProviderProtocol = {
      id: "test",
      stream: () => Effect.fail(new ProtocolError({ message: "not impl" })),
      generate: () => Effect.fail(new ProtocolError({ message: "not impl" })),
    }
    expect(provider.id).toBe("test")
    expect(typeof provider.stream).toBe("function")
    expect(typeof provider.generate).toBe("function")
  })

  it("StreamResult 类型可标注", () => {
    const sample: StreamResult = Effect.fail(new ProtocolError({ message: "placeholder" }))
    expect(sample).toBeDefined()
  })
})
