// SandboxService (Layer 1) - 路径与命令沙箱校验
// 迁移自 codepilot_security/sandbox.py + command_filter.py + _path_validator.py + paths.py
import { Context, Effect, Layer, Data } from 'effect';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';
import {
  SandboxError,
  ValidationResult,
  DEFAULT_BLOCKED_PATHS,
  DEFAULT_COMMAND_BLACKLIST,
  DEFAULT_COMMAND_WHITELIST,
  INTERACTIVE_COMMANDS,
  PRIVILEGE_PREFIXES,
  COMMAND_EXECUTOR_PREFIXES,
  UNCONDITIONAL_EXECUTOR_PREFIXES,
  DANGEROUS_RM_TARGETS,
  POWERSHELL_DANGEROUS_PATTERNS,
} from './types';
import { redactSensitiveValues, redactEnvVars } from './filter';

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

export interface SandboxConfig {
  readonly workspaceRoot: string;
  readonly allowedDirs?: ReadonlyArray<string>;
  readonly blockedPaths?: ReadonlyArray<string>;
  readonly commandBlacklist?: ReadonlyArray<string>;
  readonly commandWhitelistMode?: boolean;
  readonly commandWhitelist?: ReadonlyArray<string>;
}

// ---------------------------------------------------------------------------
// 内部工具: 路径规范化
// ---------------------------------------------------------------------------

/** 规范化路径用于比较 (Windows 下小写化、统一分隔符) */
function norm(p: string): string {
  const normalized = path.normalize(p);
  // Windows 路径比较大小写不敏感
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** 判断 child 是否等于 parent 或位于 parent 之内 */
function isSubpath(child: string, parent: string): boolean {
  const nChild = norm(child);
  const nParent = norm(parent);
  if (nChild === nParent) return true;
  return nChild.startsWith(nParent + path.sep);
}

/** 展开 ~ 为 home 目录 */
function expandUser(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

// ---------------------------------------------------------------------------
// 内部工具: 命令脱敏 (用于日志)
// ---------------------------------------------------------------------------

function redactCommandForLog(command: string): string {
  if (!command) return command;
  let r = redactSensitiveValues(command);
  r = redactEnvVars(r);
  if (r.length > 200) r = r.slice(0, 200) + '...[truncated]';
  return r;
}

// ---------------------------------------------------------------------------
// 内部工具: 命令 token 解析
// ---------------------------------------------------------------------------

/** 提取命令第一个 token (原始大小写) */
function firstToken(command: string): string {
  const stripped = command.trim();
  if (!stripped) return '';
  const parts = stripped.split(/\s+/);
  return parts[0] ?? '';
}

/** 归一化执行器 token: 去路径前缀与版本后缀 */
function normalizeExecutorToken(token: string): string {
  let t = token.replace(/^\\+/, '');
  const base = t.replace(/\\/g, '/').split('/').pop() ?? t;
  const m = /^([a-zA-Z]+)[\d.]*$/.exec(base);
  return (m ? m[1] : base).toLowerCase();
}

/** 简易 shell tokenizer (替代 Python shlex) */
function shlexSplit(command: string): string[] {
  const result: string[] = [];
  let i = 0;
  const n = command.length;
  while (i < n) {
    while (i < n && /\s/.test(command[i])) i++;
    if (i >= n) break;
    let tok = '';
    while (i < n && !/\s/.test(command[i])) {
      const ch = command[i];
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        while (i < n && command[i] !== quote) {
          if (command[i] === '\\' && quote === '"' && i + 1 < n) {
            tok += command[i + 1];
            i += 2;
            continue;
          }
          tok += command[i];
          i++;
        }
        i++;
      } else {
        tok += ch;
        i++;
      }
    }
    result.push(tok);
  }
  return result;
}

/** 查找命令中的执行器 token */
function findExecutorToken(command: string): string | null {
  const tokens = shlexSplit(command);
  for (const tok of tokens) {
    if (COMMAND_EXECUTOR_PREFIXES.has(normalizeExecutorToken(tok))) {
      return tok;
    }
  }
  return null;
}

/** 检查路径是否为危险 rm 目标（支持路径变体归一化） */
function isDangerousRmTarget(tok: string): boolean {
  if (DANGEROUS_RM_TARGETS.has(tok)) return true;
  // 用 path.resolve 归一化路径变体：/./ → /, ///// → /, /../../ → /
  try {
    const normalized = path.resolve(tok);
    if (DANGEROUS_RM_TARGETS.has(normalized)) return true;
    // Windows: path.resolve("/") → "C:\", 额外检查 root
    if (normalized === path.parse(normalized).root) return true;
  } catch {
    // realpath 解析失败，路径不可访问视为安全降级
  }
  return false;
}

/** 检测破坏性 rm 命令 (递归标志 + 危险目标) */
function isDestructiveRm(command: string): boolean {
  const tokens = shlexSplit(command);
  if (tokens.length === 0) return false;
  const first = (
    tokens[0].replace(/^\\+/, '').replace(/\\/g, '/').split('/').pop() ?? ''
  ).toLowerCase();
  if (first !== 'rm') return false;
  let hasRecursive = false;
  let hasDangerousTarget = false;
  let optionsEnded = false;
  for (const tok of tokens.slice(1)) {
    if (optionsEnded) {
      if (isDangerousRmTarget(tok)) hasDangerousTarget = true;
      continue;
    }
    if (tok === '--') {
      optionsEnded = true;
      continue;
    }
    if (tok.startsWith('--')) {
      if (tok === '--recursive') hasRecursive = true;
    } else if (tok.startsWith('-') && tok.length > 1) {
      const stripped = tok.slice(1);
      if (stripped.includes('r') || stripped.includes('R')) hasRecursive = true;
    } else {
      if (isDangerousRmTarget(tok)) hasDangerousTarget = true;
    }
  }
  return hasRecursive && hasDangerousTarget;
}

// ---------------------------------------------------------------------------
// CommandFilter (内部)
// ---------------------------------------------------------------------------

class CommandFilter {
  readonly blacklist: ReadonlyArray<string>;
  readonly whitelistMode: boolean;
  readonly whitelist: Set<string>;

  constructor(
    opts: {
      blacklist?: ReadonlyArray<string>;
      whitelistMode?: boolean;
      whitelist?: ReadonlyArray<string>;
    } = {},
  ) {
    this.blacklist = opts.blacklist ?? DEFAULT_COMMAND_BLACKLIST;
    this.whitelistMode = opts.whitelistMode ?? false;
    this.whitelist = new Set(
      (opts.whitelist ?? DEFAULT_COMMAND_WHITELIST).map((w) => w.toLowerCase()),
    );
  }

  check(command: string): { ok: boolean; reason: string } {
    if (!command || !command.trim()) return { ok: false, reason: 'empty command' };

    // PowerShell 危险模式检测
    for (const pat of POWERSHELL_DANGEROUS_PATTERNS) {
      if (pat.test(command)) {
        return {
          ok: false,
          reason: `PowerShell dangerous pattern detected: ${pat.source.slice(0, 60)}`,
        };
      }
    }

    const sub = this.checkSubstitutions(command);
    if (sub) return { ok: false, reason: sub };

    const bl = this.isBlacklisted(command);
    if (bl.blocked)
      return { ok: false, reason: `blacklisted command matches pattern: ${bl.pattern}` };

    if (isDestructiveRm(command)) {
      return {
        ok: false,
        reason: 'destructive rm command not allowed: recursive flag with dangerous target',
      };
    }

    const prefix = this.checkPrefixRestrictions(command);
    if (prefix) return { ok: false, reason: prefix };

    if (this.whitelistMode && !this.isWhitelisted(command)) {
      return { ok: false, reason: `command not in whitelist: ${firstToken(command)}` };
    }
    return { ok: true, reason: 'OK' };
  }

  private checkSubstitutions(command: string): string | null {
    if (command.includes('$(')) return 'command substitution not allowed: $()';
    if (command.includes('`')) return 'command substitution not allowed: backticks';
    if (/![!$\w]/.test(command)) return 'history expansion not allowed';
    if (command.includes('<<<')) return 'here-string not allowed';
    if (/<<(?!<)/.test(command)) return 'heredoc not allowed: <<';
    if (command.includes('<(') || command.includes('>(')) return 'process substitution not allowed';
    return null;
  }

  private checkPrefixRestrictions(command: string): string | null {
    const first = firstToken(command);
    const firstLower = first.replace(/^\\+/, '').toLowerCase();

    if (PRIVILEGE_PREFIXES.has(firstLower)) {
      return `privilege escalation command not allowed: ${first}`;
    }
    if (UNCONDITIONAL_EXECUTOR_PREFIXES.has(firstLower)) {
      return `command executor not allowed: ${first}`;
    }
    const executorTok = findExecutorToken(command);
    if (
      executorTok !== null &&
      (/-(?:c|e|eval|execute|print)\b/.test(command) ||
        command.includes(` --eval `) ||
        command.includes(` --print `) ||
        command.includes(` --execute `))
    ) {
      return `command executor with code execution not allowed: ${executorTok} -c/-e`;
    }
    if (this.isInteractive(command)) {
      return `interactive command not allowed: ${first}`;
    }
    return null;
  }

  isBlacklisted(command: string): { blocked: boolean; pattern: string } {
    if (!command) return { blocked: false, pattern: '' };
    const cmdNormalized = command.trim().replace(/\s+/g, ' ');
    const cmdLower = cmdNormalized.toLowerCase();
    const tokens = shlexSplit(cmdNormalized);
    const tokenizedLower = tokens.join(' ').toLowerCase();

    for (const pattern of this.blacklist) {
      const patLower = pattern.toLowerCase();
      if (patLower.includes('*')) {
        // glob 匹配
        if (this.fnmatch(cmdLower, patLower)) return { blocked: true, pattern };
        // 也尝试 tokenized 匹配
        if (this.fnmatch(tokenizedLower, patLower)) return { blocked: true, pattern };
      } else {
        // 精确匹配：用 startsWith 和 tokenized startsWith 代替 includes
        // 防止 "ls" 匹配 "false" 这类误报
        if (cmdLower === patLower) return { blocked: true, pattern };
        if (cmdLower.startsWith(patLower + ' ') || cmdLower.startsWith(patLower + '\t')) {
          return { blocked: true, pattern };
        }
        // tokenized 匹配
        if (tokenizedLower === patLower) return { blocked: true, pattern };
        if (tokenizedLower.startsWith(patLower + ' ')) {
          return { blocked: true, pattern };
        }
      }
    }
    return { blocked: false, pattern: '' };
  }

  isWhitelisted(command: string): boolean {
    const first = firstToken(command);
    if (!first) return false;
    return this.whitelist.has(first.toLowerCase());
  }

  isInteractive(command: string): boolean {
    const first = firstToken(command);
    if (!first) return false;
    return INTERACTIVE_COMMANDS.has(first.toLowerCase());
  }

  /** glob 风格匹配 (支持 * 和 ?) */
  private fnmatch(text: string, pattern: string): boolean {
    // 将 glob pattern 转为正则
    let re = '^';
    for (const ch of pattern) {
      if (ch === '*') re += '.*';
      else if (ch === '?') re += '.';
      else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    re += '$';
    return new RegExp(re, 'i').test(text);
  }
}

// ---------------------------------------------------------------------------
// 路径校验 (内部，迁移自 _path_validator.py)
// ---------------------------------------------------------------------------

const SENSITIVE_DIR_COMPONENTS = new Set(['.git', '__pycache__']);
const SENSITIVE_FILENAMES = new Set([
  '.codepilot.yml',
  '.codepilot_history.jsonl',
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
]);
const GIT_SENSITIVE_NAMES = new Set(['COMMIT_EDITMSG', 'config', 'index', 'HEAD', 'hooks']);

function isPathAllowed(
  resolved: string,
  workspaceRoot: string,
  allowedDirs: ReadonlyArray<string>,
): boolean {
  if (isSubpath(resolved, workspaceRoot)) return true;
  return allowedDirs.some((d) => isSubpath(resolved, d));
}

function checkSensitivePath(resolved: string): string {
  const parts = resolved.split(path.sep);
  for (const part of parts) {
    if (SENSITIVE_DIR_COMPONENTS.has(part)) return part;
  }
  const base = path.basename(resolved);
  if (SENSITIVE_FILENAMES.has(base)) return base;
  if (parts.includes('.git') && GIT_SENSITIVE_NAMES.has(base)) return `.git/${base}`;
  return '';
}

interface PathValidationContext {
  readonly workspaceRoot: string;
  readonly allowedDirs: ReadonlyArray<string>;
  readonly blockedPaths: ReadonlyArray<string>;
}

function validatePathImpl(
  p: string,
  operation: string,
  ctx: PathValidationContext,
): ValidationResult {
  if (!p || !p.trim()) return { isSafe: false, reason: 'empty path' };
  if (p.includes('%00')) return { isSafe: false, reason: 'null byte in path' };
  if (p.length > 4096) return { isSafe: false, reason: 'path too long' };

  // URL 解码 (双重解码)
  let decoded = p;
  try {
    decoded = decodeURIComponent(decoded);
    decoded = decodeURIComponent(decoded);
  } catch {
    // 解码失败保留原值
  }
  if (decoded.includes('\x00')) return { isSafe: false, reason: 'null byte in path' };
  const target = decoded !== p ? decoded : p;

  // 解析为绝对路径（多重安全解析）
  let resolved: string;
  try {
    const abs = path.isAbsolute(target) ? target : path.join(ctx.workspaceRoot, target);
    resolved = fs.realpathSync(abs);
  } catch {
    // realpath 失败时（如路径不存在或符号链接目标不可达），回退到 path.resolve
    try {
      const abs = path.isAbsolute(target) ? target : path.join(ctx.workspaceRoot, target);
      resolved = path.resolve(abs);
      // 二次验证：对 path.resolve 结果尝试 realpath，检测符号链接逃逸
      try {
        const statResolved = fs.realpathSync(resolved);
        if (statResolved !== resolved) {
          const parentOk =
            isSubpath(statResolved, ctx.workspaceRoot) ||
            ctx.allowedDirs.some((d) => isSubpath(statResolved, d));
          if (!parentOk) {
            return { isSafe: false, reason: `symlink target escapes workspace: ${statResolved}` };
          }
        }
      } catch {
        // statResolved 也失败（如路径不存在），以 path.resolve 结果为准继续校验
      }
    } catch {
      return { isSafe: false, reason: `path resolution failed: ${target}` };
    }
  }

  // 检查 blocked_paths
  for (const bp of ctx.blockedPaths) {
    if (isSubpath(resolved, bp)) {
      return { isSafe: false, reason: `path is blocked: ${bp}` };
    }
  }

  // 检查是否在 workspace_root 或 allowed_dirs 内
  if (!isPathAllowed(resolved, ctx.workspaceRoot, ctx.allowedDirs)) {
    return {
      isSafe: false,
      reason: `path escapes workspace root: ${resolved} (workspace=${ctx.workspaceRoot})`,
    };
  }

  // write 操作额外检查敏感文件
  if (operation.toLowerCase() === 'write') {
    const sensitive = checkSensitivePath(resolved);
    if (sensitive) {
      return { isSafe: false, reason: `writing to sensitive path is not allowed: ${sensitive}` };
    }
  }
  return { isSafe: true, reason: 'OK' };
}

// ---------------------------------------------------------------------------
// SandboxService Effect Service (Layer 1)
// ---------------------------------------------------------------------------

export class SandboxService extends Context.Tag('SandboxService')<
  SandboxService,
  {
    /** 校验路径是否允许指定操作 (operation: read/write) */
    readonly validatePath: (
      p: string,
      operation?: string,
    ) => Effect.Effect<ValidationResult, SandboxError>;
    /** 校验 shell 命令是否允许执行 */
    readonly validateCommand: (command: string) => Effect.Effect<ValidationResult, SandboxError>;
  }
>() {}

/** 链式命令分隔符正则 (换行/||/&&/|/;/&) */
const CHAIN_SPLIT_RE = /\n|\r|\|\||&&|\||;|(?<![<>])&(?![\d>])/;
/** 重定向正则 */
const REDIRECT_RE = /(?:\d*&?>|&)>\|?\s*(\S+)/g;

/** 检查重定向目标路径是否在 workspace 内（返回非 null 表示拒绝） */
function checkRedirects(command: string, ctx: PathValidationContext): ValidationResult | null {
  REDIRECT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REDIRECT_RE.exec(command)) !== null) {
    const redirectPath = m[1];
    const r = validatePathImpl(redirectPath, 'read', ctx);
    if (!r.isSafe) {
      return {
        isSafe: false,
        reason: `redirect to path outside workspace not allowed: ${redirectPath}`,
      };
    }
  }
  return null;
}

/** 检查链式命令每个分段是否通过过滤器（返回非 null 表示拒绝） */
function checkChainSegments(
  command: string,
  commandFilter: CommandFilter,
): ValidationResult | null {
  const segments = command.split(CHAIN_SPLIT_RE);
  for (let seg of segments) {
    seg = seg.trim();
    if (!seg) continue;
    const r = commandFilter.check(seg);
    if (!r.ok) {
      return { isSafe: false, reason: `chain segment '${seg}' rejected: ${r.reason}` };
    }
  }
  return null;
}

/** 创建 SandboxLive (factory: 接受 SandboxConfig) */
export const SandboxLive = (config: SandboxConfig): Layer.Layer<SandboxService> =>
  Layer.sync(SandboxService, () => {
    const blockedPaths = (config.blockedPaths ?? DEFAULT_BLOCKED_PATHS).map((p) =>
      path.resolve(expandUser(p)),
    );
    const commandFilter = new CommandFilter({
      blacklist: config.commandBlacklist ?? DEFAULT_COMMAND_BLACKLIST,
      whitelistMode: config.commandWhitelistMode ?? false,
      whitelist: config.commandWhitelist ?? DEFAULT_COMMAND_WHITELIST,
    });
    const ctx: PathValidationContext = {
      workspaceRoot: path.resolve(config.workspaceRoot),
      allowedDirs: (config.allowedDirs ?? []).map((d) => path.resolve(d)),
      blockedPaths,
    };

    return {
      validatePath: (p, operation = 'read') =>
        Effect.try({
          try: () => validatePathImpl(p, operation, ctx),
          catch: (e) => new SandboxError(`path validation failed: ${String(e)}`),
        }),
      validateCommand: (command) =>
        Effect.sync(() => {
          if (!command || !command.trim()) {
            return { isSafe: false, reason: 'empty command' };
          }
          const redirectResult = checkRedirects(command, ctx);
          if (redirectResult) return redirectResult;
          const chainResult = checkChainSegments(command, commandFilter);
          if (chainResult) return chainResult;
          return { isSafe: true, reason: 'OK' };
        }),
    };
  });
