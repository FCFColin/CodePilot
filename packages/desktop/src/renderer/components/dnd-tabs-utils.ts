// dnd-tabs-utils.ts — DndTabs 拖放排序纯逻辑 (P3-9)
//
// 职责:
//   - reorderArray: 数组元素移动 (from → to), 语义等价 @dnd-kit/helpers arrayMove
//   - isValidReorder: 校验 from/to 索引有效且非同一位置 (决定是否触发 onReorder)
//   - clampIndex: 索引边界约束
//   - DndTabItem: DndTabs 渲染所需的最小 Tab 字段
//
// 为何独立成 .ts (而非放在 .tsx):
//   - dnd-tabs.tsx 动态 import @dnd-kit/solid, 包未安装 / 无 DOM 环境下无法加载,
//     无法在 bun test 直接测试组件。遵循项目既有约定 (command-palette-utils.ts /
//     dialog-utils.ts) — 纯逻辑独立 .ts 以便测试。
//   - 此文件零运行时依赖 (仅 TS 类型), 可在 bun test 直接导入。

/** Tab 项 (DndTabs 渲染所需的最小字段)。 */
export interface DndTabItem {
  /** Tab 唯一 id (拖放排序标识)。 */
  readonly id: string
  /** 显示标题。 */
  readonly title: string
}

/**
 * 移动数组元素: 从 fromIndex 移除并插入到 toIndex 位置。
 *
 * 语义等价 @dnd-kit/helpers 的 arrayMove — 拖放排序的标准语义:
 * 拖起元素从原位置拔出, 插入到目标位置, 其余元素顺移。
 *
 * - from === to 时返回原数组副本 (无变化)
 * - 索引越界时返回原数组副本 (防御, 不抛错)
 * - 不修改原数组 (返回新数组)
 *
 * @example
 *   reorderArray(["A","B","C","D"], 1, 3) // ["A","C","D","B"]  (B 拖到末尾)
 *   reorderArray(["A","B","C","D"], 3, 0) // ["D","A","B","C"]  (D 拖到首位)
 *   reorderArray(["A","B","C","D"], 0, 1) // ["B","A","C","D"]  (A 右移一位)
 */
export function reorderArray<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (items.length === 0) return [...items]
  if (fromIndex === toIndex) return [...items]
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length
  ) {
    return [...items]
  }
  const next = [...items]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved!)
  return next
}

/**
 * 校验重排序操作是否有效 (是否应触发 onReorder)。
 *
 * - from/to 均在 [0, length) 范围内
 * - from !== to (同一位置无需重排)
 * - length > 0
 */
export function isValidReorder(
  fromIndex: number,
  toIndex: number,
  length: number,
): boolean {
  if (length <= 0) return false
  if (fromIndex === toIndex) return false
  if (fromIndex < 0 || fromIndex >= length) return false
  if (toIndex < 0 || toIndex >= length) return false
  return true
}

/**
 * 将索引约束到 [0, length-1] 范围。
 * - length <= 0 时返回 0
 * - 负数夹紧到 0, 越界夹紧到 length-1
 */
export function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0
  if (index < 0) return 0
  if (index >= length) return length - 1
  return index
}
