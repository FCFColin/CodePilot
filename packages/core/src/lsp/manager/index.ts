/**
 * LSP Manager 模块入口（从原 manager.ts 拆分而来）。
 *
 * 模块组织（按职责拆分，每文件 < 500 行）：
 * - types.ts:     ServerHandle 运行时句柄 + LspManagerOptions + 超时常量（内部）
 * - configs.ts:   DEFAULT_SERVER_CONFIGS + mergeConfigs
 * - json-rpc.ts:  encodeMessage / parseMessages / dispatchMessage（内部）
 * - utils.ts:     filePathToUri / uriToFilePath / inferLanguageId / isCommandAvailable
 * - server.ts:    startServerInternal / sendRequestInternal / sendNotificationInternal /
 *                 closeHandle / doDidOpen（内部）
 * - service.ts:   LspManagerService (Context.Tag) + LspManagerLive (Layer)
 *
 * 公开 API：仅 re-export 原 manager.ts 中带 `export` 关键字的 8 个符号，
 * 保持 `import { ... } from ".../lsp/manager"` 调用方零改动。
 */
// 公开类型与配置
export { DEFAULT_SERVER_CONFIGS } from "./configs"
export type { LspManagerOptions, ServerHandle } from "./types"
// 公开路径工具
export { filePathToUri, inferLanguageId, uriToFilePath } from "./utils"
// 公开 Service + Layer
export { LspManagerLive, LspManagerService } from "./service"
