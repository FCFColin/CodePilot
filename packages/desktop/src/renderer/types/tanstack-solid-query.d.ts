// types/tanstack-solid-query.d.ts — @tanstack/solid-query 类型回退声明 (P3-4)
//
// 背景: @tanstack/solid-query 已加入 package.json dependencies, 但当前开发环境
// 网络受限, 包可能未安装。此声明提供最小类型信息使 tsc --noEmit (lint) 通过。
//
// 当包实际安装后 (生产/CI 环境), 真实类型优先; 此声明可安全保留或删除。
// 仅声明 app 包实际使用的 API (QueryClient / QueryClientProvider / QueryClientConfig);
// useQuery / useMutation 等留待后续 P3-4 改造时按需补充。

declare module '@tanstack/solid-query' {
  import type { JSX } from 'solid-js';

  /** QueryClient 配置 (TanStack Query v5 子集)。 */
  export interface QueryClientConfig {
    readonly defaultOptions?: {
      readonly queries?: {
        readonly staleTime?: number;
        readonly retry?: number | boolean;
        readonly refetchOnWindowFocus?: boolean;
        readonly gcTime?: number;
        readonly [key: string]: unknown;
      };
      readonly mutations?: {
        readonly retry?: number | boolean;
        readonly [key: string]: unknown;
      };
    };
  }

  /** QueryClient — 查询缓存 + 去重 + 失效管理。 */
  export class QueryClient {
    constructor(config?: QueryClientConfig);
    getQueryData<T>(key: unknown): T | undefined;
    setQueryData<T>(key: unknown, data: T): void;
    invalidateQueries(filters?: unknown): void;
    clear(): void;
  }

  /** QueryClientProvider 属性。 */
  export interface QueryClientProviderProps {
    readonly client: QueryClient;
    readonly children?: JSX.Element;
  }

  /** QueryClientProvider — 将 QueryClient 注入 SolidJS 上下文。 */
  export function QueryClientProvider(props: QueryClientProviderProps): JSX.Element;
}
