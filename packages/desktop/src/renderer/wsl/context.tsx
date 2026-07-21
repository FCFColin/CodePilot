// context.tsx — WSL Provider 与 useWsl hook (P8-2)
//
// 职责:
//   - WslProvider: 通过 platformAPI.wsl 提供 WSL 状态管理
//   - useWsl: 获取 WSL 检测结果 / 发行版列表 / 启动停止操作
//   - 自动检测 WSL 安装状态 (onMount)
//   - 提供 refresh() 刷新发行版列表
//
// 设计:
//   - 依赖 usePlatform() 获取 platformAPI.wsl (可能为 undefined)
//   - wsl 为 undefined 时 (非 Windows / web/TUI) 返回降级状态:
//     { supported: false, installed: false, distros: [], ... }
//   - 使用 SolidJS createSignal 管理状态, createResource 管理异步加载
//   - 操作 (start/stop) 后自动 refresh 列表
//
// 参考: context/session.tsx SessionProvider (类似 Provider 模式)

import {
  createContext,
  createSignal,
  onMount,
  useContext,
  type JSX,
  type ParentProps,
} from 'solid-js';
import { usePlatform } from '../context/Platform';
import type { WslDetectionResult, WslDistro, WslOperationResult, PlatformWslAPI } from './types';

// ─── 降级状态 (非 Windows / wsl 不可用) ────────────────────────────────

const UNSUPPORTED_DETECTION: WslDetectionResult = {
  installed: false,
  isWindows: false,
  exePath: null,
};

// ─── WslContext 类型 ──────────────────────────────────────────────────

/** useWsl 返回的 WSL 上下文。 */
export interface WslContext {
  /** WSL 是否被平台支持 (非 Windows 为 false)。 */
  readonly supported: boolean;
  /** WSL 检测结果。 */
  readonly detection: () => WslDetectionResult;
  /** 发行版列表。 */
  readonly distros: () => WslDistro[];
  /** 是否正在加载 (检测 / 列表刷新)。 */
  readonly loading: () => boolean;
  /** 最近一次错误。 */
  readonly error: () => string | null;
  /** 刷新发行版列表。 */
  readonly refresh: () => Promise<void>;
  /** 启动指定发行版。 */
  readonly startDistro: (name: string) => Promise<WslOperationResult>;
  /** 停止指定发行版。 */
  readonly stopDistro: (name: string) => Promise<WslOperationResult>;
}

const WslContext = createContext<WslContext>();

/**
 * 获取 WSL 上下文。
 * 必须在 WslProvider 内部调用, 否则抛错。
 */
export function useWsl(): WslContext {
  const ctx = useContext(WslContext);
  if (!ctx) {
    throw new Error('useWsl must be used within WslProvider');
  }
  return ctx;
}

// ─── WslProvider ──────────────────────────────────────────────────────

/** WslProvider 属性。 */
export interface WslProviderProps extends ParentProps {}

/**
 * WslProvider — WSL 状态管理 Provider。
 *
 * 必须在 PlatformProvider 内部使用 (依赖 usePlatform 获取 platformAPI.wsl)。
 *
 * 行为:
 *   - onMount: 自动检测 WSL + 列出发行版
 *   - wsl API 不存在时 (非 Windows): 提供降级上下文 (supported: false)
 *   - startDistro/stopDistro 操作后自动 refresh 列表
 */
export function WslProvider(props: WslProviderProps): JSX.Element {
  const platform = usePlatform();
  const wslApi: PlatformWslAPI | undefined = platform.api.wsl;

  const [detection, setDetection] = createSignal<WslDetectionResult>(
    wslApi ? { installed: false, isWindows: true, exePath: null } : UNSUPPORTED_DETECTION,
  );
  const [distros, setDistros] = createSignal<WslDistro[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  /** 刷新发行版列表 (仅在 WSL 已安装时执行)。 */
  async function refresh(): Promise<void> {
    if (!wslApi) return;
    setLoading(true);
    setError(null);
    try {
      const list = await wslApi.list();
      setDistros(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setDistros([]);
    } finally {
      setLoading(false);
    }
  }

  /** 启动发行版 (操作后自动 refresh)。 */
  async function startDistro(name: string): Promise<WslOperationResult> {
    if (!wslApi) {
      return { ok: false, error: 'WSL not supported on this platform' };
    }
    try {
      const result = await wslApi.start(name);
      if (result.ok) {
        // 操作成功后刷新列表 (异步, 不阻塞返回)
        void refresh();
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      return { ok: false, error: msg };
    }
  }

  /** 停止发行版 (操作后自动 refresh)。 */
  async function stopDistro(name: string): Promise<WslOperationResult> {
    if (!wslApi) {
      return { ok: false, error: 'WSL not supported on this platform' };
    }
    try {
      const result = await wslApi.stop(name);
      if (result.ok) {
        void refresh();
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      return { ok: false, error: msg };
    }
  }

  // onMount: 自动检测 WSL + 列出发行版 (仅 wslApi 存在时)
  onMount(() => {
    if (!wslApi) return;
    setLoading(true);
    void (async () => {
      try {
        const det = await wslApi.detect();
        setDetection(det);
        if (det.installed) {
          await refresh();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
      } finally {
        setLoading(false);
      }
    })();
  });

  const value: WslContext = {
    supported: wslApi !== undefined,
    detection,
    distros,
    loading,
    error,
    refresh,
    startDistro,
    stopDistro,
  };

  return <WslContext.Provider value={value}>{props.children}</WslContext.Provider>;
}
