import { promises as fsPromises } from "node:fs"
import { Effect } from "effect"
import { NotebookEditInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder, guardPathWithSandbox } from "../utils"
import type { SandboxService } from "@codepilot/security"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * notebook_edit tool — 编辑 Jupyter notebook 单元格（P4-3）。
 *
 * 基于 JSON 解析的 .ipynb 编辑：读取 .ipynb（JSON）→ 按 operation 增删改 cells → 写回。
 * 不依赖外部 nbformat 库；仅使用 node:fs + JSON.parse/stringify。
 *
 * 支持的 operation：
 * - replace: 替换 cellId 对应 cell 的 source
 * - insert:  在 cells 末尾插入新 cell（cellType=code/markdown）
 * - delete:  删除 cellId 对应的 cell
 */

export const name = "notebook_edit"

export const description = `Edit a cell in a Jupyter (.ipynb) notebook. Operations: replace (overwrite a cell by id), insert (add a new cell), delete (remove a cell by id). Requires 'path', 'source', and 'operation'; 'cellId' targets an existing cell (required for replace/delete); 'cellType' sets the new cell type (required for insert).`

const decodeInput = makeDecoder(name, NotebookEditInput)

// ============================================================================
// Notebook 类型（nbformat 4.x 子集）
// ============================================================================

interface NotebookCell {
  cell_type: "code" | "markdown" | "raw"
  id?: string
  source: string | string[]
  metadata?: Record<string, unknown>
  outputs?: unknown[]
  execution_count?: unknown
}

interface Notebook {
  cells: NotebookCell[]
  metadata: Record<string, unknown>
  nbformat: number
  nbformat_minor?: number
}

// ============================================================================
// 辅助函数
// ============================================================================

/**
 * 将字符串 source 转换为 nbformat source 数组（每行末尾加 \n 除最后一行）。
 * 空字符串返回空数组。
 */
function splitSource(source: string): string[] {
  if (source === "") return []
  const lines = source.split("\n")
  return lines.map((line, i) => (i < lines.length - 1 ? line + "\n" : line))
}

/**
 * 生成新 cell 的 id（nbformat 4.5+ 要求 cell 有唯一 id）。
 */
function generateCellId(): string {
  return `cell-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

// ============================================================================
// readNotebook — 读取 .ipynb JSON
// ============================================================================

function readNotebook(path: string): Effect.Effect<Notebook, ToolError> {
  return Effect.gen(function* () {
    const content = yield* Effect.tryPromise({
      try: () => fsPromises.readFile(path, "utf8"),
      catch: (err) =>
        ToolError.execution(name, `无法读取 notebook "${path}": ${String(err)}`, err),
    })

    let nb: unknown
    try {
      nb = JSON.parse(content)
    } catch (err) {
      return yield* Effect.fail(
        ToolError.validation(name, `"${path}" 不是有效的 JSON: ${String(err)}`),
      )
    }

    if (typeof nb !== "object" || nb === null) {
      return yield* Effect.fail(
        ToolError.validation(name, `"${path}" 不是有效的 notebook（顶层不是对象）`),
      )
    }
    const obj = nb as Record<string, unknown>
    if (!Array.isArray(obj.cells)) {
      return yield* Effect.fail(
        ToolError.validation(name, `"${path}" 不是有效的 notebook（缺少 cells 数组）`),
      )
    }
    return nb as Notebook
  })
}

// ============================================================================
// writeNotebook — 写入 .ipynb JSON
// ============================================================================

function writeNotebook(path: string, nb: Notebook): Effect.Effect<void, ToolError> {
  return Effect.tryPromise({
    try: () => fsPromises.writeFile(path, JSON.stringify(nb, null, 1), "utf8"),
    catch: (err) =>
      ToolError.execution(name, `无法写入 notebook "${path}": ${String(err)}`, err),
  })
}

// ============================================================================
// applyOperation — 应用 operation 到 notebook
// ============================================================================

interface OperationResult {
  readonly summary: string
  readonly cellId?: string
  readonly cellIndex: number
  readonly cellType?: string
}

function applyOperation(
  nb: Notebook,
  input: {
    cellId?: string
    cellType?: "code" | "markdown"
    operation: "insert" | "delete" | "replace"
    source: string
  },
): Effect.Effect<OperationResult, ToolError> {
  return Effect.gen(function* () {
    if (input.operation === "insert") {
      const cellType: NotebookCell["cell_type"] = input.cellType ?? "code"
      const newCell: NotebookCell = {
        cell_type: cellType,
        id: generateCellId(),
        source: splitSource(input.source),
        metadata: {},
      }
      if (cellType === "code") {
        newCell.outputs = []
        newCell.execution_count = null
      }
      nb.cells.push(newCell)
      return {
        summary: `Inserted new ${cellType} cell (id=${newCell.id}) at end of notebook`,
        cellId: newCell.id,
        cellIndex: nb.cells.length - 1,
        cellType,
      }
    }

    // replace / delete: 需要按 cellId 定位
    const idx = nb.cells.findIndex((c) => c.id === input.cellId)
    if (idx === -1) {
      return yield* Effect.fail(
        ToolError.validation(
          name,
          `cellId "${input.cellId}" 未在 notebook 中找到（无匹配 id 的 cell）`,
        ),
      )
    }

    if (input.operation === "replace") {
      const old = nb.cells[idx]
      nb.cells[idx] = { ...old, source: splitSource(input.source) }
      return {
        summary: `Replaced source of cell id=${input.cellId} (index ${idx}, type ${old.cell_type})`,
        cellId: input.cellId,
        cellIndex: idx,
        cellType: old.cell_type,
      }
    }

    // delete
    const removed = nb.cells.splice(idx, 1)[0]
    return {
      summary: `Deleted cell id=${input.cellId} (was at index ${idx}, type ${removed.cell_type})`,
      cellId: input.cellId,
      cellIndex: idx,
      cellType: removed.cell_type,
    }
  })
}

// ============================================================================
// execute — 主执行函数
// ============================================================================

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const target = yield* guardPathWithSandbox(input.path, ctx, "write", name)

    if (input.operation === "insert" && !input.cellType) {
      return yield* Effect.fail(
        ToolError.validation(name, "operation=insert requires 'cellType' parameter"),
      )
    }
    if ((input.operation === "replace" || input.operation === "delete") && !input.cellId) {
      return yield* Effect.fail(
        ToolError.validation(name, `operation=${input.operation} requires 'cellId' parameter`),
      )
    }

    const nb = yield* readNotebook(target)
    const result = yield* applyOperation(nb, input)
    yield* writeNotebook(target, nb)

    return textResult(
      `${result.summary}\nNotebook "${target}" updated successfully (total cells: ${nb.cells.length}).`,
      {
        metadata: {
          path: target,
          operation: input.operation,
          cellId: result.cellId,
          cellIndex: result.cellIndex,
          cellType: result.cellType,
          sourceLength: input.source.length,
          totalCells: nb.cells.length,
        },
      },
    )
  })
}

export const NotebookEditTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(NotebookEditInput),
  execute,
  maxResultSizeChars: 20000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * notebook_edit 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为操作摘要，不会超阈值）。
 */
export const NotebookEditToolV2: ToolV2<typeof NotebookEditInput.Type, unknown> =
  toolDefinitionToV2(NotebookEditTool, NotebookEditInput)
