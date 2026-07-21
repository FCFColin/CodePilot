// SendMessage 工具 — agent 间消息传递（点对点 / 广播）。
// V2 Tool.make 工厂创建；委托 SubAgentService.sendMessage。
import { Effect, Schema } from 'effect';
import { Tool, type ToolV2 } from '@codepilot/tool';
import { SubAgentService } from '../../subagent/service';
import { mapSubAgentError, type V2Effect } from './helpers';

const SendMessageInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: '目标团队 ID' }),
  from: Schema.String.annotations({ description: '发送者 agent ID' }),
  to: Schema.Union(Schema.String, Schema.Literal('broadcast')).annotations({
    description: '接收者：agent ID（点对点）或 "broadcast"（广播给团队所有成员，不含发送者）',
  }),
  content: Schema.String.annotations({ description: '消息文本内容' }),
}).annotations({ identifier: 'SendMessageInput' });

const SendMessageOutput = Schema.Struct({
  messageId: Schema.String.annotations({ description: '消息唯一 ID' }),
  sentAt: Schema.Number.annotations({ description: '发送时间戳（毫秒）' }),
}).annotations({ identifier: 'SendMessageOutput' });

/** SendMessage 工具：点对点（to=AgentId）或广播（to="broadcast"）。 */
export const sendMessageTool: ToolV2<
  Schema.Schema.Type<typeof SendMessageInput>,
  Schema.Schema.Type<typeof SendMessageOutput>
> = Tool.make({
  name: 'send_message',
  description:
    '在团队成员间发送消息。支持点对点（to=agentId）与广播（to="broadcast"）两种模式。' +
    '广播时消息投递给团队所有成员（不含发送者）。',
  input: SendMessageInput,
  output: SendMessageOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const msg = yield* svc
        .sendMessage({
          from: input.from,
          to: input.to,
          teamId: input.teamId,
          content: input.content,
        })
        .pipe(Effect.mapError(mapSubAgentError('send_message')));
      return { messageId: msg.id, sentAt: msg.timestamp };
    }) as V2Effect<Schema.Schema.Type<typeof SendMessageOutput>>,
});
