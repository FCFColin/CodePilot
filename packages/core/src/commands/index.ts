/**
 * Commands 模块入口。
 *
 * 架构（迁移自 Python src/codepilot/commands/）：
 * - `types.ts`     — CommandDef, CommandResult, CommandError, 验证器
 * - `service.ts`   — CommandService Context.Tag + Interface
 * - `registry.ts` — CommandRegistryLive Layer + 内置命令 + BuiltinCommandsLayer
 *
 * ADR-024 (全盘 Effect-TS)：所有命令 I/O 走 Effect。
 *
 * Python 中 9 个 Commands 类 (BasicCommands/DebugCommands/MCPCommands/
 * MemoryCommands/PlanCommands/ProviderCommands/SecurityCommands/
 * SessionCommands/WorktreeCommands) 在 TS 中统一为 CommandDef 数据结构，
 * 通过 CommandService 注册中心管理，依赖通过 Effect context 注入。
 */

export * from "./types"
export * from "./service"
export {
  CommandRegistryLive,
  BuiltinCommandsLayer,
  CommandRegistryWithBuiltins,
  builtinCommands,
} from "./registry"
