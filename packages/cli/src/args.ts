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

/**
 * 解析命令行参数。
 *
 * 支持:
 * - 位置参数: prompt
 * - --flag 形式: --verbose, --json, --dry-run, --no-approve, --no-auto-commit
 * -- --value 形式: --provider anthropic, --model claude-3-5-sonnet
 * - 短选项: -c, -r, -g, -h
 */
export function parseArgs(argv: ReadonlyArray<string> = process.argv.slice(2)): CliArgs {
  const args: Partial<Mutable<CliArgs>> = {};
  let i = 0;

  while (i < argv.length) {
    const arg = argv[i]!;

    switch (arg) {
      case '-h':
      case '--help':
        args.help = true;
        i++;
        break;
      case '--version':
        args.version = true;
        i++;
        break;
      case '-p':
      case '--print':
        args.print = true;
        i++;
        break;
      case '--auto':
        args.auto = true;
        i++;
        break;
      case '--no-compaction':
        args.noCompaction = true;
        i++;
        break;
      case '--verbose':
        args.verbose = true;
        i++;
        break;
      case '--json':
        args.json = true;
        i++;
        break;
      case '--dry-run':
        args.dryRun = true;
        i++;
        break;
      case '--no-approve':
        args.noApprove = true;
        i++;
        break;
      case '--no-auto-commit':
        args.noAutoCommit = true;
        i++;
        break;
      case '--no-tui':
        args.noTui = true;
        i++;
        break;
      case '--server':
        args.server = true;
        i++;
        break;
      case '-c':
      case '--continue':
        args.continueLast = true;
        i++;
        break;
      case '--output-format':
      case '--session':
      case '--host':
      case '--port':
      case '--password':
      case '--provider':
      case '--model':
      case '--api-key':
      case '--workspace':
      case '--config':
      case '-r':
      case '--resume':
      case '-g':
      case '--goal': {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('-')) {
          throw new Error(`选项 ${arg} 需要一个值`);
        }
        switch (arg) {
          case '--output-format':
            args.outputFormat = value as 'text' | 'json' | 'stream-json';
            break;
          case '--session':
            args.session = value;
            break;
          case '--host':
            args.host = value;
            break;
          case '--port':
            args.port = parseInt(value, 10);
            break;
          case '--password':
            args.password = value;
            break;
          case '--provider':
            args.provider = value;
            break;
          case '--model':
            args.model = value;
            break;
          case '--api-key':
            args.apiKey = value;
            break;
          case '--workspace':
            args.workspace = value;
            break;
          case '--config':
            args.config = value;
            break;
          case '-r':
          case '--resume':
            args.resumeSession = value;
            break;
          case '-g':
          case '--goal':
            args.goal = value;
            break;
        }
        i += 2;
        break;
      }
      default:
        // 未知 -- 开头的选项报错
        if (arg.startsWith('-')) {
          throw new Error(`未知选项: ${arg}`);
        }
        // 位置参数 = prompt（仅第一个）
        if (!args.prompt) {
          args.prompt = arg;
        }
        i++;
        break;
    }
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
