/**
 * ToolSearchService — 延迟工具检索（Task P1-3: ToolSearch / Deferred Tool Loading）。
 *
 * 设计参考：langcli `src/utils/toolSearch.ts`（tst-auto / tst / standard 三模式）+
 * opencode `packages/core/src/tool/registry.ts`（opaque Tool defer 语义）。
 *
 * CodePilot 化简：
 * - 不引入 embedding / 外部 token-counting API，用简单关键词 + TF-IDF 匹配。
 * - 不绑定 GrowthBook / Anthropic provider，纯本地启发式。
 * - Effect 模式：所有 IO 用 Effect.gen，错误用 Schema.TaggedError。
 *
 * 三种工作模式（ENABLE_TOOL_SEARCH 环境变量）：
 *   - `tst`：始终启用 deferred pool，MCP/标记工具走 ToolSearch 检索
 *   - `tst-auto`：仅当 prompt token 占 model context > N% 时启用（N 默认 10）
 *   - `standard`：完全禁用，所有工具 upfront 注入（向后兼容）
 *
 * 与 V1/V2 双轨的关系（P1-2 收敛后）：
 * - V1 ToolRegistryService（process-global）：legacy 工具继续 upfront 注册
 * - V2 LocationRegistry（Location-scoped）：V2 ToolV2 工具继续 upfront 注册
 * - ToolSearchService：新增第三层，管理 deferred 工具池（默认 MCP 工具）
 *   - 三层互不干扰；调用方通过 serviceOption 决定是否启用
 *
 * AGENTS.md 约束：
 * - 所有 errors 用 Schema.TaggedError ✓
 * - Context.Tag 标识符唯一："ToolSearchService" ✓
 * - Live 用 Layer.effect ✓
 * - 不引入 embedding 依赖 ✓
 * - 不超过 500 行/文件 ✓
 */
import { Context, Effect, Layer, Ref, Schema } from 'effect';
import type { ToolDefinition, ToolV2 } from '../tool-framework';

// ============================================================================
// 常量
// ============================================================================

/**
 * 默认自动启用阈值（百分比）。
 *
 * 当 deferred 工具定义总 token 数占模型 context window 的百分比超过此值时，
 * 自动启用 tool search（将 deferred 工具改为延迟发现，而非 upfront 注入）。
 *
 * 与 langcli `DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE = 10` 对齐。
 * 可通过 `ENABLE_TOOL_SEARCH=auto:N` 覆盖。
 */
export const DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE = 10;

/**
 * 简化字符到 token 的换算系数（fallback，当无精确 token 计数时使用）。
 *
 * 与 langcli `CHARS_PER_TOKEN = 2.5` 对齐（粗略估计：英文 1 token ≈ 4 chars，
 * 但 tool 定义含结构化 JSON，按 2.5 chars/token 保守估算）。
 */
export const CHARS_PER_TOKEN = 2.5;

/**
 * 默认上下文窗口大小（fallback，当 model.contextLimit 未知时使用）。
 *
 * 与 langcli `getContextWindowForModel` fallback 一致（200k）。
 */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;

// ============================================================================
// ToolSearchMode — 工作模式
// ============================================================================

/**
 * Tool Search 工作模式。
 *
 * - `tst`：始终启用（Tool Search Tool 模式，所有 deferred 工具走按需检索）
 * - `tst-auto`：阈值触发（仅当 deferred tokens 超过阈值时启用）
 * - `standard`：完全禁用（所有工具 upfront 注入，向后兼容）
 */
export type ToolSearchMode = 'tst' | 'tst-auto' | 'standard';

/**
 * 解析 `ENABLE_TOOL_SEARCH` 环境变量为 ToolSearchMode。
 *
 *   ENABLE_TOOL_SEARCH    Mode
 *   ─────────────────    ────────────
 *   (unset)              tst-auto（默认：超阈值才启用，避免小工具集徒增开销）
 *   on / true / 1        tst
 *   off / false / 0      standard
 *   auto                 tst-auto（用默认阈值 10%）
 *   auto:N               tst-auto（用 N% 阈值，N∈[0,100]）
 *   auto:0               tst（N=0 视为始终启用，与 langcli 一致）
 *   auto:100             standard（N=100 视为永不触发，与 langcli 一致）
 *
 * 与 langcli `getToolSearchMode()` 对齐，但默认值不同：
 * - langcli 默认 `tst`（Anthropic 内部默认开启 tool search）
 * - CodePilot 默认 `tst-auto`（社区用户多使用第三方 provider，默认 auto 更安全）
 *
 * @param envValue - process.env.ENABLE_TOOL_SEARCH 值
 */
export function parseToolSearchMode(envValue: string | undefined): ToolSearchMode {
  if (!envValue) return 'tst-auto';

  const trimmed = envValue.trim().toLowerCase();

  // auto:N 语法优先解析
  if (trimmed.startsWith('auto:')) {
    const percentStr = trimmed.slice(5);
    const percent = parseInt(percentStr, 10);
    if (isNaN(percent)) return 'tst-auto';
    if (percent <= 0) return 'tst'; // auto:0 = 始终启用
    if (percent >= 100) return 'standard'; // auto:100 = 永不触发
    return 'tst-auto';
  }

  if (trimmed === 'auto') return 'tst-auto';
  if (trimmed === 'off' || trimmed === 'false' || trimmed === '0') return 'standard';
  if (trimmed === 'on' || trimmed === 'true' || trimmed === '1') return 'tst';

  // 未识别的值：默认 auto（保守）
  return 'tst-auto';
}

/**
 * 解析 `auto:N` 语法中的百分比 N。
 *
 * @returns N∈[0,100]；非 auto:N 格式或解析失败返回 null
 */
export function parseAutoPercentage(envValue: string | undefined): number | null {
  if (!envValue) return null;
  const trimmed = envValue.trim().toLowerCase();
  if (!trimmed.startsWith('auto:')) return null;
  const percent = parseInt(trimmed.slice(5), 10);
  if (isNaN(percent)) return null;
  return Math.max(0, Math.min(100, percent));
}

/**
 * 获取自动启用阈值百分比。
 *
 * 优先级：`ENABLE_TOOL_SEARCH=auto:N` > DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE。
 *
 * @returns 百分比 N∈[0,100]
 */
export function getAutoToolSearchPercentage(): number {
  const parsed = parseAutoPercentage(process.env.ENABLE_TOOL_SEARCH);
  if (parsed !== null) return parsed;
  return DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE;
}

// ============================================================================
// ToolSearchError — Schema.TaggedError
// ============================================================================

/**
 * ToolSearch 失败（聚合注册/检索/物化错误）。
 *
 * 与项目其他错误（LocationRegistryError）一致使用 Schema.TaggedError。
 */
export class ToolSearchError extends Schema.TaggedError<ToolSearchError>()('ToolSearchError', {
  message: Schema.String,
  query: Schema.optional(Schema.String),
  toolName: Schema.optional(Schema.String),
}) {}

// ============================================================================
// DeferredTool — 延迟工具元数据
// ============================================================================

/**
 * Deferred tool 来源类型。
 *
 * - `mcp`：MCP 服务器工具（来自 McpClientService.listAllTools）
 * - `builtin`：内置工具显式标记为 deferred（罕见，通常 builtin 全 upfront）
 * - `custom`：调用方自定义（plugin / 用户配置）
 */
export type DeferredToolSource = 'mcp' | 'builtin' | 'custom';

/**
 * 延迟工具元数据。
 *
 * 与 langcli `isDeferredTool` 的概念对齐：deferred 工具不被 upfront 注入到
 * LLM 请求的 tools 数组，而是通过 ToolSearchService 按需发现。
 *
 * 设计要点：
 * - `load()` 返回 Effect<ToolDefinition | ToolV2>：物化为可执行工具（lazy）
 * - `estimatedTokens`：粗略 token 估算（用于 shouldAutoSearch 阈值判断）
 * - `source`：来源标识，便于调试与按来源过滤
 *
 * `load()` 失败时返回 ToolSearchError，调用方决定降级策略（跳过 / 报错）。
 */
export interface DeferredTool {
  /** 工具名（唯一标识，MCP 工具为 `{server}__{tool}` 格式）。 */
  readonly name: string;
  /** 工具描述（供 LLM 理解工具用途，亦作为关键词匹配文本）。 */
  readonly description: string;
  /** 输入 JSON Schema（可选，用于 LLM 工具发现时的 schema 投影）。 */
  readonly inputSchema?: Record<string, unknown>;
  /** 来源标识。 */
  readonly source: DeferredToolSource;
  /** 粗略 token 估算（name + description + inputSchema 总字符数 / CHARS_PER_TOKEN）。 */
  readonly estimatedTokens: number;
  /**
   * 物化为可执行工具（lazy load）。
   *
   * 调用方在确认需要执行此工具后才调用 load()，避免预先物化全部 MCP 工具。
   * 返回 ToolDefinition（V1）或 ToolV2（V2），由调用方按需 settle。
   */
  readonly load: () => Effect.Effect<ToolDefinition | ToolV2, ToolSearchError>;
}

/**
 * 估算 DeferredTool 的 token 数（name + description + inputSchema）。
 *
 * 简化启发式：字符总数 / CHARS_PER_TOKEN。
 * 不依赖 tiktoken / @anthropic-ai/tokenizer，避免引入额外依赖。
 *
 * @param name - 工具名
 * @param description - 工具描述
 * @param inputSchema - 输入 JSON Schema（可选）
 */
export function estimateToolTokens(
  name: string,
  description: string,
  inputSchema?: Record<string, unknown>,
): number {
  const schemaChars = inputSchema ? JSON.stringify(inputSchema).length : 0;
  const totalChars = name.length + description.length + schemaChars;
  return Math.ceil(totalChars / CHARS_PER_TOKEN);
}

// ============================================================================
// 关键词匹配算法（简化 TF-IDF）
// ============================================================================

/**
 * 简化关键词匹配评分（不引入 embedding）。
 *
 * 算法（对齐 langcli 思路但化简）：
 * 1. 将 query 拆分为关键词（按空白/下划线/连字符分割，小写化）
 * 2. 对每个关键词，在 tool name + description 中匹配：
 *    - 完整匹配 name：+3 分（最高权重，name 即工具标识）
 *    - name 包含关键词：+2 分
 *    - description 包含关键词：+1 分
 * 3. 多关键词累加；空 query 返回 0（不匹配任何工具）
 *
 * @param query - 用户查询字符串
 * @param tool - 待评分的 deferred tool
 * @returns 匹配分数（≥0，越高越相关）
 */
export function scoreTool(query: string, tool: DeferredTool): number {
  if (!query.trim()) return 0;

  const nameLower = tool.name.toLowerCase();
  const descLower = tool.description.toLowerCase();

  // 早期精确匹配：query 整体等于 name 时直接返回 +3（不再按关键词拆分重复累加）。
  // 这避免 "github__create_issue" 被拆分为 ["github", "create", "issue"] 后
  // 每个 keyword 都给 +2 partial name + +1 description = 9 分（应为 3 分）。
  if (query.trim().toLowerCase() === nameLower) {
    return 3;
  }

  const keywords = query
    .toLowerCase()
    .split(/[\s_\-]+/)
    .filter((k) => k.length > 0);

  let score = 0;
  for (const kw of keywords) {
    if (nameLower === kw) {
      score += 3;
    } else if (nameLower.includes(kw)) {
      score += 2;
    }
    if (descLower.includes(kw)) {
      score += 1;
    }
  }
  return score;
}

// ============================================================================
// ToolSearchServiceInterface — 服务接口契约
// ============================================================================

/**
 * ToolSearchService 服务接口契约。
 *
 * 与 LocationRegistryInterface 同模式：单独导出 Interface 类型，
 * 供 Config 字段 / 注入参数引用（避免引用 Tag 本身导致方法访问失败）。
 */
export interface ToolSearchServiceInterface {
  /**
   * 按关键词检索 deferred 工具，返回按匹配度降序排列的工具列表。
   *
   * @param query - 用户查询（如 "github issue" / "file read"）
   * @param limit - 最大返回数（默认 10，避免单次注入过多工具）
   * @returns 匹配的 deferred tools（score > 0，按 score 降序）
   */
  readonly searchTools: (
    query: string,
    limit?: number,
  ) => Effect.Effect<readonly DeferredTool[], ToolSearchError>;

  /**
   * 判断是否应自动启用 tool search。
   *
   * 触发条件：
   * - mode === "tst"：始终返回 true
   * - mode === "standard"：始终返回 false
   * - mode === "tst-auto"：当 currentTokens/maxTokens > percentage/100 时返回 true
   *
   * @param currentTokens - 当前 deferred 工具总 token 估算（用 getTotalEstimatedTokens）
   * @param maxTokens - 模型 context window 大小（用 model.contextLimit）
   */
  readonly shouldAutoSearch: (
    currentTokens: number,
    maxTokens: number,
  ) => Effect.Effect<boolean, ToolSearchError>;

  /**
   * 注册 deferred 工具到 pool。
   *
   * 同名工具覆盖（latest wins，与 LocationRegistry.register 语义一致）。
   */
  readonly registerDeferredTool: (tool: DeferredTool) => Effect.Effect<void, ToolSearchError>;

  /**
   * 注销 deferred 工具（按名）。不存在时 no-op。
   */
  readonly unregisterDeferredTool: (name: string) => Effect.Effect<void, ToolSearchError>;

  /**
   * 列出全部 deferred 工具元数据（不物化）。
   */
  readonly listDeferredTools: () => Effect.Effect<readonly DeferredTool[], ToolSearchError>;

  /**
   * 按名获取单个 deferred 工具元数据（不物化）。未找到返回 undefined。
   */
  readonly getDeferredTool: (
    name: string,
  ) => Effect.Effect<DeferredTool | undefined, ToolSearchError>;

  /** 当前工作模式（来自 ENABLE_TOOL_SEARCH 环境变量）。 */
  readonly getMode: () => Effect.Effect<ToolSearchMode, ToolSearchError>;

  /**
   * 计算当前 deferred pool 总 token 估算。
   *
   * 用于 shouldAutoSearch 的 currentTokens 参数。
   */
  readonly getTotalEstimatedTokens: () => Effect.Effect<number, ToolSearchError>;
}

// ============================================================================
// ToolSearchService — Context.Tag
// ============================================================================

/**
 * ToolSearchService — 延迟工具检索服务。
 *
 * 职责：
 * - 管理 deferred tool pool（register/unregister/list）
 * - 按关键词检索（searchTools）
 * - 判断是否应自动启用 tool search（shouldAutoSearch）
 * - 暴露当前工作模式（getMode）
 *
 * 设计：
 * - 状态用 Ref<Map<string, DeferredTool>>（同 LocationRegistry 模式）
 * - 不依赖外部 Service（Layer.effect<_, never, never>）
 * - 调用方通过 serviceOption 决定是否启用（不强制依赖）
 *
 * 与 LocationRegistry 的关系：
 * - LocationRegistry 管 V2 upfront 工具（Location-scoped）
 * - ToolSearchService 管 deferred 工具（process-global，跨 Location 共享）
 * - 二者互不替代，可同时使用
 */
export class ToolSearchService extends Context.Tag('ToolSearchService')<
  ToolSearchService,
  ToolSearchServiceInterface
>() {}

// ============================================================================
// ToolSearchLive — Layer.effect
// ============================================================================

/**
 * ToolSearchService Live 实现。
 *
 * 状态：
 * - poolRef: Ref<Map<string, DeferredTool>>（按 name 索引，latest wins）
 *
 * 不依赖任何外部 Service，错误通道为 never。
 *
 * 用法：
 * ```ts
 * const layer = Layer.mergeAll(
 *   ToolSearchLive,
 *   LocationRegistryLive,
 *   // ...其他 Layer
 * )
 * ```
 */
export const ToolSearchLive: Layer.Layer<ToolSearchService, never, never> = Layer.effect(
  ToolSearchService,
  Effect.gen(function* () {
    const poolRef = yield* Ref.make<Map<string, DeferredTool>>(new Map());

    return ToolSearchService.of({
      searchTools: (query, limit = 10) =>
        Effect.gen(function* () {
          const pool = yield* Ref.get(poolRef);
          const tools = Array.from(pool.values());
          if (tools.length === 0) return [] as readonly DeferredTool[];

          const scored = tools
            .map((t) => ({ tool: t, score: scoreTool(query, t) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score);

          return scored.slice(0, Math.max(0, limit)).map((x) => x.tool);
        }),

      shouldAutoSearch: (currentTokens, maxTokens) =>
        Effect.gen(function* () {
          const mode = parseToolSearchMode(process.env.ENABLE_TOOL_SEARCH);
          if (mode === 'tst') return true;
          if (mode === 'standard') return false;

          // tst-auto：阈值检查
          const percentage = getAutoToolSearchPercentage();
          const threshold = Math.floor(
            (maxTokens > 0 ? maxTokens : DEFAULT_CONTEXT_WINDOW_TOKENS) * (percentage / 100),
          );
          return currentTokens >= threshold;
        }),

      registerDeferredTool: (tool) =>
        Effect.gen(function* () {
          yield* Ref.update(poolRef, (m) => {
            const next = new Map(m);
            next.set(tool.name, tool);
            return next;
          });
        }),

      unregisterDeferredTool: (name) =>
        Effect.gen(function* () {
          yield* Ref.update(poolRef, (m) => {
            if (!m.has(name)) return m;
            const next = new Map(m);
            next.delete(name);
            return next;
          });
        }),

      listDeferredTools: () =>
        Effect.gen(function* () {
          const pool = yield* Ref.get(poolRef);
          return Array.from(pool.values()) as readonly DeferredTool[];
        }),

      getDeferredTool: (name) =>
        Effect.gen(function* () {
          const pool = yield* Ref.get(poolRef);
          return pool.get(name);
        }),

      getMode: () => Effect.succeed(parseToolSearchMode(process.env.ENABLE_TOOL_SEARCH)),

      getTotalEstimatedTokens: () =>
        Effect.gen(function* () {
          const pool = yield* Ref.get(poolRef);
          let total = 0;
          for (const t of pool.values()) {
            total += t.estimatedTokens;
          }
          return total;
        }),
    });
  }),
);

// ============================================================================
// 工具函数：从 ToolDefinition / McpToolInfo 构造 DeferredTool
// ============================================================================

/**
 * 从已注册的 ToolDefinition 构造 DeferredTool（用于将 builtin 工具标记为 deferred）。
 *
 * load() 直接返回该 ToolDefinition（已物化，无需额外加载）。
 *
 * @param def - 已有 ToolDefinition
 * @param source - 来源标识（默认 "builtin"）
 */
export const deferredFromToolDefinition = (
  def: ToolDefinition,
  source: DeferredToolSource = 'builtin',
): DeferredTool => ({
  name: def.name,
  description: def.description,
  inputSchema: def.inputSchema,
  source,
  estimatedTokens: estimateToolTokens(def.name, def.description, def.inputSchema),
  load: () => Effect.succeed(def),
});

/**
 * 从 ToolV2 构造 DeferredTool（V2 opaque 工具）。
 *
 * 注意：ToolV2 的 description/inputSchema 为私有字段（opaque brand），
 * 此处仅能拿到 name，description 与 inputSchema 由调用方显式提供。
 *
 * @param tool - V2 opaque 工具
 * @param description - 工具描述（调用方提供，因 ToolV2 不暴露 description）
 * @param inputSchema - 输入 schema（调用方提供）
 * @param source - 来源标识
 */
export const deferredFromToolV2 = (
  tool: ToolV2,
  description: string,
  inputSchema: Record<string, unknown> | undefined,
  source: DeferredToolSource = 'builtin',
): DeferredTool => ({
  name: tool.name,
  description,
  inputSchema,
  source,
  estimatedTokens: estimateToolTokens(tool.name, description, inputSchema),
  load: () => Effect.succeed(tool),
});
