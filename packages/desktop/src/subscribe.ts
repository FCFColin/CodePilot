// @codepilot/desktop - IPC 订阅管理器 (P8-7: 统一 subscribe + 引用计数 + 懒订阅)
//
// 独立模块: 不依赖 electron, 通过 createSubscribe(ipc) 注入 ipcRenderer 子集,
// 便于单元测试 (无需 mock electron 模块)。
//
// 设计要点:
// - 懒订阅: 首次对某 channel 调用 subscribe 时才 ipc.on 注册共享 listener,
//   避免无谓的主进程→渲染进程事件通道占用。
// - 引用计数: 同一 channel 的多个订阅者共享同一个 ipc.on listener;
//   当最后一个订阅者取消时, 调用 ipc.removeListener 清理, 防止内存泄漏。
// - 内存泄漏防护:
//   1) subscriber 抛错被 try/catch 隔离, 不影响其他订阅者与共享 listener;
//   2) unsubscribe 幂等, 重复调用安全;
//   3) 0 → 1 / 1 → 0 转换通过 onFirstSubscribe / onLastUnsubscribe 钩子
//      支持懒注册/注销主进程推送 (如 updater:subscribe)。
// - 单 payload 约定: Electron ipcMain.send(channel, payload) → listener (event, payload),
//   统一取 args[1] 作为 payload; 无 payload 时为 undefined (适用于 onAgentStreamEnd)。

export type Unsubscribe = () => void;
export type Subscriber<T> = (payload: T) => void;

export interface SubscribeOptions {
  /** 首个订阅者注册时调用 (0 → 1 转换)。用于懒注册主进程推送。 */
  onFirstSubscribe?: () => void;
  /** 最后一个订阅者取消时调用 (1 → 0 转换)。用于懒注销主进程推送。 */
  onLastUnsubscribe?: () => void;
}

/** ipcRenderer 的 on/removeListener 子集 (便于注入 mock 测试)。 */
export interface IpcSubscriptionTarget {
  on(channel: string, listener: (...args: any[]) => void): void;
  removeListener(channel: string, listener: (...args: any[]) => void): void;
}

interface ChannelState {
  /** 共享的 ipc listener, 将事件分发给所有 subscribers。 */
  ipcListener: (...args: any[]) => void;
  /** 当前 channel 的全部订阅者。 */
  subscribers: Set<(payload: unknown) => void>;
  onFirstSubscribe?: () => void;
  onLastUnsubscribe?: () => void;
}

/**
 * 创建一个 subscribe 函数 (基于给定的 ipc 目标)。
 *
 * 返回 { subscribe, getSubscriberCount, getActiveChannelCount }:
 * - subscribe<T>(channel, cb, opts?): 注册订阅, 返回 unsubscribe
 * - getSubscriberCount(channel): 诊断用, 返回当前订阅者数
 * - getActiveChannelCount(): 诊断用, 返回已注册 ipc.on 的 channel 数
 */
export function createSubscribe(ipc: IpcSubscriptionTarget) {
  const channels = new Map<string, ChannelState>();

  function subscribe<T>(channel: string, cb: Subscriber<T>, opts?: SubscribeOptions): Unsubscribe {
    let state = channels.get(channel);
    const wasEmpty = !state || state.subscribers.size === 0;

    if (!state) {
      // 懒订阅: 创建共享 ipc listener (首次访问该 channel)
      const ipcListener = (...args: any[]) => {
        // Electron IPC listener 签名: (event, ...payloadArgs)
        // 单 payload 约定: 取 args[1]; 无 payload 时为 undefined
        const payload: unknown = args.length > 1 ? args[1] : undefined;
        const st = channels.get(channel);
        if (!st) return;
        // 复制一份遍历, 避免迭代中 subscriber 内部增删引发问题
        const subs = Array.from(st.subscribers);
        for (const sub of subs) {
          try {
            sub(payload);
          } catch (err) {
            // 单个订阅者出错不应影响其他订阅者或共享 listener
            console.error(`[preload] subscribe "${channel}" subscriber error:`, err);
          }
        }
      };
      state = {
        ipcListener,
        subscribers: new Set(),
      };
      channels.set(channel, state);
      ipc.on(channel, ipcListener);
    }

    // 更新钩子 (同 channel 调用方应传递一致钩子; 最新调用覆盖)
    if (opts?.onFirstSubscribe) state.onFirstSubscribe = opts.onFirstSubscribe;
    if (opts?.onLastUnsubscribe) state.onLastUnsubscribe = opts.onLastUnsubscribe;

    // 注册订阅者
    state.subscribers.add(cb as (payload: unknown) => void);

    // 0 → 1 转换: 触发懒注册钩子
    if (wasEmpty && state.onFirstSubscribe) {
      try {
        state.onFirstSubscribe();
      } catch (err) {
        console.error(`[preload] subscribe "${channel}" onFirstSubscribe error:`, err);
      }
    }

    // 返回幂等的 unsubscribe
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      const st = channels.get(channel);
      if (!st) return;
      st.subscribers.delete(cb as (payload: unknown) => void);
      if (st.subscribers.size === 0) {
        // 1 → 0 转换: 触发懒注销钩子 + 移除共享 ipc listener
        if (st.onLastUnsubscribe) {
          try {
            st.onLastUnsubscribe();
          } catch (err) {
            console.error(`[preload] subscribe "${channel}" onLastUnsubscribe error:`, err);
          }
        }
        ipc.removeListener(channel, st.ipcListener);
        channels.delete(channel);
      }
    };
  }

  /** 诊断辅助: 返回指定 channel 当前的订阅者数量。 */
  function getSubscriberCount(channel: string): number {
    return channels.get(channel)?.subscribers.size ?? 0;
  }

  /** 诊断辅助: 返回当前活跃 channel 数量 (已注册 ipc.on)。 */
  function getActiveChannelCount(): number {
    return channels.size;
  }

  return { subscribe, getSubscriberCount, getActiveChannelCount };
}
