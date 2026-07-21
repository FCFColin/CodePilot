// packages/llm/src/route/utils/tool-schema.ts
// Tool schema 转换为 OpenAI / Anthropic 格式（共享 utils，Task P1-19）
//
// 提取并扩展自 adapter.ts:convertToolsToOpenAI。
// 让 OpenAI-compat provider 与 Anthropic provider 在 tool schema 转换上
// 共用同一份逻辑，避免每个 provider 各写一遍 input_schema ↔ parameters 映射。
//
// 与 OpenCode 的 protocols/utils/tool-schema.ts 范围不同 —— OpenCode 还处理
// Gemini / Moonshot 的特殊 schema 投影，CodePilot 暂未引入这两个 provider
// 的 schema 兼容层，故此处仅覆盖 OpenAI ↔ Anthropic 互转。

// ============================================================================
// 类型定义
// ============================================================================

/** OpenAI 格式 tool：{ type:"function", function:{ name, description, parameters } } */
export interface OpenAIToolSchema {
  readonly type: 'function';
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters?: unknown;
  };
}

/** Anthropic 格式 tool：{ name, description, input_schema } */
export interface AnthropicToolSchema {
  readonly name: string;
  readonly description?: string;
  readonly input_schema?: unknown;
}

// ============================================================================
// 辅助
// ============================================================================

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// ============================================================================
// 单个 tool 转换
// ============================================================================

/**
 * 将单个 tool schema 转换为 OpenAI 格式。
 * - 已是 OpenAI 格式（含 `type:"function"` + `function` 对象）→ 透传
 * - Anthropic 格式（含 `name` + `input_schema`）→ 转换为 OpenAI
 * - 其他形状（如 plain `{ name, parameters }`）→ 补全 type/function 外壳
 *
 * 对应 adapter.ts:convertToolsToOpenAI 的核心逻辑，提取为单 tool 函数
 * 以支持增量调用与类型标注。
 */
export function toOpenAIToolSchema(tool: unknown): OpenAIToolSchema | unknown {
  if (!isObject(tool)) return tool;
  // 已是 OpenAI 格式 —— 透传
  if (tool['type'] === 'function' && isObject(tool['function'])) {
    return tool;
  }
  // Anthropic 格式或裸 schema —— 包装为 OpenAI function
  const fn: { name: unknown; description: unknown; parameters?: unknown } = {
    name: tool['name'],
    description: tool['description'] ?? '',
  };
  if (tool['input_schema'] !== undefined) {
    fn.parameters = tool['input_schema'];
  } else if (tool['parameters'] !== undefined) {
    fn.parameters = tool['parameters'];
  }
  return { type: 'function', function: fn };
}

/**
 * 从 Anthropic 格式构造 OpenAI tool schema（显式命名的转换函数）。
 * 与 toOpenAIToolSchema 内部分支相同，但类型更明确。
 */
export function fromAnthropicToolSchema(tool: AnthropicToolSchema): OpenAIToolSchema {
  const fn: {
    name: string;
    description: string;
    parameters?: unknown;
  } = {
    name: tool.name,
    description: tool.description ?? '',
  };
  if (tool.input_schema !== undefined) {
    fn.parameters = tool.input_schema;
  }
  return { type: 'function', function: fn };
}

/**
 * 从 OpenAI 格式反向构造 Anthropic tool schema。
 * 用于把内部 tool 注册表回写为 Anthropic 期望的 input_schema 形状。
 */
export function toAnthropicToolSchema(tool: OpenAIToolSchema): AnthropicToolSchema {
  const fn = tool.function;
  const out: {
    name: string;
    description?: string;
    input_schema?: unknown;
  } = {
    name: fn.name,
    description: fn.description,
  };
  if (fn.parameters !== undefined) {
    out.input_schema = fn.parameters;
  }
  return out;
}

// ============================================================================
// 批量转换
// ============================================================================

/** 批量转换 tool schemas 到 OpenAI 格式。 */
export function toOpenAIToolSchemas(tools: ReadonlyArray<unknown>): unknown[] {
  return tools.map(toOpenAIToolSchema);
}

/**
 * 兼容旧调用方（adapter.ts:convertToolsToOpenAI 的等价函数）。
 *
 * 后续 adapter.ts 改造时可改为 `export { convertToolsToOpenAI } from "./protocols/utils"`，
 * 消除重复实现。
 */
export function convertToolsToOpenAI(tools: ReadonlyArray<unknown>): unknown[] {
  return toOpenAIToolSchemas(tools);
}
