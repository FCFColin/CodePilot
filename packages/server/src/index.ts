// @codepilot/server entry point
//
// Deferred per ADR-024（推迟实现）。
// client/server 协议栈是大型架构工作，需独立 spec 处理；当前 CodePilot 优先聚焦单进程架构，
// 所有 Service 通过 Effect Layer 直接装配。
// 重新评估条件：多客户端 / 远程访问 / 桌面端独立进程需求出现时。
// 关联 spec：fix-migration-findings T1.B.2
export {}

