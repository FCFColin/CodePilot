// Fallback ANSI 渲染器（T0.6.2）
// 用于 Node < 26 且非 Bun 环境，提供基础 ANSI 转义序列渲染。
// 不依赖 FFI/Zig，功能受限但保证 TUI 可启动（ADR-023 降级策略）。
//
// 功能范围:
// - 基础文本输出（process.stdout.write）
// - 光标控制（移动、保存/恢复、隐藏/显示）
// - 清屏（全屏 / 当前行）
// - 颜色（16 色 ANSI 前景/背景）
// - 终端标题设置
// - destroy 事件通知（与 OpenTUI renderer.once('destroy', ...) 对齐）
//
// 不支持（与 OpenTUI FFI 全量路径的差异）:
// - 60fps 原生渲染（无帧缓冲）
// - 原生 Renderable / 原生音频 / MacOSScrollAccel
// - Kitty Keyboard 协议（仅基础 stdin）
// - 鼠标捕获

// ---------------------------------------------------------------------------
// ANSI 转义序列常量
// ---------------------------------------------------------------------------

export const ANSI = {
  // 光标控制
  CURSOR_HIDE: '\x1b[?25l',
  CURSOR_SHOW: '\x1b[?25h',
  CURSOR_SAVE: '\x1b7',
  CURSOR_RESTORE: '\x1b8',
  CURSOR_HOME: '\x1b[H',
  CURSOR_UP: (n = 1) => `\x1b[${n}A`,
  CURSOR_DOWN: (n = 1) => `\x1b[${n}B`,
  CURSOR_FORWARD: (n = 1) => `\x1b[${n}C`,
  CURSOR_BACK: (n = 1) => `\x1b[${n}D`,
  // 清屏
  CLEAR_SCREEN: '\x1b[2J',
  CLEAR_LINE: '\x1b[2K',
  CLEAR_LINE_FROM_CURSOR: '\x1b[K',
  // 颜色（前景，16 色）
  FG: {
    reset: '\x1b[0m',
    black: '\x1b[30m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',
    brightBlack: '\x1b[90m',
    brightRed: '\x1b[91m',
    brightGreen: '\x1b[92m',
    brightYellow: '\x1b[93m',
    brightBlue: '\x1b[94m',
    brightMagenta: '\x1b[95m',
    brightCyan: '\x1b[96m',
    brightWhite: '\x1b[97m',
  },
  // 样式
  STYLE: {
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    italic: '\x1b[3m',
    underline: '\x1b[4m',
    reverse: '\x1b[7m',
    reset: '\x1b[0m',
  },
  // 终端标题
  SET_TITLE: (title: string) => `\x1b]0;${title}\x07`,
} as const;

// ---------------------------------------------------------------------------
// FallbackRenderer
// ---------------------------------------------------------------------------

export interface FallbackRendererOptions {
  /** 目标 FPS（fallback 模式下仅用于日志，不实际限帧） */
  readonly targetFps?: number;
  /** 输出流（默认 process.stdout） */
  readonly stream?: { write: (data: string) => boolean };
}

/**
 * 基础 ANSI 渲染器。
 *
 * 当 Node < 26 且非 Bun 时由 renderer-detector 选中（mode === "fallback"）。
 * 通过 @opentui/core 的 CliRenderer 接口契约（鸭子类型）接入 render.ts。
 * 不调用任何 native addon，仅写入 ANSI 转义序列到 stdout。
 */
export class FallbackRenderer {
  readonly mode = 'fallback' as const;
  private readonly stream: { write: (data: string) => boolean };
  private destroyed = false;
  private readonly listeners = new Map<string, Array<() => void>>();
  private readonly title: string;

  constructor(opts: FallbackRendererOptions = {}) {
    this.stream = opts.stream ?? process.stdout;
    this.title = 'CodePilot (fallback)';
    // 初始化：隐藏光标 + 设置标题 + 清屏
    this.write(ANSI.CURSOR_HIDE);
    this.setTerminalTitle(this.title);
  }

  // --- 基础输出 ---

  /** 写入原始字符串到输出流 */
  write(data: string): void {
    this.stream.write(data);
  }

  /** 写入一行文本（带换行） */
  writeLine(text: string): void {
    this.stream.write(text + '\n');
  }

  // --- 清屏 ---

  /** 清屏并将光标移回原点 */
  clearScreen(): void {
    this.write(ANSI.CLEAR_SCREEN + ANSI.CURSOR_HOME);
  }

  /** 清除当前行 */
  clearLine(): void {
    this.write(ANSI.CLEAR_LINE);
  }

  // --- 光标控制 ---

  hideCursor(): void {
    this.write(ANSI.CURSOR_HIDE);
  }

  showCursor(): void {
    this.write(ANSI.CURSOR_SHOW);
  }

  moveCursor(row: number, col: number): void {
    // CSI row;col H（1-based）
    this.write(`\x1b[${Math.max(1, row)};${Math.max(1, col)}H`);
  }

  // --- 颜色 / 样式 ---

  /** 应用前景色并返回带色字符串（不自动 reset） */
  colorize(text: string, color: keyof typeof ANSI.FG): string {
    return `${ANSI.FG[color]}${text}${ANSI.FG.reset}`;
  }

  /** 应用样式并返回带样式字符串（不自动 reset） */
  stylize(text: string, style: keyof typeof ANSI.STYLE): string {
    return `${ANSI.STYLE[style]}${text}${ANSI.STYLE.reset}`;
  }

  // --- 终端标题 ---

  setTerminalTitle(title: string): void {
    this.write(ANSI.SET_TITLE(title));
  }

  // --- 事件（与 OpenTUI CliRenderer.once 对齐，鸭子类型） ---

  once(event: string, callback: () => void): void {
    if (event === 'destroy') {
      if (this.destroyed) {
        callback();
        return;
      }
      const list = this.listeners.get('destroy') ?? [];
      list.push(callback);
      this.listeners.set('destroy', list);
    }
  }

  // --- 调试 / 状态（与 OpenTUI CliRenderer 对齐，鸭子类型） ---

  toggleDebugOverlay(): void {
    // fallback 模式不支持调试覆盖层
  }

  clearSelection(): void {
    // fallback 模式不支持选择
  }

  async getPalette(): Promise<Record<string, unknown>> {
    return {};
  }

  async waitForThemeMode(): Promise<'dark' | 'light'> {
    return 'dark';
  }

  // --- 生命周期 ---

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /** 销毁渲染器：恢复终端状态 + 触发 destroy 事件 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // 恢复终端：显示光标 + reset 样式
    this.write(ANSI.STYLE.reset + ANSI.CURSOR_SHOW);
    // 触发 destroy 监听器
    const cbs = this.listeners.get('destroy') ?? [];
    for (const cb of cbs) {
      try {
        cb();
      } catch {
        // 监听器错误不影响销毁流程
      }
    }
    this.listeners.clear();
  }
}
