// input-bar/index.tsx — 输入栏 (P1-3 迁移自 desktop)
//
// 职责:
//   - 多行文本输入 (textarea)
//   - Enter 发送 / Shift+Enter 换行
//   - 发送后调用 onSubmit, 清空输入框
//   - 流式进行时禁用输入 (显示 loading 指示器)
//   - 自动调整高度 (auto-resize, 上限 200px)
//
// 纯 SolidJS 组件, 不依赖 Electron API 或 desktop 特有 context。
// 通过 props 接收 onSubmit / isStreaming, 由调用方桥接 context。

import { createSignal, Show, onMount, type Component } from 'solid-js';

export interface InputBarProps {
  /** 提交回调 (接收用户输入文本)。 */
  readonly onSubmit: (text: string) => void;
  /** 是否正在流式输出 (控制禁用状态 + loading 指示器)。 */
  readonly isStreaming?: boolean;
  /** 占位文本 (覆盖默认提示)。 */
  readonly placeholder?: string;
}

const MAX_HEIGHT = 200; // textarea 最大高度 (px)

export const InputBar: Component<InputBarProps> = (props) => {
  const [text, setText] = createSignal('');
  let textareaRef: HTMLTextAreaElement | undefined;

  const isStreaming = () => props.isStreaming ?? false;

  /** 自动调整 textarea 高度 (基于 scrollHeight, 上限 MAX_HEIGHT) */
  const autoResize = () => {
    const el = textareaRef;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  };

  const onInput = (e: InputEvent) => {
    setText((e.currentTarget as HTMLTextAreaElement).value);
    autoResize();
  };

  /** 发送消息: 校验非空 + 非流式中, 调用 onSubmit 后清空并重置高度 */
  const submit = () => {
    const value = text().trim();
    if (!value || isStreaming()) return;
    props.onSubmit(value);
    setText('');
    if (textareaRef) {
      textareaRef.value = '';
      textareaRef.style.height = 'auto';
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Enter 发送; Shift/Ctrl/Meta+Enter 换行
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      submit();
    }
  };

  onMount(() => {
    autoResize();
  });

  return (
    <div class="input-bar">
      <div class="input-bar__row">
        <textarea
          ref={textareaRef}
          class="input-bar__textarea"
          placeholder={
            props.placeholder ??
            (isStreaming() ? 'AI 正在回复…' : '输入消息, Enter 发送, Shift+Enter 换行')
          }
          value={text()}
          onInput={onInput}
          onKeyDown={onKeyDown}
          disabled={isStreaming()}
          rows={1}
          aria-label="消息输入框"
        />
        <Show
          when={!isStreaming()}
          fallback={
            <div class="input-bar__loading" aria-label="加载中">
              <div class="input-bar__spinner" />
            </div>
          }
        >
          <button
            type="button"
            class="input-bar__send"
            onClick={submit}
            disabled={text().trim().length === 0}
            aria-label="发送消息"
          >
            发送
          </button>
        </Show>
      </div>
    </div>
  );
};
