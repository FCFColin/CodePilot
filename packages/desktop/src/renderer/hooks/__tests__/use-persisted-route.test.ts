// hooks/__tests__/use-persisted-route.test.ts — URL 持久化纯函数测试 (P3-5)
//
// 直接测试 isValidRoutePath / serializeRoute / deserializeRoute (纯逻辑,
// 无需渲染 SolidJS / 无需 DOM / 无需 @solidjs/router), 参照
// hooks/__tests__/deep-link.test.ts 与 context/__tests__/tabs.test.ts 模式。
//
// 覆盖:
//   - isValidRoutePath: 白名单前缀 (4 条已知路由) + 非法/边界
//   - serializeRoute: pathname+search+hash 拼接
//   - deserializeRoute: 合法/容忍/拒绝分支 + 与 serializeRoute 往返一致
//
// 注: 从 ./route-serialization 直接导入纯函数 (而非 ../use-persisted-route),
//   避免触发 @solidjs/router 模块加载 (网络受限可能未安装),
//   使测试在无 router 包时仍可运行。usePersistedRoute hook 依赖 SolidJS
//   生命周期 + Router 上下文 + PlatformAPI, 不在此测试 (与 deep-link.test.ts
//   不测 useDeepLink 一致)。

import { describe, expect, it } from 'bun:test';
import {
  deserializeRoute,
  isValidRoutePath,
  serializeRoute,
  VALID_ROUTE_PREFIXES,
  type RouteParts,
} from '../route-serialization';

// ─── isValidRoutePath ──────────────────────────────────────────────────

describe('isValidRoutePath — 白名单前缀', () => {
  it('根路径 / 合法', () => {
    expect(isValidRoutePath('/')).toBe(true);
  });

  it('/session/:id 合法', () => {
    expect(isValidRoutePath('/session/abc-123')).toBe(true);
    expect(isValidRoutePath('/session/sess_xyz')).toBe(true);
  });

  it('/new-session 合法', () => {
    expect(isValidRoutePath('/new-session')).toBe(true);
  });

  it('/settings 合法', () => {
    expect(isValidRoutePath('/settings')).toBe(true);
  });

  it('白名单包含 4 条前缀', () => {
    expect(VALID_ROUTE_PREFIXES).toHaveLength(4);
    expect([...VALID_ROUTE_PREFIXES]).toEqual(['/', '/session/', '/new-session', '/settings']);
  });
});

describe('isValidRoutePath — 非法/边界', () => {
  it('空串非法', () => {
    expect(isValidRoutePath('')).toBe(false);
  });

  it('未知路径非法', () => {
    expect(isValidRoutePath('/unknown')).toBe(false);
    expect(isValidRoutePath('/foo/bar')).toBe(false);
  });

  it('不带前导斜杠非法', () => {
    expect(isValidRoutePath('session/abc')).toBe(false);
    expect(isValidRoutePath('settings')).toBe(false);
  });

  it('null/undefined 非法 (类型守卫)', () => {
    expect(isValidRoutePath(null as unknown as string)).toBe(false);
    expect(isValidRoutePath(undefined as unknown as string)).toBe(false);
  });

  it('/sessions (复数) 不匹配 /session/ 前缀', () => {
    // startsWith("/session/") 要求末尾斜杠, /sessions 不应匹配
    expect(isValidRoutePath('/sessions')).toBe(false);
    expect(isValidRoutePath('/sessions/abc')).toBe(false);
  });

  it('/setting (无 s) 不匹配 /settings', () => {
    expect(isValidRoutePath('/setting')).toBe(false);
  });
});

// ─── serializeRoute ────────────────────────────────────────────────────

describe('serializeRoute', () => {
  it('仅 pathname', () => {
    expect(serializeRoute({ pathname: '/session/abc', search: '', hash: '' })).toBe('/session/abc');
  });

  it('pathname + search', () => {
    expect(
      serializeRoute({
        pathname: '/new-session',
        search: '?draftId=d-1',
        hash: '',
      }),
    ).toBe('/new-session?draftId=d-1');
  });

  it('pathname + hash', () => {
    expect(serializeRoute({ pathname: '/', search: '', hash: '#section' })).toBe('/#section');
  });

  it('pathname + search + hash', () => {
    expect(
      serializeRoute({
        pathname: '/session/abc',
        search: '?x=1',
        hash: '#top',
      }),
    ).toBe('/session/abc?x=1#top');
  });

  it('根路径', () => {
    expect(serializeRoute({ pathname: '/', search: '', hash: '' })).toBe('/');
  });
});

// ─── deserializeRoute ──────────────────────────────────────────────────

describe('deserializeRoute — 合法 URL', () => {
  it('解析根路径', () => {
    expect(deserializeRoute('/')).toEqual<RouteParts>({
      pathname: '/',
      search: '',
      hash: '',
    });
  });

  it('解析 /session/:id', () => {
    expect(deserializeRoute('/session/abc-123')).toEqual<RouteParts>({
      pathname: '/session/abc-123',
      search: '',
      hash: '',
    });
  });

  it('解析 /new-session?draftId=d-1', () => {
    expect(deserializeRoute('/new-session?draftId=d-1')).toEqual<RouteParts>({
      pathname: '/new-session',
      search: '?draftId=d-1',
      hash: '',
    });
  });

  it('解析 /settings', () => {
    expect(deserializeRoute('/settings')).toEqual<RouteParts>({
      pathname: '/settings',
      search: '',
      hash: '',
    });
  });

  it('解析带 hash 的 URL', () => {
    expect(deserializeRoute('/session/abc#top')).toEqual<RouteParts>({
      pathname: '/session/abc',
      search: '',
      hash: '#top',
    });
  });

  it('解析带 search + hash 的 URL', () => {
    expect(deserializeRoute('/session/abc?x=1#top')).toEqual<RouteParts>({
      pathname: '/session/abc',
      search: '?x=1',
      hash: '#top',
    });
  });
});

describe('deserializeRoute — 容忍', () => {
  it('前后空白被 trim', () => {
    expect(deserializeRoute('  /session/abc  ')).toEqual<RouteParts>({
      pathname: '/session/abc',
      search: '',
      hash: '',
    });
  });

  it('缺失 pathname 回退为 /', () => {
    // "?x=1" 用 dummy origin 解析后 pathname 为 "/"
    expect(deserializeRoute('?x=1')).toEqual<RouteParts>({
      pathname: '/',
      search: '?x=1',
      hash: '',
    });
  });
});

describe('deserializeRoute — 拒绝', () => {
  it('null 返回 null', () => {
    expect(deserializeRoute(null)).toBeNull();
  });

  it('undefined 返回 null', () => {
    expect(deserializeRoute(undefined)).toBeNull();
  });

  it('空串返回 null', () => {
    expect(deserializeRoute('')).toBeNull();
  });

  it('纯空白返回 null', () => {
    expect(deserializeRoute('   ')).toBeNull();
  });

  it('非字符串返回 null (类型守卫)', () => {
    expect(deserializeRoute(123 as unknown as string)).toBeNull();
    expect(deserializeRoute({} as unknown as string)).toBeNull();
  });

  it('非法 pathname (不在白名单) 返回 null', () => {
    expect(deserializeRoute('/unknown')).toBeNull();
    expect(deserializeRoute('/foo/bar')).toBeNull();
  });

  it('/sessions (复数) 拒绝', () => {
    expect(deserializeRoute('/sessions/abc')).toBeNull();
  });

  it('相对路径不带前导斜杠, 解析为合法 pathname 时仍需校验', () => {
    // "session/abc" 用 dummy origin 解析 → pathname="/session/abc"
    // 通过校验, 应返回合法结果 (容忍无前导斜杠的输入)
    expect(deserializeRoute('session/abc')).toEqual<RouteParts>({
      pathname: '/session/abc',
      search: '',
      hash: '',
    });
  });
});

// ─── 往返一致性 (serialize ↔ deserialize) ──────────────────────────────

describe('serializeRoute ↔ deserializeRoute 往返一致', () => {
  const cases: readonly RouteParts[] = [
    { pathname: '/', search: '', hash: '' },
    { pathname: '/session/abc-123', search: '', hash: '' },
    { pathname: '/new-session', search: '?draftId=d-1', hash: '' },
    { pathname: '/settings', search: '', hash: '' },
    { pathname: '/session/sess_xyz', search: '?x=1&y=2', hash: '#top' },
    { pathname: '/', search: '', hash: '#section' },
  ];

  for (const c of cases) {
    it(`往返: ${serializeRoute(c)}`, () => {
      const serialized = serializeRoute(c);
      const deserialized = deserializeRoute(serialized);
      expect(deserialized).toEqual(c);
    });
  }
});
