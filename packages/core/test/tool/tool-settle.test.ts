// tool-settle.test.ts — SubTask 17.2: settle 流程测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 17 SubTask 17.2
//
// 测试范围：
// - settle 解码输入（Schema.decodeUnknown）→ 合法/非法
// - settle 执行 execute → 传参 / 捕获错误
// - settle 编码输出（Schema.encode）→ 合法/非法
// - settle toModelOutput 投影（默认 identity）
// - settle toStructuredOutput（成功/失败）
// - settle context 传递
// - settle 端到端流程
import { describe, it, expect } from "bun:test"
import { Effect, Schema } from "effect"
import {
  Tool,
  type ToolCallContext,
  type ToolError,
  ToolValidationError,
  ToolExecutionError,
} from "@codepilot/tool"

describe("SubTask 17.2: settle 流程", () => {
  const ctx: ToolCallContext = { sessionId: "s1", requestId: "r1" }

  // --- 1. 解码输入 ---
  describe("解码输入（Schema.decodeUnknown）", () => {
    it("接收合法输入，解码后传给 execute", async () => {
      let receivedInput: unknown = null
      const tool = Tool.make({
        name: "decode_ok",
        description: "test",
        input: Schema.Struct({ path: Schema.String }),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: (input) => {
          receivedInput = input
          return Effect.succeed({ ok: true })
        },
      })
      await Effect.runPromise(
        Tool.settle(tool, { input: { path: "/tmp/file" } }, ctx),
      )
      expect(receivedInput).toEqual({ path: "/tmp/file" })
    })

    it("接收非法输入（缺字段）抛 ToolValidationError", async () => {
      const tool = Tool.make({
        name: "decode_missing",
        description: "test",
        input: Schema.Struct({ path: Schema.String }),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.succeed({ ok: true }),
      })
      const result = await Effect.runPromise(
        Effect.either(Tool.settle(tool, { input: {} }, ctx)),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left).toBeInstanceOf(ToolValidationError)
      }
    })

    it("接收非法输入（类型不匹配）抛 ToolValidationError", async () => {
      const tool = Tool.make({
        name: "decode_type",
        description: "test",
        input: Schema.Struct({ count: Schema.Number }),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.succeed({ ok: true }),
      })
      const result = await Effect.runPromise(
        Effect.either(
          Tool.settle(tool, { input: { count: "not a number" } }, ctx),
        ),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left).toBeInstanceOf(ToolValidationError)
      }
    })
  })

  // --- 2. 执行 execute ---
  describe("执行 execute 函数", () => {
    it("执行 execute 并返回其结果", async () => {
      const tool = Tool.make({
        name: "exec_basic",
        description: "test",
        input: Schema.Struct({ x: Schema.Number }),
        output: Schema.Struct({ y: Schema.Number }),
        execute: ({ x }) => Effect.succeed({ y: x * 3 }),
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: { x: 14 } }, ctx),
      )
      expect(result).toEqual({ y: 42 })
    })

    it("execute 抛 ToolError 时原样传播（引用相等）", async () => {
      const execError: ToolError = new ToolExecutionError({
        toolName: "exec_fail",
        message: "boom",
      })
      const tool = Tool.make({
        name: "exec_fail",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.fail(execError),
      })
      const result = await Effect.runPromise(
        Effect.either(Tool.settle(tool, { input: {} }, ctx)),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left).toBe(execError) // 引用相等
      }
    })

    it("execute 抛 ToolValidationError 时原样传播", async () => {
      const customError: ToolError = new ToolValidationError({
        toolName: "exec_validation",
        message: "custom validation failure",
      })
      const tool = Tool.make({
        name: "exec_validation",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.fail(customError),
      })
      const result = await Effect.runPromise(
        Effect.either(Tool.settle(tool, { input: {} }, ctx)),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left).toBe(customError) // 引用相等
      }
    })
  })

  // --- 3. 编码输出 ---
  describe("编码输出（Schema.encode）", () => {
    it("输出符合 schema 时通过", async () => {
      const tool = Tool.make({
        name: "encode_ok",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ value: Schema.Number }),
        execute: () => Effect.succeed({ value: 100 }),
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: {} }, ctx),
      )
      expect(result).toEqual({ value: 100 })
    })

    it("输出不符合 schema 时抛 ToolValidationError", async () => {
      const tool = Tool.make({
        name: "encode_fail",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ value: Schema.Number }),
        execute: () =>
          Effect.succeed({ value: "not a number" } as unknown as { value: number }),
      })
      const result = await Effect.runPromise(
        Effect.either(Tool.settle(tool, { input: {} }, ctx)),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left).toBeInstanceOf(ToolValidationError)
      }
    })
  })

  // --- 4. toModelOutput 投影 ---
  describe("toModelOutput 投影", () => {
    it("提供 toModelOutput 时返回投影结果", async () => {
      const tool = Tool.make({
        name: "model_proj",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ raw: Schema.String }),
        execute: () => Effect.succeed({ raw: "hello" }),
        toModelOutput: (output) => `model:${output.raw}`,
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: {} }, ctx),
      )
      expect(result).toBe("model:hello")
    })

    it("未提供 toModelOutput 时默认 identity（返回原 output）", async () => {
      const tool = Tool.make({
        name: "model_identity",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ raw: Schema.String }),
        execute: () => Effect.succeed({ raw: "hello" }),
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: {} }, ctx),
      )
      expect(result).toEqual({ raw: "hello" })
    })

    it("toModelOutput 可返回任意类型（如 string）", async () => {
      const tool = Tool.make({
        name: "model_str",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ items: Schema.Array(Schema.String) }),
        execute: () => Effect.succeed({ items: ["a", "b", "c"] }),
        toModelOutput: (output) => output.items.join(","),
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: {} }, ctx),
      )
      expect(result).toBe("a,b,c")
    })
  })

  // --- 5. toStructuredOutput ---
  describe("toStructuredOutput", () => {
    it("提供 toStructuredOutput 且成功时不影响 toModelOutput", async () => {
      let structuredCalled = false
      const tool = Tool.make({
        name: "struct_ok",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.succeed({ ok: true }),
        toStructuredOutput: (output) =>
          Effect.sync(() => {
            structuredCalled = true
            return { structured: output }
          }),
        toModelOutput: (output) => `model:${output.ok}`,
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: {} }, ctx),
      )
      expect(structuredCalled).toBe(true)
      expect(result).toBe("model:true")
    })

    it("toStructuredOutput 失败时传播错误", async () => {
      const structError: ToolError = new ToolExecutionError({
        toolName: "struct_fail",
        message: "structured failure",
      })
      const tool = Tool.make({
        name: "struct_fail",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: () => Effect.succeed({ ok: true }),
        toStructuredOutput: () => Effect.fail(structError),
      })
      const result = await Effect.runPromise(
        Effect.either(Tool.settle(tool, { input: {} }, ctx)),
      )
      expect(result._tag).toBe("Left")
      if (result._tag === "Left") {
        expect(result.left).toBe(structError) // 引用相等
      }
    })
  })

  // --- 6. context 传递 ---
  describe("context 传递", () => {
    it("将 context 完整传递给 execute", async () => {
      let receivedCtx: ToolCallContext | null = null
      const tool = Tool.make({
        name: "ctx_pass",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: (_input, c) => {
          receivedCtx = c
          return Effect.succeed({ ok: true })
        },
      })
      const customCtx: ToolCallContext = {
        sessionId: "session-xyz",
        requestId: "req-456",
        location: "session:abc",
      }
      await Effect.runPromise(Tool.settle(tool, { input: {} }, customCtx))
      expect(receivedCtx).toEqual(customCtx)
    })

    it("context 含 location 字段时正确传递", async () => {
      let location: string | undefined = undefined
      const tool = Tool.make({
        name: "ctx_loc",
        description: "test",
        input: Schema.Struct({}),
        output: Schema.Struct({ ok: Schema.Boolean }),
        execute: (_input, c) => {
          location = c.location
          return Effect.succeed({ ok: true })
        },
      })
      await Effect.runPromise(
        Tool.settle(tool, { input: {} }, {
          sessionId: "s1",
          requestId: "r1",
          location: "session:loc-1",
        }),
      )
      expect(location).toBe("session:loc-1")
    })
  })

  // --- 7. 端到端流程 ---
  describe("端到端流程", () => {
    it("完整流程：decode → execute → encode → toModelOutput", async () => {
      const tool = Tool.make({
        name: "e2e_flow",
        description: "test",
        input: Schema.Struct({ a: Schema.Number, b: Schema.Number }),
        output: Schema.Struct({ sum: Schema.Number, product: Schema.Number }),
        execute: ({ a, b }) =>
          Effect.succeed({ sum: a + b, product: a * b }),
        toModelOutput: (output) =>
          `sum=${output.sum}, product=${output.product}`,
      })
      const result = await Effect.runPromise(
        Tool.settle(tool, { input: { a: 6, b: 7 } }, ctx),
      )
      expect(result).toBe("sum=13, product=42")
    })
  })
})
