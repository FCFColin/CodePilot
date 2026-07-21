// hooks/__tests__/deep-link.test.ts — Deep Link 解析纯函数测试 (P3-7)
//
// 直接测试 parseDeepLink / deepLinkToPath (纯逻辑, 无需渲染 SolidJS / 无需 DOM),
// 参照 context/__tests__/tabs.test.ts 模式。
//
// 覆盖:
//   - parseDeepLink: session/new-session/share 三类 scheme + 容忍/非法分支
//   - deepLinkToPath: 目标 → 路由路径映射 (含编码)
//
// useDeepLink hook 依赖 SolidJS 生命周期 + Router 上下文, 不在此测试 (与
// tabs.test.ts 不测 useTabs 一致)。

import { describe, expect, it } from 'bun:test';
import { deepLinkToPath, parseDeepLink, type DeepLinkTarget } from '../deep-link';

// ─── parseDeepLink: session ────────────────────────────────────────────

describe('parseDeepLink — session', () => {
  it('codepilot://session/:id 解析为 session 目标', () => {
    expect(parseDeepLink('codepilot://session/abc-123')).toEqual({
      type: 'session',
      id: 'abc-123',
    });
  });

  it('保留 id 原始大小写', () => {
    expect(parseDeepLink('codepilot://session/Sess_ABC-123')).toEqual({
      type: 'session',
      id: 'Sess_ABC-123',
    });
  });

  it('decode percent-encoded id', () => {
    expect(parseDeepLink('codepilot://session/abc%20123')).toEqual({
      type: 'session',
      id: 'abc 123',
    });
  });

  it('忽略查询参数, 仅取 path 段', () => {
    expect(parseDeepLink('codepilot://session/abc-123?foo=bar&x=1')).toEqual({
      type: 'session',
      id: 'abc-123',
    });
  });

  it('末尾斜杠仍取 id (无额外段)', () => {
    expect(parseDeepLink('codepilot://session/abc-123/')).toEqual({
      type: 'session',
      id: 'abc-123',
    });
  });

  it('多段路径合并为 id (保留 /)', () => {
    expect(parseDeepLink('codepilot://session/abc/extra')).toEqual({
      type: 'session',
      id: 'abc/extra',
    });
  });

  it('缺少 id 时返回 null', () => {
    expect(parseDeepLink('codepilot://session/')).toBeNull();
    expect(parseDeepLink('codepilot://session')).toBeNull();
  });
});

// ─── parseDeepLink: new-session ───────────────────────────────────────

describe('parseDeepLink — new-session', () => {
  it('codepilot://new-session 解析为 new-session 目标', () => {
    expect(parseDeepLink('codepilot://new-session')).toEqual({
      type: 'new-session',
    });
  });

  it('容忍末尾斜杠', () => {
    expect(parseDeepLink('codepilot://new-session/')).toEqual({
      type: 'new-session',
    });
  });

  it('忽略查询参数', () => {
    expect(parseDeepLink('codepilot://new-session?draft=d-1')).toEqual({
      type: 'new-session',
    });
  });
});

// ─── parseDeepLink: share ─────────────────────────────────────────────

describe('parseDeepLink — share', () => {
  it('codepilot://share/:token 解析为 share 目标', () => {
    expect(parseDeepLink('codepilot://share/tok123')).toEqual({
      type: 'share',
      token: 'tok123',
    });
  });

  it('decode percent-encoded token', () => {
    expect(parseDeepLink('codepilot://share/tok%26x%20y')).toEqual({
      type: 'share',
      token: 'tok&x y',
    });
  });

  it('忽略查询参数', () => {
    expect(parseDeepLink('codepilot://share/tok123?src=web')).toEqual({
      type: 'share',
      token: 'tok123',
    });
  });

  it('缺少 token 时返回 null', () => {
    expect(parseDeepLink('codepilot://share/')).toBeNull();
    expect(parseDeepLink('codepilot://share')).toBeNull();
  });
});

// ─── parseDeepLink: 容忍与非法 ────────────────────────────────────────

describe('parseDeepLink — 容忍与非法输入', () => {
  it('trim 前后空白', () => {
    expect(parseDeepLink('  codepilot://new-session  ')).toEqual({
      type: 'new-session',
    });
  });

  it('协议名大小写不敏感', () => {
    expect(parseDeepLink('CODEPILOT://new-session')).toEqual({
      type: 'new-session',
    });
    expect(parseDeepLink('CodePilot://session/abc')).toEqual({
      type: 'session',
      id: 'abc',
    });
  });

  it('host 大小写不敏感', () => {
    expect(parseDeepLink('codepilot://SESSION/abc')).toEqual({
      type: 'session',
      id: 'abc',
    });
    expect(parseDeepLink('codepilot://NEW-SESSION')).toEqual({
      type: 'new-session',
    });
  });

  it('容忍单/多前导斜杠', () => {
    expect(parseDeepLink('codepilot:new-session')).toEqual({
      type: 'new-session',
    });
    expect(parseDeepLink('codepilot:////session/abc')).toEqual({
      type: 'session',
      id: 'abc',
    });
  });

  it('非 codepilot 协议返回 null', () => {
    expect(parseDeepLink('https://example.com/session/abc')).toBeNull();
    expect(parseDeepLink('http://codepilot.io/new-session')).toBeNull();
    expect(parseDeepLink('electron://new-session')).toBeNull();
  });

  it('未知 host 返回 null', () => {
    expect(parseDeepLink('codepilot://unknown')).toBeNull();
    expect(parseDeepLink('codepilot://settings')).toBeNull();
  });

  it('空字符串与非字符串返回 null', () => {
    expect(parseDeepLink('')).toBeNull();
    expect(parseDeepLink('   ')).toBeNull();
    expect(parseDeepLink('codepilot://')).toBeNull();
    expect(parseDeepLink('codepilot:///')).toBeNull();
  });
});

// ─── deepLinkToPath ───────────────────────────────────────────────────

describe('deepLinkToPath — 目标 → 路由路径', () => {
  it('session 目标映射到 /session/:id', () => {
    const target: DeepLinkTarget = { type: 'session', id: 'abc-123' };
    expect(deepLinkToPath(target)).toBe('/session/abc-123');
  });

  it('session 目标对特殊字符编码 (复用 sessionHref)', () => {
    const target: DeepLinkTarget = { type: 'session', id: 's/1?x' };
    expect(deepLinkToPath(target)).toBe('/session/s%2F1%3Fx');
  });

  it('new-session 目标映射到 /new-session', () => {
    const target: DeepLinkTarget = { type: 'new-session' };
    expect(deepLinkToPath(target)).toBe('/new-session');
  });

  it('share 目标映射到 /new-session?shareToken=:token', () => {
    const target: DeepLinkTarget = { type: 'share', token: 'tok123' };
    expect(deepLinkToPath(target)).toBe('/new-session?shareToken=tok123');
  });

  it('share 目标对特殊字符编码', () => {
    const target: DeepLinkTarget = { type: 'share', token: 'a&b c' };
    expect(deepLinkToPath(target)).toBe('/new-session?shareToken=a%26b%20c');
  });
});

// ─── 端到端: parseDeepLink + deepLinkToPath ───────────────────────────

describe('parseDeepLink + deepLinkToPath 端到端', () => {
  it('codepilot://session/:id → /session/:id', () => {
    const target = parseDeepLink('codepilot://session/abc-123');
    expect(target && deepLinkToPath(target)).toBe('/session/abc-123');
  });

  it('codepilot://new-session → /new-session', () => {
    const target = parseDeepLink('codepilot://new-session');
    expect(target && deepLinkToPath(target)).toBe('/new-session');
  });

  it('codepilot://share/:token → /new-session?shareToken=:token', () => {
    const target = parseDeepLink('codepilot://share/tok123');
    expect(target && deepLinkToPath(target)).toBe('/new-session?shareToken=tok123');
  });

  it('非法 URL 端到端为 null (不产生路径)', () => {
    expect(parseDeepLink('https://evil.example.com')).toBeNull();
  });
});
