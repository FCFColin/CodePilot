/**
 * @codepilot/core/src/tools/registry — V2 Tool 框架基础设施（非工具实现）
 *
 * 与 `@codepilot/tool`（package）和 `core/src/tools/`（builtin 工具实现）的关系：
 * - `@codepilot/tool`：工具框架包（types, registry, executor, service, schema, question, truncate）
 * - `core/src/tools/`：builtin + advanced + extended 工具实现（31 个工具）
 * - `core/src/tools/registry/`（本目录）：V2 工具框架基础设施（ManagedFiles / LocationRegistry / V2 桥接）
 *
 * 位置：原 `core/src/tool/`（单数），core-internal-cleanup-v1 D6-A 合并至
 * `core/src/tools/registry/`（与 tools/ 复数目录统一，消除 tool/ 与 tools/ 一字母之差的命名混淆）。
 *
 * AGENTS.md 只声明 `core/src/tools/`，不再有 `core/src/tool/`。
 */
export * from './managed-file';
export * from './v2-bridge';
export * from './location-registry';
