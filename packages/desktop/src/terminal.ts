// terminal.ts — 桌面端 PTY 集成 (P3-6)
//
// 职责:
//   - loadNodePty(): 动态解析 @lydell/node-pty-<platform>-<arch> 平台二进制
//   - createPty(sessionId, options, sender): 用 node-pty 创建 PTY, 数据通过 IPC 推送
//   - registerTerminalIpcHandlers(): 注册 4 个 IPC handler
//     · terminal:create  (handle) — 创建 PTY, 返回 { pid }
//     · terminal:input   (send)   — 渲染器 → PTY 写入
//     · terminal:resize   (handle) — 调整 PTY 尺寸
//     · terminal:kill     (handle) — 终止 PTY
//   - PTY 数据通过 'terminal:data' 事件推送到创建它的 renderer (webContents)
//   - PTY 退出通过 'terminal:exit' 事件推送, 并自动清理 session
//
// 设计:
//   - @lydell/node-pty-* 为平台特定 CJS 包 (os/cpu 限制), 用 createRequire 加载
//   - 每个 PTY 绑定创建它的 webContents, 关闭时自动 kill (防止僵尸进程)
//   - sessionId 由渲染器生成 (UUID), 主进程以 Map<sessionId, PtySession> 管理
//
// 参考: window.ts resolveNodePtyBinary() (路径解析, 此处改为直接 require 包名)

import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { ipcMain, type IpcMainInvokeEvent } from 'electron';

// ─── node-pty 最小类型定义 (包无 .d.ts, 仅声明用到的 API) ──────────────

/** node-pty Terminal 实例 (最小接口)。 */
interface IPty {
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
  onData: (listener: (data: string) => void) => { dispose(): void };
  onExit: (listener: (e: { exitCode: number; signal?: number }) => void) => { dispose(): void };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

/** node-pty spawn 选项。 */
interface IPtyForkOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  env?: Record<string, string>;
  name?: string;
  encoding?: string;
}

/** node-pty 模块接口。 */
interface NodePtyModule {
  spawn(file: string, args: string[] | string, options?: IPtyForkOptions): IPty;
}

// ─── PTY session 注册表 ────────────────────────────────────────────────

interface PtySession {
  readonly pty: IPty;
  readonly sessionId: string;
  readonly disposables: Array<{ dispose(): void }>;
}

/** sessionId → PTY session 映射。 */
const ptySessions = new Map<string, PtySession>();

// ─── node-pty 加载 ────────────────────────────────────────────────────

/** createRequire 实例 (用于加载 CJS 平台二进制包)。 */
const dynamicRequire = createRequire(import.meta.url);

/** 缓存的 node-pty 模块 (null = 不可用)。 */
let nodePtyCache: NodePtyModule | null | undefined;

/**
 * 加载 @lydell/node-pty-<platform>-<arch> 平台二进制包。
 *
 * @lydell/node-pty-* 按平台拆分为独立 npm 包 (os/cpu 字段限制),
 * 每个包导出相同的 API (spawn/fork/createTerminal)。
 * 包名为 `@lydell/node-pty-${process.platform}-${process.arch}`。
 *
 * @returns node-pty 模块, 不可用时返回 null
 */
export function loadNodePty(): NodePtyModule | null {
  if (nodePtyCache !== undefined) return nodePtyCache;
  const platformKey = `${process.platform}-${process.arch}`;
  const pkgName = `@lydell/node-pty-${platformKey}`;
  try {
    nodePtyCache = dynamicRequire(pkgName) as NodePtyModule;
    console.log(`[terminal] node-pty loaded: ${pkgName}`);
    return nodePtyCache;
  } catch (err) {
    console.error(`[terminal] failed to load ${pkgName}:`, err);
    nodePtyCache = null;
    return nodePtyCache;
  }
}

// ─── 默认 shell 解析 ──────────────────────────────────────────────────

/**
 * 获取平台默认 shell。
 * - Windows: COMSPEC 环境变量 (通常为 cmd.exe), 兜底 cmd.exe
 * - Unix: SHELL 环境变量, 兜底 /bin/bash
 */
export function getDefaultShell(): string {
  if (process.platform === 'win32') {
    return process.env.COMSPEC ?? 'cmd.exe';
  }
  return process.env.SHELL ?? '/bin/bash';
}

// ─── PTY 创建 / 管理 ──────────────────────────────────────────────────

/** terminal:create IPC 参数 (与 PlatformTerminalAPI.create 对齐)。 */
export interface TerminalCreateOptions {
  readonly sessionId: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly cwd?: string;
  readonly shell?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly name?: string;
}

/**
 * 创建 PTY 会话。
 *
 * @param options  创建参数 (sessionId 必填, 其余有默认值)
 * @param sender   创建 PTY 的 webContents (用于回推 data/exit 事件, 关闭时自动 kill)
 * @returns PTY 进程 pid
 * @throws node-pty 不可用或 spawn 失败时抛错
 */
export function createPty(
  options: TerminalCreateOptions,
  sender: IpcMainInvokeEvent['sender'],
): { pid: number } {
  const nodePty = loadNodePty();
  if (!nodePty) {
    throw new Error(`node-pty not available for platform ${process.platform}-${process.arch}`);
  }

  const sessionId = options.sessionId;
  // 已存在同 sessionId 的 PTY: 先 kill 旧的再创建新的
  if (ptySessions.has(sessionId)) {
    killPty(sessionId);
  }

  const shell = options.shell ?? getDefaultShell();
  const args = options.args ? [...options.args] : [];
  const cols = options.cols ?? 80;
  const rows = options.rows ?? 24;
  const cwd = options.cwd ?? homedir();
  const env = options.env ? { ...options.env } : ({ ...process.env } as Record<string, string>);

  const pty = nodePty.spawn(shell, args, {
    cols,
    rows,
    cwd,
    env,
    name: options.name ?? 'xterm-color',
  });

  // PTY 数据 → 推送到创建它的 renderer
  const dataDisposable = pty.onData((data) => {
    if (!sender.isDestroyed()) {
      sender.send('terminal:data', { sessionId, data });
    }
  });

  // PTY 退出 → 推送事件 + 清理 session
  const exitDisposable = pty.onExit((e) => {
    if (!sender.isDestroyed()) {
      sender.send('terminal:exit', {
        sessionId,
        exitCode: e.exitCode,
        signal: e.signal,
      });
    }
    disposeSession(sessionId);
  });

  ptySessions.set(sessionId, {
    pty,
    sessionId,
    disposables: [dataDisposable, exitDisposable],
  });

  // renderer 关闭时自动 kill PTY (防止僵尸进程)
  sender.once('destroyed', () => {
    killPty(sessionId);
  });

  console.log(`[terminal] PTY created: sessionId=${sessionId} pid=${pty.pid} shell=${shell}`);
  return { pid: pty.pid };
}

/**
 * 向 PTY 写入用户输入。
 * @throws sessionId 不存在时抛错
 */
export function writePty(sessionId: string, data: string): void {
  const session = ptySessions.get(sessionId);
  if (!session) {
    throw new Error(`terminal:input: session not found: ${sessionId}`);
  }
  session.pty.write(data);
}

/**
 * 调整 PTY 尺寸。
 * @throws sessionId 不存在时抛错
 */
export function resizePty(sessionId: string, cols: number, rows: number): void {
  const session = ptySessions.get(sessionId);
  if (!session) {
    throw new Error(`terminal:resize: session not found: ${sessionId}`);
  }
  session.pty.resize(cols, rows);
}

/**
 * 终止 PTY 会话 (kill 进程 + 清理资源)。
 * sessionId 不存在时静默返回 (幂等)。
 */
export function killPty(sessionId: string): void {
  const session = ptySessions.get(sessionId);
  if (!session) return;
  try {
    session.pty.kill();
  } catch (err) {
    console.warn(`[terminal] kill failed: sessionId=${sessionId}`, err);
  }
  disposeSession(sessionId);
}

/** 释放 session 资源 (dispose 监听器 + 从 Map 移除)。 */
function disposeSession(sessionId: string): void {
  const session = ptySessions.get(sessionId);
  if (!session) return;
  for (const d of session.disposables) {
    try {
      d.dispose();
    } catch {}
  }
  ptySessions.delete(sessionId);
  console.log(`[terminal] PTY disposed: sessionId=${sessionId}`);
}

/** 获取当前活跃的 PTY session 数量 (测试 / 诊断用)。 */
export function getActivePtyCount(): number {
  return ptySessions.size;
}

/** 检查指定 sessionId 的 PTY 是否存在 (测试用)。 */
export function hasPty(sessionId: string): boolean {
  return ptySessions.has(sessionId);
}

// ─── IPC handler 注册 ─────────────────────────────────────────────────

/**
 * 注册终端 IPC handlers (在 main() 中调用)。
 *
 * 注册的 channel:
 *   - terminal:create  (handle) — { sessionId, cols?, rows?, ... } → { pid }
 *   - terminal:input   (on)     — { sessionId, data } → void
 *   - terminal:resize  (handle) — { sessionId, cols, rows } → void
 *   - terminal:kill    (handle) — { sessionId } → void
 *
 * PTY 数据/退出通过 sender.send('terminal:data' | 'terminal:exit', ...) 推送。
 */
export function registerTerminalIpcHandlers(): void {
  ipcMain.handle(
    'terminal:create',
    async (event: IpcMainInvokeEvent, params: TerminalCreateOptions): Promise<{ pid: number }> => {
      return createPty(params, event.sender);
    },
  );

  // terminal:input 用 ipcMain.on (高频, 无需返回值)
  ipcMain.on(
    'terminal:input',
    (_event: IpcMainInvokeEvent, payload: { sessionId: string; data: string }) => {
      try {
        writePty(payload.sessionId, payload.data);
      } catch (err) {
        console.error('[terminal] input write failed:', err);
      }
    },
  );

  ipcMain.handle(
    'terminal:resize',
    (
      _event: IpcMainInvokeEvent,
      payload: { sessionId: string; cols: number; rows: number },
    ): void => {
      resizePty(payload.sessionId, payload.cols, payload.rows);
    },
  );

  ipcMain.handle(
    'terminal:kill',
    (_event: IpcMainInvokeEvent, payload: { sessionId: string }): void => {
      killPty(payload.sessionId);
    },
  );
}
