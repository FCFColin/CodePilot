// @codepilot/core entry point
// Canonical modules (no naming conflicts)
//
// T9.1 #12 修复（源头消除 TS2308 重复导出冲突）:
// - `SkillError`: tool 端原 `SkillError` 重命名为 `SkillToolError`（与 T3.1 `SkillToolService`
//   重命名一致），canonical `SkillError`（`./skill`）保持不变。两者标识符分离，无冲突。
// - `SQLITE_BUSY_TIMEOUT_MS`: `./scheduler/types.ts` 改为从 `./memory/types.ts` re-export，
//   不再重复定义。`export * from "./scheduler"` 与 `export * from "./memory"` 共享同一声明。
// 因此无需在 src/index.ts 顶层显式 re-export 绕过冲突，`export *` 可直接使用。
export * from "./layers"
export * from "./db"
export * from "./legacy-db"
export * from "./migration"
export * from "./config"
export * from "./protocol/protocol"
export * from "./tool"
export * from "./plugin"
export * from "./skill"
export * from "./commands"
export * from "./testing"
export * from "./mcp"
export * from "./subagent"
export * from "./lsp"
export * from "./browser"
export * from "./telemetry"
export * from "./hook"
export * from "./session"
export * from "./repomap"
export * from "./scheduler"
export * from "./memory"

// Non-canonical modules exported under namespace to avoid duplicate symbol conflicts
export * as provider from "./provider"
export * as models from "./models"
export * as cost from "./cost"
export * as agent from "./agent"
export * as security from "./security"
export * as context from "./context"
export * as git from "./git"
// T0.6.4: Node sidecar 接口预留（ADR-022 Option 3 Bun+Node 双栈，实现待后续）
export * from "./sidecar"