// SecurityLive - 三层安全装配 (DP-08: 全盘自研三层安全)
// 组合: SandboxService(L1) + ApprovalService(L2) + OutputFilterService(L3) + PinnedDnsService(SSRF)
// + RulesetService + PermissionEvaluatorService（T1.D.2/T1.D.3 已完成）
// + SecurityService 聚合 Tag（T1.D.9）
import { Context, Effect, Layer } from 'effect';
import { SandboxService, SandboxLive, SandboxConfig } from './sandbox';
import { ApprovalService, ApprovalLive, ApprovalConfig, PromptFn, consolePrompt } from './approval';
import { OutputFilterService, OutputFilterLive } from './filter';
import { PinnedDnsService, PinnedDnsLive } from './ssrf';
import {
  RulesetService,
  RulesetLive,
  type PermissionRule,
  type PermissionRuleset,
} from './ruleset';
import { PermissionEvaluatorService, PermissionEvaluatorLive } from './evaluator';
import {
  type ValidationResult,
  type ApprovalError,
  type SsrfError,
  type OperationDetails,
} from './types';
import { type PermissionAction } from './ruleset';

// ---------------------------------------------------------------------------
// 组合配置
// ---------------------------------------------------------------------------

export interface SecurityConfig {
  /** Sandbox 配置 (Layer 1) */
  readonly sandbox?: SandboxConfig;
  /** Approval 配置 (Layer 2) */
  readonly approval?: Omit<ApprovalConfig, 'prompt'> & { readonly prompt?: PromptFn };
}

/** 默认 workspace root */
const DEFAULT_WORKSPACE_ROOT = process.cwd();

// ---------------------------------------------------------------------------
// SecurityService 聚合 Tag（T1.D.9）
// ---------------------------------------------------------------------------

/**
 * SecurityService — 安全模块统一入口（T1.D.9）。
 *
 * 聚合 6 个安全 Service，提供统一的安全检查接口：
 * - SandboxService（L1 路径/命令沙箱）
 * - ApprovalService（L2 用户审批）
 * - OutputFilterService（L3 输出过滤）
 * - PinnedDnsService（SSRF 防护）
 * - RulesetService（规则引擎，T1.D.2）
 * - PermissionEvaluatorService（权限评估器，T1.D.3）
 *
 * 上层（ToolExecutorService / AgentLoopService）只需依赖 SecurityService
 * 即可使用全部安全能力，无需分别注入 6 个 Service。
 */
export class SecurityService extends Context.Tag('SecurityService')<
  SecurityService,
  {
    /** 校验路径是否允许指定操作（委托给 SandboxService） */
    readonly validatePath: (
      p: string,
      operation?: string,
    ) => Effect.Effect<ValidationResult, never>;
    /** 校验 shell 命令是否允许执行（委托给 SandboxService） */
    readonly validateCommand: (command: string) => Effect.Effect<ValidationResult, never>;
    /** 评估权限并返回动作类型（委托给 PermissionEvaluatorService） */
    readonly checkPermission: (
      permission: string,
      pattern?: string,
    ) => Effect.Effect<PermissionAction, never>;
    /** 断言权限：评估并在需要时请求用户确认（委托给 PermissionEvaluatorService） */
    readonly assertPermission: (
      permission: string,
      details?: OperationDetails,
      pattern?: string,
    ) => Effect.Effect<boolean, ApprovalError>;
    /** 过滤错误响应中的敏感信息（委托给 OutputFilterService） */
    readonly sanitizeErrorResponse: (
      error: Error | string,
      includeTraceback?: boolean,
    ) => Effect.Effect<string, never>;
    /** 过滤工具执行结果中的敏感信息（委托给 OutputFilterService） */
    readonly sanitizeToolResult: (
      result: string,
      maxLength?: number,
    ) => Effect.Effect<string, never>;
    /** 解析并钉扎 hostname（委托给 PinnedDnsService） */
    readonly resolveAndPin: (hostname: string) => Effect.Effect<string[], SsrfError>;
    /** 校验 URL 是否安全（委托给 PinnedDnsService） */
    readonly validateUrlAgainstSsrf: (
      url: string,
      allowedPorts?: ReadonlySet<number>,
    ) => Effect.Effect<void, SsrfError>;
    /** 获取当前有效规则集（委托给 RulesetService） */
    readonly getEffectiveRules: () => Effect.Effect<PermissionRuleset, never>;
    /** 添加会话级规则（委托给 RulesetService） */
    readonly addSessionRules: (rules: PermissionRuleset) => Effect.Effect<void, never>;
  }
>() {}

// ---------------------------------------------------------------------------
// SecurityServiceLive Layer（T1.D.9）
// ---------------------------------------------------------------------------

/**
 * SecurityServiceLive — 聚合 6 个安全 Service 的实现。
 *
 * 依赖：SandboxService + ApprovalService + OutputFilterService + PinnedDnsService
 *      + RulesetService + PermissionEvaluatorService（需通过 Layer.provide 注入）。
 */
export const SecurityServiceLive = Layer.effect(
  SecurityService,
  Effect.gen(function* () {
    // 捕获所有子 Service 实例（Layer 装配时初始化，方法调用时通过 provideService 注入）
    const sandboxSvc = yield* SandboxService;
    const approvalSvc = yield* ApprovalService;
    const outputFilterSvc = yield* OutputFilterService;
    const pinnedDnsSvc = yield* PinnedDnsService;
    const rulesetSvc = yield* RulesetService;
    const permissionEvaluatorSvc = yield* PermissionEvaluatorService;

    return SecurityService.of({
      validatePath: (p, operation) =>
        sandboxSvc
          .validatePath(p, operation)
          .pipe(
            Effect.catchAll((e) =>
              Effect.succeed({ isSafe: false, reason: e.message } as ValidationResult),
            ),
          ),
      validateCommand: (command) =>
        sandboxSvc
          .validateCommand(command)
          .pipe(
            Effect.catchAll((e) =>
              Effect.succeed({ isSafe: false, reason: e.message } as ValidationResult),
            ),
          ),
      checkPermission: (permission, pattern) =>
        permissionEvaluatorSvc
          .evaluate(permission, pattern)
          .pipe(Effect.provideService(RulesetService, rulesetSvc)),
      assertPermission: (permission, details, pattern) =>
        permissionEvaluatorSvc
          .assertPermission(permission, details, pattern)
          .pipe(Effect.provideService(RulesetService, rulesetSvc)),
      sanitizeErrorResponse: (error, includeTraceback) =>
        outputFilterSvc.sanitizeErrorResponse(error, includeTraceback),
      sanitizeToolResult: (result, maxLength) =>
        outputFilterSvc.sanitizeToolResult(result, maxLength),
      resolveAndPin: (hostname) => pinnedDnsSvc.resolveAndPin(hostname),
      validateUrlAgainstSsrf: (url, allowedPorts) =>
        pinnedDnsSvc.validateUrlAgainstSsrf(url, allowedPorts),
      getEffectiveRules: () => rulesetSvc.getEffectiveRules(),
      addSessionRules: (rules) => rulesetSvc.addSessionRules(rules),
    });
  }),
);

// ---------------------------------------------------------------------------
// SecurityLive: 装配全部 Service（含 SecurityService 聚合）
// ---------------------------------------------------------------------------

/**
 * 创建 SecurityLive (factory: 接受 SecurityConfig)
 * 提供: SandboxService + ApprovalService + OutputFilterService + PinnedDnsService
 *      + RulesetService + PermissionEvaluatorService + SecurityService（聚合）
 */
export const SecurityLive = (
  config: SecurityConfig = {},
): Layer.Layer<
  | SandboxService
  | ApprovalService
  | OutputFilterService
  | PinnedDnsService
  | RulesetService
  | PermissionEvaluatorService
  | SecurityService
> => {
  const baseLayer = Layer.mergeAll(
    SandboxLive(config.sandbox ?? { workspaceRoot: DEFAULT_WORKSPACE_ROOT }),
    ApprovalLive({
      requireApprovalFor: config.approval?.requireApprovalFor,
      autoApproveRead: config.approval?.autoApproveRead,
      yoloTimeoutMinutes: config.approval?.yoloTimeoutMinutes,
      prompt: config.approval?.prompt ?? consolePrompt,
    }),
    OutputFilterLive,
    PinnedDnsLive,
    RulesetLive(),
    PermissionEvaluatorLive,
  );
  return Layer.provideMerge(SecurityServiceLive, baseLayer) as Layer.Layer<
    | SandboxService
    | ApprovalService
    | OutputFilterService
    | PinnedDnsService
    | RulesetService
    | PermissionEvaluatorService
    | SecurityService
  >;
};

// 重导出所有 Service 与 Live
export { SandboxService, SandboxLive, type SandboxConfig } from './sandbox';
export {
  ApprovalService,
  ApprovalLive,
  type ApprovalConfig,
  type PromptFn,
  consolePrompt,
  queuePrompt,
} from './approval';
export { OutputFilterService, OutputFilterLive } from './filter';
export { PinnedDnsService, PinnedDnsLive, PinnedDnsNoResolveLive } from './ssrf';
export {
  RulesetService,
  RulesetLive,
  type PermissionRule,
  type PermissionRuleset,
} from './ruleset';
export { PermissionEvaluatorService, PermissionEvaluatorLive } from './evaluator';
export {
  type ValidationResult,
  type ApprovalError,
  SsrfError,
  type OperationDetails,
} from './types';
export { type PermissionAction } from './ruleset';
