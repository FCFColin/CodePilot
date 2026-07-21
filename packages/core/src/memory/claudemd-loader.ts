// @codepilot/core — Claude Code 协议兼容：CLAUDE.md 4 层加载器
// 对应 Claude Code: src/utils/claudemd.ts (getMemoryFiles)
//
// 4 层加载策略（按加载顺序，后者优先先生成更高优先级）:
// 1. Managed — 全局 managed-settings.json 指向的 memory 文件（企业策略）
// 2. User    — ~/.claude/CLAUDE.md（用户私有全局指令）
// 3. Project — .claude/CLAUDE.md 与 CLAUDE.md（仓库签入指令）
// 4. Local   — .claude/CLAUDE.local.md 与 CLAUDE.local.md（私有项目指令，不签入）
//
// @include 指令:
// - 语法: @path, @./relative, @~/home, @/absolute
// - 仅在叶子文本节点生效（跳过围栏代码块 ``` 与行内代码 `）
// - 递归加载，循环引用通过 processedPaths 集合检测
// - 最大递归深度 MAX_INCLUDE_DEPTH=5
// - 不存在的文件静默忽略（ENOENT/EISDIR）
// - 被引用文件作为独立条目，排在引用文件之前
//
// 设计要点（与 Claude Code 差异）:
// - 不依赖 marked Lexer：用基于行的状态机跳过围栏代码块，足够准确且零依赖
// - Fs 操作通过 ClaudeMdFs 接口注入（默认 node:fs/promises），便于测试
// - managedMemoryPath 由调用方注入（core 包不依赖 settings 模块）
// - 仅扫描 cwd 层的 Project/Local 文件，不做 root→cwd 向上遍历（简化）
import { Effect, Schema } from 'effect';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ============================================================================
// 错误类型（ADR-024: Schema.TaggedError）
// ============================================================================

/** CLAUDE.md 加载错误。 */
export class ClaudeMdError extends Schema.TaggedError<ClaudeMdError>()('ClaudeMdError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 数据模型
// ============================================================================

/** CLAUDE.md 来源层级（对应 Claude Code MemoryType 的 4 层子集）。 */
export type ClaudeMdType = 'managed' | 'user' | 'project' | 'local';

/** 加载后的 CLAUDE.md 文件信息。 */
export interface ClaudeMdFile {
  /** 文件绝对路径 */
  readonly path: string;
  /** 来源层级 */
  readonly type: ClaudeMdType;
  /** 文件内容（已剥离 frontmatter 之外无处理；@include 未展开到本字段） */
  readonly content: string;
  /** 引用本文件的父文件路径（@include 关系）；顶层文件为 undefined */
  readonly parent?: string;
}

// ============================================================================
// Fs 适配器（注入式，便于测试）
// ============================================================================

export interface ClaudeMdFs {
  readonly readFile: (filePath: string) => Effect.Effect<string, ClaudeMdError>;
  readonly readdir: (dirPath: string) => Effect.Effect<ReadonlyArray<string>, ClaudeMdError>;
}

/** 默认 node:fs/promises 适配器。 */
export const nodeClaudeMdFs: ClaudeMdFs = {
  readFile: (filePath) =>
    Effect.tryPromise({
      try: () => fs.readFile(filePath, 'utf-8'),
      catch: (e) => new ClaudeMdError({ message: `读取文件失败: ${filePath}`, cause: e }),
    }),
  readdir: (dirPath) =>
    Effect.tryPromise({
      try: async () => await fs.readdir(dirPath),
      catch: (e) => new ClaudeMdError({ message: `读取目录失败: ${dirPath}`, cause: e }),
    }),
};

// ============================================================================
// 配置
// ============================================================================

export interface ClaudeMdLoaderOptions {
  /** 项目根目录，默认 process.cwd() */
  readonly cwd?: string;
  /** 用户主目录，默认 os.homedir() */
  readonly homeDir?: string;
  /** managed 层 memory 文件路径（由 managed-settings.json 注入）；省略则跳过 managed 层 */
  readonly managedMemoryPath?: string;
  /** Fs 适配器，默认 nodeClaudeMdFs */
  readonly fs?: ClaudeMdFs;
  /** 是否启用 user 层（~/.claude/CLAUDE.md），默认 true */
  readonly enableUser?: boolean;
  /** 是否启用 project 层，默认 true */
  readonly enableProject?: boolean;
  /** 是否启用 local 层，默认 true */
  readonly enableLocal?: boolean;
}

// ============================================================================
// 常量
// ============================================================================

/** @include 最大递归深度（防止无限递归）。 */
export const MAX_INCLUDE_DEPTH = 5;

/** 推荐的 memory 文件最大字符数（对应 Claude Code MAX_MEMORY_CHARACTER_COUNT）。 */
export const MAX_MEMORY_CHARACTER_COUNT = 40000;

/**
 * @include 允许的文本文件扩展名集合。
 * 阻止二进制文件（图片、PDF）被加载进 memory。
 */
export const TEXT_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.md',
  '.txt',
  '.text',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.csv',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.py',
  '.pyi',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.swift',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.env',
  '.ini',
  '.cfg',
  '.conf',
  '.properties',
  '.sql',
  '.graphql',
  '.proto',
  '.vue',
  '.svelte',
  '.php',
  '.lua',
  '.r',
  '.dart',
  '.log',
  '.diff',
  '.patch',
]);

/**
 * @include 路径提取正则（对应 Claude Code claudemd.ts）。
 * 匹配 @path, @./path, @~/path, @/path；反斜杠转义空格。
 */
const INCLUDE_RE = /(?:^|\s)@((?:[^\s\\]|\\ )+)/g;

/** 系统提示注入前缀（对应 Claude Code MEMORY_INSTRUCTION_PROMPT）。 */
export const MEMORY_INSTRUCTION_PROMPT =
  'Codebase and user instructions are shown below. Be sure to adhere to these instructions. Important: These instructions OVERRIDE any default behavior and you MUST follow them exactly as written.';

// ============================================================================
// @include 路径提取（跳过代码块）
// ============================================================================

/**
 * 从 memory 文件内容中提取 @include 引用路径。
 *
 * 跳过围栏代码块（``` ... ```）与行内代码（` ... `）内的 @path，
 * 对应 Claude Code 的 "Works in leaf text nodes only" 语义。
 *
 * 实现采用基于行的状态机，不依赖 marked Lexer（零依赖）。
 *
 * @param content 文件内容
 * @returns 去重后的 @include 路径列表（未解析，原始字符串）
 */
export function extractIncludePaths(content: string): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  let inFence = false;

  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    // 围栏代码块切换检测（``` 或 ~~~ 开头的行）
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // 移除行内代码块（`code`），避免提取其中的 @path
    const cleaned = line.replace(/`[^`]*`/g, ' ');

    let match: RegExpExecArray | null;
    INCLUDE_RE.lastIndex = 0;
    while ((match = INCLUDE_RE.exec(cleaned)) !== null) {
      let p = match[1];
      if (!p) continue;
      // 剥离 fragment（#heading）
      const hashIdx = p.indexOf('#');
      if (hashIdx !== -1) p = p.substring(0, hashIdx);
      if (!p) continue;
      // 反转义空格
      p = p.replace(/\\ /g, ' ');
      if (isValidIncludePath(p) && !seen.has(p)) {
        seen.add(p);
        paths.push(p);
      }
    }
  }
  return paths;
}

/** 校验 @include 路径是否合法（对应 Claude Code isValidPath 逻辑）。 */
function isValidIncludePath(p: string): boolean {
  if (p.startsWith('./')) return true;
  if (p.startsWith('~/')) return true;
  if (p.startsWith('/') && p !== '/') return true;
  // 裸路径：不能以 @ 开头，不能以特殊字符开头，须以字母/数字/._- 开头
  if (p.startsWith('@')) return false;
  if (/^[#%^&*()]+/.test(p)) return false;
  return /^[a-zA-Z0-9._-]/.test(p);
}

// ============================================================================
// 路径解析
// ============================================================================

/**
 * 解析 @include 路径为绝对路径。
 *
 * - `~/path` → 相对于 homeDir
 * - `/path`   → 绝对路径
 * - `./path` 或裸 `path` → 相对于 basePath 所在目录
 *
 * @param includePath 原始 @include 路径
 * @param basePath 引用该路径的文件路径（用于解析相对路径）
 * @param homeDir 用户主目录
 */
export function resolveIncludePath(includePath: string, basePath: string, homeDir: string): string {
  if (includePath.startsWith('~/')) {
    return path.join(homeDir, includePath.slice(2));
  }
  if (includePath.startsWith('/')) {
    return includePath;
  }
  // ./ 或裸路径 → 相对于引用文件所在目录
  const baseDir = path.dirname(basePath);
  const rel = includePath.startsWith('./') ? includePath.slice(2) : includePath;
  return path.join(baseDir, rel);
}

// ============================================================================
// 单文件处理（递归 @include）
// ============================================================================

/**
 * 递归处理一个 memory 文件及其 @include 引用。
 *
 * - 循环引用检测：通过 processedPaths 集合（已规范化路径）
 * - 深度限制：depth >= MAX_INCLUDE_DEPTH 时停止
 * - 非文本扩展名跳过
 * - 不存在文件静默忽略（readFile 失败时返回空数组）
 * - 被引用文件排在引用文件之前（includes first, then main）
 *
 * @param filePath 文件路径
 * @param type 来源层级
 * @param processedPaths 已处理路径集合（循环检测，会被修改）
 * @param depth 当前递归深度
 * @param parent 父文件路径
 * @param fsImpl Fs 适配器
 * @param homeDir 用户主目录
 */
export function processMemoryFile(
  filePath: string,
  type: ClaudeMdType,
  processedPaths: Set<string>,
  depth: number,
  parent: string | undefined,
  fsImpl: ClaudeMdFs,
  homeDir: string,
): Effect.Effect<ReadonlyArray<ClaudeMdFile>, ClaudeMdError> {
  return Effect.gen(function* () {
    const normalized = normalizePath(filePath);
    if (processedPaths.has(normalized) || depth >= MAX_INCLUDE_DEPTH) {
      return [];
    }

    // 非文本扩展名跳过
    const ext = path.extname(filePath).toLowerCase();
    if (ext && !TEXT_FILE_EXTENSIONS.has(ext)) {
      return [];
    }

    processedPaths.add(normalized);

    // 读取文件（失败静默忽略：ENOENT/EISDIR/EACCES）
    const content = yield* fsImpl
      .readFile(filePath)
      .pipe(Effect.catchAll(() => Effect.succeed('')));
    if (!content.trim()) return [];

    const result: ClaudeMdFile[] = [];

    // 先递归处理 @include 引用（被引用文件排在前面）
    if (depth < MAX_INCLUDE_DEPTH - 1) {
      const includePaths = extractIncludePaths(content);
      for (const rawPath of includePaths) {
        const resolved = resolveIncludePath(rawPath, filePath, homeDir);
        const included = yield* processMemoryFile(
          resolved,
          type,
          processedPaths,
          depth + 1,
          filePath,
          fsImpl,
          homeDir,
        );
        result.push(...included);
      }
    }

    // 主文件（标注 parent）
    result.push({
      path: filePath,
      type,
      content,
      ...(parent !== undefined ? { parent } : {}),
    });
    return result;
  });
}

// ============================================================================
// 路径规范化（循环检测用）
// ============================================================================

/**
 * 规范化路径用于循环检测比较。
 * 统一大小写（Windows 盘符）与分隔符。
 */
function normalizePath(p: string): string {
  let normalized = p.replace(/\\/g, '/');
  // Windows 盘符小写统一（C:\ → c:/）
  if (/^[A-Z]:\//.test(normalized)) {
    normalized = normalized[0]!.toLowerCase() + normalized.slice(1);
  }
  return normalized;
}

// ============================================================================
// 4 层加载主入口
// ============================================================================

/**
 * 加载 4 层 CLAUDE.md memory 文件。
 *
 * 加载顺序（后者优先先生成更高优先级，对应 Claude Code 语义）:
 * 1. managed — managedMemoryPath 指向的文件
 * 2. user    — ~/.claude/CLAUDE.md
 * 3. project — <cwd>/.claude/CLAUDE.md 与 <cwd>/CLAUDE.md
 * 4. local   — <cwd>/.claude/CLAUDE.local.md 与 <cwd>/CLAUDE.local.md
 *
 * @include 引用递归展开，被引用文件作为独立条目。
 * 跨层去重：同一文件（规范化路径）仅加载一次（首次出现的层优先）。
 *
 * @param options 加载配置
 * @returns ClaudeMdFile 数组（按加载顺序）
 */
export function loadClaudeMd(
  options: ClaudeMdLoaderOptions = {},
): Effect.Effect<ReadonlyArray<ClaudeMdFile>, ClaudeMdError> {
  return Effect.gen(function* () {
    const cwd = options.cwd ?? process.cwd();
    const homeDir = options.homeDir ?? os.homedir();
    const fsImpl = options.fs ?? nodeClaudeMdFs;
    const enableUser = options.enableUser ?? true;
    const enableProject = options.enableProject ?? true;
    const enableLocal = options.enableLocal ?? true;

    const result: ClaudeMdFile[] = [];
    const processedPaths = new Set<string>();

    // 1. Managed 层
    if (options.managedMemoryPath) {
      const files = yield* processMemoryFile(
        options.managedMemoryPath,
        'managed',
        processedPaths,
        0,
        undefined,
        fsImpl,
        homeDir,
      );
      result.push(...files);
    }

    // 2. User 层
    if (enableUser) {
      const userPath = path.join(homeDir, '.claude', 'CLAUDE.md');
      const files = yield* processMemoryFile(
        userPath,
        'user',
        processedPaths,
        0,
        undefined,
        fsImpl,
        homeDir,
      );
      result.push(...files);
    }

    // 3. Project 层（.claude/CLAUDE.md 与 CLAUDE.md）
    if (enableProject) {
      const projectPaths = [path.join(cwd, '.claude', 'CLAUDE.md'), path.join(cwd, 'CLAUDE.md')];
      for (const p of projectPaths) {
        const files = yield* processMemoryFile(
          p,
          'project',
          processedPaths,
          0,
          undefined,
          fsImpl,
          homeDir,
        );
        result.push(...files);
      }
    }

    // 4. Local 层（.claude/CLAUDE.local.md 与 CLAUDE.local.md）
    if (enableLocal) {
      const localPaths = [
        path.join(cwd, '.claude', 'CLAUDE.local.md'),
        path.join(cwd, 'CLAUDE.local.md'),
      ];
      for (const p of localPaths) {
        const files = yield* processMemoryFile(
          p,
          'local',
          processedPaths,
          0,
          undefined,
          fsImpl,
          homeDir,
        );
        result.push(...files);
      }
    }

    return result;
  });
}

// ============================================================================
// 渲染为系统提示
// ============================================================================

/**
 * 将加载的 memory 文件渲染为系统提示字符串。
 *
 * 对应 Claude Code getClaudeMds：每层附加描述说明，整体前置 MEMORY_INSTRUCTION_PROMPT。
 *
 * @param files loadClaudeMd 返回的文件列表
 * @param filter 可选：按层级过滤
 */
export function renderClaudeMdPrompt(
  files: ReadonlyArray<ClaudeMdFile>,
  filter?: (type: ClaudeMdType) => boolean,
): string {
  const memories: string[] = [];

  for (const file of files) {
    if (filter && !filter(file.type)) continue;
    const content = file.content.trim();
    if (!content) continue;

    const description = TYPE_DESCRIPTIONS[file.type];
    memories.push(`Contents of ${file.path}${description}:\n\n${content}`);
  }

  if (memories.length === 0) return '';
  return `${MEMORY_INSTRUCTION_PROMPT}\n\n${memories.join('\n\n')}`;
}

/** 各层级的人类可读描述（对应 Claude Code description 逻辑）。 */
const TYPE_DESCRIPTIONS: Record<ClaudeMdType, string> = {
  managed: ' (managed policy instructions, applied to all users)',
  user: " (user's private global instructions for all projects)",
  project: ' (project instructions, checked into the codebase)',
  local: " (user's private project instructions, not checked in)",
};

// ============================================================================
// 工具函数
// ============================================================================

/**
 * 判断文件路径是否为 memory 文件（CLAUDE.md / CLAUDE.local.md）。
 * 对应 Claude Code isMemoryFilePath 的核心子集。
 */
export function isClaudeMdFilePath(filePath: string): boolean {
  const name = path.basename(filePath);
  return name === 'CLAUDE.md' || name === 'CLAUDE.local.md';
}

/** 返回内容超过阈值的 memory 文件（对应 Claude Code getLargeMemoryFiles）。 */
export function getLargeClaudeMdFiles(
  files: ReadonlyArray<ClaudeMdFile>,
): ReadonlyArray<ClaudeMdFile> {
  return files.filter((f) => f.content.length > MAX_MEMORY_CHARACTER_COUNT);
}
