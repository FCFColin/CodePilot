// @codepilot/core — auth 模块入口（P1-5 多源认证最小版）
//
// 子模块：
//   - oauth.ts        OAuth 客户端 Service
//   - keychain.ts     跨平台 Keychain Service（macOS / Windows / Linux）
//   - auth-service.ts 统一 Auth Service（三源聚合）
//
// 依赖方向：auth-service → keychain + oauth（仅 Context.Tag 依赖，无循环）

export * from "./oauth"
export * from "./keychain"
export * from "./auth-service"
