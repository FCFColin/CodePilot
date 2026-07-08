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
    getData: <T = unknown>(key: string) => data[key] as T | undefined,
  }
}

// ---------------------------------------------------------------------------
// useBindings (对应 CodePilot keymap.tsx 的 useBindings hook)
// ---------------------------------------------------------------------------

/**
 * 在组件挂载时注册命令,卸载时移除。
 * 与 CodePilot useBindings 接口对齐 (方便后续替换为 @opentui/keymap/solid)。
 *
 * T5.7 修复 (G.5-P3-04): 现消费 `bindings` 字段, 启动时调用 warnKeybindingConflicts
 * 扫描冲突并 warn。命令注册逻辑保持不变 (按键事件路由仍由 Renderable 层接管,
 * 但本函数确保冲突在启动时可见, 避免"多命令绑定同键"的静默错误)。
 *
 * @param keymap KeymapState 实例
 * @param input  返回 { commands, bindings, mode, enabled } 的 getter
 * @param options.logger 冲突 warn 输出 logger (默认 console.warn; 测试可注入)
 * @param options.knownCommands 已知命令名集合 (默认 KNOWN_COMMAND_NAMES)
 */
export function useBindings(
  keymap: KeymapState,
  input: () => {
    commands?: ReadonlyArray<Command>
    mode?: string
    enabled?: () => boolean
    bindings?: ReadonlyArray<{ command: string; keys: string }>
  },
  options: { logger?: Logger; knownCommands?: ReadonlySet<string> } = {},
): () => void {
  const spec = input()
  // G.5-P3-04 修复: 消费 bindings 字段, 启动时扫描冲突并 warn
  if (spec.bindings && spec.bindings.length > 0) {
    const bindings: KeyBinding[] = spec.bindings.map((b) => ({
      command: b.command,
      keys: b.keys,
      ...(spec.mode !== undefined ? { mode: spec.mode } : {}),
    }))
    warnKeybindingConflicts(bindings, options.logger ?? DEFAULT_KEYBIND_LOGGER, options.knownCommands ?? KNOWN_COMMAND_NAMES)
  }
  // 命令注册逻辑保持不变
  const commands = spec.commands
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

// ===========================================================================
// T5.7 (audit-v2 #26 / G.5-P1-01 / G.5-P1-02 / G.5-P2-01 / G.5-P3-04)
// 键位映射配置 + 冲突检测
//
// 修复点:
// - G.5-P1-01: 键位冲突检测完全缺失 → 实现 detectKeybindingConflicts
// - G.5-P1-02: 按键绑定 (keys → command) 未实现 → DEFAULT_KEYBINDINGS + useBindings 消费 bindings
// - G.5-P2-01: 用户自定义键位未实现 → loadKeybindings 从 JSON 加载用户配置
// - G.5-P3-04: useBindings.bindings 字段未消费 → useBindings 调用 warnKeybindingConflicts
// ===========================================================================

// ---------------------------------------------------------------------------
// 键位映射类型 (对应 OpenCode keybinds config)
// ---------------------------------------------------------------------------

/**
 * 键位绑定条目。
 * - `command`: 对应 PALETTE_COMMANDS/INPUT_COMMANDS 中的命令名 (如 "session.list")
 * - `keys`: 按键序列字符串 (如 "ctrl+p", "leader> s", "ctrl+shift+p")
 *   - 修饰键前缀: ctrl/alt/shift/meta, 用 `+` 连接
 *   - 序列用 `>` 连接 (如 leader> s 表示先按 leader 再按 s)
 * - `mode`: 绑定生效的模式 (默认 "base"; 模态对话框可设为 "dialog" 等)
 * - `when`: 条件表达式 (可选; 保留字段, 当前不解析, 与 OpenCode whenClause 对齐)
 */
export interface KeyBinding {
  readonly command: string
  readonly keys: string
  readonly mode?: string
  readonly when?: string
}

/**
 * 键位映射配置文件结构 (keybindings.json)
 * - `version`: 配置 schema 版本 (当前 "1.0")
 * - `extends`: "default" 合并默认键位 / "none" 仅使用用户键位 (默认 "default")
 * - `bindings`: 用户自定义键位绑定列表
 */
export interface KeybindingsConfig {
  readonly version?: string
  readonly extends?: "default" | "none"
  readonly bindings: ReadonlyArray<KeyBinding>
}

/**
 * 键位冲突描述。
 * - `keys`: 冲突的按键序列
 * - `mode`: 冲突发生的模式
 * - `commands`: 绑定到该 keys+mode 的所有命令名 (≥2 项时为冲突)
 */
export interface KeybindingConflict {
  readonly keys: string
  readonly mode: string
  readonly commands: ReadonlyArray<string>
}

/**
 * 配置校验结果。
 * - `conflicts`: 冲突列表 (空数组表示无冲突)
 * - `unknownCommands`: 引用了不存在命令名的绑定 (command 字段)
 * - `invalidBindings`: keys/mode 字段格式不合法的绑定
 * - `ok`: conflicts 为空且 unknownCommands 为空且 invalidBindings 为空
 */
export interface KeybindingValidationResult {
  readonly conflicts: ReadonlyArray<KeybindingConflict>
  readonly unknownCommands: ReadonlyArray<{ command: string; keys: string }>
  readonly invalidBindings: ReadonlyArray<{ command: string; keys: string; reason: string }>
  readonly ok: boolean
}

// ---------------------------------------------------------------------------
// 默认键位映射 (覆盖 41 命令中常用子集; 用户可通过 keybindings.json 覆盖)
// 设计原则:
// - 避免与终端/Shell 常用快捷键冲突 (ctrl+c/ctrl+d/ctrl+z 保留给终端)
// - leader 键序列用于次要命令 (避免单键冲突)
// - 模态对话框内 Enter/Esc 由对话框自身处理, 不在此声明
// ---------------------------------------------------------------------------

export const DEFAULT_KEYBINDINGS: ReadonlyArray<KeyBinding> = [
  // --- 全局命令面板 (base 模式) ---
  { command: "command.palette.show", keys: "ctrl+p", mode: "base" },
  { command: "app.exit", keys: "ctrl+q", mode: "base" },
  { command: "session.new", keys: "ctrl+n", mode: "base" },
  { command: "session.list", keys: "ctrl+o", mode: "base" },
  { command: "session.history", keys: "ctrl+h", mode: "base" },
  { command: "model.list", keys: "ctrl+m", mode: "base" },
  { command: "agent.list", keys: "ctrl+a", mode: "base" },
  // --- leader 前缀 (次要命令, 避免单键占用) ---
  { command: "help.show", keys: "leader> h", mode: "base" },
  { command: "codepilot.status", keys: "leader> s", mode: "base" },
  { command: "codepilot.config", keys: "leader> c", mode: "base" },
  { command: "goal.start", keys: "leader> g", mode: "base" },
  { command: "goal.end", keys: "leader> e", mode: "base" },
  { command: "memory.show", keys: "leader> m", mode: "base" },
  { command: "plan.create", keys: "leader> p", mode: "base" },
  { command: "plan.show", keys: "leader> v", mode: "base" },
  { command: "theme.switch", keys: "leader> t", mode: "base" },
  { command: "permission.mode", keys: "leader> a", mode: "base" },
  { command: "docs.open", keys: "leader> d", mode: "base" },
  { command: "mcp.list", keys: "leader> l", mode: "base" },
  { command: "mcp.reload", keys: "leader> r", mode: "base" },
  { command: "provider.connect", keys: "leader> x", mode: "base" },
  // --- 输入栏 (input 模式) ---
  { command: "input.submit", keys: "enter", mode: "input" },
  { command: "input.newline", keys: "shift+enter", mode: "input" },
  { command: "input.move.left", keys: "left", mode: "input" },
  { command: "input.move.right", keys: "right", mode: "input" },
  { command: "input.move.up", keys: "up", mode: "input" },
  { command: "input.move.down", keys: "down", mode: "input" },
  { command: "input.line.home", keys: "ctrl+a", mode: "input" },
  { command: "input.line.end", keys: "ctrl+e", mode: "input" },
  { command: "input.backspace", keys: "backspace", mode: "input" },
  { command: "input.delete", keys: "delete", mode: "input" },
  { command: "input.undo", keys: "ctrl+z", mode: "input" },
  // --- 对话框模式 (dialog) ---
  { command: "command.palette.show", keys: "ctrl+p", mode: "dialog" },
  { command: "app.exit", keys: "ctrl+q", mode: "dialog" },
]

// ---------------------------------------------------------------------------
// 已知命令名集合 (用于校验 unknownCommands)
// ---------------------------------------------------------------------------

/** 全部已知命令名 (palette 30 + input 11 = 41) */
export const KNOWN_COMMAND_NAMES: ReadonlySet<string> = new Set<string>([
  ...PALETTE_COMMANDS.map((c) => c.name),
  ...INPUT_COMMANDS,
])

// ---------------------------------------------------------------------------
// 键位序列规范化 + 校验
// ---------------------------------------------------------------------------

/**
 * 规范化按键序列字符串。
 * - 转小写
 * - 去除多余空白
 * - `>` 两侧无空格 (如 "leader > s" → "leader>s")
 * - `+` 两侧无空格 (如 "ctrl + p" → "ctrl+p")
 */
export function normalizeKeys(keys: string): string {
  return keys
    .toLowerCase()
    .replace(/\s*>\s*/g, ">")
    .replace(/\s*\+\s*/g, "+")
    .trim()
}

/** 合法修饰键集合 */
const VALID_MODIFIERS = new Set(["ctrl", "alt", "shift", "meta", "cmd", "super", "leader"])

/**
 * 校验单个按键序列格式。
 * 返回 reason 字符串 (不合法时); 合法返回 undefined。
 */
export function validateKeys(keys: string): string | undefined {
  if (typeof keys !== "string" || keys.length === 0) return "keys 为空字符串"
  const normalized = normalizeKeys(keys)
  if (normalized === "<unbound>") return undefined // 显式未绑定占位符, 视为合法
  const segments = normalized.split(">")
  for (const seg of segments) {
    const parts = seg.split("+")
    // 最后一个 part 是主键, 其余是修饰键
    for (let i = 0; i < parts.length - 1; i++) {
      if (!VALID_MODIFIERS.has(parts[i]!)) {
        return `非法修饰键 "${parts[i]}" (合法: ctrl/alt/shift/meta/cmd/super/leader)`
      }
    }
    const mainKey = parts[parts.length - 1]!
    if (mainKey.length === 0) return `按键序列 "${seg}" 缺少主键`
    // leader 作为主键时 (如 "leader> s"), 主键段允许 "leader"
    // 但 "leader" 单独作为完整序列无意义, 此处仍允许通过 (下游 dispatch 不会匹配)
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 冲突检测 (G.5-P1-01 修复)
// ---------------------------------------------------------------------------

/**
 * 检测键位绑定列表中的冲突。
 *
 * 冲突定义: 同一 `mode` + 同一规范化 `keys` 被多个 command 绑定。
 * 同一 command 在同 mode+keys 重复出现不算冲突 (dedup 后无冲突)。
 *
 * @returns 冲突列表 (commands.length ≥ 2)
 */
export function detectKeybindingConflicts(
  bindings: ReadonlyArray<KeyBinding>,
): ReadonlyArray<KeybindingConflict> {
  // 按 (mode + normalized keys) 分组
  const map = new Map<string, { keys: string; mode: string; commands: Set<string> }>()
  for (const b of bindings) {
    const mode = b.mode ?? "base"
    const keys = normalizeKeys(b.keys)
    const key = `${mode}::${keys}`
    let entry = map.get(key)
    if (!entry) {
      entry = { keys, mode, commands: new Set<string>() }
      map.set(key, entry)
    }
    entry.commands.add(b.command)
  }
  // 过滤出 commands.length ≥ 2 的条目
  const conflicts: KeybindingConflict[] = []
  for (const entry of map.values()) {
    if (entry.commands.size >= 2) {
      conflicts.push({
        keys: entry.keys,
        mode: entry.mode,
        commands: Array.from(entry.commands),
      })
    }
  }
  // 按 keys 字典序排序 (输出稳定)
  conflicts.sort((a, b) => a.keys.localeCompare(b.keys))
  return conflicts
}

// ---------------------------------------------------------------------------
// 完整校验 (冲突 + unknownCommands + invalidBindings)
// ---------------------------------------------------------------------------

/**
 * 校验键位绑定配置。
 * - 检测冲突 (detectKeybindingConflicts)
 * - 检测 unknownCommands (引用了不在 KNOWN_COMMAND_NAMES 中的命令)
 * - 检测 invalidBindings (keys/mode 字段格式不合法)
 */
export function validateKeybindings(
  bindings: ReadonlyArray<KeyBinding>,
  knownCommands: ReadonlySet<string> = KNOWN_COMMAND_NAMES,
): KeybindingValidationResult {
  const conflicts = detectKeybindingConflicts(bindings)
  const unknownCommands: { command: string; keys: string }[] = []
  const invalidBindings: { command: string; keys: string; reason: string }[] = []
  for (const b of bindings) {
    if (!knownCommands.has(b.command)) {
      unknownCommands.push({ command: b.command, keys: b.keys })
    }
    const reason = validateKeys(b.keys)
    if (reason) {
      invalidBindings.push({ command: b.command, keys: b.keys, reason })
    }
    if (b.mode !== undefined && typeof b.mode !== "string") {
      invalidBindings.push({ command: b.command, keys: b.keys, reason: "mode 字段非字符串" })
    }
  }
  const ok = conflicts.length === 0 && unknownCommands.length === 0 && invalidBindings.length === 0
  return { conflicts, unknownCommands, invalidBindings, ok }
}

// ---------------------------------------------------------------------------
// 启动时 warn 输出 (G.5-P3-04 修复: useBindings 调用此函数)
// ---------------------------------------------------------------------------

export type Logger = {
  warn: (msg: string) => void
  info?: (msg: string) => void
}

/** 默认 logger: 输出到 console.warn (生产环境可注入 Effect Logger) */
export const DEFAULT_KEYBIND_LOGGER: Logger = {
  warn: (msg) => console.warn(msg),
  info: (msg) => console.info(msg),
}

/**
 * 启动时扫描键位绑定并 warn 冲突/未知命令/非法格式。
 *
 * @returns 校验结果 (供调用方决定是否继续)
 */
export function warnKeybindingConflicts(
  bindings: ReadonlyArray<KeyBinding>,
  logger: Logger = DEFAULT_KEYBIND_LOGGER,
  knownCommands: ReadonlySet<string> = KNOWN_COMMAND_NAMES,
): KeybindingValidationResult {
  const result = validateKeybindings(bindings, knownCommands)
  if (result.conflicts.length > 0) {
    logger.warn(`[keymap] 检测到 ${result.conflicts.length} 处键位冲突:`)
    for (const c of result.conflicts) {
      logger.warn(`  - 模式 "${c.mode}" 按键 "${c.keys}" 被 ${c.commands.length} 个命令绑定: ${c.commands.join(", ")}`)
    }
  }
  if (result.unknownCommands.length > 0) {
    logger.warn(`[keymap] 检测到 ${result.unknownCommands.length} 处未知命令:`)
    for (const u of result.unknownCommands) {
      logger.warn(`  - 命令 "${u.command}" (keys="${u.keys}") 不在已知命令列表中`)
    }
  }
  if (result.invalidBindings.length > 0) {
    logger.warn(`[keymap] 检测到 ${result.invalidBindings.length} 处非法绑定:`)
    for (const inv of result.invalidBindings) {
      logger.warn(`  - 命令 "${inv.command}" keys="${inv.keys}": ${inv.reason}`)
    }
  }
  if (result.ok) {
    logger.info?.(`[keymap] 键位绑定校验通过 (${bindings.length} 项绑定, 0 冲突)`)
  }
  return result
}

// ---------------------------------------------------------------------------
// 配置加载 (G.5-P2-01 修复: 用户自定义键位)
// ---------------------------------------------------------------------------

/**
 * 从 JSON 字符串解析键位映射配置。
 * - 校验 JSON 结构 (bindings 必须为数组, 每项含 command+keys)
 * - 不校验冲突/未知命令 (由 validateKeybindings 单独负责)
 *
 * @throws Error JSON 解析失败或结构不合法
 */
export function parseKeybindingsConfig(jsonText: string): KeybindingsConfig {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch (e) {
    throw new Error(`keybindings.json 解析失败: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("keybindings.json 顶层必须是对象")
  }
  const obj = parsed as Record<string, unknown>
  const bindingsRaw = obj["bindings"]
  if (!Array.isArray(bindingsRaw)) {
    throw new Error('keybindings.json 必须包含 "bindings" 数组字段')
  }
  const bindings: KeyBinding[] = []
  for (let i = 0; i < bindingsRaw.length; i++) {
    const item = bindingsRaw[i] as unknown
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error(`keybindings.json bindings[${i}] 必须是对象`)
    }
    const b = item as Record<string, unknown>
    if (typeof b["command"] !== "string" || typeof b["keys"] !== "string") {
      throw new Error(`keybindings.json bindings[${i}] 必须包含 "command" 和 "keys" 字符串字段`)
    }
    const binding: KeyBinding = {
      command: b["command"],
      keys: b["keys"],
      ...(typeof b["mode"] === "string" ? { mode: b["mode"] } : {}),
      ...(typeof b["when"] === "string" ? { when: b["when"] } : {}),
    }
    bindings.push(binding)
  }
  const ext = obj["extends"]
  const version = obj["version"]
  return {
    ...(typeof version === "string" ? { version } : {}),
    ...(ext === "default" || ext === "none" ? { extends: ext } : {}),
    bindings,
  }
}

/**
 * 合并默认键位与用户键位。
 * - extends="default" (默认): 默认键位在前, 用户键位在后 (用户可覆盖同 mode+keys 的命令绑定)
 * - extends="none": 仅使用用户键位
 *
 * 注: 当前实现为简单拼接 (用户可在配置中显式覆盖); 后续可扩展为"按 (mode+keys) 去重保留后者"。
 */
export function mergeKeybindings(
  userBindings: ReadonlyArray<KeyBinding>,
  options: { extends?: "default" | "none" } = {},
): ReadonlyArray<KeyBinding> {
  const ext = options.extends ?? "default"
  if (ext === "none") return userBindings
  return [...DEFAULT_KEYBINDINGS, ...userBindings]
}

/**
 * 从文件路径加载键位映射配置。
 *
 * 行为:
 * - 文件不存在: 返回 null (调用方使用默认键位)
 * - 文件存在但解析失败: 抛出 Error (调用方决定是否降级)
 * - 文件解析成功: 返回合并后的键位绑定列表 (含默认键位, 视 extends 配置)
 *
 * @param filePath 配置文件绝对路径 (默认 ~/.codepilot/keybindings.json)
 * @param fsInject 文件系统注入 (默认使用 node:fs; 测试可注入 mock)
 */
export function loadKeybindings(
  filePath?: string,
  fsInject?: { existsSync: (p: string) => boolean; readFileSync: (p: string) => string },
): ReadonlyArray<KeyBinding> | null {
  const defaultPath =
    filePath ??
    `${process.env.HOME ?? process.env.USERPROFILE ?? ""}/.codepilot/keybindings.json`
  const fs = fsInject ?? {
    existsSync: (p: string) => {
      // 延迟加载 node:fs 避免在无 fs 环境 (如浏览器) 报错
      try {
        const nodeFs = require("node:fs")
        return nodeFs.existsSync(p)
      } catch {
        return false
      }
    },
    readFileSync: (p: string) => {
      const nodeFs = require("node:fs")
      return nodeFs.readFileSync(p, "utf-8")
    },
  }
  if (!fs.existsSync(defaultPath)) return null
  const text = fs.readFileSync(defaultPath)
  const config = parseKeybindingsConfig(text)
  return mergeKeybindings(config.bindings, { extends: config.extends })
}
