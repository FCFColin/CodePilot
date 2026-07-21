/**
 * SessionRunner LLM 主循环 — re-export shim（向后兼容）。
 *
 * 原文件（988 行）已按职责拆分到 `./llm/` 目录（Task 3.3 合并 9 → 4 文件）：
 * - `llm/types.ts`: 类型 / 错误 / 配置接口
 * - `llm/compact.ts`: 压缩 + Promotion + 工具物化工厂（makeCompactIfNeeded +
 *   makeHandlePromotion + makeToolMaterialization）
 * - `llm/session-loop.ts`: 主循环 + 单轮 Turn 工厂（makeRunSessionLoop +
 *   makeRunTurnAttempt）
 * - `llm/internals.ts`: buildSessionRunnerInternals 编排 + 纯函数辅助
 *   （getPendingInputs / markPromoted / renderSystemPrompt）
 * - `llm/index.ts`: 公开 API re-export
 *
 * 本文件保留为 re-export shim，所有 `import { ... } from ".../runner/llm"` 调用方零改动。
 */
export * from './llm/index';
