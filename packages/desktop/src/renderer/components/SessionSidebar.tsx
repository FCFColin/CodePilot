// components/SessionSidebar.tsx — 会话侧边栏 (P1-7)
//
// 设计:
//   - 顶部 "新建会话" 按钮 (调用 createSession)
//   - 会话列表 (For each over sessions):
//     - 点击会话项 → 切换活动会话 (selectSession)
//     - 当前活动会话高亮
//     - 删除按钮 → window.confirm 确认 → deleteSession
//     - 双击标题 → 进入编辑模式 (input → Enter/blur 提交 renameSession, Escape 取消)
//     - 显示标题 (截断) + 更新时间
//   - 空状态提示
//
// 依赖: P1-7.2 (Session Provider)
// 参考: spec.md §会话侧边栏 Requirement (line 150-173)

import { createSignal, For, Show, type JSX } from "solid-js"
import { useSession } from "../context/Session"

/** 标题最大显示长度 (超出截断 + 省略号) */
const TITLE_MAX_LENGTH = 40

export function SessionSidebar(): JSX.Element {
  const session = useSession()
  // 当前编辑中的会话 ID (null 表示非编辑模式)
  const [editingId, setEditingId] = createSignal<string | null>(null)
  // 编辑框中的草稿标题
  const [draftTitle, setDraftTitle] = createSignal("")

  function startEdit(id: string, currentTitle: string): void {
    setEditingId(id)
    setDraftTitle(currentTitle)
  }

  function cancelEdit(): void {
    setEditingId(null)
    setDraftTitle("")
  }

  async function commitEdit(id: string): Promise<void> {
    const title = draftTitle().trim()
    setEditingId(null)
    setDraftTitle("")
    if (title.length === 0) return
    await session.renameSession(id, title)
  }

  async function handleCreate(): Promise<void> {
    await session.createSession()
  }

  async function handleDelete(id: string, title: string): Promise<void> {
    const ok = window.confirm(`确定删除会话 "${title}" 吗?\n此操作不可撤销。`)
    if (!ok) return
    await session.deleteSession(id)
  }

  return (
    <aside class="session-sidebar" aria-label="会话列表">
      <div class="session-sidebar__header">
        <h2 class="session-sidebar__title">会话</h2>
        <button
          class="session-sidebar__new-btn"
          onClick={handleCreate}
          aria-label="新建会话"
        >
          + 新建
        </button>
      </div>

      <div class="session-sidebar__list" role="list">
        <Show when={session.sessions().length === 0} fallback={null}>
          <div class="session-sidebar__empty">
            <p class="session-sidebar__empty-text">暂无会话</p>
            <p class="session-sidebar__empty-hint">点击"新建"创建第一个会话</p>
          </div>
        </Show>

        <For each={session.sessions()}>
          {(s) => {
            const isActive = () => session.currentSessionId() === s.id
            const isEditing = () => editingId() === s.id
            return (
              <div
                class="session-sidebar__item"
                classList={{ "session-sidebar__item--active": isActive() }}
                role="listitem"
              >
                <Show
                  when={isEditing()}
                  fallback={
                    <div
                      class="session-sidebar__item-main"
                      onClick={() => session.selectSession(s.id)}
                      onDblClick={() => startEdit(s.id, s.title)}
                    >
                      <div class="session-sidebar__item-title" title={s.title}>
                        {truncate(s.title)}
                      </div>
                      <Show when={s.updatedAt} fallback={null}>
                        <div class="session-sidebar__item-time">
                          {formatUpdatedAt(s.updatedAt)}
                        </div>
                      </Show>
                    </div>
                  }
                >
                  <input
                    class="session-sidebar__edit-input"
                    value={draftTitle()}
                    onInput={(e) => setDraftTitle(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        void commitEdit(s.id)
                      } else if (e.key === "Escape") {
                        e.preventDefault()
                        cancelEdit()
                      }
                    }}
                    onBlur={() => void commitEdit(s.id)}
                    ref={(el) => {
                      el.focus()
                      el.select()
                    }}
                    aria-label="编辑会话标题"
                  />
                </Show>

                <Show when={!isEditing()} fallback={null}>
                  <button
                    class="session-sidebar__del-btn"
                    onClick={() => void handleDelete(s.id, s.title)}
                    aria-label={`删除会话 ${s.title}`}
                    title="删除会话"
                  >
                    ×
                  </button>
                </Show>
              </div>
            )
          }}
        </For>
      </div>
    </aside>
  )
}

/** 截断过长标题 */
function truncate(title: string): string {
  return title.length > TITLE_MAX_LENGTH
    ? `${title.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : title
}

/** 格式化更新时间: 同天显示 HH:MM, 否则显示 MM-DD HH:MM */
function formatUpdatedAt(v?: number | string): string {
  if (!v) return ""
  const t = typeof v === "number" ? v : Date.parse(v)
  if (Number.isNaN(t)) return ""
  const d = new Date(t)
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  const pad = (n: number) => n.toString().padStart(2, "0")
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
