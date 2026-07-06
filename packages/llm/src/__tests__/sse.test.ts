import { describe, expect, it } from "bun:test"
import { Effect, Stream } from "effect"
import {
  framesFromStrings,
  parseAnthropicStream,
  parseOpenAIStream,
  sseFraming,
} from "../stream"

describe("sseFraming", () => {
  it("按空行切分 SSE 帧", async () => {
    const input = ["data: hello\n\n", "data: world\n\n"]
    const frames = await Effect.runPromise(
      Stream.runCollect(sseFraming(Stream.fromIterable(input))),
    )
    const arr = Array.from(frames)
    expect(arr.length).toBe(2)
    expect(arr[0].data).toBe("hello")
    expect(arr[1].data).toBe("world")
  })

  it("跨 chunk 拼接完整帧", async () => {
    const input = ["data: par", "t1\n\ndata: part2\n\n"]
    const frames = await Effect.runPromise(
      Stream.runCollect(sseFraming(Stream.fromIterable(input))),
    )
    const arr = Array.from(frames)
    expect(arr.length).toBe(2)
    expect(arr[0].data).toBe("part1")
    expect(arr[1].data).toBe("part2")
  })

  it("解析 event 字段", async () => {
    const input = ["event: ping\ndata: 1\n\n"]
    const frames = await Effect.runPromise(
      Stream.runCollect(sseFraming(Stream.fromIterable(input))),
    )
    const arr = Array.from(frames)
    expect(arr[0].event).toBe("ping")
    expect(arr[0].data).toBe("1")
  })

  it("跳过注释行（以:开头）", async () => {
    const input = [": comment\ndata: keep\n\n"]
    const frames = await Effect.runPromise(
      Stream.runCollect(sseFraming(Stream.fromIterable(input))),
    )
    const arr = Array.from(frames)
    expect(arr.length).toBe(1)
    expect(arr[0].data).toBe("keep")
  })
})

describe("parseOpenAIStream", () => {
  it("解析文本增量 + Done", async () => {
    const chunk1 = JSON.stringify({
      choices: [{ delta: { content: "Hello" }, finish_reason: null }],
    })
    const chunk2 = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
    })
    const frames = framesFromStrings([`data: ${chunk1}\n\n`, `data: ${chunk2}\n\n`])
    const events = await Effect.runPromise(Stream.runCollect(parseOpenAIStream(frames)))
    const arr = Array.from(events)
    expect(arr.length).toBe(2)
    expect(arr[0]._tag).toBe("TextDelta")
    expect((arr[0] as { text: string }).text).toBe("Hello")
    expect(arr[1]._tag).toBe("Done")
  })

  it("解析 usage 事件", async () => {
    const chunk = JSON.stringify({
      choices: [],
      usage: { prompt_tokens: 5, completion_tokens: 3 },
    })
    const frames = framesFromStrings([`data: ${chunk}\n\n`])
    const events = await Effect.runPromise(Stream.runCollect(parseOpenAIStream(frames)))
    const arr = Array.from(events)
    expect(arr[0]._tag).toBe("Usage")
    expect((arr[0] as { inputTokens: number }).inputTokens).toBe(5)
  })

  it("累积工具调用并在 finish_reason=tool_calls 时发出", async () => {
    const c1 = JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "tc1", function: { name: "f", arguments: "{\"a\":" } }] } }],
    })
    const c2 = JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "1}" } }] } }],
    })
    const c3 = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "tool_calls" }],
    })
    const frames = framesFromStrings([
      `data: ${c1}\n\n`,
      `data: ${c2}\n\n`,
      `data: ${c3}\n\n`,
    ])
    const events = await Effect.runPromise(Stream.runCollect(parseOpenAIStream(frames)))
    const arr = Array.from(events)
    const tc = arr.find((e) => e._tag === "ToolCall") as { id: string; name: string; arguments: Record<string, unknown> }
    expect(tc).toBeDefined()
    expect(tc.id).toBe("tc1")
    expect(tc.name).toBe("f")
    expect(tc.arguments.a).toBe(1)
  })

  it("[DONE] 触发 Done", async () => {
    const frames = framesFromStrings(["data: [DONE]\n\n"])
    const events = await Effect.runPromise(Stream.runCollect(parseOpenAIStream(frames)))
    const arr = Array.from(events)
    expect(arr[0]._tag).toBe("Done")
  })
})

describe("parseAnthropicStream", () => {
  it("解析 message_start usage + 文本增量 + message_stop", async () => {
    const ms = JSON.stringify({
      type: "message_start",
      message: { usage: { input_tokens: 10, output_tokens: 0 } },
    })
    const cbs = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "text" },
      index: 0,
    })
    const cbd = JSON.stringify({
      type: "content_block_delta",
      delta: { type: "text_delta", text: "Hi" },
    })
    const cbe = JSON.stringify({ type: "content_block_stop" })
    const md = JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" } })
    const mstop = JSON.stringify({ type: "message_stop" })
    const frames = framesFromStrings([
      `event: message_start\ndata: ${ms}\n\n`,
      `event: content_block_start\ndata: ${cbs}\n\n`,
      `event: content_block_delta\ndata: ${cbd}\n\n`,
      `event: content_block_stop\ndata: ${cbe}\n\n`,
      `event: message_delta\ndata: ${md}\n\n`,
      `event: message_stop\ndata: ${mstop}\n\n`,
    ])
    const events = await Effect.runPromise(Stream.runCollect(parseAnthropicStream(frames)))
    const arr = Array.from(events)
    const tags = arr.map((e) => e._tag)
    expect(tags).toContain("Usage")
    expect(tags).toContain("TextDelta")
    expect(tags).toContain("Done")
    expect((arr.find((e) => e._tag === "TextDelta") as { text: string }).text).toBe("Hi")
    expect((arr.find((e) => e._tag === "Done") as { stopReason: string }).stopReason).toBe("end_turn")
  })

  it("解析 tool_use 块并累积 input_json_delta", async () => {
    const cbs = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", id: "tu1", name: "f" },
      index: 0,
    })
    const ijd1 = JSON.stringify({
      type: "content_block_delta",
      delta: { type: "input_json_delta", partial_json: "{\"x\":" },
    })
    const ijd2 = JSON.stringify({
      type: "content_block_delta",
      delta: { type: "input_json_delta", partial_json: "2}" },
    })
    const cbe = JSON.stringify({ type: "content_block_stop" })
    const mstop = JSON.stringify({ type: "message_stop" })
    const frames = framesFromStrings([
      `data: ${cbs}\n\n`,
      `data: ${ijd1}\n\n`,
      `data: ${ijd2}\n\n`,
      `data: ${cbe}\n\n`,
      `data: ${mstop}\n\n`,
    ])
    const events = await Effect.runPromise(Stream.runCollect(parseAnthropicStream(frames)))
    const arr = Array.from(events)
    const tc = arr.find((e) => e._tag === "ToolCall") as { id: string; name: string; arguments: Record<string, unknown> }
    expect(tc).toBeDefined()
    expect(tc.id).toBe("tu1")
    expect(tc.arguments.x).toBe(2)
  })
})

describe("repairJson (via stream)", () => {
  it("能解析未闭合括号的工具参数", async () => {
    const c1 = JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "g", arguments: "{\"a\":1" } }] } }],
    })
    const c3 = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "tool_calls" }],
    })
    const frames = framesFromStrings([`data: ${c1}\n\n`, `data: ${c3}\n\n`])
    const events = await Effect.runPromise(Stream.runCollect(parseOpenAIStream(frames)))
    const arr = Array.from(events)
    const tc = arr.find((e) => e._tag === "ToolCall") as { arguments: Record<string, unknown> }
    expect(tc.arguments.a).toBe(1)
  })
})
