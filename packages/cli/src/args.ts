// packages/cli/src/args.ts
// 命令行参数解析（对应 Python cli.py parse_args）
// 不依赖外部库，手动解析以保持零依赖

// ============================================================================
// CLI 参数类型
// ============================================================================

export interface CliArgs {
  /** 单次执行模式的提示词 */
  readonly prompt?: string;
  /** LLM provider 名称 */
  readonly provider?: string;
  /** 模型名 */
  readonly model?: string;
  /** API Key */
  readonly apiKey?: string;
  /** 工作目录 */
  readonly workspace?: string;
  /** 禁用审批（YOLO 模式） */
  readonly noApprove?: boolean;
  /** 禁用 Git 自动提交 */
  readonly noAutoCommit?: boolean;
  /** 配置文件路径 */
  readonly config?: string;
  /** 详细日志 */
  readonly verbose?: boolean;
  /** 预览模式 */
  readonly dryRun?: boolean;
  /** JSON 输出 */
  readonly json?: boolean;
  /** 继续最近一次会话 */
  readonly continueLast?: boolean;
  /** 恢复指定 session_id 的会话 */
  readonly resumeSession?: string;
  /** 目标模式 */
  readonly goal?: string;
  /** 显示版本 */
  readonly version?: boolean;
  /** 禁用 TUI，降级到 readline REPL */
  readonly noTui?: boolean;
  /** 显示帮助 */
  readonly help?: boolean;
  /** Print 模式（非交互，对应 Claude Code -p） */
  readonly print?: boolean;
  /** 输出格式：text | json | stream-json */
  readonly outputFormat?: 'text' | 'json' | 'stream-json';
  /** 自动模式：跳过所有权限检查 */
  readonly auto?: boolean;
  /** 禁用自动压缩 */
  readonly noCompaction?: boolean;
  /** 会话 ID（用于 --print 模式继续会话） */
  readonly session?: string;
  /** Server 模式：启动 HTTP Server */
  readonly server?: boolean;
  /** Server 绑定主机 */
  readonly host?: string;
  /** Server 绑定端口 */
  readonly port?: number;
  /** Server 认证密码 */
  readonly password?: string;
}

// ============================================================================
// parseArgs — 解析命令行参数
// ============================================================================

const HELP_TEXT = `CodePilot - 终端 AI 编码智能体

用法:
  codepilot [prompt] [options]
  codepilot -p "prompt"                # 非交互模式（headless）
  echo "prompt" | codepilot -p         # 管道输入
  codepilot -g "目标描述"              # 目标模式
  codepilot -c                          # 继续最近会话
  codepilot -r <session-id>             # 恢复指定会话

选项:
  prompt                 单次执行模式的提示词
  -p, --print            非交互模式（headless），输出到 stdout 后退出
  --output-format <fmt>  输出格式: text | json | stream-json (默认 text)
  --auto                 自动模式（跳过所有权限检查）
  --no-compaction        禁用自动上下文压缩
  --session <id>         指定会话 ID（用于 --print 继续会话）
  --provider <name>      LLM provider 名称 (anthropic / openai-compat)
  --model <name>         模型名
  --api-key <key>        API Key
  --workspace <path>     工作目录
  --no-approve           禁用审批 (YOLO 模式)
  --no-auto-commit       禁用 Git 自动提交
  --config <path>        配置文件路径
  --verbose              详细日志
  --dry-run              预览模式
  --json                 JSON 格式输出（等价于 --output-format json）
  --no-tui               禁用 TUI，降级到 readline REPL
  -c, --continue         继续最近一次会话
  -r, --resume <id>      恢复指定会话
  -g, --goal <desc>      目标模式
  --server               启动 HTTP Server 模式
  --host <host>          Server 绑定主机 (默认 127.0.0.1)
  --port <port>          Server 绑定端口 (默认 0=随机)
  --password <pwd>       Server 认证密码
  --version              显示版本
  -h, --help             显示帮助`;

const VERSION = 'CodePilot v0.1.0';

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// ============================================================================
// 命令解析注册表 — 表驱动 flag 解析（P2-1 Task 7.2）
// ============================================================================
//
// 设计：将原 parseArgs 的 switch-case 拆为两张 setter 表：
//   1. BOOLEAN_FLAGS: --flag → setter（将对应字段置为 true）
//   2. VALUE_FLAGS:   --flag <val> → setter（写入对应字段）
// parseArgs 退化为表查询循环，CC 从 51 降至 ≤20。
// 行为与原 switch-case 完全等价（含错误信息、默认值、短选项别名）。
// 使用 setter 函数（而非字段名映射）以保留 TypeScript 对 Partial<Mutable<CliArgs>>
// 的精确类型检查（避免 indexed-access assignment 约束冲突）。

/** 布尔标志 setter 类型：将对应字段置为 true。 */
export type BooleanFlagSetter = (args: Partial<Mutable<CliArgs>>) => void;

/** 布尔标志注册表：flag 名 → setter 函数。 */
export const BOOLEAN_FLAGS: Readonly<Record<string, BooleanFlagSetter>> = {
  '-h': (a) => {
    a.help = true;
  },
  '--help': (a) => {
    a.help = true;
  },
  '--version': (a) => {
    a.version = true;
  },
  '-p': (a) => {
    a.print = true;
  },
  '--print': (a) => {
    a.print = true;
  },
  '--auto': (a) => {
    a.auto = true;
  },
  '--no-compaction': (a) => {
    a.noCompaction = true;
  },
  '--verbose': (a) => {
    a.verbose = true;
  },
  '--json': (a) => {
    a.json = true;
  },
  '--dry-run': (a) => {
    a.dryRun = true;
  },
  '--no-approve': (a) => {
    a.noApprove = true;
  },
  '--no-auto-commit': (a) => {
    a.noAutoCommit = true;
  },
  '--no-tui': (a) => {
    a.noTui = true;
  },
  '--server': (a) => {
    a.server = true;
  },
  '-c': (a) => {
    a.continueLast = true;
  },
  '--continue': (a) => {
    a.continueLast = true;
  },
};

/** 值选项 setter 类型：接收值与可变 args，写入对应字段。 */
export type ValueFlagSetter = (value: string, args: Partial<Mutable<CliArgs>>) => void;

/** 值选项注册表：flag 名 → setter 函数。 */
export const VALUE_FLAGS: Readonly<Record<string, ValueFlagSetter>> = {
  '--output-format': (v, a) => {
    a.outputFormat = v as 'text' | 'json' | 'stream-json';
  },
  '--session': (v, a) => {
    a.session = v;
  },
  '--host': (v, a) => {
    a.host = v;
  },
  '--port': (v, a) => {
    a.port = parseInt(v, 10);
  },
  '--password': (v, a) => {
    a.password = v;
  },
  '--provider': (v, a) => {
    a.provider = v;
  },
  '--model': (v, a) => {
    a.model = v;
  },
  '--api-key': (v, a) => {
    a.apiKey = v;
  },
  '--workspace': (v, a) => {
    a.workspace = v;
  },
  '--config': (v, a) => {
    a.config = v;
  },
  '-r': (v, a) => {
    a.resumeSession = v;
  },
  '--resume': (v, a) => {
    a.resumeSession = v;
  },
  '-g': (v, a) => {
    a.goal = v;
  },
  '--goal': (v, a) => {
    a.goal = v;
  },
};

/**
 * 解析命令行参数。
 *
 * 支持:
 * - 位置参数: prompt
 * - --flag 形式: --verbose, --json, --dry-run, --no-approve, --no-auto-commit
 * -- --value 形式: --provider anthropic, --model claude-3-5-sonnet
 * - 短选项: -c, -r, -g, -h
 *
 * 实现：表驱动（BOOLEAN_FLAGS + VALUE_FLAGS），无 switch-case。
 */
export function parseArgs(argv: ReadonlyArray<string> = process.argv.slice(2)): CliArgs {
  const args: Partial<Mutable<CliArgs>> = {};
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i]!;
    const boolSetter = BOOLEAN_FLAGS[arg];
    if (boolSetter !== undefined) {
      boolSetter(args);
      i++;
      continue;
    }
    const valueSetter = VALUE_FLAGS[arg];
    if (valueSetter !== undefined) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new Error(`选项 ${arg} 需要一个值`);
      }
      valueSetter(value, args);
      i += 2;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`未知选项: ${arg}`);
    }
    if (!args.prompt) {
      args.prompt = arg;
    }
    i++;
  }
  return args as CliArgs;
}

/** 显示帮助文本并退出。 */
export function showHelp(): void {
  process.stdout.write(HELP_TEXT + '\n');
}

/** 显示版本并退出。 */
export function showVersion(): void {
  process.stdout.write(VERSION + '\n');
}

// ============================================================================
// validateServerArgs — Server 启动前的 host/password 安全校验（P0-D1）
// ============================================================================

const LOCALHOST_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '::1']);

export type ServerValidationResult =
  | { readonly ok: true; readonly warning?: string }
  | { readonly ok: false; readonly error: string };

/**
 * 校验 Server 启动参数：绑定非 localhost 主机时强制要求 password。
 *
 * - host 未提供或在 localhost 名单内：通过
 * - host 为非 localhost 且未提供 password：失败（调用方应 exit 1）
 * - host 为非 localhost 且提供了 password：通过，附带 WARNING
 */
export function validateServerArgs(args: {
  readonly host?: string;
  readonly password?: string;
}): ServerValidationResult {
  const host = args.host;
  if (host === undefined || host === '' || LOCALHOST_HOSTS.has(host)) {
    return { ok: true };
  }
  if (!args.password) {
    return {
      ok: false,
      error: 'ERROR: --password is required when binding to non-localhost address',
    };
  }
  return {
    ok: true,
    warning: 'WARNING: Binding to non-localhost address. Ensure firewall rules are in place.',
  };
}
