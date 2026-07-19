// dnd-tabs.tsx — 拖放排序 Tab 列表组件 (P3-9)
//
// 职责:
//   - 渲染 Tab 列表, 支持鼠标拖放重新排序
//   - 拖放完成 (顺序实际变化) 时调用 onReorder(fromIndex, toIndex)
//   - 点击 Tab 调用 onSelect(id), 关闭按钮调用 onClose(id)
//
// 设计要点:
//   - @dnd-kit/solid 可能未安装 (开发环境网络受限)。通过 SolidJS lazy() 动态
//     import("@dnd-kit/solid") 加载拖放实现; 加载失败时由外层 ErrorBoundary
//     捕获并降级为普通 (不可拖动) Tab 列表 — 应用不崩溃, 仅失去拖放能力。
//   - 受控组件: tabs 顺序由父组件持有; 拖放仅触发 onReorder 回调, 由父组件
//     更新 tabs 状态后回传 (与参考实现 titlebar-tab-strip 一致)。
//   - 纯排序逻辑 (reorderArray / isValidReorder) 抽取至 dnd-tabs-utils.ts 便于测试。
//   - 拖动源 Tab 半透明 (isDragSource), 横向排列 (role="tablist")。
//
// 依赖:
//   - @dnd-kit/solid (DragDropProvider / PointerSensor) — 动态加载, 可能缺失
//   - @dnd-kit/solid/sortable (useSortable / isSortable) — 动态加载
//   - solid-js (lazy / ErrorBoundary / Suspense / For / Show / createSignal)
//   - ./dnd-tabs-utils (纯逻辑 + DndTabItem 类型)
//
// 约束:
//   - 不修改 app.tsx; 装配由主智能体统一处理
//   - @dnd-kit/solid 缺失时不崩溃, 降级为静态列表

import {
  lazy,
  Suspense,
  ErrorBoundary,
  createSignal,
  For,
  Show,
  type JSX,
} from "solid-js"
import {
  isValidReorder,
  type DndTabItem,
} from "./dnd-tabs-utils"

// re-export 纯逻辑与类型 (调用方可从 dnd-tabs 统一导入)
export {
  reorderArray,
  isValidReorder,
  clampIndex,
  type DndTabItem,
} from "./dnd-tabs-utils"

/** DndTabs 组件属性。 */
export interface DndTabsProps {
  /** Tab 列表 (按显示顺序; 顺序由父组件控制)。 */
  readonly tabs: readonly DndTabItem[]
  /** 活动 Tab id (null / undefined 表示无活动)。 */
  readonly activeId?: string | null
  /**
   * 拖放排序完成回调。
   * 仅在顺序实际变化 (from !== to 且索引有效) 时触发;
   * 父组件据此更新 tabs 顺序。
   */
  readonly onReorder: (fromIndex: number, toIndex: number) => void
  /** 选中 Tab 回调 (点击 Tab 触发)。 */
  readonly onSelect?: (id: string) => void
  /** 关闭 Tab 回调 (点击关闭按钮触发)。 */
  readonly onClose?: (id: string) => void
}

// ─── 内部: Tab 视觉 (拖放 / 静态共用) ──────────────────────────────────

interface TabButtonProps {
  readonly tab: DndTabItem
  readonly active: boolean
  readonly dragging: boolean
  readonly onSelect: (() => void) | undefined
  readonly onClose: (() => void) | undefined
}

/** 单个 Tab 的视觉内容 (标题 + 关闭按钮)。 */
function TabButton(props: TabButtonProps): JSX.Element {
  return (
    <div
      class="dnd-tabs__item-inner"
      classList={{
        "dnd-tabs__item-inner--active": props.active,
        "dnd-tabs__item-inner--dragging": props.dragging,
      }}
      role="tab"
      aria-selected={props.active}
      onClick={() => props.onSelect?.()}
    >
      <span class="dnd-tabs__item-title">{props.tab.title}</span>
      <Show when={props.onClose}>
        {(onClose) => (
          <button
            type="button"
            class="dnd-tabs__item-close"
            aria-label="关闭标签页"
            onClick={(e) => {
              e.stopPropagation()
              onClose()()
            }}
          >
            ×
          </button>
        )}
      </Show>
    </div>
  )
}

// ─── 内部: 拖放实现 (动态加载 @dnd-kit/solid) ──────────────────────────
//
// lazy() 在首次渲染时动态 import @dnd-kit/solid; 包未安装时 import 抛错,
// 由外层 ErrorBoundary 捕获并降级为 StaticTabList。Suspense 在加载期间
// 先渲染静态列表 (fallback), 避免空白。

interface DraggableListProps {
  readonly tabs: readonly DndTabItem[]
  readonly activeId: string | null
  readonly onSelect: ((id: string) => void) | undefined
  readonly onClose: ((id: string) => void) | undefined
  readonly onReorder: (fromIndex: number, toIndex: number) => void
}

/**
 * 拖放 Tab 列表 — 动态加载 @dnd-kit/solid。
 *
 * 加载成功: DragDropProvider + useSortable 实现拖放排序;
 * 加载失败: 由 DndTabs 外层 ErrorBoundary 降级为 StaticTabList。
 */
const DraggableTabList = lazy(async () => {
  const { DragDropProvider, PointerSensor } = await import("@dnd-kit/solid")
  const { useSortable, isSortable } = await import("@dnd-kit/solid/sortable")

  /** 可排序的单个 Tab 项。 */
  function SortableTabItem(props: {
    tab: DndTabItem
    index: () => number
    active: boolean
    onSelect: ((id: string) => void) | undefined
    onClose: ((id: string) => void) | undefined
  }): JSX.Element {
    const sortable = useSortable({
      get id() {
        return props.tab.id
      },
      get index() {
        return props.index()
      },
    })
    return (
      <div
        ref={sortable.ref}
        class="dnd-tabs__item"
        classList={{ "dnd-tabs__item--drag-source": sortable.isDragSource() }}
      >
        <TabButton
          tab={props.tab}
          active={props.active}
          dragging={sortable.isDragSource()}
          onSelect={props.onSelect ? () => props.onSelect!(props.tab.id) : undefined}
          onClose={props.onClose ? () => props.onClose!(props.tab.id) : undefined}
        />
      </div>
    )
  }

  function DraggableList(props: DraggableListProps): JSX.Element {
    const handleDragEnd = (event: {
      canceled?: boolean
      operation?: {
        source?:
          | {
              readonly id: unknown
              readonly initialIndex?: number
              readonly index?: number
            }
          | null
      }
    }): void => {
      const source = event.operation?.source
      if (!source || event.canceled) return
      if (!isSortable(source)) return
      const { initialIndex, index } = source
      if (!isValidReorder(initialIndex, index, props.tabs.length)) return
      props.onReorder(initialIndex, index)
    }

    return (
      <DragDropProvider
        sensors={[PointerSensor.configure({})]}
        onDragEnd={handleDragEnd}
      >
        <div class="dnd-tabs__list" role="tablist">
          <For each={props.tabs}>
            {(tab, index) => (
              <SortableTabItem
                tab={tab}
                index={index}
                active={props.activeId === tab.id}
                onSelect={props.onSelect}
                onClose={props.onClose}
              />
            )}
          </For>
        </div>
      </DragDropProvider>
    )
  }

  return { default: DraggableList }
})

// ─── 内部: 静态 Tab 列表 (降级 / 加载占位) ────────────────────────────

/** 静态 (不可拖动) Tab 列表 — @dnd-kit/solid 缺失或加载中时使用。 */
function StaticTabList(props: DraggableListProps): JSX.Element {
  return (
    <div class="dnd-tabs__list dnd-tabs__list--static" role="tablist">
      <For each={props.tabs}>
        {(tab) => (
          <div class="dnd-tabs__item">
            <TabButton
              tab={tab}
              active={props.activeId === tab.id}
              dragging={false}
              onSelect={props.onSelect ? () => props.onSelect!(tab.id) : undefined}
              onClose={props.onClose ? () => props.onClose!(tab.id) : undefined}
            />
          </div>
        )}
      </For>
    </div>
  )
}

// ─── DndTabs 主组件 ───────────────────────────────────────────────────

/**
 * 拖放排序 Tab 列表。
 *
 * 优先用 @dnd-kit/solid 实现拖放; 包未安装时自动降级为静态列表 (不崩溃)。
 *
 * 受控用法:
 * ```tsx
 * const [tabs, setTabs] = createSignal(items)
 * <DndTabs
 *   tabs={tabs()}
 *   activeId={active()}
 *   onReorder={(from, to) => setTabs(reorderArray(tabs(), from, to))}
 *   onSelect={(id) => setActive(id)}
 *   onClose={(id) => closeTab(id)}
 * />
 * ```
 */
export function DndTabs(props: DndTabsProps): JSX.Element {
  // activeId 归一化: undefined → null (便于 DraggableListProps 类型)
  const activeId = (): string | null => props.activeId ?? null

  const listProps = (): DraggableListProps => ({
    get tabs() {
      return props.tabs
    },
    get activeId() {
      return activeId()
    },
    get onSelect() {
      return props.onSelect
    },
    get onClose() {
      return props.onClose
    },
    get onReorder() {
      return props.onReorder
    },
  })

  return (
    <div class="dnd-tabs">
      <ErrorBoundary fallback={() => <StaticTabList {...listProps()} />}>
        <Suspense fallback={<StaticTabList {...listProps()} />}>
          <DraggableTabList {...listProps()} />
        </Suspense>
      </ErrorBoundary>
    </div>
  )
}
