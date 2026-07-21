// components/Onboarding.tsx — 首次启动引导
//
// 从 desktop/renderer/components/Onboarding.tsx 迁移至 @codepilot/app。
// 改用 app 包的 usePlatform (PlatformAPI) 而非直接读 window.api。

import { Show, createSignal, type JSX } from 'solid-js';
import { usePlatform } from '../context';
import { ProviderConfig } from './ProviderConfig';

const STEPS = ['welcome', 'workdir', 'provider', 'done'] as const;
type Step = (typeof STEPS)[number];

const STEP_LABELS: Record<Step, string> = {
  welcome: '欢迎',
  workdir: '选择工作目录',
  provider: '配置 Provider',
  done: '完成',
};

interface OnboardingProps {
  readonly onComplete: () => void;
}

export function Onboarding(props: OnboardingProps): JSX.Element {
  const platform = usePlatform();
  const [step, setStep] = createSignal<Step>('welcome');
  const [workDir, setWorkDir] = createSignal<string | null>(null);
  const [picking, setPicking] = createSignal(false);
  const [pickError, setPickError] = createSignal<string | null>(null);
  const [showProviderConfig, setShowProviderConfig] = createSignal(false);
  const [finishing, setFinishing] = createSignal(false);

  const stepIndex = () => STEPS.indexOf(step()) + 1;
  const totalSteps = STEPS.length;

  function next() {
    const idx = STEPS.indexOf(step());
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1]);
  }

  function prev() {
    const idx = STEPS.indexOf(step());
    if (idx > 0) setStep(STEPS[idx - 1]);
  }

  async function pickDirectory() {
    setPicking(true);
    setPickError(null);
    try {
      const result = await platform.api.openDirectoryPicker!({ title: '选择工作目录' });
      const dirPath = Array.isArray(result) ? result[0] : result;
      if (dirPath && typeof dirPath === 'string') {
        setWorkDir(dirPath);
      }
    } catch (err) {
      setPickError(err instanceof Error ? err.message : String(err));
    } finally {
      setPicking(false);
    }
  }

  async function finish() {
    setFinishing(true);
    try {
      await platform.api.storeSet('onboarding', 'completed', 'true');
    } catch {
      // 持久化失败仍允许进入主界面
    } finally {
      setFinishing(false);
      props.onComplete();
    }
  }

  return (
    <>
      <div class="onboarding-overlay" role="dialog" aria-modal="true" aria-label="首次启动引导">
        <div class="onboarding">
          <div class="onboarding__progress">
            <div class="onboarding__progress-head">
              <span class="onboarding__progress-text">
                步骤 {stepIndex()} / {totalSteps}
              </span>
              <span class="onboarding__progress-label">{STEP_LABELS[step()]}</span>
            </div>
            <div class="onboarding__progress-bar">
              <div
                class="onboarding__progress-fill"
                style={{ width: `${(stepIndex() / totalSteps) * 100}%` }}
              />
            </div>
          </div>
          <div class="onboarding__body">
            <Show when={step() === 'welcome'}>
              <div class="onboarding__step onboarding__step--center">
                <div class="onboarding__logo" aria-hidden="true">
                  ⚡
                </div>
                <h2 class="onboarding__title">欢迎使用 CodePilot IDE</h2>
                <p class="onboarding__desc">
                  CodePilot 是一个由 AI
                  驱动的编码智能体开发环境。接下来将通过几个简单步骤完成初始配置。
                </p>
              </div>
            </Show>
            <Show when={step() === 'workdir'}>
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
                  {picking() ? '选择中…' : '选择目录'}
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
                <p class="onboarding__hint">可跳过此步骤, 之后在「文件树」面板中再选择。</p>
              </div>
            </Show>
            <Show when={step() === 'provider'}>
              <div class="onboarding__step">
                <h2 class="onboarding__title">配置 Provider</h2>
                <p class="onboarding__desc">
                  配置 AI 模型 Provider (如 OpenAI / Anthropic), 或保持默认稍后配置。
                </p>
                <button class="onboarding__pick-btn" onClick={() => setShowProviderConfig(true)}>
                  打开 Provider 配置
                </button>
                <p class="onboarding__hint">
                  可跳过此步骤, 之后通过顶部「Provider 配置」按钮再设置。
                </p>
              </div>
            </Show>
            <Show when={step() === 'done'}>
              <div class="onboarding__step onboarding__step--center">
                <div class="onboarding__logo onboarding__logo--done" aria-hidden="true">
                  ✓
                </div>
                <h2 class="onboarding__title">配置完成</h2>
                <p class="onboarding__desc">一切就绪! 点击下方按钮开始使用 CodePilot IDE。</p>
              </div>
            </Show>
          </div>
          <div class="onboarding__footer">
            <button
              class="onboarding__btn onboarding__btn--ghost"
              onClick={() => void finish()}
              disabled={finishing()}
            >
              {finishing() ? '处理中…' : '跳过'}
            </button>
            <div class="onboarding__footer-right">
              <Show when={step() !== 'welcome'}>
                <button
                  class="onboarding__btn onboarding__btn--ghost"
                  onClick={prev}
                  disabled={finishing()}
                >
                  上一步
                </button>
              </Show>
              <Show when={step() !== 'done'}>
                <button
                  class="onboarding__btn onboarding__btn--primary"
                  onClick={next}
                  disabled={finishing()}
                >
                  下一步
                </button>
              </Show>
              <Show when={step() === 'done'}>
                <button
                  class="onboarding__btn onboarding__btn--primary"
                  onClick={() => void finish()}
                  disabled={finishing()}
                >
                  {finishing() ? '处理中…' : '开始使用'}
                </button>
              </Show>
            </div>
          </div>
        </div>
      </div>
      <Show when={showProviderConfig()}>
        <ProviderConfig onClose={() => setShowProviderConfig(false)} />
      </Show>
    </>
  );
}
