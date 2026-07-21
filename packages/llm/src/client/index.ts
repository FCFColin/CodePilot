// packages/llm/src/client/index.ts
// LLM Client 模块入口 — re-export 全部
//
// 注意命名冲突：types.ts 与 client/types.ts 均导出 LLMRequest，types.ts 与
// client/service.ts 均导出 LLMError。通过 packages/llm/src/index.ts 的
// `export * from "./client"` 与既有 `export * from "./types"` 会产生歧义名，
// TypeScript 静默忽略歧义名（不报错）。client 内部使用相对导入避免歧义。
// Task 11 改造时统一两套类型定义。

export * from './types';
export * from './service';
export * from './client';
export * from './generate-object';
// Mock LLMClient（Task P2-1c）：无 HTTP 调用的测试用 Client
export {
  makeMockClient,
  makeMockClientFromConfig,
  DEFAULT_MOCK_RESPONSE,
  resolveMockResponse,
  parseMockBaseUrl,
  readMockEnv,
  type MockResponse,
} from './mock';
