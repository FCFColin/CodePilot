import { Effect, Ref } from "effect"
import { SnipInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * snip tool — 管理文本片段（session 级别，P4-3）。
 *
 * 用于在工具调用间暂存文本片段（如命令输出、文件摘要、中间结果），
 * 供后续工具调用引用。片段存储在进程级 Ref 中，跨 ToolContext 共享。
 *
 * 操作: add / get / list / remove / clear
 */

export const name = "snip"

export const description = `Manage a session-scoped store of text snippets. Actions: add (store content with an id), get (retrieve by id), list (show all ids+tags), remove (delete by id), clear (delete all). Snippets are in-memory and lost on process restart.`

type SnipInputType = typeof SnipInput.Type

interface Snippet {
  readonly id: string
  readonly content: string
  readonly tag?: string
  readonly createdAt: number
}

// Ref.unsafeMake 避免在模块作用域调用 Effect.runSync（Effect-TS 反模式）
let snippetsRef: Ref.Ref<Map<string, Snippet>> | undefined
const getRef = (): Ref.Ref<Map<string, Snippet>> => {
  if (!snippetsRef) {
    snippetsRef = Ref.unsafeMake(new Map<string, Snippet>())
  }
  return snippetsRef
}

let idCounter = 0
const nextId = (): string => {
  idCounter += 1
  return `snip-${Date.now().toString(36)}-${idCounter}`
}

const decodeInput = makeDecoder(name, SnipInput)

function formatList(map: Map<string, Snippet>): string {
  if (map.size === 0) return "No snippets stored."
  const lines = Array.from(map.values()).map((s) =>
    `  ${s.id}${s.tag ? ` [${s.tag}]` : ""} (${s.content.length} chars)`,
  )
  return `Snippets (${map.size}):\n${lines.join("\n")}`
}

function addAction(input: SnipInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.content || !input.content.trim()) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=add requires 'content' parameter"),
      )
    }
    const id = nextId()
    const item: Snippet = {
      id,
      content: input.content,
      tag: input.tag,
      createdAt: Date.now(),
    }
    const ref = getRef()
    yield* Ref.update(ref, (m) => {
      const next = new Map(m)
      next.set(id, item)
      return next
    })
    return textResult(`Snippet added: ${id}`, { metadata: { action: "add", id } })
  })
}

function getAction(input: SnipInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.id) {
      return yield* Effect.fail(ToolError.validation(name, "action=get requires 'id' parameter"))
    }
    const map = yield* Ref.get(getRef())
    const item = map.get(input.id)
    if (!item) {
      return yield* Effect.fail(ToolError.execution(name, `Snippet not found: ${input.id}`))
    }
    return textResult(item.content, { metadata: { action: "get", id: item.id, tag: item.tag } })
  })
}

function listAction(): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const map = yield* Ref.get(getRef())
    return textResult(formatList(map), { metadata: { action: "list", count: map.size } })
  })
}

function removeAction(input: SnipInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.id) {
      return yield* Effect.fail(ToolError.validation(name, "action=remove requires 'id' parameter"))
    }
    const ref = getRef()
    const map = yield* Ref.get(ref)
    if (!map.has(input.id)) {
      return yield* Effect.fail(ToolError.execution(name, `Snippet not found: ${input.id}`))
    }
    yield* Ref.update(ref, (m) => {
      const next = new Map(m)
      next.delete(input.id!)
      return next
    })
    return textResult(`Snippet removed: ${input.id}`, { metadata: { action: "remove", id: input.id } })
  })
}

function clearAction(): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const ref = getRef()
    const before = yield* Ref.get(ref)
    yield* Ref.set(ref, new Map())
    return textResult(`Cleared ${before.size} snippet(s).`, {
      metadata: { action: "clear", removed: before.size },
    })
  })
}

/** 测试辅助：清空所有片段。 */
export const clearAllSnippets = (): Effect.Effect<void> => Ref.set(getRef(), new Map())

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    switch (input.action) {
      case "add":
        return yield* addAction(input)
      case "get":
        return yield* getAction(input)
      case "list":
        return yield* listAction()
      case "remove":
        return yield* removeAction(input)
      case "clear":
        return yield* clearAction()
    }
  })
}

export const SnipTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(SnipInput),
  execute,
  maxResultSizeChars: 5000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * snip 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为片段列表/状态，单片段内容不会超阈值）。
 */
export const SnipToolV2: ToolV2<typeof SnipInput.Type, unknown> =
  toolDefinitionToV2(SnipTool, SnipInput)
