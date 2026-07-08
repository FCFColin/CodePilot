// Node sidecar 入口（T0.6.4 接口预留）
// ADR-022 Option 3: Bun+Node 双栈 sidecar 接口定义
//
// 状态: 仅类型定义，实现待后续（T1.K.1 / T0.6.2 后续阶段）
//
// 导出 sidecar 协议类型供主进程与 Node 子进程共享:
// - SidecarClient: 主进程侧客户端接口
// - SidecarConfig: 启动配置
// - SidecarRequest / SidecarResponse: 通信消息

export * from "./types"


