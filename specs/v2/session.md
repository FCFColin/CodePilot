# Session V2 Spec

## Why
CodePilot 需要一个 Effect-native 的会话管理契约，统一 SessionStore（持久化）、SessionRunner（V2 durable 主循环）、Checkpoint（Git 检查点）与 MessagePart（结构化消息内容）四个职责，消除 V1 in-memory 与 V2 durable 两套实现的歧义。

## What Changes
- **已实现**：`SessionStore`（`Context.Tag("SessionStore")`）10 方法契约：`create / get / append / context / stats / save / archive / listSessions / updateTitle / deleteMessagesAfter`。
- **已实现**：双 Live Layer — `SessionStoreLive`（Drizzle SQLite 即时持久化）+ `SessionStoreTestLive`（in-memory 测试用）。
- **已实现**：`SessionId` branded string；`SessionMessage` 含 `seq`（单调递增序列号，跨 Layer 重启从 DB 最大 seq 恢复）+ `parts?: MessagePart[]`（结构化内容块）。
- **已实现**：`MessagePart` 联合类型 — `text / thinking / tool_use / tool_result / image / usage`，`partsToText` / `textToParts` 双向兼容。
- **已实现**：`SessionRunner`（`Context.Tag("SessionRunner")`）— V2 durable 主循环，`run({ sessionID, force })` 返回 `Effect<void, RunError, ToolRequirements>`，委托 `buildSessionRunnerInternals`，依赖 `SessionStore | SessionContextEpoch | SessionRunnerModel | DrizzleDbService | AgentEventBus`。
- **已实现**：`CheckpointService`（`STASH / COMMIT / INITIAL` 三种 kind），`CheckpointEntry`（ref / createdAt / runCount / kind / message）+ `Checkpoint` 扩展 `id` 字段。
- **已实现**：`SessionManager`（生命周期管理）+ `v2ToV1Record` 转换（Markdown/JSON 导出兼容）。
- **部分实现**：`SessionContextEpoch`（system-context/epoch.ts）— 基线快照已实现，chronological System 消息与 Location 移动清除尚未完整。
- **未实现 / Future**：`session_input` durable admission inbox（steer/queue promotion）、`session.next.*` EventV2 durable 事件族、replay-and-tail 游标 API、clustered execution ownership。

## Impact
- `SessionStore` 是 CodePilot 协议栈唯一持久化入口；`append()` 即时写 `session_message` 表，`save()` UPSERT `session` 表（非 no-op）。
- `SessionRunner` 通过 `AgentEventBus` 桥接事件 → Stream，`AgentLoopService.run` 订阅消费（V2 架构：Runner → bus → Stream）。
- `seq` 字段是 history 加载、rewind、分页的唯一排序键，wall-clock timestamp 不作分页边界。

## ADDED Requirements

### Requirement: SessionStore 持久化契约
所有 10 方法返回 `Effect<_, DrizzleDbError>`；`append` 必须即时 INSERT `session_message` + UPDATE `session.updatedAt`；`seq` 在 Layer 重启后通过 `SELECT MAX(seq)` 恢复单调递增。

#### Scenario: 跨重启 seq 单调递增
- Given Layer 重新装配，`seqCounters` 为空
- When 调用 `append(msg)` 且 `msg.sessionId` 不在 `seqCounters` 中
- Then 从 DB 读取该 session 最大 `seq` 初始化 counter，新消息 `seq = maxSeq + 1`

#### Scenario: MessagePart 向后兼容
- Given 一条 V1 消息仅有 `content: string`
- When 通过 `textToParts` 转换
- Then 产出 `[{ type: "text", text: content }]`，`parts` 字段写入 `partsJson` 列

### Requirement: SessionRunner force 语义
`run({ force: true })` 即使无 pending 输入也执行一次 provider 尝试；`run({ force: false })` 仅当有 pending 输入时运行。

#### Scenario: force drain
- Given Session 处于 idle 且无 pending 输入
- When 调用 `run({ force: true })`
- Then 执行一次 provider 尝试（bypass no-eligible-input guard）

### Requirement: Checkpoint 类型语义
`STASH`（`git stash create`）/ `COMMIT`（HEAD commit hash，stash 失败 fallback）/ `INITIAL`（工作区无变更，ref="HEAD"）。

#### Scenario: stash 失败 fallback
- Given 工作区有变更但 `git stash create` 失败
- When 创建 Checkpoint
- Then kind=`COMMIT`，ref=HEAD commit hash
