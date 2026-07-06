import { Effect } from "effect"
import { ToolRegistryService } from "../service"
import { BashTool } from "./bash"
import { EditTool } from "./edit"
import { FetchTool } from "./fetch"
import { GlobTool } from "./glob"
import { GrepTool } from "./grep"
import { ReadTool } from "./read"
import { WriteTool } from "./write"

/**
 * Built-in tools index. Each tool is a ToolService value registered with
 * the registry. The BuiltinToolsLayer wires them all up.
 */

export const allBuiltins = [
  BashTool,
  EditTool,
  FetchTool,
  GlobTool,
  GrepTool,
  ReadTool,
  WriteTool,
] as const

export { BashTool } from "./bash"
export { EditTool } from "./edit"
export { FetchTool } from "./fetch"
export { GlobTool } from "./glob"
export { GrepTool } from "./grep"
export { ReadTool } from "./read"
export { WriteTool } from "./write"

/**
 * Layer that registers every built-in tool against ToolRegistryService.
 * Compose with ToolRegistryLive to get a runtime that exposes all built-ins.
 */
import { Layer } from "effect"

export const BuiltinToolsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* ToolRegistryService
    for (const tool of allBuiltins) {
      yield* registry.register(tool)
    }
  }),
)