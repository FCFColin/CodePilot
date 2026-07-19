// @codepilot/core — Hook Effect Service
//
// 设计要点:
// - HookService 作为统一入口（替代 Python HookRegistry 多入口 trigger/trigger_tool_before/trigger_tool_after）
//   单一 execute(event, input) API 内部按 EVENT_TO_DOMAIN 路由到对应域 hook
// - execute 返回首个短路结果（cancel/retry/modify_input/review_required），无短路时返回 pass
// - executeAll 返回所有 hook 的执行结果（不短路，用于调试/审计）
// - 内置 LintHook / GitCommitHook 通过 register 注册为 plugin transform

import { Context, Effect } from "effect"
import type { HookDef, HookError, HookEvent, HookResult } from "./types"

// ============================================================================
// HookService — Effect Context.Tag
// ============================================================================

/**
 * Hook 服务接口（对应 Python HookRegistry）。
 *
 * 单一 execute(event, input) 入口:
 * 1. 按 EVENT_TO_DOMAIN 查找事件所属域
 * 2. 取出该域已注册的 hook，按 priority 升序排序
 * 3. events 过滤: 若 hook 声明 events 且不含当前事件，跳过
 * 4. 按序执行，短路语义见 isShortCircuit
 *
 * 短路返回（execute）:
 * - cancel / retry / modify_input / review_required → 立即返回该结果，停止后续 hook
 * - pass / modify_context → 继续（modify_context 的 patch 由调用方读取并合并）
 *
 * 异常语义（与 Python 一致）:
 * - 单个 hook Effect.fail 会被捕获，记 warning，转为 { action: pass } 继续
 *   （对应 Python "禁止抛异常，异常情况返回 success=False"）
 *
 * P1-8 增强:
 * - when 条件过滤: hook.when 不满足时跳过该 hook（不影响后续）
 * - once 语义: hook.once=true 时仅执行一次，后续触发跳过
 * - async 语义: hook.async=true 时 fire-and-forget，不阻塞主流程，不参与短路
 */
export interface HookServiceInterface {
  /** 注册 hook（追加到注册表，重名覆盖）。对应 Python HookRegistry.register。 */
  readonly register: (hook: HookDef) => Effect.Effect<void, HookError>
  /** 取消注册 hook。返回是否成功移除。 */
  readonly unregister: (name: string) => Effect.Effect<boolean, HookError>
  /** 列出已注册 hook 名称（按注册顺序）。 */
  readonly list: () => Effect.Effect<ReadonlyArray<string>, HookError>
  /**
   * 执行指定事件的所有 hook，返回首个短路结果或最终 pass 结果。
   * 对应 Python trigger_tool_before / trigger_tool_after 的短路语义。
   */
  readonly execute: (
    event: HookEvent,
    input: unknown,
  ) => Effect.Effect<HookResult, HookError>
  /**
   * 执行指定事件的所有 hook，返回所有结果列表（不短路）。
   * 对应 Python HookRegistry.trigger。
   */
  readonly executeAll: (
    event: HookEvent,
    input: unknown,
  ) => Effect.Effect<ReadonlyArray<HookResult>, HookError>
  /**
   * P1-8: 重置 once 语义记录。
   *
   * 清空 onceFiredRef，使所有 once hook 下次触发时重新执行。
   * 用于测试隔离与运行时重置场景。
   */
  readonly resetOnce: () => Effect.Effect<void, HookError>
}

export class HookService extends Context.Tag("HookService")<
  HookService,
  HookServiceInterface
>() {}
