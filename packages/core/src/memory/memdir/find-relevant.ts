// @codepilot/core — 跨会话记忆增强（memdir）：相关性检索
// 对应 Claude Code: src/memdir/findRelevantMemories.ts
//
// 基于关键词的记忆检索：扫描记忆目录 → 对 query 分词 → 与每个记忆的
// filename/description/type 做关键词重叠打分 → 返回 Top-N。
//
// 设计要点（与 Claude Code 差异）:
// - Claude Code 用 Sonnet LLM side_query 做相关性选择（需要 API 调用 + JSON schema 输出）
// - 我们改用零依赖关键词匹配（无 LLM 调用，无网络，确定性，可离线）
// - 打分权重: filename 命中(3) > description 命中(2) > type 精确命中(1)
// - 排序: 分数降序 → mtime 新→旧（近期记忆优先）
// - recentTools 过滤: 剔除正在使用的工具的参考文档（避免噪声，对应 Claude Code 同名参数语义）
import { Effect } from 'effect';
import { scanMemoryFiles, MemdirError, type MemoryHeader, type MemoryScanFs } from './memory-scan';

// ============================================================================
// 数据模型
// ============================================================================

/** 检索到的相关记忆。 */
export interface RelevantMemory {
  /** 文件绝对路径 */
  readonly path: string;
  /** 相对文件名（用于回显） */
  readonly filename: string;
  /** 相关性分数（越高越相关） */
  readonly score: number;
  /** 最后修改时间毫秒 */
  readonly mtimeMs: number;
  /** frontmatter.description */
  readonly description: string | null;
}

/** findRelevantMemories 选项。 */
export interface FindRelevantOptions {
  /** 返回结果上限，默认 5 */
  readonly limit?: number;
  /** Fs 适配器，默认 nodeMemoryScanFs */
  readonly fs?: MemoryScanFs;
  /** 最近使用的工具名列表（用于过滤工具参考文档噪声） */
  readonly recentTools?: ReadonlyArray<string>;
  /** 已在前序轮次展示的路径集合（避免重复推送） */
  readonly alreadySurfaced?: ReadonlySet<string>;
  /** 最低分数阈值（低于此值的记忆不返回），默认 1 */
  readonly minScore?: number;
}

// ============================================================================
// 默认值
// ============================================================================

/** 默认返回上限（对应 Claude Code 的 5 槽位预算）。 */
export const DEFAULT_RELEVANT_LIMIT = 5;

/** 默认最低分数（至少一个关键词命中）。 */
export const DEFAULT_MIN_SCORE = 1;

// ============================================================================
// 分词
// ============================================================================

/** 英文停用词集合（过滤高频无信息量词）。 */
const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'may',
  'might',
  'must',
  'shall',
  'can',
  'to',
  'of',
  'in',
  'for',
  'on',
  'with',
  'at',
  'by',
  'from',
  'as',
  'into',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'between',
  'under',
  'here',
  'there',
  'when',
  'where',
  'why',
  'how',
  'all',
  'each',
  'few',
  'more',
  'most',
  'other',
  'some',
  'such',
  'no',
  'nor',
  'not',
  'only',
  'own',
  'same',
  'so',
  'than',
  'too',
  'very',
  'just',
  'this',
  'that',
  'these',
  'those',
  'i',
  'you',
  'he',
  'she',
  'it',
  'we',
  'they',
  'and',
  'or',
  'but',
  'if',
  'while',
  'about',
  'my',
  'your',
  'his',
  'her',
  'its',
  'our',
  'their',
  'me',
  'him',
  'them',
  'us',
]);

/**
 * 将文本分词为小写关键词数组。
 *
 * - 按非字母数字下划线分割
 * - 过滤停用词与长度 < 2 的碎片
 * - 去重
 */
export function tokenize(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9_]+/)) {
    if (raw.length < 2) continue;
    if (STOPWORDS.has(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    result.push(raw);
  }
  return result;
}

// ============================================================================
// 打分
// ============================================================================

/** filename 命中权重。 */
const WEIGHT_FILENAME = 3;
/** description 命中权重。 */
const WEIGHT_DESCRIPTION = 2;
/** type 精确命中权重。 */
const WEIGHT_TYPE = 1;

/**
 * 计算单个记忆与 query 关键词的相关性分数。
 *
 * - filename 子串匹配：权重 3（文件名是记忆主题的最强信号）
 * - description 子串匹配：权重 2
 * - type 精确匹配：权重 1
 * - 多个关键词命中则累加
 */
export function scoreMemory(header: MemoryHeader, queryTokens: ReadonlyArray<string>): number {
  if (queryTokens.length === 0) return 0;

  const filenameLower = header.filename.toLowerCase();
  const descLower = header.description?.toLowerCase() ?? '';
  const typeLower = header.type ?? '';

  let score = 0;
  for (const qt of queryTokens) {
    if (filenameLower.includes(qt)) score += WEIGHT_FILENAME;
    if (descLower.includes(qt)) score += WEIGHT_DESCRIPTION;
    if (typeLower === qt) score += WEIGHT_TYPE;
  }
  return score;
}

// ============================================================================
// 工具文档噪声过滤
// ============================================================================

/**
 * 判断记忆是否为最近使用工具的参考文档（应过滤以避免噪声）。
 *
 * 启发式：filename/description 中包含 recentTools 中的工具名时视为工具文档。
 * 仍保留包含"警告/gotcha/issue"的工具记忆（这些在工具活跃使用时最有价值）。
 */
function isRecentToolReference(header: MemoryHeader, recentTools: ReadonlyArray<string>): boolean {
  if (recentTools.length === 0) return false;

  const combined = `${header.filename} ${header.description ?? ''}`.toLowerCase();
  const warningMarkers = ['warning', 'gotcha', 'issue', 'caveat', 'pitfall', 'bug'];

  // 含警告标记的工具记忆不过滤
  if (warningMarkers.some((w) => combined.includes(w))) return false;

  return recentTools.some((tool) => combined.includes(tool.toLowerCase()));
}

// ============================================================================
// 主入口
// ============================================================================

/**
 * 检索与 query 相关的记忆文件。
 *
 * 算法:
 * 1. scanMemoryFiles 扫描记忆目录
 * 2. 过滤 alreadySurfaced 与 recentTools 参考文档
 * 3. 对 query 分词，与每个 header 打分
 * 4. 过滤 score < minScore
 * 5. 按 score 降序、mtime 新→旧 排序
 * 6. 截断至 limit
 *
 * @param query 用户查询文本
 * @param memoryDir 记忆目录绝对路径
 * @param options 检索选项
 * @returns RelevantMemory 数组（按相关性降序）
 */
export function findRelevantMemories(
  query: string,
  memoryDir: string,
  options: FindRelevantOptions = {},
): Effect.Effect<ReadonlyArray<RelevantMemory>, MemdirError> {
  return Effect.gen(function* () {
    const limit = options.limit ?? DEFAULT_RELEVANT_LIMIT;
    const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
    const recentTools = options.recentTools ?? [];
    const alreadySurfaced = options.alreadySurfaced ?? new Set<string>();
    const fsImpl = options.fs;

    const scanEffect = fsImpl ? scanMemoryFiles(memoryDir, fsImpl) : scanMemoryFiles(memoryDir);

    const headers = yield* scanEffect;
    if (headers.length === 0) return [];

    const queryTokens = tokenize(query);

    // 路径规范化（跨平台：Windows \ → /），用于 alreadySurfaced 匹配
    const normalizePath = (p: string): string => p.replace(/\\/g, '/');
    const normalizedSurfaced = new Set(Array.from(alreadySurfaced).map(normalizePath));

    const scored: RelevantMemory[] = [];
    for (const header of headers) {
      // 过滤已展示（规范化路径匹配，兼容 Windows/POSIX 分隔符差异）
      if (normalizedSurfaced.has(normalizePath(header.filePath))) continue;
      // 过滤工具参考文档噪声
      if (isRecentToolReference(header, recentTools)) continue;

      const score = scoreMemory(header, queryTokens);
      if (score < minScore) continue;

      scored.push({
        path: header.filePath,
        filename: header.filename,
        score,
        mtimeMs: header.mtimeMs,
        description: header.description,
      });
    }

    // 分数降序 → mtime 新→旧
    scored.sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs);

    return scored.slice(0, limit);
  });
}
