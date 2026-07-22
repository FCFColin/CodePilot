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
import { execSync } from 'node:child_process';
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

const { SessionStore, AgentLoopService } = agent;

function setupUtf8Encoding(): void {
  if (typeof (process.stdout as any).setEncoding === 'function') {
    (process.stdout as any).setEncoding('utf8');
  }
  if (typeof (process.stdin as any).setEncoding === 'function') {
    (process.stdin as any).setEncoding('utf8');
  }
  if (process.platform === 'win32') {
    try {
      execSync('chcp 65001', { stdio: 'inherit' });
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
  const tuiLayer = Layer.mergeAll(
    app.layer,
    Logger.replace(Logger.defaultLogger, Logger.none),
  ) as unknown as typeof app.layer;

  const initialModel = { providerID: app.config.providerName, modelID: app.config.model };

  // T1: 启动时不创建 session，默认进入 HomePage。
  // session 将在用户发送第一条消息后通过 ensureSession() 惰性创建。
  let sessionId: string | undefined;
  let ensureSessionPromise: Promise<string> | undefined;

  const state = createTuiState({
    themeMode: 'dark',
    route: { type: 'home' },
    initialModel,
  });
  state.dimensions.setSize(process.stdout.columns ?? 80, process.stdout.rows ?? 24);

  // 启动时异步加载最近会话，用于 HomePage 展示（失败时静默回退为空列表）。
  const recentSessions: ReadonlyArray<RecentSession> = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const sessions = yield* store.listSessions();
        return sessions.map((s) => ({
          id: s.id,
          title: s.title,
          updatedAt: s.updatedAt,
        })) satisfies ReadonlyArray<RecentSession>;
      }).pipe(
        Effect.catchAll(() =>
          Effect.succeed([] as ReadonlyArray<RecentSession>),
        ),
        Logger.withMinimumLogLevel(LogLevel.Error),
      ),
      tuiLayer,
    ),
  );

  const keymap = createKeymapState();
  const streamController = createMessageListController();
  const toolCallController = createToolCallController();
  const goalState = createGoalState();

  const ensureSession = async (): Promise<string> => {
    if (sessionId) return sessionId;
    if (ensureSessionPromise) return ensureSessionPromise;
    ensureSessionPromise = Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const store = yield* SessionStore;
          return yield* store.create();
        }).pipe(Logger.withMinimumLogLevel(LogLevel.Error)),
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
            return yield* store.context(sessionID as any);
          }).pipe(Logger.withMinimumLogLevel(LogLevel.Error)),
          tuiLayer,
        ),
      );
      type ChatMessageList = Parameters<typeof streamController.loadMessages>[0];
      const chatMessages: ChatMessageList = messages.map((msg) => ({
        id: msg.id,
        role: msg.role === 'tool' ? 'system' : msg.role,
        content: msg.content,
        thinking: msg.thinking || undefined,
        timestamp: msg.createdAt,
      }));
      streamController.loadMessages(chatMessages);
      sessionId = sessionID;
      state.route.navigate({ type: 'session', sessionID });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      streamController.pushUserMessage(`[error] 加载会话失败: ${msg}`);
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
              case 'tool_call': {
                const callId = `tc-${Date.now()}`;
                toolCallController.addCall({
                  id: callId,
                  name: ev.name,
                  args: ev.arguments as Record<string, unknown>,
                  status: 'running',
                });
                break;
              }
              case 'tool_result': {
                const calls = toolCallController.calls();
                const targetCall = [...calls].reverse().find(
                  (c) => c.name === ev.name && (c.status === 'running' || c.status === 'pending'),
                );
                if (targetCall) {
                  toolCallController.updateCall(targetCall.id, {
                    status: ev.success ? 'completed' : 'failed',
                    result: ev.result,
                    success: ev.success,
                  });
                }
                break;
              }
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
        program.pipe(Logger.withMinimumLogLevel(LogLevel.Error)) as unknown as Effect.Effect<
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
              case 'tool_call': {
                const callId = `tc-${Date.now()}`;
                toolCallController.addCall({
                  id: callId,
                  name: ev.name,
                  args: ev.arguments as Record<string, unknown>,
                  status: 'running',
                });
                break;
              }
              case 'tool_result': {
                const calls = toolCallController.calls();
                const targetCall = [...calls].reverse().find(
                  (c) => c.name === ev.name && (c.status === 'running' || c.status === 'pending'),
                );
                if (targetCall) {
                  toolCallController.updateCall(targetCall.id, {
                    status: ev.success ? 'completed' : 'failed',
                    result: ev.result,
                    success: ev.success,
                  });
                }
                break;
              }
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
        program.pipe(Logger.withMinimumLogLevel(LogLevel.Error)) as unknown as Effect.Effect<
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
    streamController.pushUserMessage(text);

    if (!sessionId && state.route.data().type === 'home') {
      ensureSession()
        .then(() => sendWithSession(text))
        .catch((e: unknown) => {
          const msg = e instanceof Error ? e.message : String(e);
          streamController.pushUserMessage(`[error] 创建会话失败: ${msg}`);
        });
      return;
    }
    sendWithSession(text);
  };

  const onResize = () =>
    state.dimensions.setSize(process.stdout.columns ?? 80, process.stdout.rows ?? 24);
  process.stdout.on('resize', onResize);

  const treeFactory: () => unknown = () =>
    App({
      state,
      keymap,
      args: { model: app.config.model },
      initialRoute: { type: 'home' },
      themeMode: 'dark',
      onSendMessage,
      onSessionClick: loadSession,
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
      ).pipe(Logger.withMinimumLogLevel(LogLevel.Error)),
    );
  } finally {
    process.stdout.off('resize', onResize);
  }
}
