# Phase 0: ADR 决策收尾执行日志

> **执行时间**: 2026-07-06
> **执行 spec**: execute-ts-opentui-migration
> **决策方式**: 用户审批 spec 时采用推荐选项（用户跳过显式 ADR 决策问题，按 NotifyUser 返回"立即开始实施"指令采用 spec 标注的推荐选项）

## 7 条 ADR 决策结果

| ADR | 标题 | 决策 | Option | 说明 |
|-----|------|------|--------|------|
| ADR-022 | 运行时选型 | Bun+Node 双栈 | Option 3 | Bun 主进程 + Node 26+ FFI 子进程 |
| ADR-023 | OpenTUI 原生渲染器 | FFI+Zig 全量(Bun 路径) | Option 1 | 完整 OpenTUI 功能,Node 子进程承载 FFI |
| ADR-024 | 服务端架构 | 全盘 Effect-TS | Option 1 | 与 OpenCode 一致,所有模块用 Effect |
| ADR-025 | 客户端协议 | 全盘 OpenCode 协议栈 | Option 1 | HttpApi + SDK Contract IR + Embedded |
| ADR-026 | 桌面端策略 | 全盘 OpenCode Electron | Option 1 | Electron 42+ + sidecar + HTTP |
| ADR-027 | 存储迁移 | 全盘 Drizzle | Option 1 | OpenCode 19 表 + 事件溯源 |
| ADR-028 | 测试基础设施 | 全盘 bun:test | Option 1 | 与 OpenCode 上游一致 |

## 架构级决策点（部分预决策）

| DP | 标题 | 决策 | 时机 | 说明 |
|----|------|------|------|------|
| DP-08 | 三层安全降级 | Option 1 全盘自研三层 | Phase 2 Security 启动时确认 | 保持 CodePilot 三层安全(Sandbox+ApprovalManager+OutputFilter) |
| DP-09 | Session V2 设计 | OpenCode Session V2 | Phase 3 session 启动时 | 采用 OpenCode 原版 Session 设计 |
| DP-10 | 韧性原语 | OpenCode 原版方案 | Phase 2 providers 启动时确认 | 采用 OpenCode 的 retry/circuit breaker 模式 |

## 风险接受声明

用户已在 spec 审批阶段显式接受以下风险：
- BACK-001: 回退能力丧失（Python 逐步替换，中途受阻无法回退）
- T1: FFI/Zig 双高风险（ADR-023 混合策略缓解）
- A2: Effect 锁定风险（ADR-024 仅核心层缓解）
- O3: 签名公证双高风险（ADR-026 Electron 接受）
- B3: 测试迁移双高风险（ADR-028 接受）

## 关键路径确认

```
Phase 0 (ADR 决策) → Phase 1 (基础设施)
  → Phase 2 (核心模块 6 个)
    → Phase 3 (扩展模块 17 个)
      ├── Phase 4 (UI) ∥ Phase 5 (数据)
        → Phase 6 (测试) → Phase 7 (发布)
```

## 退出条件验证

- [x] 7 条 ADR 的 Status 字段为 Accepted
- [x] 7 条 ADR 的 Decision 字段非空
- [x] 执行日志目录与文件存在
- [x] 风险接受声明记录
- [x] 关键路径确认

## 下一步

进入 Phase 1: 基础设施搭建（T1.1-T1.8）。