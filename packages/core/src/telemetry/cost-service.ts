// CostService Effect Service
// Task 2.4: PricingProvider Tag 已合并到 CostService（getPricing 方法）
//
// 设计要点:
// - CostService 内置 getPricing 方法（合并自原 PricingProvider Tag）
// - 默认实现使用 FALLBACK_PRICE_TABLE（与 Python 兜底一致）
// - 调用方可通过 makeCostLive(getPricing) 注入自定义定价函数
//   （例如基于 ModelRegistryService 的 createModelRegistryPricing）
// - 内部维护 mutable records 数组 (会话级状态)

import { Context, Effect, Layer } from 'effect';
import {
  CostError,
  DEFAULT_PRICING,
  FALLBACK_PRICE_TABLE,
  type CostInfo,
  type ModelPricingSnapshot,
  type TokenUsage,
  type UsageRecord,
} from './cost-types';

// ---------------------------------------------------------------------------
// PricingFn — 定价查询函数类型（原 PricingProvider Tag 的方法签名）
// ---------------------------------------------------------------------------

/**
 * 定价查询函数类型。
 *
 * Task 2.4: 从 Context.Tag (PricingProvider) 降级为普通函数类型。
 * - 默认实现 createFallbackPricing() 使用 FALLBACK_PRICE_TABLE
 * - createModelRegistryPricing(registry) 适配 ModelRegistryService（在 models 模块）
 */
export type PricingFn = (model: string) => Effect.Effect<ModelPricingSnapshot, CostError>;

/**
 * 默认定价函数: 使用 FALLBACK_PRICE_TABLE (与 Python 兜底一致)。
 *
 * Task 2.4: 替代原 FallbackPricingLive Layer。
 */
export const createFallbackPricing = (): PricingFn => (model) =>
  Effect.succeed(FALLBACK_PRICE_TABLE[model] ?? DEFAULT_PRICING);

// ---------------------------------------------------------------------------
// CostService Effect Service (含 getPricing 方法，合并自 PricingProvider)
// ---------------------------------------------------------------------------

/**
 * 会话级费用追踪 Service。
 * 每次调用 recordUsage 累计一条 UsageRecord, getSessionTotals 返回累计统计。
 *
 * Task 2.4: getPricing 方法合并自原 PricingProvider Tag。
 */
export class CostService extends Context.Tag('CostService')<
  CostService,
  {
    /** 记录一次 LLM 调用用量 */
    readonly recordUsage: (record: UsageRecord) => Effect.Effect<void, CostError>;
    /** 估算单次调用费用 ($/USD) */
    readonly estimateCost: (usage: TokenUsage) => Effect.Effect<number, CostError>;
    /** 获取会话累计统计 */
    readonly getSessionTotals: () => Effect.Effect<CostInfo, CostError>;
    /** 获取最近一次调用记录 (无记录返回 null) */
    readonly getLastUsage: () => Effect.Effect<UsageRecord | null, CostError>;
    /** 格式化费用报告 (文本, 对应 Python format_report) */
    readonly formatReport: () => Effect.Effect<string, CostError>;
    /** 重置累计 (用于测试 / 新会话) */
    readonly reset: () => Effect.Effect<void, CostError>;
    /** 按模型名查询定价 ($/1M tokens); 未命中时返回保守默认价（合并自 PricingProvider） */
    readonly getPricing: (model: string) => Effect.Effect<ModelPricingSnapshot, CostError>;
  }
>() {}

// ---------------------------------------------------------------------------
// 纯函数: 费用估算
// ---------------------------------------------------------------------------

/** 按定价估算单次调用费用 ($/USD); tokens 单价为 $/1M tokens */
export function estimateCostWithPricing(
  pricing: ModelPricingSnapshot,
  inputTokens: number,
  outputTokens: number,
): number {
  return (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000;
}

// ---------------------------------------------------------------------------
// CostLive Layer — 工厂函数（Task 2.4: 接受可选 getPricing 参数）
// ---------------------------------------------------------------------------

/**
 * CostService 实现工厂。
 *
 * @param getPricingIn 定价查询函数（默认使用 createFallbackPricing()）
 * @returns CostService Live Layer
 */
export const CostLive = (getPricingIn?: PricingFn): Layer.Layer<CostService, CostError> =>
  Layer.effect(
    CostService,
    Effect.gen(function* () {
      const getPricing = getPricingIn ?? createFallbackPricing();
      const records: UsageRecord[] = [];

      const accumulateAll = () =>
        Effect.gen(function* () {
          let totalInput = 0;
          let totalOutput = 0;
          let totalCost = 0;
          const byModelMap = new Map<
            string,
            { inputTokens: number; outputTokens: number; cost: number }
          >();
          for (const r of records) {
            totalInput += r.inputTokens;
            totalOutput += r.outputTokens;
            const p = yield* getPricing(r.model);
            const cost = estimateCostWithPricing(p, r.inputTokens, r.outputTokens);
            totalCost += cost;
            const cur = byModelMap.get(r.model) ?? { inputTokens: 0, outputTokens: 0, cost: 0 };
            cur.inputTokens += r.inputTokens;
            cur.outputTokens += r.outputTokens;
            cur.cost += cost;
            byModelMap.set(r.model, cur);
          }
          return { totalInput, totalOutput, totalCost, byModelMap };
        });

      return CostService.of({
        getPricing,

        recordUsage: (record) =>
          Effect.sync(() => {
            records.push(record);
          }),

        estimateCost: (usage) =>
          Effect.gen(function* () {
            const p = yield* getPricing(usage.model);
            return estimateCostWithPricing(p, usage.inputTokens, usage.outputTokens);
          }),

        getSessionTotals: () =>
          Effect.gen(function* () {
            const acc = yield* accumulateAll();
            const byModel = Array.from(acc.byModelMap.entries()).map(([model, u]) => ({
              model,
              inputTokens: u.inputTokens,
              outputTokens: u.outputTokens,
              cost: u.cost,
            }));
            return {
              totalInput: acc.totalInput,
              totalOutput: acc.totalOutput,
              totalCost: acc.totalCost,
              byModel,
              numCalls: records.length,
            } satisfies CostInfo;
          }),

        getLastUsage: () =>
          Effect.sync(() => (records.length > 0 ? records[records.length - 1] : null)),

        formatReport: () =>
          Effect.gen(function* () {
            const acc = yield* accumulateAll();
            const last = records.length > 0 ? records[records.length - 1] : null;
            const lines: string[] = ['Session Cost Estimate', '='.repeat(40)];
            if (last) {
              const lp = yield* getPricing(last.model);
              const lastCost = estimateCostWithPricing(lp, last.inputTokens, last.outputTokens);
              lines.push(`Last call:  ${last.model}`);
              lines.push(
                `  Input: ${last.inputTokens.toLocaleString()} | Output: ${last.outputTokens.toLocaleString()} | Est: $${lastCost.toFixed(4)}`,
              );
            }
            lines.push('\nSession total:');
            lines.push(
              `  Input: ${acc.totalInput.toLocaleString()} | Output: ${acc.totalOutput.toLocaleString()} | Est: $${acc.totalCost.toFixed(4)}`,
            );
            lines.push(`  Total calls: ${records.length}`);
            if (acc.byModelMap.size > 0) {
              lines.push('\nBy model:');
              for (const [model, u] of acc.byModelMap.entries()) {
                lines.push(
                  `  ${model}: ${u.inputTokens.toLocaleString()} in + ${u.outputTokens.toLocaleString()} out = $${u.cost.toFixed(4)}`,
                );
              }
            }
            lines.push('\nPrices are estimates. Check provider dashboard for actual charges.');
            return lines.join('\n');
          }),

        reset: () =>
          Effect.sync(() => {
            records.length = 0;
          }),
      });
    }),
  );

/**
 * 完整 CostLive 装配（使用 FallbackPricing）。
 *
 * Task 2.4: 替代原 CostLiveFull（已删除）。
 * 等价于 CostLive()（无参数时默认使用 createFallbackPricing()）。
 */
export const CostLiveFull = CostLive();
