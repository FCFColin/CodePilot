// pages/home.tsx — 首页骨架 (P1-4)
//
// 职责:
//   - 欢迎信息 + 平台种类展示
//   - 最近会话列表 (通过 useSession, 点击跳转到 /session/:id)
//   - 快速操作 (新建会话 / 查看 Provider 配置 — 后者 P1-8 实现)

import { For, Show, type JSX } from "solid-js"
import { A, useNavigate } from "@solidjs/router"
import { usePlatform, useSession } from "../context"

/**
 * 首页 — 欢迎信息 + 最近会话 + 快速操作。
 */
export function HomePage(): JSX.Element {
  const platform = usePlatform()
  const session = useSession()
  const navigate = useNavigate()

  const recent = () => session.sessions().slice(0, 5)

  return (
    <section class="home-page" aria-label="首页">
      <header class="home-page__hero">
        <h1 class="home-page__title">CodePilot IDE</h1>
        <p class="home-page__subtitle">
          欢迎使用 CodePilot — 当前平台: {platform.kind}
        </p>
      </header>

      <div class="home-page__actions">
        <button
          class="home-page__action"
          onClick={() => {
            void session.createSession().then(() => {
              const id = session.currentSessionId()
              if (id) navigate(`/session/${id}`)
            })
          }}
        >
          + 新建会话
        </button>
        {/* P1-8: Provider 配置入口 */}
      </div>

      <section class="home-page__recent" aria-label="最近会话">
        <h2 class="home-page__section-title">最近会话</h2>
        <Show
          when={recent().length > 0}
          fallback={<p class="home-page__empty">暂无会话, 点击上方按钮开始。</p>}
        >
          <ul class="home-page__list" role="list">
            <For each={recent()}>
              {(s) => (
                <li>
                  <A
                    href={`/session/${s.id}`}
                    class="home-page__session-item"
                  >
                    <span class="home-page__session-title">{s.title}</span>
                    <Show when={s.updatedAt}>
                      <time class="home-page__session-time">
                        {new Date(
                          typeof s.updatedAt === "number"
                            ? s.updatedAt
                            : Date.parse(s.updatedAt ?? ""),
                        ).toLocaleString()}
                      </time>
                    </Show>
                  </A>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </section>
  )
}
