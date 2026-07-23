/**
 * AgentLoop UI dispatch 辅助 — 从 loop.ts 拆出（codebase-slim-v3 Phase 6 Task 6.1）。
 *
 * 创建 UI callback 透传 Stream.tap，将 AgentEvent 分发到 UICallback 方法。
 * 用 switch(ev.type) 替代 dispatch Record，让 TS 基于 discriminated union 自动 narrow。
 */
import { Effect, Stream } from 'effect';
import type { AgentEvent, UICallback } from './types';

/**
 * 创建 UI callback 透传 Stream.tap。
 * 用 switch(ev.type) 替代 dispatch Record，让 TS 基于 discriminated union 自动 narrow。
 */
export const makeUiDispatch =
  (cb: UICallback) =>
  <E, R>(stream: Stream.Stream<AgentEvent, E, R>): Stream.Stream<AgentEvent, E, R> =>
    Stream.tap(stream, (event) =>
      Effect.sync(() => {
        try {
          switch (event.type) {
            case 'text_delta':
              cb.onTextDelta(event.text);
              break;
            case 'thinking_delta':
              cb.onThinkingDelta(event.text);
              break;
            case 'tool_call':
              cb.onToolCall(event.name, event.arguments);
              break;
            case 'tool_result':
              cb.onToolResult(event.name, event.result, event.success);
              break;
            case 'usage':
              cb.onUsage(event.inputTokens, event.outputTokens);
              break;
            case 'error':
              cb.onError(event.error);
              break;
            case 'turn_end':
              cb.onTurnEnd();
              break;
            case 'goal_achieved':
              break;
          }
        } catch (e) {
          Effect.runSync(
            Effect.logError(`[AgentLoop] UI callback 执行失败 (eventType=${event.type})`, e),
          );
        }
      }),
    );
