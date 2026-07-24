// subagent-data.ts — 子智能体数据管理模块 (对标 Kilo CLI footer.subagent)
//
// 设计:
// - tabs: Map<subagentID, SubagentTab> — 底部标签栏数据
// - details: Map<subagentID, SubagentDetail> — 内嵌预览详情
// - reduceSubagentData: 从 AgentEvent / ToolCall 流中更新数据
// - 支持并行多子智能体监控

import { createSignal, createMemo, type Accessor } from 'solid-js';

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

/** 子智能体状态 */
export type SubagentStatus = 'pending' | 'running' | 'completed' | 'failed';

/** 底部标签栏项 */
export interface SubagentTab {
  readonly id: string;
  readonly name: string;
  readonly status: SubagentStatus;
  readonly progress: number; // 0-100
  readonly tokenCount: number;
  readonly errorCount: number;
}

/** 子智能体详情 (内嵌预览) */
export interface SubagentDetail {
  readonly id: string;
  readonly name: string;
  readonly task: string;
  readonly status: SubagentStatus;
  readonly progress: number;
  readonly messages: ReadonlyArray<SubagentMessage>;
  readonly toolCalls: ReadonlyArray<SubagentToolCall>;
  readonly tokenCount: number;
  readonly errorCount: number;
  readonly startedAt: number;
  readonly completedAt?: number;
}

/** 子智能体消息 */
export interface SubagentMessage {
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string;
  readonly timestamp: number;
}

/** 子智能体工具调用记录 */
export interface SubagentToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly result?: string;
  readonly success?: boolean;
  readonly status: 'pending' | 'running' | 'completed' | 'failed';
  readonly timestamp: number;
}

/** 子智能体数据聚合 */
export interface SubagentData {
  readonly tabs: Accessor<ReadonlyMap<string, SubagentTab>>;
  readonly details: Accessor<ReadonlyMap<string, SubagentDetail>>;
  readonly activeTabId: Accessor<string | undefined>;
  readonly setActiveTabId: (id: string | undefined) => void;
  readonly updateFromEvent: (event: SubagentEvent) => void;
  readonly clear: () => void;
}

/** 子智能体事件 (由外部 AgentEvent 流转换而来) */
export type SubagentEvent =
  | { readonly type: 'spawn'; readonly id: string; readonly name: string; readonly task: string }
  | { readonly type: 'text_delta'; readonly id: string; readonly text: string }
  | { readonly type: 'tool_call'; readonly id: string; readonly toolId: string; readonly name: string; readonly args: Record<string, unknown> }
  | { readonly type: 'tool_result'; readonly id: string; readonly toolId: string; readonly result: string; readonly success: boolean }
  | { readonly type: 'usage'; readonly id: string; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'error'; readonly id: string; readonly error: string }
  | { readonly type: 'complete'; readonly id: string; readonly success: boolean; readonly output: string }
  | { readonly type: 'clear' };

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

export function createSubagentData(): SubagentData {
  const [tabsMap, setTabsMap] = createSignal<ReadonlyMap<string, SubagentTab>>(new Map());
  const [detailsMap, setDetailsMap] = createSignal<ReadonlyMap<string, SubagentDetail>>(new Map());
  const [activeTabId, setActiveTabId] = createSignal<string | undefined>(undefined);

  const updateTab = (id: string, updater: (tab: SubagentTab) => SubagentTab) => {
    setTabsMap((prev) => {
      const next = new Map(prev);
      const existing = next.get(id);
      if (existing) next.set(id, updater(existing));
      return next;
    });
  };

  const updateDetail = (id: string, updater: (detail: SubagentDetail) => SubagentDetail) => {
    setDetailsMap((prev) => {
      const next = new Map(prev);
      const existing = next.get(id);
      if (existing) next.set(id, updater(existing));
      return next;
    });
  };

  const ensureDetail = (id: string, name: string, task: string): SubagentDetail => {
    let detail = detailsMap().get(id);
    if (!detail) {
      detail = {
        id,
        name,
        task,
        status: 'pending',
        progress: 0,
        messages: [],
        toolCalls: [],
        tokenCount: 0,
        errorCount: 0,
        startedAt: Date.now(),
      };
      setDetailsMap((prev) => {
        const next = new Map(prev);
        next.set(id, detail!);
        return next;
      });
    }
    return detail;
  };

  const ensureTab = (id: string, name: string): SubagentTab => {
    let tab = tabsMap().get(id);
    if (!tab) {
      tab = {
        id,
        name,
        status: 'pending',
        progress: 0,
        tokenCount: 0,
        errorCount: 0,
      };
      setTabsMap((prev) => {
        const next = new Map(prev);
        next.set(id, tab!);
        return next;
      });
    }
    return tab;
  };

  const updateFromEvent = (event: SubagentEvent) => {
    switch (event.type) {
      case 'spawn': {
        ensureTab(event.id, event.name);
        ensureDetail(event.id, event.name, event.task);
        if (!activeTabId()) setActiveTabId(event.id);
        break;
      }
      case 'text_delta': {
        updateTab(event.id, (t) => ({ ...t, status: 'running' }));
        updateDetail(event.id, (d) => ({
          ...d,
          status: 'running',
          messages: [
            ...d.messages,
            { role: 'assistant', content: event.text, timestamp: Date.now() },
          ],
        }));
        break;
      }
      case 'tool_call': {
        updateTab(event.id, (t) => ({ ...t, status: 'running' }));
        updateDetail(event.id, (d) => ({
          ...d,
          status: 'running',
          toolCalls: [
            ...d.toolCalls,
            {
              id: event.toolId,
              name: event.name,
              args: event.args,
              status: 'running',
              timestamp: Date.now(),
            },
          ],
        }));
        break;
      }
      case 'tool_result': {
        updateDetail(event.id, (d) => ({
          ...d,
          toolCalls: d.toolCalls.map((tc) =>
            tc.id === event.toolId
              ? { ...tc, result: event.result, success: event.success, status: event.success ? 'completed' : 'failed' }
              : tc,
          ),
        }));
        break;
      }
      case 'usage': {
        const total = event.inputTokens + event.outputTokens;
        updateTab(event.id, (t) => ({ ...t, tokenCount: t.tokenCount + total }));
        updateDetail(event.id, (d) => ({ ...d, tokenCount: d.tokenCount + total }));
        break;
      }
      case 'error': {
        updateTab(event.id, (t) => ({ ...t, errorCount: t.errorCount + 1 }));
        updateDetail(event.id, (d) => ({
          ...d,
          errorCount: d.errorCount + 1,
          messages: [
            ...d.messages,
            { role: 'system', content: `Error: ${event.error}`, timestamp: Date.now() },
          ],
        }));
        break;
      }
      case 'complete': {
        const status: SubagentStatus = event.success ? 'completed' : 'failed';
        updateTab(event.id, (t) => ({ ...t, status, progress: 100 }));
        updateDetail(event.id, (d) => ({
          ...d,
          status,
          progress: 100,
          completedAt: Date.now(),
          messages: [
            ...d.messages,
            { role: 'system', content: event.output, timestamp: Date.now() },
          ],
        }));
        break;
      }
      case 'clear': {
        setTabsMap(new Map());
        setDetailsMap(new Map());
        setActiveTabId(undefined);
        break;
      }
    }
  };

  const clear = () => {
    setTabsMap(new Map());
    setDetailsMap(new Map());
    setActiveTabId(undefined);
  };

  return {
    tabs: tabsMap,
    details: detailsMap,
    activeTabId,
    setActiveTabId,
    updateFromEvent,
    clear,
  };
}

// ---------------------------------------------------------------------------
// 辅助: 从 core AgentEvent 转换为 SubagentEvent
// ---------------------------------------------------------------------------

export interface SubagentEventSource {
  readonly subagentId: string;
  readonly subagentName: string;
  readonly task: string;
}

export function agentEventToSubagentEvent(
  source: SubagentEventSource,
  event: { readonly type: string; readonly [key: string]: unknown },
): SubagentEvent | undefined {
  const { subagentId } = source;
  const e = event as Record<string, unknown>;
  switch (event.type) {
    case 'text_delta':
      return { type: 'text_delta', id: subagentId, text: String(e.text ?? '') };
    case 'tool_call':
      return {
        type: 'tool_call',
        id: subagentId,
        toolId: String(e.id ?? `${subagentId}-${Date.now()}`),
        name: String(e.name ?? ''),
        args: (e.arguments ?? {}) as Record<string, unknown>,
      };
    case 'tool_result':
      return {
        type: 'tool_result',
        id: subagentId,
        toolId: String(e.id ?? `${subagentId}-${Date.now()}`),
        result: String(e.result ?? ''),
        success: Boolean(e.success),
      };
    case 'usage':
      return {
        type: 'usage',
        id: subagentId,
        inputTokens: Number(e.inputTokens ?? 0),
        outputTokens: Number(e.outputTokens ?? 0),
      };
    case 'error':
      return { type: 'error', id: subagentId, error: String(e.error ?? '') };
    case 'turn_end':
      // turn_end 不单独映射，由 complete 事件统一标记完成
      return undefined;
    default:
      return undefined;
  }
}
