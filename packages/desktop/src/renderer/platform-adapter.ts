// platform-adapter.ts — ElectronAPI → PlatformAPI 适配器 (P1-5)
//
// 职责:
//   - resolveElectronAPI(): 从 window.api 获取 ElectronAPI (缺失时抛错)
//   - electronPlatformAPI: PlatformAPI 适配器 (ElectronAPI 子集, 供 @codepilot/app 使用)
//   - useElectronAPI(): 返回完整 ElectronAPI (供 desktop 特有组件使用)
//   - DesktopThemeSync: 原生 titlebar/背景色同步 (Source of Truth = ThemeProvider)
//
// 设计:
//   - ElectronAPI 是 PlatformAPI 的超集, electronPlatformAPI 直接转发 (类型 narrowing)
//   - 模块加载时解析 window.api; 缺失时抛错, 由 renderer.ts 动态 import 的 catch 捕获
//     显示 FatalError HTML (等价于原 App.tsx 的 FatalError 行为)
//   - desktop 特有组件 (Updater/Onboarding/ProviderConfig/FileTree) 需要 PlatformAPI
//     子集之外的方法 (openDirectoryPicker/listDir/updater*/provider*),
//     通过 useElectronAPI() 直接访问完整 ElectronAPI
//   - ThemeProvider (renderer/context) 是 Source of Truth:
//     * 管理命名主题 + CSS 变量注入 + data-theme 属性 + 持久化 (namespace="theme", key="name")
//   - DesktopThemeSync 负责:
//     * 监听 useTheme().mode() 变化 → 同步原生 titlebar / 窗口背景色
//     * 同步 mode 给 @codepilot/ui 的 ThemeContextProvider (保持兼容)
//     * 不做持久化 (ThemeProvider 已处理), 不重复设置 data-theme (ThemeProvider 已处理)
//   - DesktopThemeSync 必须在 ThemeProvider 内部使用 (由 AppBaseProviders 保证)

import { createEffect, type JSX } from 'solid-js';
import { useThemeContext } from '../ui/context';
import { useTheme } from './context';
import type { PlatformAPI } from './context';
import type { ElectronAPI } from '../preload';

// ─── ElectronAPI 解析 ──────────────────────────────────────────────────

/**
 * 从 window.api 获取 ElectronAPI。
 * 缺失时抛错 (preload 未加载或 contextBridge 失败)。
 */
function resolveElectronAPI(): ElectronAPI {
  const api = (window as unknown as { api?: ElectronAPI }).api;
  if (!api) {
    throw new Error('window.api 不可用 — preload 脚本未加载或 contextBridge 失败。');
  }
  return api;
}

/**
 * 模块加载时解析一次。
 * 缺失时抛错, 由 renderer.ts 动态 import 的 .catch 捕获渲染 FatalError HTML。
 */
const electronAPI = resolveElectronAPI();

// ─── PlatformAPI 适配器 (@codepilot/app 使用) ──────────────────────────

/**
 * electronPlatformAPI — ElectronAPI 的 PlatformAPI 子集适配器。
 *
 * ElectronAPI 完全满足 PlatformAPI 接口 (超集), 直接赋值即可。
 * @codepilot/app 的 PlatformProvider/SessionProvider/AgentProvider 通过此适配器
 * 访问 awaitInitialization / storeGet/Set / 会话 CRUD / Agent 流。
 */
export const electronPlatformAPI: PlatformAPI = electronAPI;

// ─── 完整 ElectronAPI 访问 (desktop 特有组件使用) ──────────────────────

/**
 * useElectronAPI — 返回完整 ElectronAPI。
 *
 * 供 desktop 特有组件 (Updater/Onboarding/ProviderConfig/FileTree) 使用,
 * 这些组件需要 PlatformAPI 子集之外的方法 (openDirectoryPicker、listDir、
 * updater、provider、getConfig 等)。
 */
export function useElectronAPI(): ElectronAPI {
  return electronAPI;
}

// ─── 原生窗口同步 ─────────────────────────────────────────────────────

/**
 * 主题对应的窗口背景色 (与 ThemeDefinition colors.background 一致)。
 * DARK_THEME: background=#0a0a0a, LIGHT_THEME: background=#ffffff
 */
const THEME_BACKGROUND_COLORS: Record<'dark' | 'light', string> = {
  dark: '#0a0a0a',
  light: '#ffffff',
};

/**
 * DesktopThemeSync — 原生 titlebar/背景色同步。
 *
 * 必须在 ThemeProvider 内部使用 (依赖 useTheme hook)。
 * ThemeProvider 是 Source of Truth，负责：
 *   - 命名主题管理 + CSS 变量注入
 *   - document.documentElement.dataset.theme 设置
 *   - 持久化 (namespace="theme", key="name")
 *   - 同步 mode 给 ThemeContextProvider
 *
 * 本组件只负责桌面端原生窗口侧的副作用：
 *   1. setTitlebar: 原生标题栏颜色同步
 *   2. setBackgroundColor: 窗口背景色同步 (用于窗口 resize/加载瞬间的底色)
 *
 * 同时在 mode 变化时同步 ThemeContextProvider 的 mode (保持 @codepilot/ui 内部组件兼容)。
 */
export function DesktopThemeSync(): JSX.Element {
  const theme = useTheme();
  const uiTheme = useThemeContext();

  createEffect(() => {
    const mode = theme.mode();
    uiTheme.setMode(mode);
    void electronAPI.setTitlebar({ mode }).catch(() => {});
    void electronAPI.setBackgroundColor(THEME_BACKGROUND_COLORS[mode]).catch(() => {});
  });

  return null;
}
