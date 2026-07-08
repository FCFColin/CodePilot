// components/Onboarding.tsx — 首次启动引导 (P1-10)
//
// 设计:
//   - 由 App.tsx 在 sidecar 就绪后检查 storeGet("onboarding", "completed")
//   - 未完成 (返回非 "true") 时渲染本组件作为覆盖层
//   - 4 步流程: 1.欢迎 2.选择工作目录 3.配置 Provider 4.完成
//   - 顶部进度指示器 (1/4 ~ 4/4) + 步骤标题
//   - 可跳过 (skip) 直接完成; 完成后 storeSet("onboarding", "completed", "true")
//   - Provider 配置以弹窗形式嵌入 (复用 ProviderConfig, z-index 1000 高于本层 900)
//
// 优雅降级:
//   - openDirectoryPicker 失败/取消: 显示错误或保持空, 不阻塞下一步
//   - storeSet 持久化失败: 仍调用 onComplete 进入主界面 (避免阻塞用户)
//
// 参考: tasks.md P1-10.1

import { Show, createSignal, type JSX } from "solid-js"
import { usePlatform } from "../context/Platform"
import { ProviderConfig } from "./ProviderConfig"

// ---------------------------------------------------------------------------
// 步骤定义
// ---------------------------------------------------------------------------

const STEPS = ["welcome", "workdir", "provider", "done"] as const
type Step = (typeof STEPS)[number]

const STEP_LABELS: Record<Step, string> = {
  welcome: "欢迎",
  workdir: "选择工作目录",
  provider: "配置 Provider",
  done: "完成",
}

// ---------------------------------------------------------------------------
// Onboarding — 首次启动引导覆盖层
// ---------------------------------------------------------------------------

interface OnboardingProps {
  /** 完成引导 (含跳过) 后回调, 由父组件隐藏覆盖层 */
  readonly onComplete: () => void
}

export function Onboarding(props: OnboardingProps): JSX.Element {
  const platform = usePlatform()
  const [step, setStep] = createSignal<Step>("welcome")
  const [workDir, setWorkDir] = createSignal<string | null>(null)
  const [picking, setPicking] = createSignal(false)
  const [pickError, setPickError] = createSignal<string | null>(null)
  const [showProviderConfig, setShowProviderConfig] = createSignal(false)
  const [finishing, setFinishing] = createSignal(false)

  const stepIndex = () => STEPS.indexOf(step()) + 1
  const totalSteps = STEPS.length

  function next() {
    const idx = STEPS.indexOf(step())
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1])
  }

  function prev() {
    const idx = STEPS.indexOf(step())
    if (idx > 0) setStep(STEPS[idx - 1])
  }

  async function pickDirectory() {
    setPicking(true)
    setPickError(null)
    try {
      const result = await platform.api.openDirectoryPicker({
        title: "选择工作目录",
      })
      const dirPath = Array.isArray(result) ? result[0] : result
      if (dirPath && typeof dirPath === "string") {
        setWorkDir(dirPath)
      }
      // 用户取消时不报错, 保持已有选择
    } catch (err) {
      setPickError(err instanceof Error ? err.message : String(err))
    } finally {
      setPicking(false)
    }
  }

  /** 持久化完成状态并通知父组件关闭覆盖层。持久化失败不阻塞进入主界面。 */
  async function finish() {
    setFinishing(true)
    try {
      await platform.api.storeSet("onboarding", "completed", "true")
    } catch {
      // 持久化失败仍允许进入主界面, 下次启动会再次显示引导
    } finally {
      setFinishing(false)
      props.onComplete()
    }
  }

  return (
    <>
      <div
        class="onboarding-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="首次启动引导"
      >
        <div class="onboarding">
          {/* 进度指示器 */}
          <div class="onboarding__progress">
            <div class="onboarding__progress-head">
              <span class="onboarding__progress-text">
                步骤 {stepIndex()} / {totalSteps}
              </span>
              <span class="onboarding__progress-label">
                {STEP_LABELS[step()]}
              </span>
            </div>
            <div class="onboarding__progress-bar">
              <div
                class="onboarding__progress-fill"
                style={{ width: `${(stepIndex() / totalSteps) * 100}%` }}
              />
            </div>
          </div>

          {/* 步骤内容 */}
          <div class="onboarding__body">
            <Show when={step() === "welcome"}>
              <div class="onboarding__step onboarding__step--center">
                <div class="onboarding__logo" aria-hidden="true">
                  ⚡
                </div>
                <h2 class="onboarding__title">欢迎使用 CodePilot IDE</h2>
                <p class="onboarding__desc">
                  CodePilot 是一个由 AI 驱动的编码智能体开发环境。
                  接下来将通过几个简单步骤完成初始配置。
                </p>
              </div>
            </Show>

            <Show when={step() === "workdir"}>
              <div class="onboarding__step">
                <h2 class="onboarding__title">选择工作目录</h2>
                <p class="onboarding__desc">
                  选择一个目录作为你的工作区, CodePilot 将在此目录下读写文件、执行命令。
                </p>
                <button
                  class="onboarding__pick-btn"
                  disabled={picking()}
                  onClick={() => void pickDirectory()}
                >
                  {picking() ? "选择中…" : "选择目录"}
                </button>
                <Show when={workDir()}>
                  <div class="onboarding__workdir">
                    <span class="onboarding__workdir-icon" aria-hidden="true">
                      📁
                    </span>
                    <span class="onboarding__workdir-path">{workDir()}</span>
                  </div>
                </Show>
                <Show when={pickError()}>
                  <div class="onboarding__error">{pickError()}</div>
                </Show>
                <p class="onboarding__hint">
                  可跳过此步骤, 之后在「文件树」面板中再选择。
                </p>
              </div>
            </Show>

            <Show when={step() === "provider"}>
              <div class="onboarding__step">
                <h2 class="onboarding__title">配置 Provider</h2>
                <p class="onboarding__desc">
                  配置 AI 模型 Provider (如 OpenAI / Anthropic),
                  或保持默认稍后配置。
                </p>
                <button
                  class="onboarding__pick-btn"
                  onClick={() => setShowProviderConfig(true)}
                >
                  打开 Provider 配置
                </button>
                <p class="onboarding__hint">
                  可跳过此步骤, 之后通过顶部「Provider 配置」按钮再设置。
                </p>
              </div>
            </Show>

            <Show when={step() === "done"}>
              <div class="onboarding__step onboarding__step--center">
                <div class="onboarding__logo onboarding__logo--done" aria-hidden="true">
                  ✓
                </div>
                <h2 class="onboarding__title">配置完成</h2>
                <p class="onboarding__desc">
                  一切就绪! 点击下方按钮开始使用 CodePilot IDE。
                </p>
              </div>
            </Show>
          </div>

          {/* 底部操作栏 */}
          <div class="onboarding__footer">
            <button
              class="onboarding__btn onboarding__btn--ghost"
              onClick={() => void finish()}
              disabled={finishing()}
            >
              {finishing() ? "处理中…" : "跳过"}
            </button>
            <div class="onboarding__footer-right">
              <Show when={step() !== "welcome"}>
                <button
                  class="onboarding__btn onboarding__btn--ghost"
                  onClick={prev}
                  disabled={finishing()}
                >
                  上一步
                </button>
              </Show>
              <Show when={step() !== "done"}>
                <button
                  class="onboarding__btn onboarding__btn--primary"
                  onClick={next}
                  disabled={finishing()}
                >
                  下一步
                </button>
              </Show>
              <Show when={step() === "done"}>
                <button
                  class="onboarding__btn onboarding__btn--primary"
                  onClick={() => void finish()}
                  disabled={finishing()}
                >
                  {finishing() ? "处理中…" : "开始使用"}
                </button>
              </Show>
            </div>
          </div>
        </div>
      </div>

      {/* Provider 配置弹窗 (作为兄弟节点渲染, z-index 1000 高于 onboarding 900) */}
      <Show when={showProviderConfig()}>
        <ProviderConfig onClose={() => setShowProviderConfig(false)} />
      </Show>
    </>
  )
}
