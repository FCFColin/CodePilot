// context/query-client.ts — QueryClient 工厂 + 默认配置 (P3-4)
//
// 职责:
//   - createQueryClientOptions(): 纯函数, 返回 QueryClient 默认配置
//     (staleTime / retry / refetchOnWindowFocus), 便于单元测试
//   - createQueryClient(): 动态导入 @tanstack/solid-query 创建 QueryClient 实例
//     (动态导入避免在包未安装时阻塞模块加载)
//
// 设计要点:
//   - 配置抽离为纯函数, 使测试无需安装 @tanstack/solid-query 即可验证
//   - 桌面端 refetchOnWindowFocus=false (Electron 单窗口, 无需聚焦刷新)
//   - staleTime=5min (会话列表/主题等低频变更数据避免频繁重取 → 缓存命中)
//   - retry=1 (网络抖动重试一次, 不无限重试 → loading state 兜底)
//   - 重复请求去重由 QueryClient 内部基于 in-flight observer 实现
//     (同一 queryKey 并发请求自动合并为单次)

import type { QueryClient, QueryClientConfig } from '@tanstack/solid-query';

/** 默认 staleTime: 5 分钟 (数据在此窗口内不会重新请求)。 */
const DEFAULT_STALE_TIME = 5 * 60 * 1000;
/** 默认 retry 次数: 1 (网络抖动重试一次)。 */
const DEFAULT_RETRY = 1;

/**
 * 创建 QueryClient 默认配置 (纯函数, 便于测试)。
 *
 * @returns QueryClientConfig — staleTime / retry / refetchOnWindowFocus 等默认值
 */
export function createQueryClientOptions(): QueryClientConfig {
  return {
    defaultOptions: {
      queries: {
        staleTime: DEFAULT_STALE_TIME,
        retry: DEFAULT_RETRY,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: DEFAULT_RETRY,
      },
    },
  };
}

/**
 * 创建 QueryClient 实例 (动态导入 @tanstack/solid-query)。
 *
 * 使用动态导入使本模块在 @tanstack/solid-query 未安装时仍可加载
 * (createQueryClientOptions 等纯函数可独立使用)。
 *
 * app.tsx 装配时优先使用同步 `new QueryClient(createQueryClientOptions())`
 * (见 app.tsx getQueryClient); 此异步工厂供需要延迟创建的场景使用。
 */
export async function createQueryClient(): Promise<QueryClient> {
  const { QueryClient } = await import('@tanstack/solid-query');
  return new QueryClient(createQueryClientOptions());
}

export type { QueryClient, QueryClientConfig };
