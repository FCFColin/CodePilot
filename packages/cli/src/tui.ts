// packages/cli/src/tui.ts
//
// 将 AppRuntime (已装配 AgentLoopService Layer) 与 @codepilot/tui 的 App 组件连接。
//
// - 启动完整 28 层 Provider 的 App 组件, 用户看到完整 TUI (ChatPanel + StatusBar)
// - 启动后默认进入 HomePage, 不自动创建 session
// - 用户在 HomePage 发送第一条消息时, 通过 ensureSession() 惰性创建 session 并跳转
// - InputBar.onSubmit → ChatPanel.onSendMessage → App.onSendMessage → tui.ts 回调
// - 回调内: AgentLoopService.run({ userInput, sessionId }) → Stream.runForEach 消费
//   text_delta → streamController.appendText (流式追加到 MessageList)
//   thinking_delta → streamController.appendThinking
//   turn_end → streamController.finalize (提交为 assistant 消息)
//   error → streamController.pushUserMessage (以 system 角色显示错误, 简化 MVP)
// - streamController 由 createMessageListController() 创建, 注入 App.streamController prop,
//   StreamProvider 透传给 MessageList (Context API)
// - exitOnCtrlC: true 确保 Ctrl+C 可退出 (keymap exit 未接入, 由 renderer 兜底)
// - 终端 resize 监听同步到 dimensions state

import { Effect, Stream, Logger, LogLevel, Layer } from 'effect';
import { exec } from 'node:child_process';
import { agent } from '@codepilot/core';
import {
  App,
  createTuiState,
  createKeymapState,
  createMessageListController,
  createGoalState,
  createToolCallController,
  runTui as runTuiEffect,
  type RecentSession,
} from '@codepilot/tui';
import type { AppRuntime } from './app';
import {
  updateSessionTitle,
  generateConciseTitle,
} from './tui-title';

const { SessionStore, AgentLoopService, makeSessionId } = agent;

// P1-1: 无意义问候语黑名单 — 提取 session 摘要时跳过这些内容
const GREETING_BLACKLIST = new Set([
  '你好', 'hi', 'hello', 'test', '?', '？', 'hey', 'ok', '好的',
  '嗯', '在吗', '在', '1', '2', '3', 'ping', 'foo', 'bar', 'aaa', 'bbb',
]);
function isGreeting(text: string): boolean {
  const t = text.trim();
  if (t.length >= 5) return false;
  return GREETING_BLACKLIST.has(t.toLowerCase());
}

function setupUtf8Encoding(): void {
  if (typeof (process.stdout as any).setEncoding === 'function') {
    (process.stdout as any).setEncoding('utf8');
  }
  if (typeof (process.stdin as any).setEncoding === 'function') {
    (process.stdin as any).setEncoding('utf8');
  }
  if (process.platform === 'win32') {
    try {
      exec('chcp 65001', () => {});
    } catch {}
    try {
      process.env.LANG = 'en_US.UTF-8';
      process.env.LC_ALL = 'en_US.UTF-8';
    } catch {}
  }
}

export async function runTui(app: AppRuntime): Promise<void> {
  setupUtf8Encoding();

  // T1: 在 TUI 模式下禁用 Effect 默认 stdout logger, 防止 INFO/DEBUG 日志覆盖终端输入。
  // 错误仍由外层 catch 捕获并推送为 system 消息; 非 TUI CLI 路径不受影响。
  // Task 4 (v7): 添加 Logger.minimumLogLevel(LogLevel.None) 全局静音，
  // 确保 stdout 不再出现 level=INFO / [cli] 等 Effect logger 噪音。
  // 所有 effect 均使用 Logger.withMinimumLogLevel(LogLevel.None) 局部覆盖，彻底静音。
  const tuiLayer = Layer.mergeAll(
    app.layer,
    Logger.replace(Logger.defaultLogger, Logger.none),
    Logger.minimumLogLevel(LogLevel.None),
  ) as unknown as typeof app.layer;

  const initialModel = { providerID: app.config.providerName, modelID: app.config.model };

  // T1: 启动时不创建 session，默认进入 HomePage。
  // session 将在用户发送第一条消息后通过 ensureSession() 惰性创建。
  let sessionId: string | undefined;
  let ensureSessionPromise: Promise<string> | undefined;
  // Task 6: 首条用户消息与标题生成状态
  let firstUserInput: string | undefined;
  let hasGeneratedTitle = false;

  const state = createTuiState({
    themeMode: 'dark',
    route: { type: 'home' },
    initialModel,
  });
  state.dimensions.setSize(process.stdout.columns ?? 80, process.stdout.rows ?? 24);

  // 启动时异步加载最近会话，用于 HomePage 展示（失败时静默回退为空列表）。
  // Task 6: 过滤空标题且无消息的会话，最多返回 5 条。
  // Bug 2: 对于标题不明确的会话，从首条用户消息提取摘要，不再显示 Session ID。
  const recentSessions: ReadonlyArray<RecentSession> = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sessions = yield* store.listSessions();
        // P0-2: 扩展 isEmptyTitle 范围, 拦截 "Session sess-..." 和裸 "sess-..." 等
        const isEmptyTitle = (title: string) =>
          !title?.trim() ||
          /^Session\s+/i.test(title) ||
          /^sess-\w+/i.test(title) ||
          title === 'New session' ||
          title === 'Untitled session';
        const withStats = yield* Effect.all(
          sessions.map((s) =>
            store
              .stats(s.id)
              .pipe(
                Effect.map((st) => ({ session: s, stats: st })),
                Effect.catchAll(() =>
                  Effect.succeed({ session: s, stats: { totalTokens: 0, messageCount: 0 } }),
                ),
              ),
          ),
          { concurrency: 5 },
        );
        const filtered = withStats
          .filter(({ session, stats }) => !(isEmptyTitle(session.title) && stats.messageCount === 0))
          .map(({ session }) => session)
          .slice(0, 5);
        // Bug 2: 对标题不明确的会话, 尝试从首条用户消息提取摘要
        // P1-1: 提取 session 摘要 — 跳过无意义问候语, fallback 为 (short-id)
        const withTitles = yield* Effect.all(
          filtered.map((s) =>
            Effect.gen(function* () {
              if (!isEmptyTitle(s.title)) {
                return { id: s.id, title: s.title, updatedAt: s.updatedAt } as const;
              }
              // 读取会话消息, 提取首条有意义的 user 消息作为摘要
              const messages = yield* store.context(s.id).pipe(
                Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<{ role: string; content: string }>)),
              );
              // P1-1: 跳过问候语, 取第一条有意义的 user 消息
              const meaningfulMsg = messages.find(
                (m) => m.role === 'user' && m.content?.trim() && !isGreeting(m.content),
              );
              const summary = meaningfulMsg
                ? meaningfulMsg.content.trim().slice(0, 40)
                : '';  // P1-1: 空字符串 — HomePage 会 fallback 为 (short-id)
              return { id: s.id, title: summary, updatedAt: s.updatedAt } as const;
            }),
          ),
          { concurrency: 5 },
        );
        // P0-2: filter(Boolean) 保证数组致密, 杜绝序号跳号
        return withTitles.filter((s) => s != null) satisfies ReadonlyArray<RecentSession>;
      }).pipe(
        Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<RecentSession>)),
        Logger.withMinimumLogLevel(LogLevel.None),
      ),
      tuiLayer,
    ),
  );

  const keymap = createKeymapState();
  const streamController = createMessageListController();
  const toolCallController = createToolCallController();
  // Task 3.4: 维护待完成的工具调用队列，按 FIFO 顺序匹配 tool_result
  const pendingToolCalls: Array<{ id: string; name: string }> = [];
  const goalState = createGoalState();

  // Task 3.4: 工具调用事件统一处理，按 FIFO 顺序匹配 tool_call / tool_result
  const handleToolCall = (ev: {
    name: string;
    arguments: Readonly<Record<string, unknown>>;
    id?: string;
  }): void => {
    // 使用 provider 提供的原始 id 生成稳定 callId，避免同一 tool call 被重复 emit 时
    // 产生多个不同的 UI 条目。
    const callId = ev.id
      ? `tc-${ev.id}`
      : `tc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // 防御性去重：如果该 callId 已经存在（同一事件被重复 emit），直接忽略
    if (pendingToolCalls.some((c) => c.id === callId)) return;
    pendingToolCalls.push({ id: callId, name: ev.name });
    toolCallController.addCall({
      id: callId,
      name: ev.name,
      args: ev.arguments as Record<string, unknown>,
      status: 'running',
    });
  };

  const handleToolResult = (ev: {
    name: string;
    result: string;
    success: boolean;
  }): void => {
    const idx = pendingToolCalls.findIndex((c) => c.name === ev.name);
    if (idx === -1) return;
    const [call] = pendingToolCalls.splice(idx, 1);
    toolCallController.updateCall(call.id, {
      status: ev.success ? 'completed' : 'failed',
      result: ev.result,
      success: ev.success,
    });
  };

  const ensureSession = async (): Promise<string> => {
    if (sessionId) return sessionId;
    if (ensureSessionPromise) return ensureSessionPromise;
    ensureSessionPromise = Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const store = yield* SessionStore;
          return yield* store.create();
        }).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
        tuiLayer,
      ),
    ).then((sid) => {
      sessionId = sid;
      state.route.navigate({ type: 'session', sessionID: sid });
      return sid;
    }).catch((e: unknown) => {
      ensureSessionPromise = undefined;
      throw e;
    });
    return ensureSessionPromise;
  };

  const loadSession = async (sessionID: string): Promise<void> => {
    try {
      const messages = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const store = yield* SessionStore;
            const sid = makeSessionId(sessionID);
            const existing = yield* store.get(sid);
            if (existing == null) {
              throw new Error('Session not found in DB: ' + sessionID);
            }
            return yield* store.context(sid);
          }).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
          tuiLayer,
        ),
      );
      type ChatMessageList = Parameters<typeof streamController.loadMessages>[0];
      const chatMessages: ChatMessageList = messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        thinking: msg.thinking || undefined,
        timestamp: msg.createdAt,
      }));
      streamController.loadMessages(chatMessages);
      sessionId = sessionID;
      state.route.navigate({ type: 'session', sessionID });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      let category = 'Unknown';
      if (msg.includes('not found')) {
        category = 'NotFound';
      } else if (
        msg.includes('SQL') ||
        msg.includes('database') ||
        msg.includes('DB')
      ) {
        category = 'DB';
      }
      streamController.pushUserMessage(`[Session Error] ${category}: ${msg}`);
    }
  };

  const runAgent = (text: string): void => {
    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: text, sessionId: sessionId! });
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            switch (ev.type) {
              case 'text_delta':
                streamController.appendText(ev.text);
                break;
              case 'thinking_delta':
                streamController.appendThinking(ev.text);
                break;
              case 'tool_call':
                handleToolCall(ev);
                break;
              case 'tool_result':
                handleToolResult(ev);
                break;
              case 'usage':
                break;
              case 'turn_end':
                streamController.finalize();
                // Task 6: 第一条完整 LLM 回复结束后，异步生成简写标题
                if (!hasGeneratedTitle && firstUserInput && sessionId) {
                  hasGeneratedTitle = true;
                  const messages = streamController.messages();
                  const assistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');
                  const assistantResponse = assistantMsg?.content ?? '';
                  generateConciseTitle(firstUserInput, assistantResponse, app, tuiLayer)
                    .then((title) => {
                      if (title) {
                        return updateSessionTitle(sessionId!, title, tuiLayer);
                      }
                    })
                    .catch(() => {
                      // 标题生成失败保留临时标题，不阻断主流程
                    });
                }
                break;
              case 'error':
                streamController.pushUserMessage(`[error] ${ev.error}`);
                streamController.finalize();
                break;
              case 'goal_achieved':
                streamController.pushUserMessage(`✓ 目标达成: ${ev.text}`);
                break;
            }
          }),
        ),
      );
    });
    Effect.runPromise(
      Effect.provide(
        program.pipe(Logger.withMinimumLogLevel(LogLevel.None)) as unknown as Effect.Effect<
          void,
          never,
          never
        >,
        tuiLayer,
      ),
    ).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      streamController.pushUserMessage(`[fatal] ${msg}`);
      streamController.finalize();
    });
  };

  const runAgentGoal = (goal: string): void => {
    const program = Effect.gen(function* () {
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({
        userInput: `目标: ${goal}`,
        sessionId: sessionId!,
        goalMode: true,
        goal,
      });
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            switch (ev.type) {
              case 'text_delta':
                streamController.appendText(ev.text);
                break;
              case 'thinking_delta':
                streamController.appendThinking(ev.text);
                break;
              case 'tool_call':
                handleToolCall(ev);
                break;
              case 'tool_result':
                handleToolResult(ev);
                break;
              case 'usage':
                break;
              case 'turn_end':
                streamController.finalize();
                break;
              case 'error':
                streamController.pushUserMessage(`[error] ${ev.error}`);
                streamController.finalize();
                break;
              case 'goal_achieved':
                streamController.pushUserMessage(`✓ 目标达成: ${ev.text}`);
                break;
            }
          }),
        ),
      );
    });
    Effect.runPromise(
      Effect.provide(
        program.pipe(Logger.withMinimumLogLevel(LogLevel.None)) as unknown as Effect.Effect<
          void,
          never,
          never
        >,
        tuiLayer,
      ),
    )
      .then(() => {
        goalState.setActive(false);
        goalState.setDescription('');
        streamController.pushUserMessage('✓ goal 模式结束');
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        streamController.pushUserMessage(`[fatal] ${msg}`);
        streamController.finalize();
      });
  };

  const sendWithSession = (text: string): void => {
    if (text.startsWith('/goal ')) {
      const goal = text.slice(6).trim();
      if (!goal) {
        streamController.pushUserMessage('用法: /goal <目标描述>');
        return;
      }
      goalState.setActive(true);
      goalState.setDescription(goal);
      streamController.pushUserMessage(`▶ 进入 goal 模式: ${goal}`);
      void runAgentGoal(goal);
      return;
    }

    if (text === '/cancel') {
      if (goalState.active()) {
        goalState.setActive(false);
        goalState.setDescription('');
        streamController.pushUserMessage('⚠ goal 模式已中断');
      } else {
        streamController.pushUserMessage('当前不在 goal 模式中');
      }
      return;
    }

    void runAgent(text);
  };

  const onSendMessage = (text: string): void => {
    if (!sessionId && state.route.data().type === 'home') {
      // P0 Bug 1: 在路由切换后再推送用户消息, 确保 MessageList 已挂载。
      // 原实现先 pushUserMessage 再 ensureSession, 导致消息推入时 HomePage 仍可见,
      // 渲染层出现重叠。修复后: ensureSession() → route navigate → pushUserMessage → sendWithSession。
      // Task 6: 记录首条用户消息并设置临时标题
      firstUserInput = text;
      const tempTitle = text.trim().slice(0, 24) || 'New session';
      ensureSession()
        .then((sid) => {
          // P0 Bug 1: 此时 route 已切换到 session, MessageList 已挂载
          streamController.pushUserMessage(text);
          return updateSessionTitle(sid, tempTitle, tuiLayer);
        })
        .then(() => sendWithSession(text))
        .catch((e: unknown) => {
          const msg = e instanceof Error ? e.message : String(e);
          streamController.pushUserMessage(`[error] 创建会话失败: ${msg}`);
        });
      return;
    }
    // 已在 session 中, 直接推送并执行
    streamController.pushUserMessage(text);
    sendWithSession(text);
  };

  const onResize = () =>
    state.dimensions.setSize(process.stdout.columns ?? 80, process.stdout.rows ?? 24);
  process.stdout.on('resize', onResize);

  // Task 6: 清除旧会话（超过 30 天无消息，或最近 5 条以外的空会话）
  const onClearOldSessions = async (): Promise<void> => {
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const sessions = yield* store.listSessions();
          const now = Date.now();
          const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
          const isEmptyTitle = (title: string) =>
            !title?.trim() ||
            /^Session\s+\d+/i.test(title) ||
            title === 'New session' ||
            title === 'Untitled session';

          // 优先归档超过 30 天且无消息的空会话
          for (const s of sessions) {
            const stats = yield* store.stats(s.id).pipe(
              Effect.catchAll(() => Effect.succeed({ totalTokens: 0, messageCount: 0 })),
            );
            if (isEmptyTitle(s.title) && stats.messageCount === 0 && s.updatedAt < thirtyDaysAgo) {
              yield* store.archive(s.id).pipe(Effect.catchAllCause(() => Effect.void));
            }
          }

          // 归档除最近 5 条以外的空会话（同样要求无消息，避免破坏数据）
          const emptySessions = sessions.filter((s) => isEmptyTitle(s.title));
          const toArchive = emptySessions.slice(5);
          for (const s of toArchive) {
            const stats = yield* store.stats(s.id).pipe(
              Effect.catchAll(() => Effect.succeed({ totalTokens: 0, messageCount: 0 })),
            );
            if (stats.messageCount === 0) {
              yield* store.archive(s.id).pipe(Effect.catchAllCause(() => Effect.void));
            }
          }
        }).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
        tuiLayer,
      ),
    );
  };

  const treeFactory: () => unknown = () =>
    App({
      state,
      keymap,
      args: { model: app.config.model },
      initialRoute: { type: 'home' },
      themeMode: 'dark',
      onSendMessage,
      onSessionClick: loadSession,
      onClearOldSessions,
      streamController,
      toolCallController,
      goalState,
      initialModel,
      recentSessions,
    });

  try {
    await Effect.runPromise(
      Effect.scoped(
        runTuiEffect(treeFactory, {
          exitOnCtrlC: true,
          targetFps: 60,
          externalOutputMode: 'passthrough',
          useMouse: true,
          enableMouseSelection: true,
          enableOsc52: true,
          // T7 修复: split-footer 模式会在 TUI 下方保留一段终端主屏区域,
          // 导致用户的 shell 提示符 (含 posh-git / oh-my-posh 的 git 状态信息,
          // 如 "Git: master commit '777f414'") 泄漏到 TUI 界面下方,
          // 看起来像 TUI 顶部有乱码文字。
          // 改用 alternate-screen 进入 alt-screen 全屏模式, 完全隐藏 shell 提示符,
          // 与 render.ts DEFAULT_RENDER_CONFIG 默认行为一致。
          screenMode: 'alternate-screen',
        }),
      ).pipe(Logger.withMinimumLogLevel(LogLevel.None)),
    );
  } finally {
    process.stdout.off('resize', onResize);
  }
}
