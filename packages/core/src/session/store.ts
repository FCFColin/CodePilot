/**
 * Session V2 — CodePilot 协议栈的会话管理（DP-09 决策）。
 *
 * 从原单文件拆分为 3 个文件（codebase-slim-v3 Phase 6 Task 6.1）：
 * - store-types.ts：SessionId / SessionMessage / SessionInfo / SessionStore Tag + 转换辅助
 * - store-live.ts：SessionStoreLive（Drizzle SQLite 持久化 Layer）
 * - store-test-live.ts：SessionStoreTestLive（In-Memory 测试 Layer）
 *
 * 本文件 re-export 全部公共符号，保持 `import { ... } from "./store"` 调用方零改动。
 *
 * 设计来源：opencode-temp/repo/packages/core/src/session/ (CodePilot 原版)
 * 全盘 Effect-TS（ADR-024）：所有方法返回 Effect。
 */
export * from './store-types';
export { SessionStoreLive } from './store-live';
export { SessionStoreTestLive } from './store-test-live';
