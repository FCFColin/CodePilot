// context/__tests__/query.test.ts — QueryClient 配置测试 (P3-4)
//
// 验证 createQueryClientOptions() 返回的默认配置满足验收要求:
//   - 数据请求有缓存 (staleTime > 0 → 请求在窗口内被缓存, 不重复发起)
//   - loading state (retry 配置, 失败重试一次后进入 error)
//   - 重复请求去重 (由 QueryClient 内部基于 staleTime + observer 实现)
//
// 直接测试纯函数 createQueryClientOptions, 无需安装 @tanstack/solid-query
// (类型通过 src/types/tanstack-solid-query.d.ts 回退声明解析)。

import { describe, expect, it } from 'bun:test';
import { createQueryClientOptions } from '../query-client';

describe('createQueryClientOptions', () => {
  it('返回包含 defaultOptions 的配置对象', () => {
    const opts = createQueryClientOptions();
    expect(opts.defaultOptions).toBeDefined();
    expect(opts.defaultOptions?.queries).toBeDefined();
    expect(opts.defaultOptions?.mutations).toBeDefined();
  });

  it('queries.staleTime 为正数 (启用缓存, 避免窗口内重复请求)', () => {
    const opts = createQueryClientOptions();
    const staleTime = opts.defaultOptions?.queries?.staleTime;
    expect(typeof staleTime).toBe('number');
    expect(staleTime).toBeGreaterThan(0);
  });

  it('queries.retry 配置为重试 (loading/error state 兜底)', () => {
    const opts = createQueryClientOptions();
    const retry = opts.defaultOptions?.queries?.retry;
    expect(retry).not.toBe(false);
    expect(retry).not.toBe(0);
  });

  it('queries.refetchOnWindowFocus 关闭 (桌面端单窗口无需聚焦刷新)', () => {
    const opts = createQueryClientOptions();
    expect(opts.defaultOptions?.queries?.refetchOnWindowFocus).toBe(false);
  });

  it('mutations.retry 配置为重试', () => {
    const opts = createQueryClientOptions();
    const retry = opts.defaultOptions?.mutations?.retry;
    expect(retry).not.toBe(false);
    expect(retry).not.toBe(0);
  });

  it('多次调用返回独立配置对象 (无共享引用, 避免意外突变)', () => {
    const a = createQueryClientOptions();
    const b = createQueryClientOptions();
    expect(a).not.toBe(b);
    expect(a.defaultOptions).not.toBe(b.defaultOptions);
  });
});
