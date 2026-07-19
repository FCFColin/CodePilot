import { Effect, Layer, Ref } from "effect"
import { CommandService } from "./service"
import {
  CommandDef,
  CommandError,
  CommandResult,
  continueResult,
  exitResult,
  validateCommandName,
} from "./types"
import { LLMProviderRegistry } from "../provider"
import { MemoryService } from "../memory"

/**
 * CommandService Live 实现。
 *
 * 状态：Effect Ref<Map<string, CommandDef>>。同一 runtime 内共享。
 * 注册幂等：同名覆盖。
 *
 * 注：别名（aliases）反向映射存在独立 Map，使 `dispatch` 可按别名查找。
 */
export const CommandRegistryLive = Layer.effect(
  CommandService,
  Effect.gen(function* () {
    const cmdsRef = yield* Ref.make<Map<string, CommandDef>>(new Map())
    const aliasRef = yield* Ref.make<Map<string, string>>(new Map())

    const findByNameOrAlias = (name: string): Effect.Effect<CommandDef, CommandError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(cmdsRef)
        const aliasMap = yield* Ref.get(aliasRef)
        const resolved = map.get(name) ?? map.get(aliasMap.get(name) ?? "")
        if (!resolved) {
          return yield* Effect.fail(CommandError.notFound(name))
        }
        return resolved
      })

    return CommandService.of({
      register: (cmd: CommandDef) =>
        Effect.gen(function* () {
          if (!validateCommandName(cmd.name)) {
            return yield* Effect.fail(
              CommandError.registration(cmd.name, `Invalid command name: ${cmd.name}`),
            )
          }
          yield* Ref.update(cmdsRef, (map) => {
            const next = new Map(map)
            next.set(cmd.name, cmd)
            return next
          })
          // 同步注册别名反向映射
          if (cmd.aliases) {
            yield* Ref.update(aliasRef, (map) => {
              const next = new Map(map)
              for (const alias of cmd.aliases!) {
                next.set(alias, cmd.name)
              }
              return next
            })
          }
        }),

      unregister: (name: string) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(cmdsRef)
          const cmd = map.get(name)
          yield* Ref.update(cmdsRef, (m) => {
            if (!m.has(name)) return m
            const next = new Map(m)
            next.delete(name)
            return next
          })
          if (cmd?.aliases) {
            yield* Ref.update(aliasRef, (m) => {
              const next = new Map(m)
              for (const alias of cmd.aliases!) next.delete(alias)
              return next
            })
          }
        }),

      get: findByNameOrAlias,

      list: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(cmdsRef)
          return Array.from(map.values())
        }),

      dispatch: (name: string, args = "") =>
        Effect.gen(function* () {
          const cmd = yield* findByNameOrAlias(name)
          return yield* cmd.handler(args).pipe(
            Effect.catchAll((err: CommandError) =>
              Effect.fail(CommandError.execution(name, err.message, err)),
            ),
          )
        }),
    })
  }),
)

// ---------------------------------------------------------------------------
// 内置命令（迁移自 Python src/codepilot/commands/）
// ---------------------------------------------------------------------------

/**
 * 基础命令（迁移自 Python basic.py BasicCommands）。
 *
 * 仅移植不依赖外部 Service 的命令（quit/exit/help/clear/mode/code/ask/debug）。
 * 依赖外部 Service 的命令（undo/agent：依赖 git_manager / agent_registry）暂以
 * 占位形式注册，待对应 Service 迁移完成后由调用方在 BuiltinCommandsLayer 之外
 * 追加注册。
 */
const basicCommands: ReadonlyArray<CommandDef> = [
  {
    name: "quit",
    description: "退出 REPL",
    aliases: ["exit"],
    handler: () => Effect.succeed(exitResult("再见！")),
  },
  {
    name: "help",
    description: "显示帮助信息",
    handler: () =>
      Effect.succeed(
        continueResult(
          [
          "可用命令：",
          "  /help              显示本帮助",
          "  /quit | /exit      退出",
          "  /clear             清空对话历史",
          "  /history           显示对话历史",
          "  /code              切换到编码模式（全部工具可用）",
          "  /ask               切换到问答模式（仅只读工具）",
          "  /mode [code|ask|plan]  查看/切换 Agent 模式",
          "  /model [name]      查看/切换当前模型",
          "  /provider [name]   查看/切换当前 provider",
          "  /debug [on|off]    切换调试模式",
          ].join("\n"),
        ),
      ),
  },
  {
    name: "clear",
    description: "清空对话历史",
    handler: () => Effect.succeed(continueResult("对话历史已清空")),
  },
  {
    name: "history",
    description: "显示对话历史",
    handler: () => Effect.succeed(continueResult("（历史展示待 ContextService 接入）")),
  },
  {
    name: "code",
    description: "切换到编码模式（全部工具可用）",
    handler: () =>
      Effect.succeed(continueResult("已切换到编码模式。全部工具可用。")),
  },
  {
    name: "ask",
    description: "切换到问答模式（仅只读工具）",
    handler: () =>
      Effect.succeed(
        continueResult("已切换到问答模式。仅只读工具可用。使用 /code 恢复。"),
      ),
  },
  {
    name: "mode",
    description: "查看或切换 Agent 模式（code|ask|plan）",
    handler: (args) => {
      const mode = args.trim().toLowerCase()
      if (!mode) {
        return Effect.succeed(
          continueResult(
            "使用 /code 编码模式, /ask 问答模式, /mode plan 计划模式",
          ),
        )
      }
      if (mode === "plan") {
        return Effect.succeed(
          continueResult("已切换到计划模式。仅只读工具可用。使用 /code 恢复。"),
        )
      }
      if (mode === "ask" || mode === "code" || mode === "act") {
        return Effect.succeed(continueResult(`已切换到 ${mode} 模式。`))
      }
      return Effect.fail(CommandError.argument("mode", `未知模式 '${mode}'。支持: code, ask, plan`))
    },
  },
  {
    name: "debug",
    description: "切换调试模式（on|off）",
    handler: (args) => {
      const sub = args.trim().toLowerCase()
      if (sub === "on") return Effect.succeed(continueResult("Debug mode enabled"))
      if (sub === "off") return Effect.succeed(continueResult("Debug mode disabled"))
      return Effect.succeed(continueResult("用法: /debug [on|off]"))
    },
  },
]

/**
 * 占位命令（依赖尚未迁移的 Service）。
 *
 * 迁移自 Python：mcp.py / memory.py / plan.py / provider.py / security.py /
 * session.py / worktree.py。这些命令的业务逻辑依赖 mcp_manager / memory_manager /
 * PlanTool / config / approval / session_storage / git_manager 等尚未迁移到 TS 的
 * 模块。此处仅注册命令骨架（name + description + 占位 handler），保证命令枚举
 * 与 Python 一致；具体 handler 在依赖 Service 迁移完成后替换。
 */
const placeholderCommands: ReadonlyArray<CommandDef> = [
  {
    name: "mcp",
    description: "MCP 服务器管理（status/connect/disconnect/reconnect/list）",
    handler: () =>
      Effect.succeed(continueResult("（/mcp 待 MCPService 迁移后启用）")),
  },
  {
    name: "memory",
    description: "管理跨会话记忆（list | add <text> | clear | export）",
    handler: (args) =>
      Effect.gen(function* () {
        const svc = yield* MemoryService
        const trimmed = args.trim()
        // 默认 list（空字符串时 || 确保回退到 "list"）
        const sub = trimmed.split(/\s+/, 1)[0]?.toLowerCase() || "list"

        if (sub === "list") {
          // T8.3: /memory list 调用 renderMarkdown 输出人类可读 Markdown
          const markdown = yield* svc.renderMarkdown().pipe(
            Effect.mapError((err) =>
              CommandError.execution("memory", err.message, err),
            ),
          )
          return continueResult(markdown)
        }

        if (sub === "add") {
          const content = trimmed.slice(3).trim()
          if (!content) {
            return yield* Effect.fail(
              CommandError.argument("memory", "用法: /memory add <text>"),
            )
          }
          yield* svc.add(content, content).pipe(
            Effect.mapError((err) =>
              CommandError.execution("memory", err.message, err),
            ),
          )
          return continueResult(`Memory saved: ${content}`)
        }

        if (sub === "clear") {
          yield* svc.clear().pipe(
            Effect.mapError((err) =>
              CommandError.execution("memory", err.message, err),
            ),
          )
          return continueResult("All memories cleared.")
        }

        if (sub === "export") {
          // T8.1: 导出为 memories.json 格式
          const json = yield* svc.exportToJson().pipe(
            Effect.mapError((err) =>
              CommandError.execution("memory", err.message, err),
            ),
          )
          return continueResult(json)
        }

        return yield* Effect.fail(
          CommandError.argument(
            "memory",
            "未知子命令。支持: /memory list | /memory add <text> | /memory clear | /memory export",
          ),
        )
      }),
  },
  {
    name: "plan",
    description: "显示当前执行计划",
    handler: () =>
      Effect.succeed(continueResult("（/plan 待 PlanTool 迁移后启用）")),
  },
  {
    name: "model",
    description: "查看或切换当前模型",
    handler: (args) =>
      Effect.gen(function* () {
        const registry = yield* LLMProviderRegistry
        const trimmed = args.trim()
        if (!trimmed) {
          const state = yield* registry.getState()
          return continueResult(
            `当前 provider: ${state.provider}\n当前模型: ${state.model}\n用法: /model <模型名>`,
          )
        }
        yield* registry.setModel(trimmed)
        return continueResult(`模型已切换至: ${trimmed}`)
      }),
  },
  {
    name: "provider",
    description: "查看或切换 provider",
    handler: (args) =>
      Effect.gen(function* () {
        const registry = yield* LLMProviderRegistry
        const trimmed = args.trim()
        if (!trimmed) {
          const state = yield* registry.getState()
          return continueResult(`当前 provider: ${state.provider}\n用法: /provider <provider名>`)
        }
        yield* registry.setActive(trimmed).pipe(
          Effect.mapError((err) => CommandError.execution("provider", err.reason)),
        )
        return continueResult(`provider 已切换至: ${trimmed}`)
      }),
  },
  {
    name: "providers",
    description: "列出所有已配置的 provider",
    handler: () =>
      Effect.gen(function* () {
        const registry = yield* LLMProviderRegistry
        const names = yield* registry.list()
        return continueResult(`已配置的 provider (${names.length} 个):\n${names.map((n) => `  - ${n}`).join("\n")}`)
      }),
  },
  {
    name: "approve",
    description: "切换 YOLO 模式",
    handler: () =>
      Effect.succeed(continueResult("（/approve 待 ApprovalService 迁移后启用）")),
  },
  {
    name: "sessions",
    description: "列出最近会话",
    handler: () =>
      Effect.succeed(continueResult("（/sessions 待 SessionService 迁移后启用）")),
  },
  {
    name: "export",
    description: "导出当前会话到文件（markdown | json）",
    handler: () =>
      Effect.succeed(continueResult("（/export 待 SessionExporter 迁移后启用）")),
  },
  {
    name: "rollback",
    description: "回退到指定轮次",
    handler: () =>
      Effect.succeed(continueResult("（/rollback 待 UndoTracker 迁移后启用）")),
  },
  {
    name: "worktree",
    description: "Git worktree 隔离管理（create/list/switch/delete）",
    handler: () =>
      Effect.succeed(continueResult("（/worktree 待 GitManager 迁移后启用）")),
  },
  {
    name: "goal",
    description: "Goal Mode 持续自动执行",
    handler: () =>
      Effect.succeed(continueResult("（/goal 待 GoalLoop 迁移后启用）")),
  },
]

/** 全部内置命令（基础 + 占位）。 */
export const builtinCommands: ReadonlyArray<CommandDef> = [
  ...basicCommands,
  ...placeholderCommands,
]

/**
 * BuiltinCommandsLayer — 在 CommandRegistryLive 之上注册所有内置命令。
 *
 * 用法：`Effect.provide(program, Layer.merge(CommandRegistryLive, BuiltinCommandsLayer))`
 * 或先 CommandRegistryLive 再 BuiltinCommandsLayer（后者依赖前者）。
 */
export const BuiltinCommandsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const svc = yield* CommandService
    for (const cmd of builtinCommands) {
      yield* svc.register(cmd)
    }
  }),
)

/**
 * 便利组合：Registry + 所有内置命令一次性提供。
 * 用于测试与简单运行时；生产环境可分别组合以插入自定义命令。
 */
export const CommandRegistryWithBuiltins = Layer.provideMerge(
  BuiltinCommandsLayer,
  CommandRegistryLive,
)
