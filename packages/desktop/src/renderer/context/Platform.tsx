// context/platform.tsx — Platform 抽象 (平台无关, P1-4 迁移自 desktop)
//
// 设计:
//   - desktop 原版 PlatformProvider 直接读取 window.api (ElectronAPI),
//     强耦合 Electron。app 包作为纯 SolidJS 业务层, 不依赖 Electron API,
//     改为通过 platformAPI props 注入 (依赖倒置)。
//   - PlatformAPI 是 ElectronAPI 的平台无关子集 (会话 CRUD / Agent 流 / store / 初始化),
//     由调用方实现 (desktop 实现 = 包装 window.api; web/TUI 实现各自提供)。
//   - 提供 usePlatform() hook (基于 SolidJS createContext + useContext)。
//
// 与 desktop 原版差异:
//   - 移除 resolveApi() 对 window.api 的直接读取
//   - 移除 import type { ElectronAPI } from "../../preload" (Electron 特有)
//   - PlatformProvider 改为接受 platformAPI / platformKind props
//   - 新增 PlatformAPI 接口 (ElectronAPI 的平台无关子集)

import { createContext, useContext, type ParentProps } from 'solid-js';
// @codepilot/core 将 agent 模块作为命名空间导出 (export * as agent)。
// 其 dts 仅在命名空间内导出 AgentEvent 的值 (构造器对象), 未导出类型联合,
// 故从构造器返回类型派生 AgentEvent 类型。
import { agent } from '@codepilot/core';
import type { PlatformWslAPI } from '../wsl/types';

/** Agent 流式事件类型 (从 core 的 AgentEvent 构造器返回类型派生)。 */
type AgentEvent = ReturnType<typeof agent.AgentEvent.textDelta>;

// ─── 平台种类 ──────────────────────────────────────────────────────────

/** 运行时平台种类 (用于条件渲染 / 诊断信息)。 */
export type PlatformKind = 'desktop' | 'web' | 'tui';

// ─── 平台无关 API 接口 (ElectronAPI 子集) ──────────────────────────────

/**
 * 会话条目 (与 desktop ElectronAPI.listSessions 返回结构对齐)。
 * title / updatedAt 可选, 由 SessionProvider 兜底。
 */
export interface PlatformSessionEntry {
  readonly id: string;
  readonly title?: string;
  readonly updatedAt?: string;
}

/** 创建会话的返回值。 */
export interface PlatformCreatedSession {
  readonly id: string;
}

/** sidecar 就绪信息 (与 desktop ServerReadyData 对齐)。 */
export interface PlatformServerInfo {
  readonly url: string;
  readonly username: string | null;
  readonly password: string | null;
}

/** agentStreamStart 参数 (与 desktop ElectronAPI.agentStreamStart 对齐)。 */
export interface AgentStreamParams {
  readonly prompt: string;
  readonly sessionId: string;
  readonly goalMode?: boolean;
  readonly goal?: string;
}

// ─── 终端 API (P3-6: 桌面端终端集成) ──────────────────────────────────

/** 创建 PTY 会话的参数。 */
export interface TerminalCreateParams {
  readonly sessionId: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly cwd?: string;
  readonly shell?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly name?: string;
}

/** PTY 创建结果。 */
export interface TerminalCreated {
  readonly pid: number;
}

/** PTY 数据事件 (终端输出)。 */
export interface TerminalDataEvent {
  readonly sessionId: string;
  readonly data: string;
}

/** PTY 退出事件。 */
export interface TerminalExitEvent {
  readonly sessionId: string;
  readonly exitCode: number;
  readonly signal?: number;
}

/**
 * PlatformTerminalAPI — 终端能力抽象 (P3-6)。
 *
 * 仅 desktop 平台提供 (通过 node-pty 创建 PTY)。
 * web/TUI 平台不提供 (terminal 字段为 undefined, TerminalPage 显示降级 UI)。
 */
export interface PlatformTerminalAPI {
  /** 创建 PTY 会话, 返回进程 pid。 */
  readonly create: (params: TerminalCreateParams) => Promise<TerminalCreated>;
  /** 向 PTY 写入用户输入。 */
  readonly input: (sessionId: string, data: string) => void;
  /** 调整 PTY 尺寸。 */
  readonly resize: (sessionId: string, cols: number, rows: number) => Promise<void>;
  /** 终止 PTY 会话。 */
  readonly kill: (sessionId: string) => Promise<void>;
  /** 订阅 PTY 数据输出 (终端 → 渲染器)。 */
  readonly onData: (cb: (e: TerminalDataEvent) => void) => () => void;
  /** 订阅 PTY 退出事件。 */
  readonly onExit: (cb: (e: TerminalExitEvent) => void) => () => void;
}

/**
 * PlatformAPI — 平台无关的 API 抽象。
 *
 * 覆盖 app 包所需能力:
 *   - 初始化: awaitInitialization
 *   - 持久化 store: storeGet / storeSet (主题偏好等)
 *   - 会话 CRUD: listSessions / createSession / deleteSession / updateSession
 *   - Agent 流: agentStreamStart + onAgentStreamDelta/End/Error 订阅
 *   - 终端 (可选): terminal — 仅 desktop 提供 (P3-6)
 *
 * desktop 实现: 直接转发 window.api (ElectronAPI 完全满足此接口)。
 * web/TUI 实现: 通过 HTTP/WS 或进程内 AgentLoop 实现这些方法。
 */
export interface PlatformAPI {
  // ─── 初始化 ────────────────────────────────────────────────────────
  /** 等待 sidecar / 后端就绪, 返回连接信息。 */
  readonly awaitInitialization: () => Promise<PlatformServerInfo>;

  // ─── 持久化 store (键值对, 按 namespace 分组) ──────────────────────
  readonly storeGet: (name: string, key: string) => Promise<string | null>;
  readonly storeSet: (name: string, key: string, value: string) => Promise<void>;

  // ─── 会话 CRUD (与 sidecar session:* RPC 对齐) ────────────────────
  readonly listSessions: () => Promise<PlatformSessionEntry[]>;
  readonly createSession: (title?: string) => Promise<PlatformCreatedSession>;
  readonly deleteSession: (id: string) => Promise<void>;
  readonly updateSession: (id: string, updates: { title?: string }) => Promise<void>;

  // ─── Agent 流 (P1-2.3: 流式 AI 回复) ──────────────────────────────
  /** 发起流式请求, 立即返回; 后续事件通过 onAgentStream* 订阅。 */
  readonly agentStreamStart: (params: AgentStreamParams) => Promise<void>;
  /** 订阅 AgentEvent 流 (text_delta / tool_call / tool_result / usage / ...)。 */
  readonly onAgentStreamDelta: (cb: (event: AgentEvent) => void) => () => void;
  /** 订阅流结束。 */
  readonly onAgentStreamEnd: (cb: () => void) => () => void;
  /** 订阅流错误。 */
  readonly onAgentStreamError: (cb: (error: string) => void) => () => void;

  // ─── 终端 (可选, P3-6: 仅 desktop 提供) ────────────────────────────
  /**
   * 终端 API。desktop 通过 node-pty 提供; web/TUI 无此能力时为 undefined,
   * TerminalPage 检测后显示降级提示。
   */
  readonly terminal?: PlatformTerminalAPI;

  // ─── Deep Link (可选, P3-7: 仅 desktop 提供) ───────────────────────
  /**
   * 订阅 deep-link 事件 (外部应用点击 codepilot:// 链接触发)。
   * desktop 由 Electron second-instance / open-url 事件推送;
   * web/TUI 无此能力时为 undefined, useDeepLink no-op。
   * 返回取消订阅函数。
   */
  readonly onDeepLink?: (cb: (urls: string[]) => void) => () => void;
  /**
   * 消费启动时缓存的 deep link (应用未就绪时点击的链接, 主进程 pendingDeepLinks)。
   * 返回缓存的 URL 列表并清空缓冲区。
   */
  readonly consumeInitialDeepLinks?: () => Promise<string[]>;

  // ─── WSL (可选, P8-2: 仅 Windows desktop 提供) ──────────────────────
  /**
   * WSL 子系统 API。desktop (Windows) 通过 wsl.exe 提供;
   * 非 Windows / web / TUI 无此能力时为 undefined, useWsl 返回降级状态。
   */
  readonly wsl?: PlatformWslAPI;

  // ─── 文件系统 (可选, desktop 通过 Electron dialog 提供) ──────────────
  /** 打开目录选择器, 返回选中路径或 null。 */
  readonly openDirectoryPicker?: (opts: { title: string }) => Promise<string | string[] | null>;
  /** 列出目录内容。 */
  readonly listDir?: (
    path: string,
  ) => Promise<Array<{ name: string; path: string; type: 'file' | 'dir' }>>;
  /** 读取文件内容。 */
  readonly readFile?: (path: string) => Promise<string>;

  // ─── Provider 配置 (可选, desktop 通过 sidecar 提供) ─────────────────
  /** 列出已配置的 provider。 */
  readonly listProviders?: () => Promise<Array<{ id: string; name: string; enabled: boolean }>>;
  /** 读取配置值。 */
  readonly getConfig?: (key: string) => Promise<string | null | undefined>;
  /** 测试 provider 连通性。 */
  readonly testProvider?: (id: string) => Promise<{ ok: boolean; message?: string }>;
  /** 设置默认 provider。 */
  readonly setDefaultProvider?: (id: string) => Promise<void>;
  // ─── Task 7: Provider 配置 CRUD ──────────────────────────────────
  /** 新增/更新 provider 配置（写回 config 文件）。 */
  readonly setProvider?: (
    id: string,
    config: Record<string, unknown>,
  ) => Promise<void>;
  /** 删除 provider 配置（写回 config 文件）。 */
  readonly deleteProvider?: (id: string) => Promise<void>;
  /** 返回完整 providers 对象 Record<id, ProviderConfig>。 */
  readonly listProviderConfigs?: () => Promise<Record<string, Record<string, unknown>>>;

  // ─── 更新器 (可选, desktop 通过 electron-updater 提供) ───────────────
  /** 订阅更新状态变化。 */
  readonly onUpdaterStatus?: (cb: (status: unknown) => void) => () => void;
  /** 检查更新。 */
  readonly updaterCheck?: () => Promise<void>;
  /** 下载更新。 */
  readonly updaterDownload?: () => Promise<void>;
  /** 安装更新并重启。 */
  readonly updaterInstall?: () => Promise<void>;

  // ─── 桌面菜单 (可选, desktop 通过 Electron BrowserWindow 提供) ─────────
  /** 触发桌面菜单 action (Windows 自绘菜单 / macOS 原生菜单复用)。 */
  readonly runDesktopMenuAction?: (action: string) => Promise<void>;
}

// ─── Platform 上下文 ───────────────────────────────────────────────────

export interface Platform {
  /** 平台 API (平台无关抽象)。 */
  readonly api: PlatformAPI;
  /** 平台种类。 */
  readonly kind: PlatformKind;
}

const PlatformContext = createContext<Platform>();

/**
 * 获取当前 Platform。
 * 必须在 PlatformProvider 内部调用, 否则抛错。
 */
export function usePlatform(): Platform {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within PlatformProvider');
  }
  return ctx;
}

/** PlatformProvider 属性。 */
export interface PlatformProviderProps extends ParentProps {
  /** 平台 API 实现 (由调用方注入, 例如 desktop 注入 window.api)。 */
  readonly platformAPI: PlatformAPI;
  /** 平台种类, 默认 "desktop"。 */
  readonly platformKind?: PlatformKind;
}

/**
 * Platform Provider — 注入平台 API 为 Platform 上下文。
 *
 * 与 desktop 原版区别: 不再读取 window.api, 改为接受 platformAPI props,
 * 实现 app 包与 Electron 解耦。
 */
export function PlatformProvider(props: PlatformProviderProps) {
  const value: Platform = {
    api: props.platformAPI,
    kind: props.platformKind ?? 'desktop',
  };
  return <PlatformContext.Provider value={value}>{props.children}</PlatformContext.Provider>;
}
