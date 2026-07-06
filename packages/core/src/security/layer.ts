// SecurityLive - 三层安全装配 (DP-08: 全盘自研三层安全)
// 组合: SandboxService(L1) + ApprovalService(L2) + OutputFilterService(L3) + PinnedDnsService(SSRF)
import { Layer } from "effect"
import { SandboxService, SandboxLive, SandboxConfig } from "./sandbox"
import { ApprovalService, ApprovalLive, ApprovalConfig, PromptFn, consolePrompt } from "./approval"
import { OutputFilterService, OutputFilterLive } from "./filter"
import { PinnedDnsService, PinnedDnsLive } from "./ssrf"

// ---------------------------------------------------------------------------
// 组合配置
// ---------------------------------------------------------------------------

export interface SecurityConfig {
  /** Sandbox 配置 (Layer 1) */
  readonly sandbox?: SandboxConfig
  /** Approval 配置 (Layer 2) */
  readonly approval?: Omit<ApprovalConfig, "prompt"> & { readonly prompt?: PromptFn }
}

/** 默认 workspace root */
const DEFAULT_WORKSPACE_ROOT = process.cwd()

// ---------------------------------------------------------------------------
// SecurityLive: 装配四层 Service
// ---------------------------------------------------------------------------

/**
 * 创建 SecurityLive (factory: 接受 SecurityConfig)
 * 提供: SandboxService + ApprovalService + OutputFilterService + PinnedDnsService
 */
export const SecurityLive = (
  config: SecurityConfig = {},
): Layer.Layer<SandboxService | ApprovalService | OutputFilterService | PinnedDnsService> =>
  Layer.mergeAll(
    SandboxLive(config.sandbox ?? { workspaceRoot: DEFAULT_WORKSPACE_ROOT }),
    ApprovalLive({
      requireApprovalFor: config.approval?.requireApprovalFor,
      autoApproveRead: config.approval?.autoApproveRead,
      yoloTimeoutMinutes: config.approval?.yoloTimeoutMinutes,
      prompt: config.approval?.prompt ?? consolePrompt,
    }),
    OutputFilterLive,
    PinnedDnsLive,
  )

// 重导出所有 Service 与 Live
export {
  SandboxService,
  SandboxLive,
  type SandboxConfig,
} from "./sandbox"
export {
  ApprovalService,
  ApprovalLive,
  type ApprovalConfig,
  type PromptFn,
  consolePrompt,
  queuePrompt,
} from "./approval"
export {
  OutputFilterService,
  OutputFilterLive,
} from "./filter"
export {
  PinnedDnsService,
  PinnedDnsLive,
  PinnedDnsNoResolveLive,
} from "./ssrf"