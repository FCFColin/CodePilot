// types/dnd-kit-solid.d.ts — @dnd-kit/solid 类型回退声明 (P3-9)
//
// 背景: @dnd-kit/solid 已加入 package.json dependencies, 但当前开发环境
// 网络受限, 包可能未安装。此声明提供最小类型信息使 tsc --noEmit (lint) 通过,
// 并让 dnd-tabs.tsx 中的动态 import("@dnd-kit/solid") 获得类型支持。
//
// 当包实际安装后 (生产/CI 环境), 真实类型优先; 此声明可安全保留或删除。
// 仅声明 app 包实际使用的 API (DragDropProvider / PointerSensor /
// useSortable / isSortable); 其他 API 留待后续按需补充。
//
// 类型参照 @dnd-kit/solid 0.5.0 实际用法 (参考实现见本地 .reference/opencode/
// packages/app/src/components/titlebar-tab-strip.tsx，未入库，见 .gitignore)。

declare module '@dnd-kit/solid' {
  import type { JSX } from 'solid-js';

  /**
   * 拖放事件 — onDragStart / onDragEnd 回调参数的最小子集。
   *
   * operation.source 在 onDragEnd 中携带拖动源信息:
   *   - id: 可拖元素 id (对应 useSortable 的 id)
   *   - initialIndex: 拖动开始时的索引
   *   - index: 拖动结束时的索引 (目标位置)
   */
  export interface DndDragEvent {
    readonly canceled?: boolean;
    readonly operation?: {
      readonly source?: {
        readonly id: unknown;
        readonly element?: HTMLElement | null;
        readonly initialIndex?: number;
        readonly index?: number;
      } | null;
    };
  }

  /** DragDropProvider 组件属性。 */
  export interface DragDropProviderProps {
    /** 传感器列表 (如 PointerSensor.configure(...) 的返回值)。 */
    readonly sensors?: readonly unknown[];
    /** 修饰符 (如 RestrictToHorizontalAxis, 可选)。 */
    readonly modifiers?: readonly unknown[];
    /** 插件工厂 (在默认插件基础上增删, 可选)。 */
    readonly plugins?: (defaults: readonly unknown[]) => readonly unknown[];
    readonly onDragStart?: (event: DndDragEvent) => void;
    readonly onDragEnd?: (event: DndDragEvent) => void;
    readonly children?: JSX.Element;
  }

  /**
   * DragDropProvider — 拖放上下文提供者。
   * 包裹可拖放区域, 配合 @dnd-kit/solid/sortable 的 useSortable 使用。
   */
  export function DragDropProvider(props: DragDropProviderProps): JSX.Element;

  /**
   * PointerSensor — 指针 (鼠标/触摸) 拖动传感器。
   * configure() 返回传感器描述符, 传入 DragDropProvider 的 sensors。
   */
  export const PointerSensor: {
    configure(options?: unknown): unknown;
  };
}

declare module '@dnd-kit/solid/sortable' {
  /** useSortable 配置。 */
  export interface UseSortableOptions {
    /** 可拖元素唯一 id (对应 Tab id)。 */
    readonly id: string;
    /** 元素在列表中的索引 (拖放重排依据)。 */
    readonly index: number;
  }

  /** useSortable 返回值。 */
  export interface SortableReturn {
    /**
     * 绑定到可拖元素的 ref setter。
     * 用法: <div ref={sortable.ref} />
     */
    readonly ref: (el: HTMLElement) => void;
    /** 当前元素是否为拖动源 (用于半透明等视觉反馈)。 */
    readonly isDragSource: () => boolean;
  }

  /**
   * useSortable — 将元素注册为可排序拖放项。
   * 必须在 DragDropProvider 内部调用。
   */
  export function useSortable(options: UseSortableOptions): SortableReturn;

  /**
   * 类型守卫: 判断拖动源是否为 sortable 项。
   * 为 true 时 source 包含 initialIndex / index (number)。
   */
  export function isSortable(
    source: unknown,
  ): source is { readonly initialIndex: number; readonly index: number };
}
