// Semantic Loss 处理: 6 处语义损失点的转换函数
// 对应 ADR-027 §3 关键语义差异 + 风险 A3 (SQLite vs JSON 语义损失)
//
// 6 处语义损失点:
// 1. memories 表无对应 (已在 memory 模块创建 Drizzle memories 表)
// 2. audit_logs 12 事件类型 → event 表行
// 3. 时间戳精度 ISO 8601 微秒 → Date.now() 毫秒
// 4. Windows 路径归一化
// 5. RepoMap 缓存独立 SQLite 保留或迁入主库
// 6. data_migration 表去重
//
// 设计要点:
// - 纯函数, 不依赖 Effect Service (便于单测)
// - audit_logs 12 事件类型 → OpenCode event type 映射表硬编码
// - 时间戳精度损失: ISO 字符串末尾微秒部分超出 3 位时丢弃
// - Windows 路径归一化: 反斜杠 → 正斜杠 (与 OpenCode DatabasePath 一致, T2.7)

import type {
  AuditLogToEventRow,
  LegacyAuditLogRow,
  PathNormalization,
  TimestampConversion,
} from "./types"

// ---------------------------------------------------------------------------
// 2. audit_logs 12 事件类型 → event 表行 (核心语义损失)
// ---------------------------------------------------------------------------

/**
 * CodePilot 12 种 StrEnum 事件类型 (对应 Python audit.py:AuditEventType)
 * → OpenCode event.type 映射表。
 *
 * 设计依据 ADR-027 §3:
 * - CodePilot audit_logs.event_type 为枚举字符串
 * - OpenCode event.type 为自由 text 字段 (无枚举约束)
 * - 转换时保留 CodePilot 原值作为 event.type, 同时在 event.data 中保留完整 audit_log 行
 */
export const AUDIT_EVENT_TYPE_MAP: Readonly<Record<string, string>> = {
  // CodePilot audit_logs.event_type → OpenCode event.type
  YOLO_MODE_TOGGLE: "yolo_mode.toggle",
  COMMAND_BLOCKED: "command.blocked",
  PATH_BLOCKED: "path.blocked",
  OPERATION_APPROVED: "operation.approved",
  OPERATION_REJECTED: "operation.rejected",
  SSRF_BLOCKED: "ssrf.blocked",
  LLM_CALL: "llm.call",
  TOOL_EXECUTION: "tool.execution",
  AGENT_START: "agent.start",
  AGENT_END: "agent.end",
  CONFIG_CHANGE: "config.change",
  DRY_RUN: "dry_run",
} as const

/** CodePilot 12 种 audit_logs 事件类型清单 (用于校验) */
export const CODEPILOT_AUDIT_EVENT_TYPES = Object.keys(AUDIT_EVENT_TYPE_MAP)

/**
 * 将单条 audit_log 行转换为 event 表行 (event.id / aggregate_id / seq / type / data)。
 *
 * 转换规则 (ADR-027 §3 事件映射):
 * - event.id: 由 `audit-{timestamp}-{id}` 派生 (确定性, 用于幂等)
 * - event.aggregate_id: 按 sessionId 聚合; 无 sessionId 时按 `audit-{date}` 派生 (按天聚合)
 * - event.seq: 由调用方在聚合内按 timestamp 排序后赋予 (本函数仅生成 placeholder, seq=0)
 * - event.type: 通过 AUDIT_EVENT_TYPE_MAP 映射, 未命中保留原值
 * - event.data: 包含原 audit_log 全字段 (含 timestamp/eventType/details/user/result/error/requestId/sessionId/traceId)
 *
 * @param row LegacyAuditLogRow (旧表行)
 * @param seq 聚合内序列号 (默认 0, 调用方应在外层排序后赋值)
 */
export function auditLogToEventRow(
  row: LegacyAuditLogRow,
  seq: number = 0,
): AuditLogToEventRow {
  const auditId = row.id !== undefined ? String(row.id) : "noid"
  const eventId = `audit-${row.timestamp}-${auditId}`

  // aggregate_id: 优先按 session 聚合; 无 session 时按天聚合
  const aggregateId =
    row.sessionId !== null && row.sessionId !== ""
      ? `session-${row.sessionId}`
      : `audit-${row.timestamp.slice(0, 10)}` // YYYY-MM-DD

  const mappedType = AUDIT_EVENT_TYPE_MAP[row.eventType] ?? row.eventType

  const data: Record<string, unknown> = {
    timestamp: row.timestamp,
    eventType: row.eventType,
    mappedType,
    details: safeJsonParse(row.details, {}),
    user: row.user,
    result: row.result,
    error: row.error,
    requestId: row.requestId,
    sessionId: row.sessionId,
    traceId: row.traceId,
    source: "codepilot.audit_logs",
  }

  return {
    id: eventId,
    aggregateId,
    seq,
    type: mappedType,
    data,
  }
}

/**
 * 批量转换 audit_logs → event 表行 (按 sessionId + timestamp 排序, 生成聚合内 seq)。
 *
 * 步骤:
 * 1. 排序: sessionId (nulls last) → timestamp (升序)
 * 2. 分组: 按 aggregateId 分组
 * 3. 编号: 每组内 seq 从 1 递增
 * 4. 转换: 调用 auditLogToEventRow
 */
export function auditLogsToEventRows(
  rows: ReadonlyArray<LegacyAuditLogRow>,
): ReadonlyArray<AuditLogToEventRow> {
  // 1. 排序
  const sorted = [...rows].sort((a, b) => {
    const aKey = a.sessionId ?? "zzz-null"
    const bKey = b.sessionId ?? "zzz-null"
    if (aKey !== bKey) return aKey.localeCompare(bKey)
    return a.timestamp.localeCompare(b.timestamp)
  })

  // 2. 分组并编号
  const seqByAggregate = new Map<string, number>()
  return sorted.map((row) => {
    const aggregateId =
      row.sessionId !== null && row.sessionId !== ""
        ? `session-${row.sessionId}`
        : `audit-${row.timestamp.slice(0, 10)}`
    const nextSeq = (seqByAggregate.get(aggregateId) ?? 0) + 1
    seqByAggregate.set(aggregateId, nextSeq)
    return auditLogToEventRow(row, nextSeq)
  })
}

// ---------------------------------------------------------------------------
// 3. 时间戳精度 ISO 8601 微秒 → Date.now() 毫秒
// ---------------------------------------------------------------------------

/**
 * 将 ISO 8601 字符串转换为毫秒整数 (与 OpenCode Timestamps 一致)。
 *
 * 精度损失规则 (ADR-027 §3 时间戳精度):
 * - 输入: ISO 8601 字符串, 可能含微秒 (6 位小数) 如 "2026-07-06T10:00:00.123456"
 * - 输出: 毫秒整数 (3 位精度), 如 1751796000123
 * - 损失: 微秒部分超出 3 位的精度被丢弃 (precisionLost = true)
 *
 * 异常处理:
 * - 空字符串返回 0
 * - 无法解析返回 Date.parse 结果 NaN 时返回 Date.now() (避免迁移中断)
 *
 * @param iso ISO 8601 字符串
 * @returns TimestampConversion 转换结果
 */
export function isoToMillisTimestamp(iso: string): TimestampConversion {
  if (!iso || iso.trim() === "") {
    return { original: iso, converted: 0, precisionLost: false }
  }

  // 检测精度: ISO 字符串中小数点后位数
  const dotIndex = iso.indexOf(".")
  const hasSubSecond = dotIndex !== -1
  const fractionalPart = hasSubSecond ? iso.slice(dotIndex + 1).replace(/[^0-9]/g, "") : ""
  const precisionLost = fractionalPart.length > 3

  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) {
    // 解析失败: 返回 Date.now() 防止迁移中断, precisionLost = true 标记异常
    return { original: iso, converted: Date.now(), precisionLost: true }
  }

  return { original: iso, converted: parsed, precisionLost }
}

// ---------------------------------------------------------------------------
// 4. Windows 路径归一化
// ---------------------------------------------------------------------------

/**
 * 将路径归一化为 OpenCode DatabasePath 格式 (正斜杠)。
 *
 * 规则 (T2.7 DatabasePath.absoluteColumn):
 * - 反斜杠 (\\) → 正斜杠 (/)
 * - 重复斜杠归一化为单个 (// → /)
 * - 保留 Windows 盘符 (C:/Users/...)
 * - 保留 UNC 路径前导双斜杠 (\\server\share → //server/share)
 *
 * @param path 原始路径
 * @returns PathNormalization 归一化结果
 */
export function normalizeWindowsPath(path: string): PathNormalization {
  if (!path) {
    return { original: path, normalized: path, normalizedChanged: false }
  }

  // 仅在路径含反斜杠时归一化 (避免 Unix 路径无谓处理)
  const hasBackslash = path.includes("\\")
  if (!hasBackslash) {
    return { original: path, normalized: path, normalizedChanged: false }
  }

  // 检测 UNC 路径前缀 (\\server\share 或 //server/share)
  // UNC 路径以两个反斜杠开头, 转换后应保留两个正斜杠
  const isUnc = /^\\\\/.test(path) || /^\/\//.test(path)

  // 反斜杠 → 正斜杠 (正则 /\\+/g 贪婪匹配, 多个反斜杠合并为单个 /)
  let normalized = path.replace(/\\+/g, "/")

  // UNC 路径: 确保前导双斜杠 (\\server → //server)
  // 因为 /\\+/g 会把开头的 \\ 合并为单个 /, 需要补回前导 /
  if (isUnc && normalized.startsWith("/")) {
    normalized = "/" + normalized
  }

  // 非 UNC 路径: 归一化重复斜杠 (//path → /path)
  if (!isUnc) {
    normalized = normalized.replace(/\/{2,}/g, "/")
  }

  return {
    original: path,
    normalized,
    normalizedChanged: normalized !== path,
  }
}

/**
 * 批量归一化路径数组 (用于 session.messages.tool_calls 等内嵌路径字段)。
 */
export function normalizeWindowsPaths(
  paths: ReadonlyArray<string>,
): ReadonlyArray<PathNormalization> {
  return paths.map(normalizeWindowsPath)
}

// ---------------------------------------------------------------------------
// 6. data_migration 表去重 (辅助纯函数)
// ---------------------------------------------------------------------------

/**
 * 对 data_migration 表行去重 (按 name 字段唯一, 保留最新 time_completed)。
 *
 * 对应 OpenCode DataMigrationTable:
 * ```ts
 * export const DataMigrationTable = sqliteTable("data_migration", {
 *   name: text().primaryKey(),
 *   time_completed: integer().notNull(),
 * })
 * ```
 *
 * 设计原因 (ADR-027 风险 D1):
 * - CodePilot data_migration 表可能因多次迁移产生重复 name 行
 * - OpenCode 主键约束 (name PRIMARY KEY) 不允许重复
 * - 去重策略: 同一 name 保留 time_completed 最大的行
 *
 * @param rows data_migration 表行 (name + time_completed)
 * @returns 去重后的行 + 去重计数
 */
export function deduplicateDataMigrationRows<
  T extends { readonly name: string; readonly time_completed: number },
>(rows: ReadonlyArray<T>): { deduplicated: ReadonlyArray<T>; removedCount: number } {
  const byName = new Map<string, T>()
  let duplicates = 0
  for (const row of rows) {
    const existing = byName.get(row.name)
    if (existing === undefined) {
      byName.set(row.name, row)
    } else {
      // 保留 time_completed 最大的行
      if (row.time_completed > existing.time_completed) {
        byName.set(row.name, row)
      }
      duplicates++
    }
  }
  return {
    deduplicated: Array.from(byName.values()),
    removedCount: duplicates,
  }
}

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

function safeJsonParse<T>(raw: string, fallback: T): T {
  if (!raw || raw === "") return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
