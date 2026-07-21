// components/StartupLoading.tsx - 启动加载指示器
// 设计: 启动期间显示 Logo + Spinner + 加载提示 (SDK 连接 / 配置加载 / Session 恢复)
//

import { Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { useTheme } from './context';
import { Spinner, SPINNER_FRAMES, SPINNER_INTERVAL_MS } from './Spinner';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 默认加载阶段 (按顺序) */
export const STARTUP_STAGES = [
  'Initializing TUI...',
  'Loading config...',
  'Connecting to SDK...',
  'Restoring session...',
  'Ready.',
] as const;

/** 每阶段默认停留时间 (ms) */
export const STARTUP_STAGE_INTERVAL_MS = 200;

// ---------------------------------------------------------------------------
// StartupLoading 组件
// ---------------------------------------------------------------------------

export interface StartupLoadingProps {
  /** 加载阶段列表 (默认 STARTUP_STAGES) */
  readonly stages?: ReadonlyArray<string>;
  /** 每阶段停留时间 (默认 200ms) */
  readonly intervalMs?: number;
  /** 自定义 Logo (默认不显示) */
  readonly showLogo?: boolean;
  /** 完成回调 */
  readonly onComplete?: () => void;
}

export function StartupLoading(props: StartupLoadingProps = {}) {
  const theme = useTheme();
  const stages = () => props.stages ?? STARTUP_STAGES;
  const intervalMs = () => props.intervalMs ?? STARTUP_STAGE_INTERVAL_MS;
  const [stageIdx, setStageIdx] = createSignal(0);

  let timer: ReturnType<typeof setInterval> | undefined;
  onMount(() => {
    timer = setInterval(() => {
      const next = stageIdx() + 1;
      if (next >= stages().length) {
        if (timer) clearInterval(timer);
        timer = undefined;
        props.onComplete?.();
        return;
      }
      setStageIdx(next);
    }, intervalMs());
  });

  onCleanup(() => {
    if (timer) clearInterval(timer);
  });

  const currentStage = createMemo(() => stages()[stageIdx()] ?? '');
  const isComplete = createMemo(() => stageIdx() >= stages().length - 1);

  return (
    <box flexDirection="column" padding={1}>
      <Show when={props.showLogo}>
        <text fg={theme.colors().primary}>CodePilot</text>
      </Show>
      <Show when={!isComplete()} fallback={<text fg={theme.colors().success}>✓ {currentStage()}</text>}>
        <Spinner label={currentStage()} color={theme.colors().primary} />
      </Show>
    </box>
  );
}

// ---------------------------------------------------------------------------
// 控制器 (用于测试, 不依赖 SolidJS mount 周期)
// ---------------------------------------------------------------------------

export interface StartupLoadingController {
  readonly stageIdx: () => number;
  readonly currentStage: () => string;
  readonly isComplete: () => boolean;
  readonly stages: () => ReadonlyArray<string>;
  readonly advance: () => void;
  readonly reset: () => void;
}

export function createStartupLoadingController(
  opts: { stages?: ReadonlyArray<string> } = {},
): StartupLoadingController {
  const stages = () => opts.stages ?? STARTUP_STAGES;
  const [stageIdx, setStageIdx] = createSignal(0);
  return {
    stageIdx,
    stages,
    currentStage: () => stages()[stageIdx()] ?? '',
    isComplete: () => stageIdx() >= stages().length - 1,
    advance: () => setStageIdx((i) => Math.min(i + 1, stages().length - 1)),
    reset: () => setStageIdx(0),
  };
}

export { SPINNER_FRAMES, SPINNER_INTERVAL_MS };
