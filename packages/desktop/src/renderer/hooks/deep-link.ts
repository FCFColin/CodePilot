// hooks/deep-link.ts — Deep Link 渲染器消费 (P3-7)
//
// 职责:
//   - parseDeepLink(url): 纯函数, 解析 codepilot:// URL 为结构化目标
//   - deepLinkToPath(target): 纯函数, 把目标映射到路由路径
//   - useDeepLink(navigate, api): SolidJS hook, 订阅 api.onDeepLink + 消费启动缓存,
//     解析后通过传入的 navigate 跳转
//
// URL scheme (与 main.ts app.setAsDefaultProtocolClient("codepilot") 对齐):
//   codepilot://session/:id     → /session/:id
//   codepilot://new-session     → /new-session
//   codepilot://share/:token    → /new-session?shareToken=:token (留消费方扩展)
//   其他/非法                    → 忽略 (不阻塞渲染)
//
// 设计 (遵循 tabs.tsx 先例):
//   tabs.tsx 注释 "不依赖路由 (路由导航由调用方通过 tabHref/draftHref + useNavigate 完成)"。
//   本 hook 同样不直接 import @solidjs/router, 而是接受 navigate 函数参数 (依赖倒置)。
//   api 亦由调用方注入 (来自 usePlatform), 使 hook 可在无 @solidjs/router / 无 DOM JSX
//   编译的环境下单元测试, 且与 app 包 "不耦合 router" 的架构一致。
//
// 平台兼容:
//   - desktop: api.onDeepLink / api.consumeInitialDeepLinks 由 window.api 提供
//   - web/TUI: 两者 undefined, useDeepLink no-op (不影响渲染)
//
// 装配 (app.tsx 的 AppInterfaceContent 内, MemoryRouter + PlatformProvider 之下):
//   const navigate = useNavigate()
//   const { api } = usePlatform()
//   useDeepLink(navigate, api)

import { onCleanup, onMount } from 'solid-js';
// type-only import: 编译时擦除, 运行时不加载 platform.tsx (.tsx 含 JSX),
// 使本模块可被 bun test 直接加载 (无需 JSX runtime)
import type { PlatformAPI } from '../context/Platform';

// ─── Deep Link 目标类型 ───────────────────────────────────────────────

/** 解析后的 deep link 目标 (判别联合, 便于扩展)。 */
export type DeepLinkTarget =
  | { readonly type: 'session'; readonly id: string }
  | { readonly type: 'new-session' }
  | { readonly type: 'share'; readonly token: string };

// ─── 协议常量 ─────────────────────────────────────────────────────────

/** Deep link 协议前缀 (与 main.ts app.setAsDefaultProtocolClient 对齐)。 */
const DEEP_LINK_PROTOCOL = 'codepilot:';

// ─── 纯函数: 解析 ─────────────────────────────────────────────────────

/**
 * parseDeepLink — 把 codepilot:// URL 解析为结构化目标。
 *
 * 手动解析 (不依赖 URL 构造器对自定义协议的解析行为, 跨 runtime 稳健):
 *   codepilot://session/abc-123  → { type: "session", id: "abc-123" }
 *   codepilot://new-session      → { type: "new-session" }
 *   codepilot://share/tok123     → { type: "share", token: "tok123" }
 *
 * 容忍:
 *   - 前后空白
 *   - 协议名大小写 (CODEPILOT://)
 *   - 查询参数 (取 path 部分, 忽略 ?query)
 *   - 末尾斜杠
 *   - 单/多前导斜杠
 *
 * 非法/无法识别 → null。
 *
 * 注意: host (session/new-session/share) 大小写不敏感, path 段保留原大小写。
 */
export function parseDeepLink(raw: string): DeepLinkTarget | null {
  if (!raw || typeof raw !== 'string') return null;
  const url = raw.trim();
  if (!url.toLowerCase().startsWith(DEEP_LINK_PROTOCOL)) return null;

  // 去掉协议前缀, 容忍 0~n 个前导斜杠
  let rest = url.slice(DEEP_LINK_PROTOCOL.length);
  while (rest.startsWith('/')) rest = rest.slice(1);
  if (!rest) return null;

  // 先去掉查询参数 (? 及之后), 再分离 host/path
  // (codepilot://new-session?draft=d-1 无路径段, ? 直接跟 host, 需先剥离)
  const queryIndex = rest.indexOf('?');
  const pathPart = queryIndex === -1 ? rest : rest.slice(0, queryIndex);
  // host = 首段 (到首个 /), path = 其后
  const slash = pathPart.indexOf('/');
  const host = (slash === -1 ? pathPart : pathPart.slice(0, slash)).toLowerCase();
  let fullPath = slash === -1 ? '' : pathPart.slice(slash + 1);
  // 去掉末尾斜杠 (保留中间 /, 如 "abc/extra"; 仅修剪末尾)
  if (fullPath.endsWith('/')) fullPath = fullPath.slice(0, -1);
  const segment = fullPath ? decodeURIComponent(fullPath) : '';

  switch (host) {
    case 'session': {
      if (!segment) return null;
      return { type: 'session', id: segment };
    }
    case 'new-session': {
      return { type: 'new-session' };
    }
    case 'share': {
      if (!segment) return null;
      return { type: 'share', token: segment };
    }
    default:
      return null;
  }
}

// ─── 纯函数: 目标 → 路由路径 ──────────────────────────────────────────

/**
 * deepLinkToPath — 把 deep link 目标映射到应用内路由路径。
 *
 *   session/:id  → /session/:id        (与 context/tabs.tsx sessionHref 编码一致)
 *   new-session  → /new-session
 *   share/:token → /new-session?shareToken=:token (暂无独立路由, 留消费方扩展)
 *
 * 注: session 路径本地实现 (而非 import sessionHref), 因 sessionHref 位于 tabs.tsx
 * (.tsx 含 JSX), 运行时 import 会触发 JSX 编译。本地实现保持编码一致
 * (encodeURIComponent), 避免引入 .tsx 运行时依赖。
 */
export function deepLinkToPath(target: DeepLinkTarget): string {
  switch (target.type) {
    case 'session':
      return `/session/${encodeURIComponent(target.id)}`;
    case 'new-session':
      return '/new-session';
    case 'share':
      return `/new-session?shareToken=${encodeURIComponent(target.token)}`;
  }
}

// ─── useDeepLink hook ─────────────────────────────────────────────────

/** navigate 函数类型 (与 @solidjs/router useNavigate 返回的跳转子集兼容)。 */
export type NavigateFn = (path: string) => void;

/**
 * useDeepLink — 订阅 deep link 并路由跳转。
 *
 * navigate 由调用方传入 (通常来自 @solidjs/router 的 useNavigate),
 * api 由调用方传入 (通常来自 usePlatform), 遵循 tabs.tsx "不依赖路由" 的项目模式
 * (依赖倒置, 便于测试, 且运行时不加载 .tsx 模块)。
 *
 * 行为:
 *   1. onMount: 消费启动时缓存的 deep link (api.consumeInitialDeepLinks,
 *      应用未就绪时点击的链接, 主进程 pendingDeepLinks 缓冲)
 *   2. onMount: 订阅 api.onDeepLink 处理后续链接 (second-instance / open-url 推送)
 *   3. 解析每个 URL, 合法则 navigate(deepLinkToPath(target))
 *   4. onCleanup: 取消订阅
 *
 * 平台兼容: api.onDeepLink / api.consumeInitialDeepLinks 为 undefined (web/TUI) 时 no-op。
 *
 * @param navigate 路由跳转函数 (来自 useNavigate)
 * @param api      平台 API (来自 usePlatform().api)
 *
 * @example
 * // app.tsx AppInterfaceContent 内 (MemoryRouter + PlatformProvider 下):
 * const navigate = useNavigate()
 * const { api } = usePlatform()
 * useDeepLink(navigate, api)
 */
export function useDeepLink(navigate: NavigateFn, api: PlatformAPI): void {
  const handleUrls = (urls: readonly string[]): void => {
    for (const url of urls) {
      const target = parseDeepLink(url);
      if (!target) continue;
      navigate(deepLinkToPath(target));
    }
  };

  onMount(() => {
    // 1. 消费启动缓存 (应用未就绪时点击的链接, 主进程 pendingDeepLinks)
    if (api.consumeInitialDeepLinks) {
      void api
        .consumeInitialDeepLinks()
        .then((urls) => handleUrls(urls))
        .catch(() => {
          // 缓存消费失败不阻塞渲染
        });
    }
    // 2. 订阅后续 deep-link 事件
    if (api.onDeepLink) {
      const unsubscribe = api.onDeepLink(handleUrls);
      onCleanup(unsubscribe);
    }
  });
}
