// @codepilot/tui — keymap 命令定义
import type { Accessor } from 'solid-js';

export const LEADER_TOKEN = 'leader';
export const CODEPILOT_BASE_MODE = 'base';
export const COMMAND_PALETTE_COMMAND = 'command.palette.show';
export const CODEPILOT_MODE_KEY = 'codepilot.mode';

export type CommandCategory = 'System' | 'Session' | 'Workspace' | 'Agent' | 'Provider' | 'Input';

export interface Command {
  readonly name: string;
  readonly title: string;
  readonly category: CommandCategory;
  readonly slashName?: string;
  readonly slashAliases?: string[];
  readonly hidden?: boolean;
  readonly suggested?: boolean;
  readonly enabled?: () => boolean;
  readonly run: () => void | Promise<void>;
  readonly namespace?: string;
}

export const PALETTE_COMMANDS: ReadonlyArray<Omit<Command, 'run'> & { run: () => void }> = [
  { name: 'help.show', title: 'Help', category: 'System', slashName: 'help', run: () => {} },
  {
    name: 'session.new',
    title: 'New session',
    category: 'Session',
    slashName: 'new',
    slashAliases: ['clear'],
    run: () => {},
  },
  {
    name: 'codepilot.status',
    title: 'View status',
    category: 'System',
    slashName: 'stats',
    run: () => {},
  },
  {
    name: 'codepilot.config',
    title: 'View config',
    category: 'System',
    slashName: 'config',
    run: () => {},
  },
  {
    name: 'session.history',
    title: 'View history',
    category: 'Session',
    slashName: 'history',
    run: () => {},
  },
  {
    name: 'goal.start',
    title: 'Start goal mode',
    category: 'Session',
    slashName: 'goal',
    run: () => {},
  },
  {
    name: 'goal.end',
    title: 'End goal mode',
    category: 'Session',
    slashName: 'endgoal',
    run: () => {},
  },
  {
    name: 'codepilot.debug',
    title: 'View debug info',
    category: 'System',
    slashName: 'debug',
    run: () => {},
  },
  {
    name: 'codepilot.inspect',
    title: 'Inspect session',
    category: 'System',
    slashName: 'inspect',
    run: () => {},
  },
  {
    name: 'codepilot.profile',
    title: 'Profile session',
    category: 'System',
    slashName: 'prof',
    run: () => {},
  },
  {
    name: 'mcp.list',
    title: 'Toggle MCPs',
    category: 'Agent',
    slashName: 'mcps',
    slashAliases: ['mcp'],
    run: () => {},
  },
  {
    name: 'mcp.reload',
    title: 'Reload MCP servers',
    category: 'Agent',
    slashName: 'mcp-reload',
    run: () => {},
  },
  {
    name: 'mcp.inspect',
    title: 'Inspect MCP server',
    category: 'Agent',
    slashName: 'mcp-list',
    run: () => {},
  },
  {
    name: 'memory.show',
    title: 'Show memory',
    category: 'System',
    slashName: 'memory',
    run: () => {},
  },
  {
    name: 'memory.forget',
    title: 'Forget memory entry',
    category: 'System',
    slashName: 'forget',
    run: () => {},
  },
  {
    name: 'memory.remember',
    title: 'Add memory entry',
    category: 'System',
    slashName: 'remember',
    run: () => {},
  },
  {
    name: 'plan.create',
    title: 'Create plan',
    category: 'Session',
    slashName: 'plan',
    run: () => {},
  },
  {
    name: 'plan.show',
    title: 'Show current plan',
    category: 'Session',
    slashName: 'plan-show',
    run: () => {},
  },
  {
    name: 'command.palette.show',
    title: 'Show command palette',
    category: 'System',
    hidden: true,
    run: () => {},
  },
  {
    name: 'session.list',
    title: 'Switch session',
    category: 'Session',
    slashName: 'sessions',
    slashAliases: ['resume', 'continue'],
    run: () => {},
  },
  {
    name: 'model.list',
    title: 'Switch model',
    category: 'Agent',
    slashName: 'models',
    slashAliases: ['mo'],
    run: () => {},
  },
  {
    name: 'agent.list',
    title: 'Switch agent',
    category: 'Agent',
    slashName: 'agents',
    run: () => {},
  },
  { name: 'agent.cycle', title: 'Agent cycle', category: 'Agent', hidden: true, run: () => {} },
  { name: 'variant.cycle', title: 'Variant cycle', category: 'Agent', run: () => {} },
  {
    name: 'provider.connect',
    title: 'Connect provider',
    category: 'Provider',
    slashName: 'connect',
    run: () => {},
  },
  {
    name: 'theme.switch',
    title: 'Switch theme',
    category: 'System',
    slashName: 'themes',
    run: () => {},
  },
  { name: 'theme.switch_mode', title: 'Switch theme mode', category: 'System', run: () => {} },
  {
    name: 'app.exit',
    title: 'Exit the app',
    category: 'System',
    slashName: 'exit',
    slashAliases: ['quit', 'q'],
    run: () => {},
  },
  { name: 'permission.mode', title: 'Toggle auto-approve', category: 'System', run: () => {} },
  { name: 'docs.open', title: 'Open docs', category: 'System', run: () => {} },
  {
    name: 'session.archive',
    title: 'Archive session',
    category: 'Session',
    slashName: 'archive',
    run: () => {},
  },
  {
    name: 'context.show',
    title: 'Show context',
    category: 'Session',
    slashName: 'context',
    run: () => {},
  },
  { name: 'tools.list', title: 'List tools', category: 'Agent', slashName: 'tools', run: () => {} },
];

export const INPUT_COMMANDS = [
  'input.move.left',
  'input.move.right',
  'input.move.up',
  'input.move.down',
  'input.line.home',
  'input.line.end',
  'input.backspace',
  'input.delete',
  'input.newline',
  'input.undo',
  'input.submit',
] as const;

export type InputCommand = (typeof INPUT_COMMANDS)[number];
