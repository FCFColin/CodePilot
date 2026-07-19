/**
 * LSP 工具 — 9 种代码智能操作（Task P0-3）。
 *
 * 实现 langcli LSPTool 的 9 个 operation，适配 CodePilot Effect-TS 工具框架：
 * - goToDefinition / findReferences / hover / documentSymbol / workspaceSymbol
 * - goToImplementation / prepareCallHierarchy / incomingCalls / outgoingCalls
 *
 * 设计要点：
 * - LspManagerService 为可选依赖（Effect.serviceOption 优雅降级）：
 *   未提供 Layer → 返回明确错误 "LSP server manager not available"
 * - 位置操作（goToDefinition/findReferences/hover/goToImplementation/
 *   prepareCallHierarchy/incomingCalls/outgoingCalls）要求 line+character
 * - documentSymbol 不需要位置；workspaceSymbol 不需要位置但可传 query
 * - 1-based (编辑器惯例) → 0-based (LSP 协议) 转换
 * - incomingCalls/outgoingCalls 两步：prepareCallHierarchy → callHierarchy/{incoming,outgoing}Calls
 * - 文件首次操作时自动 didOpen（读取文件内容发送给 server）
 * - server 不可用（未安装/语言不支持）→ 返回 undefined → 工具返回明确提示
 *
 * 参考：.reference/langcli/src/tools/LSPTool/LSPTool.ts
 * 参考：.reference/langcli/src/tools/LSPTool/formatters.ts
 */
import { promises as fsPromises } from "node:fs"
import path from "node:path"
import { Effect, Option } from "effect"
import { LspInput, toInputSchema } from "../../schema"
import {
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  decodeInput as makeDecoder,
  guardPathWithSandbox,
  type ToolV2,
} from "@codepilot/tool"
import type { SandboxService } from "@codepilot/security"
import { LspManagerService, filePathToUri } from "../../lsp"
import {
  type CallHierarchyIncomingCall,
  type CallHierarchyItem,
  type CallHierarchyOutgoingCall,
  type DocumentSymbol,
  type Hover,
  type Location,
  type LocationLink,
  type SymbolInformation,
  SymbolKind,
} from "../../lsp/types"
import { makeV2FromLegacy } from "../registry/v2-bridge"

// ============================================================================
// 工具元数据
// ============================================================================

export const name = "lsp"

export const description = `Language Server Protocol (LSP) code intelligence tool. Performs 9 operations: goToDefinition, findReferences, hover, documentSymbol, workspaceSymbol, goToImplementation, prepareCallHierarchy, incomingCalls, outgoingCalls. Requires a running LSP server (typescript-language-server / pylsp / gopls / rust-analyzer). Line/character are 1-based as shown in editors. Returns "LSP server not available" when no server is configured for the file type.`

const decodeInput = makeDecoder(name, LspInput)

/** 文件大小上限（避免向 LSP server 发送超大文件）。 */
const MAX_LSP_FILE_SIZE_BYTES = 10_000_000

/** 需要 1-based 位置的操作集合。 */
const POSITION_OPERATIONS = new Set([
  "goToDefinition",
  "findReferences",
  "hover",
  "goToImplementation",
  "prepareCallHierarchy",
  "incomingCalls",
  "outgoingCalls",
])

// ============================================================================
// operation → LSP method + params 映射
// ============================================================================

/**
 * 将工具 operation 映射为 LSP method + params。
 *
 * line/character 从 1-based 转为 0-based（LSP 协议规定）。
 * incomingCalls/outgoingCalls 第一步用 prepareCallHierarchy，工具在结果上再发第二步请求。
 */
function getMethodAndParams(
  input: typeof LspInput.Type,
  absolutePath: string,
): { method: string; params: unknown } {
  const uri = filePathToUri(absolutePath)
  const line = input.line ?? 1
  const character = input.character ?? 1
  // 1-based → 0-based
  const position = { line: line - 1, character: character - 1 }

  switch (input.operation) {
    case "goToDefinition":
      return { method: "textDocument/definition", params: { textDocument: { uri }, position } }
    case "findReferences":
      return {
        method: "textDocument/references",
        params: { textDocument: { uri }, position, context: { includeDeclaration: true } },
      }
    case "hover":
      return { method: "textDocument/hover", params: { textDocument: { uri }, position } }
    case "documentSymbol":
      return { method: "textDocument/documentSymbol", params: { textDocument: { uri } } }
    case "workspaceSymbol":
      return { method: "workspace/symbol", params: { query: input.query ?? "" } }
    case "goToImplementation":
      return { method: "textDocument/implementation", params: { textDocument: { uri }, position } }
    case "prepareCallHierarchy":
      return {
        method: "textDocument/prepareCallHierarchy",
        params: { textDocument: { uri }, position },
      }
    case "incomingCalls":
      // 第一步：prepareCallHierarchy（第二步在 execute 内发送）
      return {
        method: "textDocument/prepareCallHierarchy",
        params: { textDocument: { uri }, position },
      }
    case "outgoingCalls":
      return {
        method: "textDocument/prepareCallHierarchy",
        params: { textDocument: { uri }, position },
      }
  }
}

// ============================================================================
// 格式化器（适配自 langcli formatters.ts，简化版）
// ============================================================================

/** URI → 文件路径（去除 file:// 前缀，解码 percent-encoding）。 */
function uriToFilePath(uri: string): string {
  let filePath = uri.replace(/^file:\/\//, "")
  // Windows: file:///C:/path → /C:/path，去除前导斜杠
  if (/^\/[A-Za-z]:/.test(filePath)) {
    filePath = filePath.slice(1)
  }
  try {
    return decodeURIComponent(filePath)
  } catch {
    return filePath
  }
}

/** 文件路径格式化为相对路径（若更短且不以 ../../ 开头）。 */
function formatUri(uri: string | undefined, cwd?: string): string {
  if (!uri) return "<unknown location>"
  let filePath = uriToFilePath(uri)
  if (cwd) {
    const rel = path.relative(cwd, filePath).replace(/\\/g, "/")
    if (rel.length < filePath.length && !rel.startsWith("../../")) {
      return rel
    }
  }
  return filePath.replace(/\\/g, "/")
}

/** Location 格式化为 `path:line:character`。 */
function formatLocation(loc: Location, cwd?: string): string {
  const filePath = formatUri(loc.uri, cwd)
  return `${filePath}:${loc.range.start.line + 1}:${loc.range.start.character + 1}`
}

/** LocationLink → Location（统一处理）。 */
function locationLinkToLocation(link: LocationLink): Location {
  return {
    uri: link.targetUri,
    range: link.targetSelectionRange || link.targetRange,
  }
}

/** 是否为 LocationLink。 */
function isLocationLink(item: Location | LocationLink): item is LocationLink {
  return "targetUri" in item
}

/** SymbolKind → 可读字符串。 */
function symbolKindToString(kind: SymbolKind): string {
  const names: Record<number, string> = {
    1: "File", 2: "Module", 3: "Namespace", 4: "Package", 5: "Class",
    6: "Method", 7: "Property", 8: "Field", 9: "Constructor", 10: "Enum",
    11: "Interface", 12: "Function", 13: "Variable", 14: "Constant", 15: "String",
    16: "Number", 17: "Boolean", 18: "Array", 19: "Object", 20: "Key",
    21: "Null", 22: "EnumMember", 23: "Struct", 24: "Event", 25: "Operator", 26: "TypeParameter",
  }
  return names[kind] ?? "Unknown"
}

/** 提取 MarkupContent/MarkedString/MarkedString[] 的文本。 */
function extractMarkupText(contents: Hover["contents"]): string {
  if (Array.isArray(contents)) {
    return contents
      .map((item) => (typeof item === "string" ? item : item.value))
      .join("\n\n")
  }
  if (typeof contents === "string") return contents
  if ("kind" in contents) return contents.value
  return contents.value
}

/** 按操作类型格式化结果。返回 { formatted, resultCount, fileCount }。 */
function formatResult(
  operation: typeof LspInput.Type["operation"],
  result: unknown,
  cwd?: string,
): { formatted: string; resultCount: number; fileCount: number } {
  switch (operation) {
    case "goToDefinition":
    case "goToImplementation": {
      const raw = Array.isArray(result) ? result : result ? [result] : []
      const locations = raw.map((item: Location | LocationLink) =>
        isLocationLink(item) ? locationLinkToLocation(item) : item,
      )
      const valid = locations.filter((l: Location) => l && l.uri)
      if (valid.length === 0) {
        return {
          formatted: "No definition found. The cursor may not be on a symbol, or the definition is in an external library not indexed by the LSP server.",
          resultCount: 0,
          fileCount: 0,
        }
      }
      if (valid.length === 1) {
        return { formatted: `Defined in ${formatLocation(valid[0]!, cwd)}`, resultCount: 1, fileCount: 1 }
      }
      const list = valid.map((l: Location) => `  ${formatLocation(l, cwd)}`).join("\n")
      return {
        formatted: `Found ${valid.length} definitions:\n${list}`,
        resultCount: valid.length,
        fileCount: new Set(valid.map((l: Location) => l.uri)).size,
      }
    }
    case "findReferences": {
      const locations = (result as Location[]) || []
      const valid = locations.filter((l) => l && l.uri)
      if (valid.length === 0) {
        return { formatted: "No references found.", resultCount: 0, fileCount: 0 }
      }
      const byFile = new Map<string, Location[]>()
      for (const loc of valid) {
        const key = formatUri(loc.uri, cwd)
        const arr = byFile.get(key) ?? []
        arr.push(loc)
        byFile.set(key, arr)
      }
      const lines = [`Found ${valid.length} references across ${byFile.size} files:`]
      for (const [file, locs] of byFile) {
        lines.push(`\n${file}:`)
        for (const loc of locs) {
          lines.push(`  Line ${loc.range.start.line + 1}:${loc.range.start.character + 1}`)
        }
      }
      return {
        formatted: lines.join("\n"),
        resultCount: valid.length,
        fileCount: byFile.size,
      }
    }
    case "hover": {
      const hover = result as Hover | null
      if (!hover) {
        return { formatted: "No hover information available.", resultCount: 0, fileCount: 0 }
      }
      const content = extractMarkupText(hover.contents)
      if (hover.range) {
        const line = hover.range.start.line + 1
        const char = hover.range.start.character + 1
        return { formatted: `Hover info at ${line}:${char}:\n\n${content}`, resultCount: 1, fileCount: 1 }
      }
      return { formatted: content, resultCount: 1, fileCount: 1 }
    }
    case "documentSymbol": {
      const symbols = (result as (DocumentSymbol | SymbolInformation)[]) || []
      if (symbols.length === 0) {
        return { formatted: "No symbols found in document.", resultCount: 0, fileCount: 0 }
      }
      // 检测格式：DocumentSymbol 有 range，SymbolInformation 有 location
      const isDocSymbol = symbols.length > 0 && "range" in symbols[0]!
      if (!isDocSymbol) {
        // SymbolInformation[] → 复用 workspaceSymbol 格式化
        return formatWorkspaceSymbols(symbols as SymbolInformation[], cwd)
      }
      const lines: string[] = ["Document symbols:"]
      for (const sym of symbols as DocumentSymbol[]) {
        lines.push(...formatDocumentSymbolNode(sym, 0))
      }
      const count = countSymbols(symbols as DocumentSymbol[])
      return { formatted: lines.join("\n"), resultCount: count, fileCount: 1 }
    }
    case "workspaceSymbol": {
      const symbols = (result as SymbolInformation[]) || []
      return formatWorkspaceSymbols(symbols, cwd)
    }
    case "prepareCallHierarchy": {
      const items = (result as CallHierarchyItem[]) || []
      if (items.length === 0) {
        return { formatted: "No call hierarchy item found at this position.", resultCount: 0, fileCount: 0 }
      }
      if (items.length === 1) {
        return { formatted: `Call hierarchy item: ${formatCallItem(items[0]!, cwd)}`, resultCount: 1, fileCount: 1 }
      }
      const lines = [`Found ${items.length} call hierarchy items:`]
      for (const item of items) lines.push(`  ${formatCallItem(item, cwd)}`)
      return { formatted: lines.join("\n"), resultCount: items.length, fileCount: new Set(items.map((i) => i.uri)).size }
    }
    case "incomingCalls": {
      const calls = (result as CallHierarchyIncomingCall[]) || []
      if (calls.length === 0) {
        return { formatted: "No incoming calls found (nothing calls this function).", resultCount: 0, fileCount: 0 }
      }
      const lines = [`Found ${calls.length} incoming calls:`]
      const byFile = new Map<string, CallHierarchyIncomingCall[]>()
      for (const call of calls) {
        if (!call.from) continue
        const key = formatUri(call.from.uri, cwd)
        const arr = byFile.get(key) ?? []
        arr.push(call)
        byFile.set(key, arr)
      }
      for (const [file, fileCalls] of byFile) {
        lines.push(`\n${file}:`)
        for (const call of fileCalls) {
          const kind = symbolKindToString(call.from.kind)
          const line = call.from.range.start.line + 1
          let callLine = `  ${call.from.name} (${kind}) - Line ${line}`
          if (call.fromRanges?.length) {
            const sites = call.fromRanges.map((r) => `${r.start.line + 1}:${r.start.character + 1}`).join(", ")
            callLine += ` [calls at: ${sites}]`
          }
          lines.push(callLine)
        }
      }
      return { formatted: lines.join("\n"), resultCount: calls.length, fileCount: byFile.size }
    }
    case "outgoingCalls": {
      const calls = (result as CallHierarchyOutgoingCall[]) || []
      if (calls.length === 0) {
        return { formatted: "No outgoing calls found (this function calls nothing).", resultCount: 0, fileCount: 0 }
      }
      const lines = [`Found ${calls.length} outgoing calls:`]
      const byFile = new Map<string, CallHierarchyOutgoingCall[]>()
      for (const call of calls) {
        if (!call.to) continue
        const key = formatUri(call.to.uri, cwd)
        const arr = byFile.get(key) ?? []
        arr.push(call)
        byFile.set(key, arr)
      }
      for (const [file, fileCalls] of byFile) {
        lines.push(`\n${file}:`)
        for (const call of fileCalls) {
          const kind = symbolKindToString(call.to.kind)
          const line = call.to.range.start.line + 1
          let callLine = `  ${call.to.name} (${kind}) - Line ${line}`
          if (call.fromRanges?.length) {
            const sites = call.fromRanges.map((r) => `${r.start.line + 1}:${r.start.character + 1}`).join(", ")
            callLine += ` [called from: ${sites}]`
          }
          lines.push(callLine)
        }
      }
      return { formatted: lines.join("\n"), resultCount: calls.length, fileCount: byFile.size }
    }
  }
}

/** 格式化 workspaceSymbol / documentSymbol(SymbolInformation 格式)。 */
function formatWorkspaceSymbols(
  symbols: SymbolInformation[],
  cwd?: string,
): { formatted: string; resultCount: number; fileCount: number } {
  const valid = symbols.filter((s) => s && s.location && s.location.uri)
  if (valid.length === 0) {
    return { formatted: "No symbols found.", resultCount: 0, fileCount: 0 }
  }
  const lines = [`Found ${valid.length} symbol${valid.length === 1 ? "" : "s"}:`]
  const byFile = new Map<string, SymbolInformation[]>()
  for (const sym of valid) {
    const key = formatUri(sym.location.uri, cwd)
    const arr = byFile.get(key) ?? []
    arr.push(sym)
    byFile.set(key, arr)
  }
  for (const [file, syms] of byFile) {
    lines.push(`\n${file}:`)
    for (const sym of syms) {
      const kind = symbolKindToString(sym.kind)
      const line = sym.location.range.start.line + 1
      let symLine = `  ${sym.name} (${kind}) - Line ${line}`
      if (sym.containerName) symLine += ` in ${sym.containerName}`
      lines.push(symLine)
    }
  }
  return {
    formatted: lines.join("\n"),
    resultCount: valid.length,
    fileCount: new Set(valid.map((s) => s.location.uri)).size,
  }
}

/** 递归格式化 DocumentSymbol 节点（带缩进）。 */
function formatDocumentSymbolNode(symbol: DocumentSymbol, indent: number): string[] {
  const lines: string[] = []
  const prefix = "  ".repeat(indent)
  const kind = symbolKindToString(symbol.kind)
  let line = `${prefix}${symbol.name} (${kind})`
  if (symbol.detail) line += ` ${symbol.detail}`
  line += ` - Line ${symbol.range.start.line + 1}`
  lines.push(line)
  if (symbol.children?.length) {
    for (const child of symbol.children) {
      lines.push(...formatDocumentSymbolNode(child, indent + 1))
    }
  }
  return lines
}

/** 递归计数 DocumentSymbol（含子节点）。 */
function countSymbols(symbols: DocumentSymbol[]): number {
  let count = symbols.length
  for (const sym of symbols) {
    if (sym.children?.length) count += countSymbols(sym.children)
  }
  return count
}

/** 格式化 CallHierarchyItem。 */
function formatCallItem(item: CallHierarchyItem, cwd?: string): string {
  const filePath = formatUri(item.uri, cwd)
  const kind = symbolKindToString(item.kind)
  let result = `${item.name} (${kind}) - ${filePath}:${item.range.start.line + 1}`
  if (item.detail) result += ` [${item.detail}]`
  return result
}

// ============================================================================
// execute — 工具主逻辑
// ============================================================================

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, SandboxService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)

    // 位置操作校验：line/character 必填
    if (POSITION_OPERATIONS.has(input.operation)) {
      if (input.line === undefined || input.character === undefined) {
        return yield* Effect.fail(
          ToolError.validation(
            name,
            `Operation '${input.operation}' requires both 'line' and 'character' (1-based)`,
          ),
        )
      }
    }

    // 解析文件绝对路径（沙箱校验）
    const absolutePath = yield* guardPathWithSandbox(input.filePath, ctx, "read", name)

    // 获取 LspManagerService（可选依赖，优雅降级）
    const managerOption = yield* Effect.serviceOption(LspManagerService)
    if (Option.isNone(managerOption)) {
      return textResult(
        "LSP server manager not available. Provide LspManagerLive Layer to enable LSP operations.",
        { isError: true, metadata: { operation: input.operation, reason: "no_manager" } },
      )
    }
    const manager = managerOption.value

    // 确保文件已 didOpen（若未打开则读取内容并发送 didOpen）
    const isOpen = yield* manager.isFileOpen(absolutePath)
    if (!isOpen) {
      // stat 检查文件大小（失败则降级为空内容，某些 LSP server 可处理）
      // Effect.option 将错误转为 Option.none()，清空错误通道
      const statOption = yield* Effect.tryPromise(() => fsPromises.stat(absolutePath)).pipe(
        Effect.option,
      )
      if (Option.isSome(statOption) && statOption.value.size > MAX_LSP_FILE_SIZE_BYTES) {
        return textResult(
          `File too large for LSP analysis (${Math.ceil(statOption.value.size / 1_000_000)}MB exceeds 10MB limit)`,
          { isError: true, metadata: { operation: input.operation } },
        )
      }
      const content = Option.isSome(statOption)
        ? yield* Effect.tryPromise({
            try: () => fsPromises.readFile(absolutePath, "utf8"),
            catch: (err) =>
              ToolError.execution(name, `Unable to read ${absolutePath}: ${String(err)}`, err),
          })
        : ""
      // didOpen 失败则直接返回错误（不阻塞工具主流程的 LSP 请求）
      yield* manager.openFile(absolutePath, content).pipe(
        Effect.mapError((err) =>
          ToolError.execution(name, `Failed to open file in LSP server: ${err.message}`, err),
        ),
      )
    }

    // 构建 LSP method + params
    const { method, params } = getMethodAndParams(input, absolutePath)

    // 发送请求
    let result = yield* manager.sendRequest(absolutePath, method, params).pipe(
      Effect.mapError((err) =>
        ToolError.execution(name, `LSP ${input.operation} failed: ${err.message}`, err),
      ),
    )

    // server 不可用（语言不支持 / server 未启动）→ 明确提示
    if (result === undefined) {
      const ext = path.extname(absolutePath)
      return textResult(
        `No LSP server available for file type: ${ext}. Install the corresponding language server (e.g. typescript-language-server for .ts) and ensure it is in PATH.`,
        { isError: true, metadata: { operation: input.operation, reason: "no_server", ext } },
      )
    }

    // incomingCalls / outgoingCalls 两步：先 prepareCallHierarchy，再用结果发第二步
    if (input.operation === "incomingCalls" || input.operation === "outgoingCalls") {
      const callItems = result as CallHierarchyItem[]
      if (!callItems || callItems.length === 0) {
        return textResult("No call hierarchy item found at this position", {
          metadata: { operation: input.operation, resultCount: 0 },
        })
      }
      const callMethod =
        input.operation === "incomingCalls"
          ? "callHierarchy/incomingCalls"
          : "callHierarchy/outgoingCalls"
      result = yield* manager.sendRequest(absolutePath, callMethod, { item: callItems[0] }).pipe(
        Effect.mapError((err) =>
          ToolError.execution(name, `LSP ${input.operation} failed: ${err.message}`, err),
        ),
      )
      if (result === undefined) result = []
    }

    // 格式化结果
    const cwd = ctx.workdir ?? process.cwd()
    const { formatted, resultCount, fileCount } = formatResult(input.operation, result, cwd)

    return textResult(formatted, {
      metadata: {
        operation: input.operation,
        filePath: input.filePath,
        resultCount,
        fileCount,
      },
    })
  })
}

// ============================================================================
// LspTool — ToolDefinition (V1)
// ============================================================================

export const LspTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(LspInput),
  execute,
  // LSP 操作均为只读（不修改文件系统）
  isConcurrencySafe: () => true,
  isReadOnly: () => true,
  isDestructive: () => false,
  maxResultSizeChars: 100_000,
  getActivityDescription: (input) => {
    const op = (input as Record<string, unknown>)?.operation
    return op ? `LSP ${String(op)}` : null
  },
}

// ============================================================================
// LspToolV2 — ToolV2 (V2 opaque 工具，Task 16 模式)
// ============================================================================

/**
 * LSP 工具 V2 实例（opaque ToolV2）。
 *
 * 通过 makeV2FromLegacy 包装 V1 execute，集成 ManagedFiles（LSP 结果可能较大，
 * 如 findReferences 返回大量位置时 output 超过 100KB 阈值则写入 Managed File）。
 */
export const LspToolV2: ToolV2<typeof LspInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: LspInput,
  execute,
  managedFiles: true,
})
