// src/chat-provider.ts
// ChatParticipant API 实现（VSCode 1.90+ Chat API）。
//
// 流程：
// 1. Chat handler 接收 ChatRequest（含 prompt + command + references）
// 2. 组装 AgentRunParams，通过 CodePilotClient.sendMessage() 发送给 sidecar
// 3. 监听 `agent:delta` 事件，将 text_delta 写入 ChatResponseStream
// 4. `agent:end` / turn_end → 结束本次响应
// 5. `agent:error` / error 事件 → 返回带 errorDetails 的 ChatResult
//
// 子命令：
// - /explain：在 prompt 前追加"解释选中代码"指令
// - /fix：在 prompt 前追加"修复问题"指令

import * as vscode from 'vscode';
import { CodePilotClient } from './client';
import { AgentEvent, SidecarEvent, isAgentEvent } from './protocol';

/** Chat 参与者 ID（与 package.json chatParticipants.id 一致）。 */
export const CHAT_PARTICIPANT_ID = 'codepilot.chat';

/**
 * 注册 CodePilot Chat 参与者。
 *
 * @param client CodePilot sidecar 客户端
 * @returns ChatParticipant 句柄（dispose 后取消注册）
 */
export function registerChatParticipant(client: CodePilotClient): vscode.ChatParticipant {
  const handler: vscode.ChatRequestHandler = async (request, context, stream, token) => {
    // sidecar 未就绪时给出明确提示
    if (client.getStatus() !== 'running') {
      stream.markdown('⚠️ CodePilot sidecar is not running. Run **CodePilot: Start** first.');
      return { errorDetails: { message: 'sidecar not running' } };
    }

    // 组装 prompt（叠加子命令前缀）
    const prompt = buildPrompt(request);
    if (prompt.length === 0) {
      stream.markdown('Please enter a message for CodePilot.');
      return {};
    }

    // 取消令牌：sidecar 流结束时若用户取消，标记本次为中止
    let cancelled = false;
    const cancelSub = token.onCancellationRequested(() => {
      cancelled = true;
    });

    // 流式事件 → ChatResponseStream 的桥接
    const eventSub = client.onEvent((event) => handleEvent(event, stream, token));

    try {
      // 发送 agent:run，等待 ACK（streamStarted）
      await client.sendMessage(prompt);
      // ACK 后，事件流异步推送；等待 turn_end / agent:end / agent:error
      await waitForStreamEnd(client, token);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      stream.markdown(`\n\n❌ CodePilot error: ${escapeMarkdown(message)}`);
      return { errorDetails: { message } };
    } finally {
      eventSub();
      cancelSub.dispose();
    }

    if (cancelled) {
      return { errorDetails: { message: 'request cancelled by user' } };
    }
    return {};
  };

  return vscode.chat.createChatParticipant(CHAT_PARTICIPANT_ID, handler);
}

/**
 * 根据子命令与引用组装最终 prompt。
 */
function buildPrompt(request: vscode.ChatRequest): string {
  const commandPrefix = commandToPrefix(request.command);
  const referencesText = renderReferences(request.references);
  const parts: string[] = [];
  if (commandPrefix) parts.push(commandPrefix);
  if (referencesText) parts.push(referencesText);
  if (request.prompt) parts.push(request.prompt);
  return parts.join('\n\n');
}

/**
 * 子命令 → prompt 前缀。
 */
function commandToPrefix(command?: string): string {
  switch (command) {
    case 'explain':
      return 'Explain the following code: highlight purpose, key logic, and potential issues.';
    case 'fix':
      return 'Fix the issues in the following code. Explain each change briefly.';
    default:
      return '';
  }
}

/**
 * 渲染 Chat 引用为文本上下文。
 */
function renderReferences(references: ReadonlyArray<vscode.ChatPromptReference>): string {
  if (!references || references.length === 0) return '';
  const lines: string[] = ['<context>'];
  for (const ref of references) {
    const value = typeof ref.value === 'string' ? ref.value : safeStringify(ref.value);
    lines.push(`### ${ref.name}\n\`\`\`\n${value}\n\`\`\``);
  }
  lines.push('</context>');
  return lines.join('\n');
}

/**
 * 处理 sidecar 事件，将 AgentEvent 流写入 ChatResponseStream。
 */
function handleEvent(
  event: SidecarEvent,
  stream: vscode.ChatResponseStream,
  _token: vscode.CancellationToken,
): void {
  if (event.event === 'agent:error') {
    const payload = event.payload as { message?: string } | undefined;
    stream.markdown(`\n\n❌ ${escapeMarkdown(payload?.message ?? 'agent error')}`);
    return;
  }
  if (event.event === 'error') {
    const payload = event.payload as { message?: string; stack?: string } | undefined;
    stream.markdown(`\n\n❌ sidecar error: ${escapeMarkdown(payload?.message ?? 'unknown')}`);
    return;
  }
  if (event.event !== 'agent:delta') return;
  if (!isAgentEvent(event.payload)) return;

  const agentEvent = event.payload as AgentEvent;
  switch (agentEvent.type) {
    case 'text_delta':
      stream.text(agentEvent.text);
      break;
    case 'thinking_delta':
      // 思考过程以引用块呈现，避免污染主回复
      stream.markdown(`\n> ${escapeMarkdown(agentEvent.text)}\n`);
      break;
    case 'tool_call':
      stream.markdown(`\n\n🔧 **Tool**: \`${escapeMarkdown(agentEvent.name)}\`\n`);
      break;
    case 'tool_result':
      stream.markdown(
        `\n<details><summary>${agentEvent.success ? '✅' : '❌'} ${escapeMarkdown(agentEvent.name)} result</summary>\n\n\`\`\`\n${escapeMarkdown(agentEvent.result)}\n\`\`\`\n</details>\n`,
      );
      break;
    case 'tool_error':
      stream.markdown(
        `\n\n❌ tool \`${escapeMarkdown(agentEvent.name)}\` error: ${escapeMarkdown(agentEvent.error)}`,
      );
      break;
    case 'error':
      stream.markdown(`\n\n❌ ${escapeMarkdown(agentEvent.error)}`);
      break;
    case 'usage':
      stream.markdown(
        `\n\n<sub>tokens: ↑${agentEvent.inputTokens} ↓${agentEvent.outputTokens}</sub>`,
      );
      break;
    // text_start / text_end / step_start / step_finish / turn_end / goal_achieved
    // 不直接写入流（由 agent:end 统一收尾）
    default:
      break;
  }
}

/**
 * 等待流式回复结束（agent:end / agent:error 或用户取消）。
 *
 * 通过订阅事件，收到结束信号时 resolve。设置硬超时避免永久挂起。
 */
function waitForStreamEnd(client: CodePilotClient, token: vscode.CancellationToken): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    // 先声明清理句柄，finish 内统一释放
    let unsubscribe: (() => void) | null = null;
    let cancelSub: vscode.Disposable | null = null;
    let hardTimeout: NodeJS.Timeout | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (hardTimeout) {
        clearTimeout(hardTimeout);
        hardTimeout = null;
      }
      if (cancelSub) {
        cancelSub.dispose();
        cancelSub = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      resolve();
    };

    // 监听流结束事件
    unsubscribe = client.onEvent((event) => {
      if (event.event === 'agent:end' || event.event === 'agent:error') {
        finish();
      }
    });
    // 用户取消 → 立即结束
    cancelSub = token.onCancellationRequested(() => finish());
    // 硬超时兜底（10 分钟），防止 sidecar 静默挂起
    hardTimeout = setTimeout(finish, 10 * 60 * 1000);
  });
}

/** 转义 Markdown 特殊字符（用于在流中安全展示用户/sidecar 内容）。 */
function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|>~])/g, '\\$1');
}

/** 安全序列化为字符串。 */
function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
