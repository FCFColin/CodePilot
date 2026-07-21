// hooks/use-persisted-route.ts — MemoryRouter URL 持久化 hook (P3-5)
//
// 职责:
//   - usePersistedRoute(): SolidJS hook, onMount 恢复 + createEffect 持久化
//
// 持久化策略:
//   - namespace="router", key="last-url" (与 theme namespace 解耦互不干扰)
//   - createEffect 监听 useLocation() 变化, storeSet 持久化完整 URL
//     (pathname + search + hash, 保证 /new-session?draftId= 等带参路由可恢复)
//   - 防止启动时覆盖: 用 ready signal, 恢复完成前不持久化
//     (否则 effect 会先把 "/" 写入 store, 覆盖上次的 URL)
//
// 恢复策略:
//   - onMount: storeGet 读取上次 URL
//   - 校验合法性 (匹配白名单前缀, 拒绝恢复到已删除/非法深链)
//   - 与当前 URL 不同则 navigate 过去
//   - 失败/无记录: 保持默认路由 "/"
//
// 装配: 在 MemoryRouter 的 root 组件内调用 usePersistedRoute()
//   (依赖 useNavigate + useLocation, 必须在 Router 内部;
//    依赖 usePlatform, 必须在 PlatformProvider 内部)
//
// 平台兼容: storeGet/storeSet 为 PlatformAPI 必选字段, 所有平台均提供。
//   web/TUI 平台若 store 后端为内存实现, 持久化仅窗口内有效 (重启丢失),
//   但 hook 行为不变 (不阻塞渲染, 失败静默)。
//
// 纯函数 (serializeRoute / deserializeRoute / isValidRoutePath) 与常量
//   (ROUTE_STORE_NAME / ROUTE_URL_KEY / VALID_ROUTE_PREFIXES) 定义在
//   ./route-serialization.ts (无 solid-js / @solidjs/router 依赖, 便于测试),
//   此处 re-export 供调用方一处导入。

import { createEffect, createSignal, onMount, untrack } from 'solid-js';
import { useLocation, useNavigate } from '@solidjs/router';
import { usePlatform } from '../context';
import {
  deserializeRoute,
  isValidRoutePath,
  serializeRoute,
  VALID_ROUTE_PREFIXES,
  ROUTE_STORE_NAME,
  ROUTE_URL_KEY,
  type RouteParts,
} from './route-serialization';

// ─── re-export 纯函数与常量 (调用方一处导入) ──────────────────────────

export {
  serializeRoute,
  deserializeRoute,
  isValidRoutePath,
  VALID_ROUTE_PREFIXES,
  ROUTE_STORE_NAME,
  ROUTE_URL_KEY,
  type RouteParts,
};

// ─── usePersistedRoute hook ────────────────────────────────────────────

export interface UsePersistedRouteOptions {
  /** 是否在 onMount 时从 store 恢复上次路由, 默认 true。 */
  readonly restore?: boolean;
  /** 是否持久化路由变化到 store, 默认 true。 */
  readonly persist?: boolean;
}

/**
 * usePersistedRoute — 持久化当前路由 URL 并在启动时恢复。
 *
 * 必须在 MemoryRouter 内部调用 (依赖 useNavigate + useLocation) +
 * PlatformProvider 内部 (依赖 usePlatform.storeGet/storeSet)。
 *
 * 时序:
 *   1. 首次 createEffect (ready=false): 跳过持久化, 避免覆盖 store 中的上次 URL
 *   2. onMount: storeGet 读取上次 URL, 若合法且与当前不同则 navigate
 *   3. 恢复完成 (成功/失败均) → setReady(true)
 *   4. ready 翻 true 触发 createEffect 重跑: 此时 location 已是恢复后的值,
 *      写入 store (覆盖为恢复后的 URL, 与"上次 URL"一致, 无副作用)
 *   5. 后续路由变化: createEffect 重跑 (location 信号被追踪), 持久化新 URL
 *
 * 错误处理: storeGet/storeSet 失败均静默 (不阻塞渲染, 与 theme.tsx 模式一致)。
 */
export function usePersistedRoute(options: UsePersistedRouteOptions = {}): void {
  const { restore = true, persist = true } = options;
  const location = useLocation();
  const navigate = useNavigate();
  const { api } = usePlatform();

  // ready signal: 恢复完成前为 false, 期间持久化 effect 跳过
  const [ready, setReady] = createSignal(!restore);

  if (restore) {
    onMount(() => {
      void api
        .storeGet(ROUTE_STORE_NAME, ROUTE_URL_KEY)
        .then((stored) => {
          const target = deserializeRoute(stored);
          if (!target) return;
          const current = untrack(() =>
            serializeRoute({
              pathname: location.pathname,
              search: location.search,
              hash: location.hash,
            }),
          );
          const targetUrl = serializeRoute(target);
          if (current === targetUrl) return;
          navigate(targetUrl);
        })
        .catch(() => {
          // 读取持久化失败: 保持默认路由
        })
        .finally(() => setReady(true));
    });
  }

  if (persist) {
    createEffect(() => {
      if (!ready()) return;
      const url = serializeRoute({
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      });
      void api.storeSet(ROUTE_STORE_NAME, ROUTE_URL_KEY, url).catch(() => {
        // 持久化失败不阻塞 UI
      });
    });
  }
}
