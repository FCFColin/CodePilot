// @codepilot/core — 跨会话记忆增强（memdir）：时间戳管理
// 对应 Claude Code: src/memdir/memoryAge.ts
//
// 记忆条目的三个时间戳（存储于 frontmatter）:
// - createdAt:  记忆首次创建时间
// - updatedAt:  内容最后修改时间
// - accessedAt: 最后被检索加载时间（findRelevantMemories 命中时更新）
//
// 设计要点:
// - 纯函数模块，无 I/O 副作用（frontmatter 解析由 memory-scan.ts 负责）
// - touchAccessedAt 直接操作原始内容字符串，通过定向正则更新 frontmatter
// - 时间戳格式 ISO8601（与 MemoryEntry 一致，对应 ADR-027）
// - 缺失时间戳返回 null（兼容无 frontmatter 的遗留文件）

/** 记忆条目的时间戳三元组。 */
export interface MemoryAge {
  /** 创建时间 ISO8601；缺失为 null */
  readonly createdAt: string | null;
  /** 最后修改时间 ISO8601；缺失为 null */
  readonly updatedAt: string | null;
  /** 最后访问时间 ISO8601；缺失为 null */
  readonly accessedAt: string | null;
}

/** frontmatter 中的时间戳键名。 */
const CREATED_AT_KEY = 'createdAt';
const UPDATED_AT_KEY = 'updatedAt';
const ACCESSED_AT_KEY = 'accessedAt';

// ============================================================================
// 解析
// ============================================================================

/**
 * 从已解析的 frontmatter 中提取时间戳三元组。
 *
 * @param frontmatter memory-scan.ts parseFrontmatter 返回的键值映射
 * @returns 时间戳三元组（缺失字段为 null）
 */
export function parseMemoryAge(frontmatter: Readonly<Record<string, string>>): MemoryAge {
  return {
    createdAt: frontmatter[CREATED_AT_KEY] ?? null,
    updatedAt: frontmatter[UPDATED_AT_KEY] ?? null,
    accessedAt: frontmatter[ACCESSED_AT_KEY] ?? null,
  };
}

// ============================================================================
// 年龄计算
// ============================================================================

/**
 * 计算时间戳距今的毫秒数。
 *
 * @param timestamp ISO8601 时间戳
 * @param now 当前时间，默认 new Date()
 * @returns 毫秒数（timestamp 越新值越小）
 */
export function computeAge(timestamp: string, now: Date = new Date()): number {
  const ts = Date.parse(timestamp);
  if (Number.isNaN(ts)) return Number.POSITIVE_INFINITY;
  return now.getTime() - ts;
}

/**
 * 判断记忆是否过期（基于 updatedAt）。
 *
 * @param age 时间戳三元组
 * @param maxAgeMs 最大年龄毫秒数
 * @param now 当前时间，默认 new Date()
 * @returns updatedAt 缺失或超过 maxAgeMs 时返回 true
 */
export function isStale(age: MemoryAge, maxAgeMs: number, now: Date = new Date()): boolean {
  if (!age.updatedAt) return true;
  return computeAge(age.updatedAt, now) > maxAgeMs;
}

// ============================================================================
// 更新 accessedAt
// ============================================================================

/**
 * 在原始内容中更新（或插入）frontmatter 的 accessedAt 字段。
 *
 * 不解析整个 frontmatter — 通过定向行替换，避免破坏其他字段格式。
 * 若内容无 frontmatter（不以 --- 开头），则添加一个仅含 accessedAt 的 frontmatter。
 *
 * @param content 原始文件内容
 * @param now 时间戳来源，默认 new Date()
 * @returns 更新后的内容
 */
export function touchAccessedAt(content: string, now: Date = new Date()): string {
  const ts = now.toISOString();
  const lines = content.split(/\r?\n/);

  // 无 frontmatter：在开头插入
  if (lines.length === 0 || lines[0]!.trim() !== '---') {
    return `---\n${ACCESSED_AT_KEY}: ${ts}\n---\n${content}`;
  }

  // 找到闭合 ---
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === '---') {
      endIdx = i;
      break;
    }
  }

  // frontmatter 未闭合：不修改，原样返回（避免破坏内容）
  if (endIdx === -1) return content;

  // 查找已有的 accessedAt 行
  let found = false;
  for (let i = 1; i < endIdx; i++) {
    const trimmed = lines[i]!.trimStart();
    if (trimmed.startsWith(`${ACCESSED_AT_KEY}:`)) {
      lines[i] = `${ACCESSED_AT_KEY}: ${ts}`;
      found = true;
      break;
    }
  }

  // 未找到则在 frontmatter 末尾插入
  if (!found) {
    lines.splice(endIdx, 0, `${ACCESSED_AT_KEY}: ${ts}`);
  }

  return lines.join('\n');
}

// ============================================================================
// 工具
// ============================================================================

/** 格式化当前时间为 ISO8601（便捷方法）。 */
export function formatTimestamp(date: Date = new Date()): string {
  return date.toISOString();
}
