// hooks/route-serialization.ts — 路由 URL 序列化/校验纯函数 (P3-5)
//
// 职责:
//   - serializeRoute(parts): 把 {pathname, search, hash} 序列化为字符串
//   - deserializeRoute(stored): 解析存储字符串为合法路由目标 (校验白名单)
//   - isValidRoutePath(pathname): 校验 pathname 是否匹配已知路由前缀
//
// 设计: 纯函数, 不依赖 solid-js / @solidjs/router / PlatformAPI,
//   便于单元测试 (无需渲染 SolidJS / 无需 DOM / 无需安装 router)。
//   use-persisted-route.ts 的 hook 通过 import 使用这些函数。
//
// 持久化键:
//   - namespace="router", key="last-url" (与 theme 的 "theme" namespace 解耦)
//
// 白名单策略:
//   仅恢复应用内已知路由 (与 app.tsx 装配的 Route 列表对齐),
//   过滤掉已删除会话的深链、调试路由或外部注入的非法路径。

// ─── 持久化键 ──────────────────────────────────────────────────────────

/** 路由持久化 namespace (与 theme 的 "theme" namespace 解耦)。 */
export const ROUTE_STORE_NAME = 'router';
/** 路由 URL 持久化 key。 */
export const ROUTE_URL_KEY = 'last-url';

// ─── 路由白名单 ────────────────────────────────────────────────────────

/**
 * 允许恢复的路由白名单 (与 app.tsx 装配的 Route 列表对齐)。
 *
 * 用于过滤掉已删除会话的深链、调试路由或外部注入的非法路径,
 * 仅恢复应用内已知路由。
 *
 * 匹配规则 (见 isValidRoutePath):
 *   - 精确匹配: "/", "/new-session", "/settings"
 *   - 前缀匹配: 仅 "/session/" (以 "/" 结尾表示参数化路由, 后接 :id)
 *
 * 注: "/" 不能作为前缀, 否则会匹配所有路径, 失去白名单意义。
 */
export const VALID_ROUTE_PREFIXES = ['/', '/session/', '/new-session', '/settings'] as const;

/**
 * 校验 pathname 是否匹配已知路由白名单。
 *
 *   "/"              → true  (HomePage, 精确匹配)
 *   "/session/abc"   → true  (SessionPage, 前缀 /session/ + :id)
 *   "/new-session"   → true  (重定向到 /, 草稿 Tab 路由目标仍可恢复)
 *   "/settings"      → true  (SettingsPage, 精确匹配)
 *   "/unknown"       → false (不在白名单, 拒绝恢复)
 *   "/sessions/abc"  → false (复数, 不匹配 /session/)
 *   "/setting"       → false (无 s, 不精确匹配 /settings)
 *   ""               → false
 */
export function isValidRoutePath(pathname: string): boolean {
  if (!pathname || typeof pathname !== 'string') return false;
  // 精确匹配 (含 "/", "/new-session", "/settings")
  for (const p of VALID_ROUTE_PREFIXES) {
    if (pathname === p) return true;
  }
  // 前缀匹配 (仅对以 "/" 结尾的参数化路由, 如 "/session/:id")
  // 排除 "/" (根路径), 否则会匹配所有路径, 失去白名单意义
  for (const p of VALID_ROUTE_PREFIXES) {
    if (p !== '/' && p.endsWith('/') && pathname.startsWith(p)) return true;
  }
  return false;
}

// ─── 序列化 / 反序列化 ─────────────────────────────────────────────────

/** 路由组成部分 (与 @solidjs/router useLocation() 返回结构对齐)。 */
export interface RouteParts {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

/**
 * serializeRoute — 把路由组成部分序列化为完整 URL 字符串。
 *
 *   { pathname: "/session/abc", search: "", hash: "" }
 *     → "/session/abc"
 *   { pathname: "/new-session", search: "?draftId=d-1", hash: "" }
 *     → "/new-session?draftId=d-1"
 *   { pathname: "/", search: "", hash: "#section" }
 *     → "/#section"
 */
export function serializeRoute(parts: RouteParts): string {
  const { pathname, search, hash } = parts;
  return `${pathname}${search}${hash}`;
}

/**
 * deserializeRoute — 解析存储的字符串为合法路由目标。
 *
 * 容忍:
 *   - 前后空白
 *   - 缺失 pathname (回退 "/")
 *
 * 拒绝 (返回 null):
 *   - 非字符串 / 空串
 *   - 无法解析为 URL
 *   - pathname 不在白名单 (避免恢复到已删除/非法路由)
 *
 * @returns 合法的 { pathname, search, hash } 或 null
 */
export function deserializeRoute(stored: string | null | undefined): RouteParts | null {
  if (!stored || typeof stored !== 'string') return null;
  const raw = stored.trim();
  if (!raw) return null;

  // 用 dummy origin 解析相对 URL (pathname+search+hash)
  let url: URL;
  try {
    url = new URL(raw, 'http://localhost');
  } catch {
    return null;
  }

  const pathname = url.pathname || '/';
  if (!isValidRoutePath(pathname)) return null;

  return {
    pathname,
    search: url.search,
    hash: url.hash,
  };
}
