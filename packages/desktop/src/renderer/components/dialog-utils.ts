// components/dialog-utils.ts — Fork/Revert/Diff 对话框共享类型与纯逻辑 (P5-1 / P5-2 / P5-5)
//
// 职责:
//   - ForkMessage / RevertCheckpoint / DiffMessage 类型定义 (组件 props 契约)
//   - 消息预览格式化 (truncate + role 标签)
//   - 可分叉消息过滤 (排除 tool 角色 + 空内容)
//   - 检查点标签格式化 (附加时间戳)
//   - 会话差异文本格式化 (每条消息一行, 供 generateUnifiedDiff 消费)
//
// 为何独立成 .ts (而非放在 .tsx):
//   - dialog-fork.tsx / dialog-revert.tsx import @kobalte/core/*, 其模块加载会触发
//     solid-js/web 的 client-only API (在 bun test 无 DOM 环境下抛错)。
//   - 遵循项目既有约定 (command-palette-utils.ts) — 纯逻辑独立 .ts 以便测试。
//   - 此文件零运行时依赖 (仅 TS 类型), 可在 bun test 直接导入。

// ─── 类型 ──────────────────────────────────────────────────────────────

/**
 * 分叉对话框使用的消息视图 (core SessionMessage 的最小子集)。
 *
 * 仅包含对话框渲染所需的字段: id (选择标识) / role (标签) /
 * content (预览) / seq (显示) / createdAt (排序)。
 * 调用方负责将 core SessionMessage 映射为此类型。
 */
export interface ForkMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant' | 'system' | 'tool';
  readonly content: string;
  readonly seq: number;
  readonly createdAt: number;
}

/**
 * 回滚检查点视图。
 *
 * id 为检查点标识 (选择用), messageId 为对应的消息 ID (传给 core revert),
 * label 为显示文本, createdAt 为可选时间戳。
 */
export interface RevertCheckpoint {
  readonly id: string;
  /** 检查点对应的消息 ID (回滚到此消息之前)。 */
  readonly messageId: string;
  /** 显示标签。 */
  readonly label: string;
  /** 创建时间 (毫秒, 可选)。 */
  readonly createdAt?: number;
}

// ─── 常量 ──────────────────────────────────────────────────────────────

/** 角色中文标签。 */
const ROLE_LABELS: Record<ForkMessage['role'], string> = {
  user: '用户',
  assistant: '助手',
  system: '系统',
  tool: '工具',
};

/** 预览最大长度 (字符)。 */
const PREVIEW_MAX_LENGTH = 80;

// ─── 纯函数 ────────────────────────────────────────────────────────────

/**
 * 格式化消息预览 — 角色标签 + 截断内容。
 *
 * - 角色映射为中文标签: user→用户, assistant→助手, system→系统, tool→工具
 * - 内容超过 80 字符截断并追加 "…"
 * - 空内容显示 "(空消息)"
 *
 * @example
 *   formatMessagePreview({ id: "1", role: "user", content: "你好", ... })
 *   // "[用户] 你好"
 */
export function formatMessagePreview(msg: ForkMessage): string {
  const role = ROLE_LABELS[msg.role] ?? msg.role;
  const content =
    msg.content.length > PREVIEW_MAX_LENGTH
      ? msg.content.slice(0, PREVIEW_MAX_LENGTH) + '…'
      : msg.content;
  return `[${role}] ${content || '(空消息)'}`;
}

/**
 * 过滤可分叉的消息 — 排除 tool 角色 + 空内容。
 *
 * tool 消息不可作为分叉点 (它是工具调用的附属消息);
 * 空内容消息 (纯 tool result 无文本) 无展示价值, 一并排除。
 *
 * 保留 user / assistant / system 角色, 按原顺序返回。
 */
export function filterForkableMessages(messages: readonly ForkMessage[]): ForkMessage[] {
  return messages.filter((m) => m.role !== 'tool' && m.content.length > 0);
}

/**
 * 格式化检查点标签 — 若有 createdAt 则附加时间戳, 否则仅返回 label。
 *
 * 时间格式: YYYY-MM-DD HH:mm:ss (本地时区)
 *
 * @example
 *   formatCheckpointLabel({ id: "c1", messageId: "m1", label: "检查点 1" })
 *   // "检查点 1"
 *   formatCheckpointLabel({ id: "c1", messageId: "m1", label: "检查点 1", createdAt: 1700000000000 })
 *   // "检查点 1 (2023-11-14 22:13:20)"
 */
export function formatCheckpointLabel(checkpoint: RevertCheckpoint): string {
  if (checkpoint.createdAt === undefined) return checkpoint.label;
  const date = new Date(checkpoint.createdAt);
  const pad = (n: number): string => n.toString().padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${checkpoint.label} (${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss})`;
}

// ─── Session Diff (P5-5) ──────────────────────────────────────────────

/**
 * 会话差异对话框使用的消息视图 (core SessionMessage 的最小子集)。
 *
 * 与 ForkMessage 结构相同但语义不同: diff 需要对比全部消息 (含 tool 角色),
 * 不做过滤。调用方负责将 core SessionMessage 映射为此类型。
 */
export interface DiffMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant' | 'system' | 'tool';
  readonly content: string;
  readonly seq: number;
  readonly createdAt: number;
}

/** diff 行内容最大长度 (字符, 超出截断)。 */
const DIFF_LINE_MAX_LENGTH = 100;

/**
 * 格式化消息列表为 diff 文本 — 每条消息一行, 用于消息级别对比。
 *
 * 行格式: `#{seq} [角色] 内容预览`
 * - 角色: user→用户, assistant→助手, system→系统, tool→工具 (复用 ROLE_LABELS)
 * - 内容超过 100 字符截断并追加 "…"
 * - 空内容显示 "(空消息)"
 * - 每条消息占一行, 多行用 "\n" 连接
 *
 * 与 formatMessagePreview 的区别: 前者用于列表预览 (单条), 此函数用于 diff
 * 文本生成 (整列表, 含 seq 以便定位变更位置)。
 *
 * @example
 *   formatMessagesForDiff([{ id:"1", role:"user", content:"你好", seq:1, createdAt:0 }])
 *   // "#1 [用户] 你好"
 */
export function formatMessagesForDiff(messages: readonly DiffMessage[]): string {
  return messages
    .map((m) => {
      const role = ROLE_LABELS[m.role] ?? m.role;
      const content =
        m.content.length > DIFF_LINE_MAX_LENGTH
          ? m.content.slice(0, DIFF_LINE_MAX_LENGTH) + '…'
          : m.content;
      return `#${m.seq} [${role}] ${content || '(空消息)'}`;
    })
    .join('\n');
}
