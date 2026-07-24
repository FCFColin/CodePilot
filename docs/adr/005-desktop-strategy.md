# ADR-005: 桌面端策略——Electron

## 状态

Accepted (Implemented)

## 决策

桌面端使用 Electron 42+ 作为外壳，通过 `utilityProcess.fork` 内嵌 sidecar（非外部子进程）。

- 主进程：Electron main + IPC handlers
- Sidecar：Core AgentLoop 运行在 utility process 中
- 渲染进程：SolidJS + DOM（非 TUI 渲染）
- 通信：渲染进程 ↔ sidecar 走 HTTP fetch（localhost），渲染进程 ↔ main 走 IPC

## 理由

- Electron 的 Chromium 渲染一致性优于 Tauri 的 WebKit（跨平台样式偏移少）
- `utilityProcess.fork` 内嵌 sidecar 比 Tauri 外部子进程更稳定
- 项目全栈 TypeScript，Rust 层（Tauri）无性能优势
- OpenCode 也从 Tauri 反向迁移到 Electron，验证了此路线
