// @codepilot/tui — keymap 状态管理
import { createSignal, createMemo, type Accessor } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import {
  CODEPILOT_BASE_MODE,
  CODEPILOT_MODE_KEY,
  COMMAND_PALETTE_COMMAND,
  PALETTE_COMMANDS,
  type Command,
} from './commands';
import {
  KNOWN_COMMAND_NAMES,
  DEFAULT_KEYBIND_LOGGER,
  warnKeybindingConflicts,
  type KeyBinding,
  type Logger,
} from './keybindings';

// ===========================================================================
// Slash 命令
// ===========================================================================

export interface CommandSlashEntry {
  readonly display: string;
  readonly description?: string;
  readonly aliases?: string[];
  readonly onSelect: () => void;
}

// ===========================================================================
// KeymapState
// ===========================================================================

export interface KeymapState {
  readonly mode: () => string;
  readonly commands: () => ReadonlyArray<Command>;
  readonly dispatchCommand: (name: string) => void;
  readonly registerCommands: (commands: ReadonlyArray<Command>) => () => void;
  readonly pushMode: (mode: string) => () => void;
  readonly setData: (key: string, value: unknown) => void;
  readonly getData: <T = unknown>(key: string) => T | undefined;
}

export function createKeymapState(
  initialCommands: ReadonlyArray<Command> = PALETTE_COMMANDS,
): KeymapState {
  const commandsList = [...initialCommands];
  const [mode, setMode] = createSignal(CODEPILOT_BASE_MODE);
  const [data, setDataStore] = createStore<Record<string, unknown>>({
    [CODEPILOT_MODE_KEY]: CODEPILOT_BASE_MODE,
  });
  const [commands, setCommands] = createStore<Command[]>([...commandsList]);
  const modeStack: { id: symbol; mode: string }[] = [];

  return {
    mode,
    commands: () => commands,
    dispatchCommand: (name) => {
      const cmd = commands.find((c) => c.name === name);
      if (!cmd) return;
      if (cmd.enabled && !cmd.enabled()) return;
      void cmd.run();
    },
    registerCommands: (newCommands) => {
      setCommands(
        produce((draft) => {
          for (const cmd of newCommands) {
            const existingIdx = draft.findIndex((c) => c.name === cmd.name);
            if (existingIdx >= 0) draft[existingIdx] = cmd;
            else draft.push(cmd);
          }
        }),
      );
      return () => {
        setCommands(
          produce((draft) => {
            const names = new Set(newCommands.map((c) => c.name));
            for (let i = draft.length - 1; i >= 0; i--) {
              if (names.has(draft[i]!.name)) draft.splice(i, 1);
            }
          }),
        );
      };
    },
    pushMode: (newMode) => {
      const id = Symbol(newMode);
      modeStack.push({ id, mode: newMode });
      setMode(newMode);
      setDataStore(CODEPILOT_MODE_KEY, newMode);
      return () => {
        const idx = modeStack.findIndex((m) => m.id === id);
        if (idx === -1) return;
        modeStack.splice(idx, 1);
        const prev = modeStack.at(-1)?.mode ?? CODEPILOT_BASE_MODE;
        setMode(prev);
        setDataStore(CODEPILOT_MODE_KEY, prev);
      };
    },
    setData: (key, value) => setDataStore(key, value),
    getData: <T = unknown>(key: string) => data[key] as T | undefined,
  };
}

// ===========================================================================
// useBindings
// ===========================================================================

export function useBindings(
  keymap: KeymapState,
  input: () => {
    commands?: ReadonlyArray<Command>;
    mode?: string;
    enabled?: () => boolean;
    bindings?: ReadonlyArray<{ command: string; keys: string }>;
  },
  options: { logger?: Logger; knownCommands?: ReadonlySet<string> } = {},
): () => void {
  const spec = input();
  if (spec.bindings && spec.bindings.length > 0) {
    const bindings: KeyBinding[] = spec.bindings.map((b) => ({
      command: b.command,
      keys: b.keys,
      ...(spec.mode !== undefined ? { mode: spec.mode } : {}),
    }));
    warnKeybindingConflicts(
      bindings,
      options.logger ?? DEFAULT_KEYBIND_LOGGER,
      options.knownCommands ?? KNOWN_COMMAND_NAMES,
    );
  }
  const commands = spec.commands;
  if (commands && commands.length > 0) {
    return keymap.registerCommands(commands);
  }
  return () => {};
}

// ===========================================================================
// useCommandSlashes
// ===========================================================================

export function useCommandSlashes(keymap: KeymapState): Accessor<ReadonlyArray<CommandSlashEntry>> {
  const visibleCommands = createMemo(() =>
    keymap
      .commands()
      .filter(
        (c) =>
          c.hidden !== true &&
          c.name !== COMMAND_PALETTE_COMMAND &&
          typeof c.slashName === 'string',
      ),
  );

  return createMemo(() =>
    visibleCommands().map((cmd) => ({
      display: `/${cmd.slashName}`,
      description: cmd.title,
      aliases: Array.isArray(cmd.slashAliases)
        ? cmd.slashAliases.filter((a): a is string => typeof a === 'string').map((a) => `/${a}`)
        : undefined,
      onSelect: () => keymap.dispatchCommand(cmd.name),
    })),
  );
}
