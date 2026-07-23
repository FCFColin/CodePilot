// pages/session.tsx — Opencode 风格会话页面

import { createMemo, createEffect, Show, type JSX } from 'solid-js';
import { useParams, useNavigate } from '@solidjs/router';
import type { ChatMessage } from '@codepilot/shared';
import { MessageList } from '../../shared/message-list';
import { InputBar } from '../../shared/input-bar';
import { useSession, useAgent, useTabsOptional, type Message } from '../context';

function toChatMessage(m: Message): ChatMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.text,
    toolCalls: m.toolCalls,
    isStreaming: m.isStreaming,
    usage: m.usage,
    error: m.error,
    timestamp: 0,
  };
}

export function SessionPage(): JSX.Element {
  const params = useParams();
  const session = useSession();
  const agent = useAgent();
  const tabs = useTabsOptional();
  const navigate = useNavigate();

  const currentId = createMemo(() => params.id);

  createEffect(() => {
    const id = currentId();
    if (id && id !== session.currentSessionId()) {
      session.selectSession(id);
    }
  });

  const currentTitle = createMemo(() => {
    const id = currentId();
    if (!id) return 'CodePilot';
    return session.sessions().find((s) => s.id === id)?.title ?? '新会话';
  });

  createEffect(() => {
    const id = currentId();
    const title = currentTitle();
    if (!id || !tabs) return;
    tabs.openTab(id, title);
    const activeId = tabs.activeTabId();
    if (activeId) {
      tabs.updateTabTitle(activeId, title);
    }
    document.title = `${title} - CodePilot`;
  });

  createEffect(() => {
    if (!currentId()) {
      document.title = 'CodePilot';
    }
  });

  const chatMessages = createMemo<ReadonlyArray<ChatMessage>>(() =>
    agent.messages().map(toChatMessage),
  );

  return (
    <section class="session-page">
      <Show when={currentId()} fallback={<SessionEmpty />}>
        <div class="session-page__messages">
          <MessageList messages={chatMessages()} />
        </div>
        <div class="session-page__input-bar">
          <div class="session-page__input-bar-inner">
            <InputBar
              onSubmit={(text) => void agent.send(text)}
              isStreaming={agent.isStreaming()}
            />
          </div>
        </div>
      </Show>
    </section>
  );
}

function SessionEmpty(): JSX.Element {
  const session = useSession();
  const navigate = useNavigate();

  const handleNew = async () => {
    await session.createSession();
    const id = session.currentSessionId();
    if (id) navigate(`/session/${id}`);
  };

  return (
    <div class="home-page">
      <h1 class="home-page__watermark">CodePilot</h1>
      <div class="home-page__input-container">
        <div class="home-page__hint" style={{ 'margin-bottom': '16px' }}>
          未选择会话
        </div>
        <button
          class="home-page__send-btn"
          style={{ width: 'auto', padding: '0 20px', margin: '0 auto' }}
          onClick={() => void handleNew()}
        >
          开始新会话
        </button>
      </div>
    </div>
  );
}


