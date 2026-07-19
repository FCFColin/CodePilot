// SendMessage 工具 — agent 间消息传递（Task 26.3）。
//
// 对标 langcli SendMessageTool：支持点对点（to=AgentId）与广播（to="broadcast"）。
//
// 设计要点：
// - 使用 V2 Tool.make 工厂创建
// - to="broadcast" 时广播给团队所有成员（不含发送者）
// - 委托 SubAgentService.sendMessage
// - 返回 messageId + sentAt 时间戳
import { Effect, Schema } from "effect"
import { Tool, ToolError, type ToolV2 } from "@codepilot/tool"
import { SubAgentService } from "../../subagent/service"
import { SubAgentError } from "../../subagent/types"

// ============================================================================
// Schema 定义
// ============================================================================

const SendMessageInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "目标团队 ID" }),
  from: Schema.String.annotations({ description: "发送者 agent ID" }),
  to: Schema.Union(
    Schema.String,
    Schema.Literal("broadcast"),
  ).annotations({
    description: '接收者：agent ID（点对点）或 "broadcast"（广播给团队所有成员，不含发送者）',
  }),
  content: Schema.String.annotations({ description: "消息文本内容" }),
}).annotations({ identifier: "SendMessageInput" })

const SendMessageOutput = Schema.Struct({
  messageId: Schema.String.annotations({ description: "消息唯一 ID" }),
  sentAt: Schema.Number.annotations({ description: "发送时间戳（毫秒）" }),
}).annotations({ identifier: "SendMessageOutput" })

// ============================================================================
// 工具定义
// ============================================================================

/**
 * SendMessage 工具 — agent 间消息传递。
 *
 * 模式：
 * - 点对点：to=AgentId，写入目标 agent 的 inbox
 * - 广播：to="broadcast"，写入团队所有成员（不含发送者）的 inbox
 *
 * 团队不存在或已解散时失败。委托 SubAgentService.sendMessage。
 */
export const sendMessageTool: ToolV2<
  Schema.Schema.Type<typeof SendMessageInput>,
  Schema.Schema.Type<typeof SendMessageOutput>
> = Tool.make({
  name: "send_message",
  description:
    '在团队成员间发送消息。支持点对点（to=agentId）与广播（to="broadcast"）两种模式。' +
    "广播时消息投递给团队所有成员（不含发送者）。",
  input: SendMessageInput,
  output: SendMessageOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService

      const message = yield* svc
        .sendMessage({
          from: input.from,
          to: input.to,
          teamId: input.teamId,
          content: input.content,
        })
        .pipe(
          Effect.mapError((err: SubAgentError) =>
            ToolError.execution("send_message", err.message, err),
          ),
        )

      return { messageId: message.id, sentAt: message.timestamp }
    }) as Effect.Effect<
      Schema.Schema.Type<typeof SendMessageOutput>,
      ToolError,
      unknown
    >,
})
