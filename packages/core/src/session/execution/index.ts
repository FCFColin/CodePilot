/**
 * Session Execution 子模块入口。
 *
 * 对外暴露：
 * - SessionExecutionLocal（进程内 Session 执行协调器 Service）
 * - SessionExecution 接口与 SessionExecutionError
 * - SessionRunCoordinator 接口与 makeSessionRunCoordinator 工厂
 * - SessionExecutionLocalLive Layer
 *
 * 设计参考：opencode/packages/core/src/session/execution/index.ts
 * CodePilot 化简：不导出 noopLayer（暂不需要低级兼容层）。
 */
export * from "./local"
