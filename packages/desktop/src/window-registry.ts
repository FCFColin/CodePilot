// @codepilot/desktop - 窗口注册表 (纯逻辑, 无 electron 依赖, 可单测)
//
// 参考: OpenCode packages/desktop/src/main/window-registry.ts
// 设计: 跟踪打开的窗口 + 持久化窗口 ID 列表, 用于应用启动时恢复窗口。
//   - 不依赖 electron, 接收泛型 W (实际为 BrowserWindow)
//   - persistence 接口注入, 便于测试 (mock store)

export interface WindowRegistryPersistence {
  read: () => unknown;
  write: (ids: string[]) => void;
  cleanup: (id: string) => void;
}

export interface WindowRegistry<W> {
  persisted: () => string[];
  setQuitting: (value?: boolean) => void;
  register: (id: string, window: W) => void;
  focused: (id: string) => void;
  lastFocused: () => W | undefined;
  closed: (id: string) => void;
}

/**
 * 创建窗口注册表。
 *
 * 持久化策略:
 *   - register: 新窗口 ID 加入持久化列表
 *   - closed (非退出): 从持久化列表移除 + cleanup (用户主动关闭)
 *   - closed (退出或最后窗口): 保留 ID, 下次启动恢复 (避免数据丢失)
 *   - setQuitting(true): 标记退出, 所有 closed 调用都保留 ID
 */
export function createWindowRegistry<W>(persistence: WindowRegistryPersistence): WindowRegistry<W> {
  const windows = new Map<string, W>();
  let quitting = false;
  let lastFocusedID: string | undefined;

  const persisted = (): string[] => {
    const value = persistence.read();
    if (!Array.isArray(value)) return [];
    return value.filter((id): id is string => typeof id === 'string' && id.length > 0);
  };

  return {
    persisted,
    setQuitting(value = true) {
      quitting = value;
    },
    register(id: string, window: W) {
      windows.set(id, window);
      const ids = persisted();
      if (!ids.includes(id)) persistence.write([...ids, id]);
    },
    focused(id: string) {
      lastFocusedID = id;
    },
    lastFocused() {
      if (!lastFocusedID) return undefined;
      return windows.get(lastFocusedID);
    },
    closed(id: string) {
      windows.delete(id);
      if (lastFocusedID === id) lastFocusedID = windows.keys().next().value;
      // Only a deliberate close (app keeps running with other windows open)
      // forgets a window. Closing the last window quits the app and fires
      // `closed` before `before-quit`, so treat it as a quit and keep the id
      // for restore on next launch.
      if (quitting || windows.size === 0) return;
      persistence.write(persisted().filter((item) => item !== id));
      persistence.cleanup(id);
    },
  };
}
