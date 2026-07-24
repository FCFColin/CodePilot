// components/HomePage.tsx — 首页 (项目信息 + 最近会话 + 快捷入口)
//
// 修复历史:
// - P0-2: 序号跳号 — filter(Boolean) 保证数组致密
// - P0-3: 时间黏连 — 统一使用 utils/formatRelativeTime
// - P0-4: 字符串黏连 — 使用 utils/displayWidth (Intl.Segmenter + emoji 宽度)
// - P0-5: 分隔线消失 — SectionDivider 使用 displayWidth + 最少 3 破折号
// - P0-6: Quick Start 错乱 — 使用 displayWidth 对齐 padRight
// - P0-7: 横幅断开 — LogoBanner 使用 displayWidth
// - P1-1: 摘要优化 — 过滤 < 5 字符问候语, fallback 为 (short-id)
// - P1-2: Git 未提交数量分级配色 (0-10 灰 / 11-50 黄 / 51-200 橙 / 200+ 红+⚠)
// - R1: 废除 padRight 空格对齐, 改用 Yoga 布局属性 (marginRight/gap/width/flexGrow)
// - R4: Project 区块每行用独立 box flexShrink=0 height=1 包裹, 防止行重叠
// - R5: Recent Sessions 数据未到位前不渲染列表 (isLoading 状态)
// - R7: 分区标题统一为英文
// - R8-bugfix: 废除 flexGrow+超长文本模式 (导致 Yoga min-content 崩溃),
//   改回 displayWidth 精确计算破折号数量 + flexShrink=0 + height=1
// - R9: Session 摘要策略优化 (title → skip greeting → short-id · N msgs)
//
// ⚠️ Yoga 布局铁律: 永远不要在 flexGrow={1} 的 box 里放超长文本 (如 '─'.repeat(200))。
//    Yoga 按 min-content 计算宽度, 200 字符的 text 会让 box 抢走 200 宽度,
//    导致兄弟元素被压缩到最小宽度 → 全局布局塌方。

import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import { useLocal, useTuiPaths, useTheme, useDimensions } from './context';
import { getGitInfo, hasClaudeMd, getCodeStats, formatLines, type CodeStats } from './project-context';
import type { RecentSession } from '../store';
import { displayWidth, truncateByWidth, formatRelativeTime } from '../utils/text-width';
import { appendLog } from '../utils/logger';

const MAX_RECENT_SESSIONS = 5;
const SUMMARY_MAX_LENGTH = 30;

// P1-7: 顶部 logo 横幅
const APP_VERSION = 'v0.1.0';

// P0-1: 对齐版 ASCII Art (逐行 11 字符宽, 等宽对齐)
const GHOST_ASCII = [
  '    .-"-.   ',
  '   / o o \\  ',
  '  |   <   | ',
  '   \\  ~  /  ',
  "    '---'   ",
] as const;

// P1-4: 两列快捷键提示 (cmd 可点击插入输入框, 无 cmd 仅展示)
interface TipItem {
  readonly key: string;
  readonly desc: string;
  readonly cmd?: string;
}
const TIP_ROWS: ReadonlyArray<ReadonlyArray<TipItem>> = [
  [
    { key: '/init', desc: '创建项目配置', cmd: '/init' },
    { key: '/plan', desc: '进入规划模式', cmd: '/plan' },
  ],
  [
    { key: '/diff', desc: '查看代码变更', cmd: '/diff' },
    { key: '/undo', desc: '撤销上次操作', cmd: '/undo' },
  ],
  [
    { key: '/model', desc: '切换模型', cmd: '/model' },
    { key: '/clear', desc: '清空对话', cmd: '/clear' },
  ],
  [
    { key: 'Ctrl+C', desc: '中断生成' },
    { key: 'Ctrl+D', desc: '退出程序' },
  ],
  [{ key: '?', desc: '查看完整帮助', cmd: '?' }],
];

// R9: 无意义问候语黑名单 (扩展过滤范围, 拦截常见测试输入)
const GREETING_BLACKLIST = new Set([
  '你好', 'hi', 'hello', 'test', '?', '？', 'hey', 'ok', '好的',
  '嗯', '在吗', '在', '1', '2', '3', 'ping', 'foo', 'bar', 'aaa', 'bbb',
  'hello world', 'helloworld', '你好世界', '测试', 'hi there', 'hey there',
  'yo', 'sup', 'whatsup', '嗨', '哈喽', '喂',
  'nihao', 'nihaoa', 'test1', 'test2', 'abc', 'ccc', 'ddd', 'eee', 'xxx',
  'zzz', 'qwe', 'asdf', '123', '456', '789', '000', '999',
]);

// P0-2: 判断标题是否有意义 — 扩展过滤范围, 拦截 Session ID 等无意义标题
function isMeaningfulTitle(title: string | undefined): boolean {
  const t = title?.trim();
  return (
    !!t &&
    !/^Session\s+/i.test(t) &&    // "Session xxx" 系列 (含 "Session sess-...")
    !/^sess-\w+/i.test(t) &&       // 裸 session ID: "sess-1784821643504-199c8d"
    t !== 'Untitled session' &&
    t !== 'New session' &&
    t !== '(empty session)'
  );
}

/**
 * R9: 判断标题是否为无意义问候语 (在黑名单中或过短)。
 */
function isGreeting(title: string): boolean {
  const t = title.trim().toLowerCase();
  if (t.length >= 8) return false; // R9: 放宽到 8 字符
  return GREETING_BLACKLIST.has(t);
}

/**
 * P1-1: 提取 session 短 ID (取前 7 位)。
 */
function shortSessionId(id: string): string {
  // session ID 格式: "sess-1784821643504-199c8d" 或纯 UUID
  const parts = id.split('-');
  const last = parts[parts.length - 1] ?? id;
  return last.slice(0, 7);
}

/**
 * R9: 会话摘要 — 按优先级提取:
 * 1. 优先使用有意义的 title (非问候语, 非 session ID)
 * 2. fallback 为 (short-id · N msgs) 或 (short-id)
 */
function sessionSummary(session: RecentSession): string {
  if (isMeaningfulTitle(session.title) && !isGreeting(session.title)) {
    return truncateByWidth(session.title.trim(), SUMMARY_MAX_LENGTH);
  }
  // R9: 摘要无意义时, 显示短 ID + 消息数 (如有)
  const shortId = shortSessionId(session.id);
  if (session.messageCount != null && session.messageCount > 0) {
    return `(${shortId} · ${session.messageCount} msgs)`;
  }
  return `(${shortId})`;
}

export interface HomePageProps {
  readonly recentSessions?: ReadonlyArray<RecentSession>;
  readonly onSessionClick?: (sessionID: string) => void;
  readonly onTipClick?: (text: string) => void;
  readonly onClearOldSessions?: () => void;
}

export function HomePage(props: HomePageProps) {
  const local = useLocal();
  const paths = useTuiPaths();
  const theme = useTheme();
  const dimensions = useDimensions();

  const userName = process.env.USER || process.env.USERNAME || 'User';

  const modelDisplay = createMemo(() => {
    const m = local.model();
    if (!m) return 'Not configured';
    return m.modelID || m.providerID;
  });

  // Bug-F fix: 紧凑模式 (终端高度 < 30 时精简内容)
  const isCompact = createMemo(() => dimensions.height() < 30);
  const maxSessions = createMemo(() => (isCompact() ? 3 : MAX_RECENT_SESSIONS));

  // P0-2: filter(Boolean) 保证数组致密, 杜绝序号跳号
  const recentSessions = createMemo(() =>
    (props.recentSessions ?? []).filter((s) => s != null).slice(0, maxSessions()),
  );

  // R5: 数据未到位前 (props.recentSessions === undefined) 显示 Loading
  const isLoading = createMemo(() => props.recentSessions === undefined);

  // R6: 调试日志写入文件而非 stdout (避免破坏 alternate-screen)
  createMemo(() => {
    appendLog('debug', 'HomePage recentSessions', recentSessions().map((s) => ({ id: s.id, title: s.title })));
    return null;
  });

  // P2-11: 最近活跃时间 (取最近一条 session 的 updatedAt)
  const lastActiveTime = createMemo(() => {
    const sessions = recentSessions();
    if (sessions.length === 0) return undefined;
    return formatRelativeTime(sessions[0].updatedAt);
  });

  const cwd = paths.cwd;

  // P1-3: 项目上下文
  const gitInfo = getGitInfo(cwd);
  const claudeLoaded = hasClaudeMd(cwd);
  const [codeStats, setCodeStats] = createSignal<CodeStats | null>(null);
  onMount(() => {
    setTimeout(() => setCodeStats(getCodeStats(cwd)), 0);
  });

  const cwdDisplay = createMemo(() => {
    const home = paths.home;
    if (cwd.startsWith(home)) return '~' + cwd.slice(home.length);
    return cwd;
  });

  const handleTipClick = (text: string) => {
    props.onTipClick?.(text);
  };

  // P1-2: 未提交改动数量分级配色 (4 级)
  // 0-10: 灰色 | 11-50: 黄色 | 51-200: 橙色 | 200+: 红色 + ⚠
  const uncommittedStyle = createMemo(() => {
    const n = gitInfo?.uncommitted ?? 0;
    if (n > 200) return { fg: theme.colors().error, icon: '⚠ ', showWarning: true };
    if (n > 50) return { fg: theme.colors().tagBgOrange, icon: '', showWarning: false };
    if (n > 10) return { fg: theme.colors().warning, icon: '', showWarning: false };
    return { fg: theme.colors().textMuted, icon: '', showWarning: false };
  });

  // R8-bugfix: 横幅宽度 (取 min(terminal_width - 4, 80), 至少 40)
  const bannerWidth = createMemo(() => Math.max(40, Math.min(dimensions.width() - 4, 80)));

  return (
    <box
      flexGrow={1}
      minHeight={0}
      flexDirection="column"
      overflow="hidden"
      paddingX={1}
    >
      {/* P1-7: 顶部 logo 横幅 */}
      <LogoBanner width={bannerWidth()} theme={theme} compact={isCompact()} />

      {/* P1-5: ASCII 猫头像 + 欢迎语水平并排 */}
      <box flexShrink={0} flexDirection="row" justifyContent="center" alignItems="center" marginTop={isCompact() ? 0 : 1}>
        <box flexShrink={0} flexDirection="column" alignItems="center">
          <For each={GHOST_ASCII}>
            {(line) => <text fg={theme.colors().accentCyan}>{line}</text>}
          </For>
        </box>
        <box flexShrink={0} flexDirection="column" marginLeft={3}>
          <text fg={theme.colors().text}>Welcome back, {userName}! 👋</text>
          {/* P2-11: 版本 + 模型合并一行, 下方显示最近活跃时间 */}
          <text fg={theme.colors().textMuted}>CodePilot {APP_VERSION}  ·  Model: {modelDisplay()}</text>
          {/* Bug-F: 紧凑模式下隐藏 Last active */}
          <Show when={!isCompact()}>
            <Show when={lastActiveTime()} fallback={
              <text fg={theme.colors().textMuted}>Last active: —</text>
            }>
              <text fg={theme.colors().textMuted}>Last active: {lastActiveTime()}</text>
            </Show>
          </Show>
        </box>
      </box>

      {/* ─── Project ─── */}
      <SectionDivider title="Project" theme={theme} width={bannerWidth()} compact={isCompact()} />

      {/* R4: Project 区块 — 每行用独立 box flexShrink=0 height=1 包裹, 防止行重叠
          R1: 使用 gap 属性设置间距, 不用 padRight 尾部空格 */}
      <box flexShrink={0} flexDirection="column" paddingX={1}>
        <box flexShrink={0} height={1} flexDirection="row" gap={1}>
          <text>📂</text>
          <text fg={theme.colors().textMuted}>{truncateByWidth(cwdDisplay(), 60)}</text>
        </box>
        {/* R1: Git 状态行 — 用 gap={2} 替代 padRight 空格对齐 */}
        {gitInfo ? (
          <box flexShrink={0} height={1} flexDirection="row" gap={2}>
            <text fg={theme.colors().textMuted}>⎇ {gitInfo.branch}</text>
            <text fg={uncommittedStyle().fg}>
              {uncommittedStyle().icon}{gitInfo.uncommitted} uncommitted{uncommittedStyle().showWarning ? ' (建议先提交)' : ''}
            </text>
          </box>
        ) : null}
        <box flexShrink={0} height={1} flexDirection="row" gap={1}>
          <text>📊</text>
          <text fg={theme.colors().textMuted}>
            {codeStats()
              ? `${codeStats()!.files} files · ${formatLines(codeStats()!.lines)} lines · ${codeStats()!.language}`
              : '…'}
          </text>
        </box>
        <box flexShrink={0} height={1}>
          {claudeLoaded ? (
            <text fg={theme.colors().success}>✓ CLAUDE.md loaded</text>
          ) : (
            <text fg={theme.colors().error}>✗ No CLAUDE.md - run /init</text>
          )}
        </box>
      </box>

      {/* ─── Recent Sessions ─── */}
      <SectionDivider
        title="Recent Sessions"
        subtitle={recentSessions().length > 0 ? '(press 1-5 to resume)' : undefined}
        theme={theme}
        width={bannerWidth()}
        compact={isCompact()}
      />

      <box flexShrink={0} flexDirection="column" paddingX={1}>
        {/* R5: 数据未到位前不渲染列表, 显示 Loading */}
        <Show
          when={!isLoading() && recentSessions().length > 0}
          fallback={
            <Show when={isLoading()} fallback={<text fg={theme.colors().textMuted}>No recent activity</text>}>
              <text fg={theme.colors().textMuted}>Loading…</text>
            </Show>
          }
        >
          {/* R1: 使用 gap + 固定宽度 box 对齐, 不用 padRight 尾部空格
              R5: 数据致密后才渲染, 序号保证连续 */}
          <For each={recentSessions()}>
            {(session, index) => {
              const time = formatRelativeTime(session.updatedAt);
              const summary = sessionSummary(session);
              const hasTitle = isMeaningfulTitle(session.title) && !isGreeting(session.title);
              const num = index() + 1;
              return (
                <box
                  flexShrink={0}
                  height={1}
                  flexDirection="row"
                  gap={2}
                  onMouseDown={() => props.onSessionClick?.(session.id)}
                >
                  <box width={5} flexShrink={0}>
                    <text fg={theme.colors().textMuted}>[{num}]</text>
                  </box>
                  <box width={22} flexShrink={0}>
                    <Show
                      when={hasTitle}
                      fallback={<text fg={theme.colors().textMuted}>{summary}</text>}
                    >
                      <text fg={theme.colors().text}>"{summary}"</text>
                    </Show>
                  </box>
                  <text fg={theme.colors().textMuted}>{time}</text>
                </box>
              );
            }}
          </For>
        </Show>
        {/* P1-9: Clear old sessions 放在 Recent Sessions 区块内部最后一行 */}
        <Show when={props.onClearOldSessions}>
          <box
            flexShrink={0}
            height={1}
            flexDirection="row"
            gap={1}
            marginTop={1}
            onMouseDown={() => props.onClearOldSessions?.()}
          >
            <text fg={theme.colors().textMuted}>·</text>
            <text fg={theme.colors().primary}>Clear old sessions</text>
            <text fg={theme.colors().textMuted}>(Ctrl+L)</text>
          </box>
        </Show>
      </box>

      {/* ─── Quick Start ─── */}
      <SectionDivider title="Quick Start" theme={theme} width={bannerWidth()} compact={isCompact()} />

      {/* Bug-F: 紧凑模式下 Quick Start 精简为 2 行 */}
      <box flexShrink={0} flexDirection="column" paddingX={1}>
        <For each={isCompact() ? TIP_ROWS.slice(0, 2) : TIP_ROWS}>
          {(row) => (
            <box flexShrink={0} height={1} flexDirection="row" gap={4}>
              <TipColumn item={row[0]!} theme={theme} onClick={handleTipClick} keyWidth={8} descWidth={16} />
              <Show when={row[1]}>
                {(item: () => TipItem) => (
                  <TipColumn item={item()} theme={theme} onClick={handleTipClick} keyWidth={8} descWidth={16} />
                )}
              </Show>
            </box>
          )}
        </For>
      </box>
    </box>
  );
}

/**
 * R8-bugfix: 顶部 logo 横幅 ╭─ CodePilot ──── v0.1.0 ─╮
 *
 * ⚠️ 严禁使用 flexGrow={1} + 超长文本 (如 '─'.repeat(200))。
 *    Yoga 按 min-content 计算宽度, 200 字符的 text 会让 box 抢走 200 宽度,
 *    导致兄弟元素被压缩 → 全局布局塌方。
 *
 * 正确做法: 用 displayWidth 精确计算固定部分宽度, 破折号数量 = 总宽 - 固定宽。
 * 所有元素紧密排列在单行 <box flexShrink={0} height={1}> 内。
 */
function LogoBanner(props: { width: number; theme: ReturnType<typeof useTheme>; compact?: boolean }) {
  const title = 'CodePilot';
  const version = APP_VERSION;
  // 固定部分: ╭─ (2) + 空格(1) + title(9) + 空格(1) + 空格(1) + version(6) + 空格(1) + ─╮(2) = 23
  const fixedPart = `╭─ ${title} ${version} ─╮`;
  const fixedWidth = displayWidth(fixedPart);
  const dashCount = Math.max(3, props.width - fixedWidth);

  return (
    <box flexDirection="row" alignItems="center" flexShrink={0} height={1} justifyContent="center" marginTop={props.compact ? 0 : 1}>
      <text fg={props.theme.colors().accentCyan}>╭─ </text>
      <text fg={props.theme.colors().primary}>{title}</text>
      <text fg={props.theme.colors().separator}> {'─'.repeat(dashCount)} </text>
      <text fg={props.theme.colors().textMuted}>{version}</text>
      <text fg={props.theme.colors().accentCyan}> ─╮</text>
    </box>
  );
}

/**
 * R8-bugfix: 分区分隔线 — 标题嵌入分隔线中, 整行占满内容宽度
 *
 * ⚠️ 同 LogoBanner: 严禁 flexGrow + 超长文本。
 *    用 displayWidth 精确计算破折号数量, 所有元素紧密排列在单行。
 *
 *  无 subtitle: ── Title ──────────────────────────
 *  有 subtitle: ── Title ──── (subtitle) ──────────
 */
function SectionDivider(props: {
  title: string;
  theme: ReturnType<typeof useTheme>;
  width?: number;
  subtitle?: string;
  compact?: boolean;
}) {
  const totalWidth = props.width ?? 50;
  // 固定部分: "── " (3) + title (displayWidth) + " " (1)
  const titleWidth = displayWidth(props.title);
  const titleSection = 3 + titleWidth + 1;

  if (props.subtitle) {
    // ── Title ──── (subtitle) ────
    const subtitleWidth = displayWidth(props.subtitle);
    const subtitleSection = subtitleWidth + 2; // " (subtitle)" 含两侧空格
    const availDashes = Math.max(3, totalWidth - titleSection - subtitleSection);
    const leftDash = Math.floor(availDashes * 0.4);
    const rightDash = Math.max(3, availDashes - leftDash);
    return (
      <box flexDirection="row" alignItems="center" flexShrink={0} height={1} marginTop={props.compact ? 0 : 1}>
        <text fg={props.theme.colors().separator}>── </text>
        <text fg={props.theme.colors().accentCyan}>{props.title}</text>
        <text fg={props.theme.colors().separator}> </text>
        <text fg={props.theme.colors().separator}>{'─'.repeat(leftDash)}</text>
        <text fg={props.theme.colors().textMuted}> {props.subtitle} </text>
        <text fg={props.theme.colors().separator}>{'─'.repeat(rightDash)}</text>
      </box>
    );
  }

  // ── Title ──────────────────
  const availDashes = Math.max(3, totalWidth - titleSection);
  return (
    <box flexDirection="row" alignItems="center" flexShrink={0} height={1} marginTop={props.compact ? 0 : 1}>
      <text fg={props.theme.colors().separator}>── </text>
      <text fg={props.theme.colors().accentCyan}>{props.title}</text>
      <text fg={props.theme.colors().separator}> </text>
      <text fg={props.theme.colors().separator}>{'─'.repeat(availDashes)}</text>
    </box>
  );
}

/** R1: 单个快捷键列 — key 高亮, desc 灰色, 用 box width 固定列宽替代 padRight。 */
function TipColumn(props: {
  item: TipItem;
  theme: ReturnType<typeof useTheme>;
  onClick: (text: string) => void;
  keyWidth: number;
  descWidth: number;
}) {
  return (
    <box
      flexDirection="row"
      flexShrink={0}
      onMouseDown={() => {
        if (props.item.cmd) props.onClick(props.item.cmd);
      }}
    >
      <box width={props.keyWidth} flexShrink={0}>
        <text fg={props.theme.colors().warning}>{props.item.key}</text>
      </box>
      <box width={props.descWidth} flexShrink={0}>
        <text fg={props.theme.colors().textMuted}>{props.item.desc}</text>
      </box>
    </box>
  );
}
