// keymap.ts - 键位映射 + dispatchCommand (ADR-023 FFI 路径骨架)
// 对应 CodePilot packages/tui/src/keymap.tsx (精简版, 不依赖 @opentui/keymap)
// 设计原则:
// - 30 个 palette 命令 (DisplayManager 11 个 Commands 类映射 + 扩展)
// - 11 个 input 命令 (输入栏光标/编辑/提交)
// - dispatchCommand(name): 按命令名调用注册的 handler
// - 命令注册通过 registerCommand / useBindings (与 CodePilot 接口对齐)
// - 不引入 @opentui/keymap (避免引入未声明依赖, 后续 Phase 4.x 可升级)

import { createSignal, createMemo, type Accessor } from "solid-js"
import { createStore, produce } from "solid-js/store"

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export const LEADER_TOKEN = "leader"
export const CODEPILOT_BASE_MODE = "base"
export const COMMAND_PALETTE_COMMAND = "command.palette.show"
export const CODEPILOT_MODE_KEY = "codepilot.mode"

// ---------------------------------------------------------------------------
// 命令类型 (对应 CodePilot keymap.tsx 的 Command 类型)
// ---------------------------------------------------------------------------

export type CommandCategory =
  | "System"
  | "Session"
  | "Workspace"
  | "Agent"
  | "Provider"
  | "Input"

export interface Command {
  /** 命令名 (如 "session.list") */
  readonly name: string
  /** 显示标题 */
  readonly title: string
  /** 分类 */
  readonly category: CommandCategory
  /** Slash 命令名 (如 "sessions") */
  readonly slashName?: string
  /** Slash 别名 */
  readonly slashAliases?: string[]
  /** 是否在面板中隐藏 */
  readonly hidden?: boolean
  /** 是否建议 (用于排序) */
  readonly suggested?: boolean
  /** 是否启用 (运行时判断) */
  readonly enabled?: () => boolean
  /** 执行 */
  readonly run: () => void | Promise<void>
  /** 命名空间 (默认 "palette") */
  readonly namespace?: string
}

// ---------------------------------------------------------------------------
// 30 个 Palette 命令 (对应 DisplayManager 11 个 Commands 类映射 + 扩展)
// 命名规则: <scope>.<action> (与 CodePilot 对齐)
//
// 来源映射 (Python DisplayManager):
// - BasicCommands (5): /help /clear /stats /config /history
// - GoalCommands (2): /goal /endgoal
// - DebugCommands (3): /debug /inspect /prof
// - McpCommands (3): /mcp /mcp-list /mcp-reload
// - MemoryCommands (3): /memory /forget /remember
// - PlanCommands (2): /plan /plan-show
// 扩展 (12): session/model/agent/theme/workspace/app/permission/docs 等
// ---------------------------------------------------------------------------

export const PALETTE_COMMANDS: ReadonlyArray<Omit<Command, "run"> & { run: () => void }> = [
  // --- 来自 DisplayManager.BasicCommands (5) ---
  { name: "help.show", title: "Help", category: "System", slashName: "help", run: () => {} },
  { name: "session.new", title: "New session", category: "Session", slashName: "new", slashAliases: ["clear"], run: () => {} },
  { name: "codepilot.status", title: "View status", category: "System", slashName: "stats", run: () => {} },
  { name: "codepilot.config", title: "View config", category: "System", slashName: "config", run: () => {} },
  { name: "session.history", title: "View history", category: "Session", slashName: "history", run: () => {} },
  // --- 来自 GoalCommands (2) ---
  { name: "goal.start", title: "Start goal mode", category: "Session", slashName: "goal", run: () => {} },
  { name: "goal.end", title: "End goal mode", category: "Session", slashName: "endgoal", run: () => {} },
  // --- 来自 DebugCommands (3) ---
  { name: "codepilot.debug", title: "View debug info", category: "System", slashName: "debug", run: () => {} },
  { name: "codepilot.inspect", title: "Inspect session", category: "System", slashName: "inspect", run: () => {} },
  { name: "codepilot.profile", title: "Profile session", category: "System", slashName: "prof", run: () => {} },
  // --- 来自 McpCommands (3) ---
  { name: "mcp.list", title: "Toggle MCPs", category: "Agent", slashName: "mcps", slashAliases: ["mcp"], run: () => {} },
  { name: "mcp.reload", title: "Reload MCP servers", category: "Agent", slashName: "mcp-reload", run: () => {} },
  { name: "mcp.inspect", title: "Inspect MCP server", category: "Agent", slashName: "mcp-list", run: () => {} },
  // --- 来自 MemoryCommands (3) ---
  { name: "memory.show", title: "Show memory", category: "System", slashName: "memory", run: () => {} },
  { name: "memory.forget", title: "Forget memory entry", category: "System", slashName: "forget", run: () => {} },
  { name: "memory.remember", title: "Add memory entry", category: "System", slashName: "remember", run: () => {} },
  // --- 来自 PlanCommands (2) ---
  { name: "plan.create", title: "Create plan", category: "Session", slashName: "plan", run: () => {} },
  { name: "plan.show", title: "Show current plan", category: "Session", slashName: "plan-show", run: () => {} },
  // --- 扩展 (CodePilot 对齐, 12) ---
  { name: "command.palette.show", title: "Show command palette", category: "System", hidden: true, run: () => {} },
  { name: "session.list", title: "Switch session", category: "Session", slashName: "sessions", slashAliases: ["resume", "continue"], run: () => {} },
  { name: "model.list", title: "Switch model", category: "Agent", slashName: "models", slashAliases: ["mo"], run: () => {} },
  { name: "agent.list", title: "Switch agent", category: "Agent", slashName: "agents", run: () => {} },
  { name: "agent.cycle", title: "Agent cycle", category: "Agent", hidden: true, run: () => {} },
  { name: "variant.cycle", title: "Variant cycle", category: "Agent", run: () => {} },
  { name: "provider.connect", title: "Connect provider", category: "Provider", slashName: "connect", run: () => {} },
  { name: "theme.switch", title: "Switch theme", category: "System", slashName: "themes", run: () => {} },
  { name: "theme.switch_mode", title: "Switch theme mode", category: "System", run: () => {} },
  { name: "app.exit", title: "Exit the app", category: "System", slashName: "exit", slashAliases: ["quit", "q"], run: () => {} },
  { name: "permission.mode", title: "Toggle auto-approve", category: "System", run: () => {} },
  { name: "docs.open", title: "Open docs", category: "System", run: () => {} },
]

// ---------------------------------------------------------------------------
// 11 个 Input 命令 (输入栏编辑, CodePilot inputCommands 的精简子集)
// ---------------------------------------------------------------------------

export const INPUT_COMMANDS = [
  "input.move.left",
  "input.move.right",
  "input.move.up",
  "input.move.down",
  "input.line.home",
  "input.line.end",
  "input.backspace",
  "input.delete",
  "input.newline",
  "input.undo",
  "input.submit",
] as const

export type InputCommand = (typeof INPUT_COMMANDS)[number]

// ---------------------------------------------------------------------------
// Slash 命令条目 (对应 CodePilot CommandSlashEntry)
// ---------------------------------------------------------------------------

export interface CommandSlashEntry {
  readonly display: string
  readonly description?: string
  readonly aliases?: string[]
  readonly onSelect: () => void
}

// ---------------------------------------------------------------------------
// KeymapState (signal-based, 模拟 OpenTuiKeymap)
// ---------------------------------------------------------------------------

export interface KeymapState {
  /** 当前模式 (base / dialog / ...) */
  readonly mode: () => string
  /** 当前可达命令列表 */
  readonly commands: () => ReadonlyArray<Command>
  /** 派发命令 (按名查找并执行) */
  readonly dispatchCommand: (name: string) => void
  /** 注册命令 (运行时追加) */
  readonly registerCommands: (commands: ReadonlyArray<Command>) => () => void
  /** 推入模式栈 (modal 切换) */
  readonly pushMode: (mode: string) => () => void
  /** 设置任意键值数据 */
  readonly setData: (key: string, value: unknown) => void
  readonly getData: <T = unknown>(key: string) => T | undefined
}

export function createKeymapState(initialCommands: ReadonlyArray<Command> = PALETTE_COMMANDS): KeymapState {
  const [mode, setMode] = createSignal(CODEPILOT_BASE_MODE)
  const [data, setDataStore] = createStore<Record<string, unknown>>({
    [CODEPILOT_MODE_KEY]: CODEPILOT_BASE_MODE,
  })
  const [commands, setCommands] = createStore<Command[]>([...initialCommands])
  const modeStack: { id: symbol; mode: string }[] = []

  return {
    mode,
    commands: () => commands,
    dispatchCommand: (name) => {
      const cmd = commands.find((c) => c.name === name)
      if (!cmd) {
        // 未注册命令静默忽略 (与 OpenTuiKeymap 行为一致)
        return
      }
      if (cmd.enabled && !cmd.enabled()) return
      void cmd.run()
    },
    registerCommands: (newCommands) => {
      setCommands(
        produce((draft) => {
          for (const cmd of newCommands) {
            const existingIdx = draft.findIndex((c) => c.name === cmd.name)
            if (existingIdx >= 0) draft[existingIdx] = cmd
            else draft.push(cmd)
          }
        }),
      )
      return () => {
        setCommands(
          produce((draft) => {
            const names = new Set(newCommands.map((c) => c.name))
            for (let i = draft.length - 1; i >= 0; i--) {
              if (names.has(draft[i]!.name)) draft.splice(i, 1)
            }
          }),
        )
      }
    },
    pushMode: (newMode) => {
      const id = Symbol(newMode)
      modeStack.push({ id, mode: newMode })
      setMode(newMode)
      setDataStore(CODEPILOT_MODE_KEY, newMode)
      return () => {
        const idx = modeStack.findIndex((m) => m.id === id)
        if (idx === -1) return
        modeStack.splice(idx, 1)
        const prev = modeStack.at(-1)?.mode ?? CODEPILOT_BASE_MODE
        setMode(prev)
        setDataStore(CODEPILOT_MODE_KEY, prev)
      }
    },
    setData: (key, value) => setDataStore(key, value),
    getData: (key) => data[key] as T | undefined,
  }
}

// ---------------------------------------------------------------------------
// useBindings (对应 CodePilot keymap.tsx 的 useBindings hook)
// ---------------------------------------------------------------------------

/**
 * 在组件挂载时注册命令,卸载时移除。
 * 与 CodePilot useBindings 接口对齐 (方便后续替换为 @opentui/keymap/solid)。
 */
export function useBindings(
  keymap: KeymapState,
  input: () => {
    commands?: ReadonlyArray<Command>
    mode?: string
    enabled?: () => boolean
    bindings?: ReadonlyArray<{ command: string; keys: string }>
  },
): () => void {
  // 简化实现: 仅注册命令, 不处理按键绑定 (按键绑定归 Renderable 层)
  const commands = input().commands
  if (commands && commands.length > 0) {
    return keymap.registerCommands(commands)
  }
  return () => {}
}

// ---------------------------------------------------------------------------
// useCommandSlashes (派生 slash 命令列表, 对应 CodePilot keymap.tsx)
// ---------------------------------------------------------------------------

export function useCommandSlashes(keymap: KeymapState): Accessor<ReadonlyArray<CommandSlashEntry>> {
  const visibleCommands = createMemo(() =>
    keymap
      .commands()
      .filter((c) => c.hidden !== true && c.name !== COMMAND_PALETTE_COMMAND && typeof c.slashName === "string"),
  )

  return createMemo(() =>
    visibleCommands().map((cmd) => ({
      display: `/${cmd.slashName}`,
      description: cmd.title,
      aliases: Array.isArray(cmd.slashAliases)
        ? cmd.slashAliases.filter((a): a is string => typeof a === "string").map((a) => `/${a}`)
        : undefined,
      onSelect: () => keymap.dispatchCommand(cmd.name),
    })),
  )
}

// ---------------------------------------------------------------------------
// 命令分类工具
// ---------------------------------------------------------------------------

/** 计算命令总数 (PALETTE + INPUT) */
export function getCommandCount(): { palette: number; input: number; total: number } {
  return {
    palette: PALETTE_COMMANDS.length,
    input: INPUT_COMMANDS.length,
    total: PALETTE_COMMANDS.length + INPUT_COMMANDS.length,
  }
}

/** 按命名空间过滤命令 */
export function filterByNamespace(
  commands: ReadonlyArray<Command>,
  namespace: string,
): ReadonlyArray<Command> {
  return commands.filter((c) => (c.namespace ?? "palette") === namespace)
}

/** 按 slash 名查找命令 */
export function findBySlashName(commands: ReadonlyArray<Command>, slashName: string): Command | undefined {
  const trimmed = slashName.replace(/^\//, "")
  return commands.find(
    (c) => c.slashName === trimmed || (c.slashAliases ?? []).includes(trimmed),
  )
}
