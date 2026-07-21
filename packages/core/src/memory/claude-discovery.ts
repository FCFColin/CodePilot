// @codepilot/core — Claude Code 协议兼容：.claude/skills/ 与 .claude/commands/ 自动发现
// 对应 Claude Code: src/skills/loadSkillsDir.ts (getSkillDirCommands)
//
// 发现规则（对应 Claude Code 语义）:
//
// /skills/ 目录（推荐格式）:
// - 仅支持目录格式: skill-name/SKILL.md
// - 技能名 = 目录名（entry.name）
// - SKILL.md 不存在则跳过该目录
//
// /commands/ 目录（遗留格式）:
// - 支持 .md 文件（平铺）与目录格式（SKILL.md 优先）
// - 命令名 = 相对路径去 .md 后缀，分隔符 → ':'
//   例: commands/foo.md → foo; commands/sub/bar.md → sub:bar
// - 同目录下若存在 SKILL.md，仅加载它，名字取父目录名
//
// 设计要点（与 Claude Code 差异）:
// - 不解析 frontmatter（仅发现路径与命名，frontmatter 解析交给 SkillService）
// - 不做 symlink 解析与去重（简化，由调用方按需处理）
// - Fs 通过 ClaudeDiscoveryFs 接口注入（默认 node:fs/promises）
// - 发现结果可直接喂给 SkillService.scanDirectory 的 listMarkdown 回调
import { Effect, Schema } from 'effect';
import { promises as fs, type Dirent } from 'node:fs';
import path from 'node:path';
import { ClaudeMdError, type ClaudeMdFs, nodeClaudeMdFs } from './claudemd-loader';

// ============================================================================
// 错误类型
// ============================================================================

/** Claude 自动发现错误。复用 ClaudeMdError 语义（同属 Claude 协议兼容模块）。 */
export { ClaudeMdError as ClaudeDiscoveryError };

// ============================================================================
// 数据模型
// ============================================================================

/** 发现来源：skills 目录（推荐）或 commands 目录（遗留）。 */
export type ClaudeDiscoverySource = 'skills' | 'commands';

/** 自动发现的 skill/command 条目。 */
export interface DiscoveredClaudeEntry {
  /** 技能名（skills: 目录名；commands: 带命名空间的相对路径） */
  readonly name: string;
  /** SKILL.md / .md 文件绝对路径 */
  readonly filePath: string;
  /** 技能根目录（SKILL.md 所在目录，用于解析相对资源） */
  readonly skillDir: string;
  /** 来源 */
  readonly source: ClaudeDiscoverySource;
}

// ============================================================================
// Fs 适配器（注入式，便于测试）
// ============================================================================

export interface ClaudeDiscoveryFs extends ClaudeMdFs {
  /** 读取目录条目（含类型信息），失败时返回空数组（目录不存在等）。 */
  readonly readdirWithTypes: (
    dirPath: string,
  ) => Effect.Effect<ReadonlyArray<Dirent>, ClaudeMdError>;
}

/** 默认 node:fs/promises 适配器。 */
export const nodeClaudeDiscoveryFs: ClaudeDiscoveryFs = {
  ...nodeClaudeMdFs,
  readdirWithTypes: (dirPath) =>
    Effect.tryPromise({
      try: () => fs.readdir(dirPath, { withFileTypes: true }),
      catch: (e) => new ClaudeMdError({ message: `读取目录失败: ${dirPath}`, cause: e }),
    }),
};

// ============================================================================
// 配置
// ============================================================================

export interface ClaudeDiscoveryOptions {
  /** 项目根目录，默认 process.cwd() */
  readonly cwd?: string;
  /** Fs 适配器，默认 nodeClaudeDiscoveryFs */
  readonly fs?: ClaudeDiscoveryFs;
  /** skills 目录名，默认 "skills" */
  readonly skillsDirName?: string;
  /** commands 目录名，默认 "commands" */
  readonly commandsDirName?: string;
  /** .claude 父目录名，默认 ".claude" */
  readonly claudeDirName?: string;
}

// ============================================================================
// skills 目录扫描（skill-name/SKILL.md 格式）
// ============================================================================

/**
 * 扫描 .claude/skills/ 目录，发现 skill-name/SKILL.md 格式的技能。
 *
 * - 仅处理子目录（非 .md 文件）
 * - 每个子目录查找 SKILL.md（大小写敏感）
 * - 不存在 SKILL.md 的子目录跳过
 * - 读取失败（目录不存在）返回空数组
 *
 * @param skillsDir skills 目录绝对路径
 * @param fsImpl Fs 适配器
 */
export function scanClaudeSkills(
  skillsDir: string,
  fsImpl: ClaudeDiscoveryFs = nodeClaudeDiscoveryFs,
): Effect.Effect<ReadonlyArray<DiscoveredClaudeEntry>, ClaudeMdError> {
  return Effect.gen(function* () {
    const entries = yield* fsImpl
      .readdirWithTypes(skillsDir)
      .pipe(Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<Dirent>)));

    const result: DiscoveredClaudeEntry[] = [];
    for (const entry of Array.from(entries).sort((a, b) => a.name.localeCompare(b.name))) {
      // 仅目录格式（含符号链接，由 stat 判定）
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

      const skillDirPath = path.join(skillsDir, entry.name);
      const skillFilePath = path.join(skillDirPath, 'SKILL.md');

      // 验证 SKILL.md 可读（不存在则跳过）
      const readable = yield* fsImpl.readFile(skillFilePath).pipe(
        Effect.map(() => true),
        Effect.catchAll(() => Effect.succeed(false)),
      );
      if (!readable) continue;

      result.push({
        name: entry.name,
        filePath: skillFilePath,
        skillDir: skillDirPath,
        source: 'skills',
      });
    }
    return result;
  });
}

// ============================================================================
// commands 目录扫描（遗留 .md 格式）
// ============================================================================

/**
 * 扫描 .claude/commands/ 目录，发现 .md 格式的命令（遗留格式）。
 *
 * - 递归扫描子目录
 * - .md 文件作为命令，名字 = 相对路径去 .md，分隔符 → ':'
 * - 同目录下若存在 SKILL.md，仅加载它，名字取父目录名（对应 transformSkillFiles）
 * - 读取失败返回空数组
 *
 * @param commandsDir commands 目录绝对路径
 * @param fsImpl Fs 适配器
 */
export function scanClaudeCommands(
  commandsDir: string,
  fsImpl: ClaudeDiscoveryFs = nodeClaudeDiscoveryFs,
): Effect.Effect<ReadonlyArray<DiscoveredClaudeEntry>, ClaudeMdError> {
  return Effect.gen(function* () {
    const result: DiscoveredClaudeEntry[] = [];
    const visited = new Set<string>();
    yield* walkCommandsDir(commandsDir, commandsDir, fsImpl, visited, result);
    return result;
  });
}

/**
 * 递归遍历 commands 目录。
 *
 * @param currentDir 当前目录
 * @param baseDir commands 根目录（用于计算命名空间）
 * @param fsImpl Fs 适配器
 * @param visited 已访问目录（循环检测）
 * @param result 累积结果（会被修改）
 */
function walkCommandsDir(
  currentDir: string,
  baseDir: string,
  fsImpl: ClaudeDiscoveryFs,
  visited: Set<string>,
  result: DiscoveredClaudeEntry[],
): Effect.Effect<void, ClaudeMdError> {
  return Effect.gen(function* () {
    const normalized = normalizeDirPath(currentDir);
    if (visited.has(normalized)) return;
    visited.add(normalized);

    const entries = yield* fsImpl
      .readdirWithTypes(currentDir)
      .pipe(Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<Dirent>)));

    // 先收集本目录的 .md 文件，应用 SKILL.md 优先规则
    const mdFiles: { name: string; filePath: string }[] = [];
    const subdirs: string[] = [];

    for (const entry of Array.from(entries).sort((a, b) => a.name.localeCompare(b.name))) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        subdirs.push(entryPath);
      } else if (entry.isFile() && entry.name.toLowerCase() === 'skill.md') {
        mdFiles.push({ name: entry.name, filePath: entryPath });
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        mdFiles.push({ name: entry.name, filePath: entryPath });
      }
    }

    // 应用 SKILL.md 优先：同目录有 SKILL.md 则仅保留它
    const filtered = applySkillFileTransform(mdFiles);

    for (const f of filtered) {
      const isSkill = path.basename(f.filePath).toLowerCase() === 'skill.md';
      const name = isSkill
        ? buildSkillCommandName(f.filePath, baseDir)
        : buildRegularCommandName(f.filePath, baseDir);
      result.push({
        name,
        filePath: f.filePath,
        skillDir: isSkill ? path.dirname(f.filePath) : path.dirname(f.filePath),
        source: 'commands',
      });
    }

    // 递归子目录
    for (const sub of subdirs) {
      yield* walkCommandsDir(sub, baseDir, fsImpl, visited, result);
    }
  });
}

/**
 * 应用 SKILL.md 优先规则（对应 Claude Code transformSkillFiles）。
 * 同目录下若存在 SKILL.md，仅保留 SKILL.md，丢弃其他 .md 文件。
 */
function applySkillFileTransform(
  files: ReadonlyArray<{ name: string; filePath: string }>,
): ReadonlyArray<{ name: string; filePath: string }> {
  const byDir = new Map<string, { name: string; filePath: string }[]>();
  for (const f of files) {
    const dir = path.dirname(f.filePath);
    const arr = byDir.get(dir) ?? [];
    arr.push(f);
    byDir.set(dir, arr);
  }

  const result: { name: string; filePath: string }[] = [];
  for (const arr of byDir.values()) {
    const skillFiles = arr.filter((f) => path.basename(f.filePath).toLowerCase() === 'skill.md');
    if (skillFiles.length > 0) {
      result.push(skillFiles[0]!);
    } else {
      result.push(...arr);
    }
  }
  return result;
}

// ============================================================================
// 命名规则（对应 Claude Code getSkillCommandName / getRegularCommandName）
// ============================================================================

/** SKILL.md 格式命令名 = 父目录名 + 命名空间。 */
function buildSkillCommandName(filePath: string, baseDir: string): string {
  const skillDir = path.dirname(filePath);
  const parentOfSkillDir = path.dirname(skillDir);
  const commandBaseName = path.basename(skillDir);
  const namespace = buildNamespace(parentOfSkillDir, baseDir);
  return namespace ? `${namespace}:${commandBaseName}` : commandBaseName;
}

/** 普通 .md 文件命令名 = 文件名去 .md + 命名空间。 */
function buildRegularCommandName(filePath: string, baseDir: string): string {
  const fileName = path.basename(filePath);
  const fileDir = path.dirname(filePath);
  const commandBaseName = fileName.replace(/\.md$/, '');
  const namespace = buildNamespace(fileDir, baseDir);
  return namespace ? `${namespace}:${commandBaseName}` : commandBaseName;
}

/** 构建命名空间：相对 baseDir 的路径，分隔符 → ':'。 */
function buildNamespace(targetDir: string, baseDir: string): string {
  const normalizedBase = baseDir.endsWith(path.sep) ? baseDir.slice(0, -1) : baseDir;
  if (targetDir === normalizedBase) return '';
  const rel = path.relative(normalizedBase, targetDir);
  return rel ? rel.split(path.sep).join(':') : '';
}

// ============================================================================
// 综合扫描入口
// ============================================================================

/**
 * 扫描项目 .claude/skills/ 与 .claude/commands/ 目录。
 *
 * 便捷入口：从 cwd/.claude/ 下同时发现 skills 与 commands。
 *
 * @param options 配置
 * @returns 发现条目数组（skills 在前，commands 在后）
 */
export function scanClaudeDirectories(
  options: ClaudeDiscoveryOptions = {},
): Effect.Effect<ReadonlyArray<DiscoveredClaudeEntry>, ClaudeMdError> {
  return Effect.gen(function* () {
    const cwd = options.cwd ?? process.cwd();
    const fsImpl = options.fs ?? nodeClaudeDiscoveryFs;
    const claudeDirName = options.claudeDirName ?? '.claude';
    const skillsDirName = options.skillsDirName ?? 'skills';
    const commandsDirName = options.commandsDirName ?? 'commands';

    const claudeDir = path.join(cwd, claudeDirName);
    const skillsDir = path.join(claudeDir, skillsDirName);
    const commandsDir = path.join(claudeDir, commandsDirName);

    const [skills, commands] = yield* Effect.all([
      scanClaudeSkills(skillsDir, fsImpl),
      scanClaudeCommands(commandsDir, fsImpl),
    ]);

    return [...skills, ...commands];
  });
}

// ============================================================================
// 工具函数
// ============================================================================

/** 规范化目录路径用于循环检测。 */
function normalizeDirPath(p: string): string {
  let normalized = path.resolve(p).replace(/\\/g, '/');
  if (/^[A-Z]:\//.test(normalized)) {
    normalized = normalized[0]!.toLowerCase() + normalized.slice(1);
  }
  return normalized;
}

/**
 * 将发现条目转换为 SkillService.scanDirectory 兼容的 listMarkdown 回调。
 *
 * 便于调用方将发现结果直接喂给 SkillService：
 * ```ts
 * const entries = yield* scanClaudeDirectories({ cwd })
 * const listMarkdown = () => Effect.succeed(entries.map(e => e.filePath))
 * yield* skillService.scanDirectory(dir, "project", yamlParse, readFile, listMarkdown)
 * ```
 */
export function discoveredToMarkdownList(
  entries: ReadonlyArray<DiscoveredClaudeEntry>,
): ReadonlyArray<string> {
  return entries.map((e) => e.filePath);
}
