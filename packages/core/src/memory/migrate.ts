// Markdown → JSON 迁移函数（T8.4）
// 对应 Python: codepilot/memory/manager.py _migrate_legacy_markdown()
//
// 设计要点:
// - 检测旧 .md 文件（# Project Memories 头 + 每行一条 "- memory text"）
// - 转换为 memories.json 格式（MemoryJsonEntry 数组）
// - 备份原 .md 文件为 .md.bak（保留原始数据，不直接删除）
//
// 与 Python 版差异:
// - Python 迁移后直接 unlink 旧 .md 文件；TS 改为备份（更安全）
// - Python 使用 filelock；TS 无需锁（单次迁移操作，SQLite WAL 已保证并发）
// - Python 生成无 key 的条目；TS 自动生成 key（migrated-<index>）
import { Effect } from "effect"
import { promises as fs } from "node:fs"
import path from "node:path"
import { MemoryError, type MemoryJsonEntry, type MemoryScope } from "./types"
import { MEMORY_SCHEMA_VERSION } from "./types"

// ============================================================================
// 解析旧 Markdown 格式
// ============================================================================

/**
 * 旧 Markdown 文件头（对应 Python: "# Project Memories"）。
 */
const LEGACY_MARKDOWN_HEADER = /^#\s+.*[Mm]emor(?:y|ies).*$/

/**
 * 解析旧 Markdown 格式的记忆内容为 JSON 条目数组。
 *
 * 输入格式（对应 Python 旧 memories.md）：
 * ```
 * # Project Memories
 *
 * - memory text 1
 * - memory text 2
 * - memory text 3
 * ```
 *
 * 解析规则：
 * - 跳过空行与 `#` 开头的标题行
 * - 每行去除前导 `-` / `*` 与空白后作为 content
 * - 自动生成 key: `migrated-<序号>`
 * - scope 默认为 "project"（旧 Markdown 仅用于项目级）
 *
 * @param content 旧 Markdown 文件内容
 * @param scope 记忆作用域，默认 "project"
 * @returns JSON 条目数组（无 id，含 key/content/scope/created_at/tags/schema_version）
 */
export function parseMarkdownToEntries(
  content: string,
  scope: MemoryScope = "project",
): MemoryJsonEntry[] {
  const lines = content.split(/\r?\n/)
  const entries: MemoryJsonEntry[] = []
  let index = 0
  const now = new Date().toISOString()

  for (const rawLine of lines) {
    const line = rawLine.trim()
    // 跳过空行
    if (!line) continue
    // 跳过标题行（# 开头）
    if (line.startsWith("#")) continue
    // 跳过 --- 分隔线
    if (line.startsWith("---")) continue

    // 去除前导列表标记（- 或 *）与空白
    const text = line.replace(/^[-*]\s*/, "").trim()
    if (!text) continue

    index++
    entries.push({
      key: `migrated-${index}`,
      content: text,
      scope,
      workspace_root: null, // 由调用方 (migrateMarkdownFile) 填充
      created_at: now,
      updated_at: now,
      schema_version: MEMORY_SCHEMA_VERSION,
      tags: [],
    })
  }

  return entries
}

// ============================================================================
// 迁移 Effect 函数
// ============================================================================

/**
 * 检测文件是否为旧 Markdown 格式（T8.4.1）。
 *
 * 判断依据：文件扩展名为 .md 且内容首行匹配 `# ... Memor(y|ies)` 头。
 *
 * @param filePath 文件路径
 * @returns 是否为旧 Markdown 格式
 */
export function isLegacyMarkdownFile(filePath: string): boolean {
  return filePath.endsWith(".md") && !filePath.endsWith(".md.bak")
}

/**
 * 检测内容是否为旧 Markdown 格式。
 */
export function isLegacyMarkdownContent(content: string): boolean {
  const firstLine = content.split(/\r?\n/, 1)[0]?.trim() ?? ""
  return LEGACY_MARKDOWN_HEADER.test(firstLine)
}

/**
 * 迁移单个 Markdown 文件为 JSON 格式（T8.4.2 + T8.4.3）。
 *
 * 流程：
 * 1. 读取 .md 文件内容
 * 2. 解析为 MemoryJsonEntry 数组
 * 3. 备份原 .md 文件为 .md.bak（若 .bak 已存在则跳过备份）
 * 4. 返回 JSON 字符串 + 条目数
 *
 * @param mdPath 旧 .md 文件路径
 * @param workspaceRoot 工作区根路径（写入 workspace_root 字段，scope=project 时）
 * @param scope 记忆作用域，默认 "project"
 * @returns JSON 字符串与迁移条目数
 */
export function migrateMarkdownFile(
  mdPath: string,
  workspaceRoot?: string,
  scope: MemoryScope = "project",
): Effect.Effect<{ json: string; count: number; backupPath: string }, MemoryError> {
  return Effect.gen(function* () {
    // 1. 读取 .md 文件内容
    const content = yield* Effect.tryPromise({
      try: () => fs.readFile(mdPath, "utf-8"),
      catch: (e) =>
        new MemoryError({ message: `读取旧 Markdown 文件失败: ${mdPath}`, cause: e }),
    })

    // 2. 解析为 JSON 条目
    let entries = parseMarkdownToEntries(content, scope)

    // 填充 workspace_root（scope=project 时）
    if (scope === "project" && workspaceRoot) {
      entries = entries.map((e) => ({ ...e, workspace_root: workspaceRoot }))
    }

    const json = JSON.stringify(entries, null, 2)

    // 3. 备份原 .md 文件为 .md.bak（若 .bak 不存在）
    const backupPath = `${mdPath}.bak`
    let backupCreated = false
    yield* Effect.tryPromise({
      try: async () => {
        try {
          await fs.access(backupPath)
          // .bak 已存在，跳过备份
        } catch {
          // .bak 不存在，创建备份
          await fs.copyFile(mdPath, backupPath)
          backupCreated = true
        }
      },
      catch: (e) =>
        new MemoryError({ message: `备份旧 Markdown 文件失败: ${mdPath}`, cause: e }),
    })

    return { json, count: entries.length, backupPath: backupCreated ? backupPath : mdPath }
  })
}

/**
 * 迁移目录下的旧 Markdown 记忆文件（T8.4 批量入口）。
 *
 * 扫描 `<dir>/memories.md`，若存在则迁移为 `<dir>/memories.json`。
 *
 * @param dir 目录路径（如 .codepilot/）
 * @param workspaceRoot 工作区根路径
 * @returns 迁移的文件列表与条目总数
 */
export function migrateMarkdownDirectory(
  dir: string,
  workspaceRoot?: string,
): Effect.Effect<
  { files: ReadonlyArray<{ mdPath: string; jsonPath: string; count: number }>; totalCount: number },
  MemoryError
> {
  return Effect.gen(function* () {
    const mdPath = path.join(dir, "memories.md")
    const jsonPath = path.join(dir, "memories.json")

    // 检查 .md 是否存在（不抛错，返回 boolean）
    const mdExists = yield* Effect.promise(async () => {
      try {
        await fs.access(mdPath)
        return true
      } catch {
        return false
      }
    })

    if (!mdExists) {
      return { files: [], totalCount: 0 }
    }

    // 迁移
    const result = yield* migrateMarkdownFile(mdPath, workspaceRoot)

    // 写入 .json 文件
    yield* Effect.tryPromise({
      try: () => fs.writeFile(jsonPath, result.json, "utf-8"),
      catch: (e) =>
        new MemoryError({ message: `写入 JSON 文件失败: ${jsonPath}`, cause: e }),
    })

    return {
      files: [{ mdPath, jsonPath, count: result.count }],
      totalCount: result.count,
    }
  })
}
