// packages/llm/src/client/generate-object.ts
// generateObject 实现 — 强制 tool call 结构化输出
//
// 实现方案（与 OpenCode 一致：避免 provider-native JSON mode，行为跨协议统一）：
//   1. Schema<A> 通过 Schema.toJsonSchemaDocument 转 JSON Schema（含 $defs）
//   2. 构造 LLMTool：name="__generateObject__", inputSchema=<JSON Schema>
//   3. 调用 deps.generate({ ...opts, tools:[tool], toolChoice:{type:"tool",name:...} })
//      强制模型必须调用该 tool
//   4. 从 response.toolCalls 找到 name="__generateObject__" 的 call
//   5. Schema.decodeUnknown(schema)(call.args) 解码 → A
//   6. 解码失败 → LLMError
//
// 5 个 protocol 实现已完整（openai-chat / openai-responses / anthropic-messages /
// gemini / openai-compatible-chat），
// generateObject 现已可正常工作：deps.generate → formatRequest / fetch /
// parseStreamChunk / mergePartials → LLMResponse，从中提取 __generateObject__
// toolCall 并 Schema.decodeUnknown 解码为 A。trySync 防御性捕获潜在的同步
// ProtocolError（兼容未来新增 stub protocol），映射为 LLMError。

import { Effect, JSONSchema, Schema } from 'effect';
import type { LLMMessage, LLMRequest, LLMResponse, LLMTool } from './types';
import { LLMError } from './service';
import type { TokenUsage } from '@codepilot/shared';
// Re-export TokenUsage from shared (canonical source) for downstream consumers
export type { TokenUsage } from '@codepilot/shared';

// ============================================================================
// 常量
// ============================================================================

/** generateObject 内部强制的 tool name（与 OpenCode generate_object 对齐） */
export const GENERATE_OBJECT_TOOL_NAME = '__generateObject__';

const GENERATE_OBJECT_TOOL_DESCRIPTION = 'Return the structured result by calling this tool.';

// ============================================================================
// 辅助：Schema<A> → JSON Schema（通过 effect 包的 JSONSchema.make）
// ----------------------------------------------------------------------------
// effect@3.21.4 导出 JSONSchema（全大写），make 返回 JsonSchema7Root
// （含 $defs 定义）。@effect/schema@0.75.5 同名模块 API 一致。
// LLMTool.inputSchema 类型为 unknown，直接赋值即可。
// ============================================================================

const schemaToJsonSchema = <A>(schema: Schema.Schema<A>): JSONSchema.JsonSchema7Root =>
  JSONSchema.make(schema);

// ============================================================================
// GenerateObjectOptions / GenerateObjectDeps
// ============================================================================

export interface GenerateObjectImplOptions<A> {
  readonly model: string;
  readonly messages: readonly LLMMessage[];
  readonly schema: Schema.Schema<A>;
  readonly systemPrompt?: string;
}

export interface GenerateObjectDeps {
  readonly generate: (req: LLMRequest) => Effect.Effect<LLMResponse, LLMError>;
}

// ============================================================================
// generateObjectImpl
// ============================================================================

export const generateObjectImpl = <A>(
  opts: GenerateObjectImplOptions<A>,
  deps: GenerateObjectDeps,
): Effect.Effect<A, LLMError> =>
  Effect.gen(function* () {
    const { schema, model, messages, systemPrompt } = opts;

    // 1. Schema → JSON Schema
    const jsonSchema = schemaToJsonSchema(schema);

    // 2. 构造 LLMTool
    const tool: LLMTool = {
      name: GENERATE_OBJECT_TOOL_NAME,
      description: GENERATE_OBJECT_TOOL_DESCRIPTION,
      inputSchema: jsonSchema,
    };

    // 3. 强制 tool choice 调用 generate
    const response = yield* deps.generate({
      model,
      messages,
      systemPrompt,
      tools: [tool],
      toolChoice: { type: 'tool', name: GENERATE_OBJECT_TOOL_NAME },
    });

    // 4. 找到 __generateObject__ tool call
    const toolCall = response.toolCalls.find((tc) => tc.name === GENERATE_OBJECT_TOOL_NAME);
    if (!toolCall) {
      return yield* Effect.fail(
        new LLMError({
          message: `generateObject: model did not call the forced \`${GENERATE_OBJECT_TOOL_NAME}\` tool`,
          model,
        }),
      );
    }

    // 5. Schema.decodeUnknown 解码
    const decoded = yield* Schema.decodeUnknown(schema)(toolCall.args).pipe(
      Effect.mapError(
        (err) =>
          new LLMError({
            message: `generateObject: schema decode failed: ${String(err)}`,
            model,
            cause: err,
          }),
      ),
    );

    return decoded;
  });

// ============================================================================
// Task P1-18: runGenerateObject — 带重试机制的结构化输出 API
// ----------------------------------------------------------------------------
// 对标 OpenCode llm/llm.ts:110-144 runGenerateObject。
//
// 与现有 generateObjectImpl 的差异（向后兼容，不替换）：
//   - 输入用 prompt: string（generateObjectImpl 用 messages 数组）
//   - 返回 GenerateObjectResponse<T>（含 object + usage + finishReason）
//   - 内置重试机制：toolCall 缺失 / schema 解码失败时重试（最多 maxRetries 次）
//   - 重试时在 messages 中追加 assistant 回复 + user 失败原因提示
//   - 错误类型为 GenerateObjectError（独立于 LLMError，语义清晰）
//
// 设计决策：
//   - deps.generate 自身失败（网络/HTTP 错误）不重试 —— 这类 transient 错误应由
//     CircuitBreaker/RateLimiter 韧性模块处理，generateObject 只负责"模型行为
//     不符合预期"层面的重试。
//   - finishReason 映射：client LLMResponse.finishReason 的 "tool-calls"/"stop"
//     → "stop"，"content-filter" → "content_filter"（任务规范用下划线）。
//   - usage 字段名映射：promptTokens → inputTokens，completionTokens → outputTokens。
// ============================================================================

/** runGenerateObject 的返回结构。 */
export interface GenerateObjectResponse<T> {
  /** Schema 解码后的结构化对象。 */
  readonly object: T;
  /** Token 用量（来自最后一次成功的 generate 调用）。 */
  readonly usage: TokenUsage;
  /** 完成原因（"stop" | "length" | "content_filter"，注意下划线）。 */
  readonly finishReason: 'stop' | 'length' | 'content_filter';
}

/** runGenerateObject 专属错误（与 LLMError 分离，语义清晰）。 */
export class GenerateObjectError extends Schema.TaggedError<GenerateObjectError>()(
  'GenerateObjectError',
  {
    message: Schema.String,
    model: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** runGenerateObject 的输入选项（任务规范接口）。 */
export interface GenerateObjectOptions<T> {
  /** 期望的输出结构 Schema。 */
  readonly schema: Schema.Schema<T>;
  /** 系统提示词。 */
  readonly systemPrompt?: string;
  /** 用户提示词（构造为单条 user 消息）。 */
  readonly prompt: string;
  /** 模型 ID。 */
  readonly model: string;
  /** 采样温度。 */
  readonly temperature?: number;
  /** 最大重试次数（默认 3，总调用次数 = maxRetries + 1）。 */
  readonly maxRetries?: number;
}

/**
 * 将 client LLMResponse.finishReason 映射为任务规范的 finishReason。
 * - "stop" / "tool-calls" → "stop"（tool call 被强制调用，等价于正常停止）
 * - "length" → "length"
 * - "content-filter" → "content_filter"（下划线）
 */
const mapFinishReason = (
  r: 'stop' | 'length' | 'tool-calls' | 'content-filter',
): 'stop' | 'length' | 'content_filter' => {
  switch (r) {
    case 'length':
      return 'length';
    case 'content-filter':
      return 'content_filter';
    default:
      return 'stop';
  }
};

/** 从任意错误对象提取 message 字符串（用于 GenerateObjectError.message 组装）。 */
const errToMessage = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message;
  }
  return String(err);
};

/**
 * runGenerateObject — 给定 schema 和 prompt，返回 schema 验证过的结构化对象。
 *
 * 实现机制（对标 OpenCode runGenerateObject）：
 *   1. 合成临时 tool：{ name: GENERATE_OBJECT_TOOL_NAME, inputSchema: JSON Schema }
 *   2. 在 generate 请求中设置 toolChoice: { type: "tool", name: ... } 强制调用
 *   3. 从 response.toolCalls 提取 __generateObject__ 的 args
 *   4. Schema.decodeUnknown(schema)(args) 验证
 *   5. 失败（toolCall 缺失 / schema 解码失败）时重试，重试 prompt 追加失败原因
 *   6. 重试耗尽 → GenerateObjectError
 *
 * deps.generate 自身失败（HTTP/网络错误）不重试，直接映射为 GenerateObjectError
 * 抛出（此类 transient 错误应由 CircuitBreaker/RateLimiter 处理）。
 */
export const runGenerateObject = <T>(
  options: GenerateObjectOptions<T>,
  deps: GenerateObjectDeps,
): Effect.Effect<GenerateObjectResponse<T>, GenerateObjectError> =>
  Effect.gen(function* () {
    const maxRetries = options.maxRetries ?? 3;
    const jsonSchema = schemaToJsonSchema(options.schema);
    const tool: LLMTool = {
      name: GENERATE_OBJECT_TOOL_NAME,
      description: GENERATE_OBJECT_TOOL_DESCRIPTION,
      inputSchema: jsonSchema,
    };

    // 初始 messages：单条 user 消息（来自 prompt）
    let attemptMessages: LLMMessage[] = [{ role: 'user', content: options.prompt }];
    let lastError: GenerateObjectError | null = null;

    // 总调用次数 = maxRetries + 1（初始 + 重试）
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      // 调用 generate —— 失败时直接映射为 GenerateObjectError 并传播（不重试）
      const response = yield* deps
        .generate({
          model: options.model,
          messages: attemptMessages,
          systemPrompt: options.systemPrompt,
          tools: [tool],
          toolChoice: { type: 'tool', name: GENERATE_OBJECT_TOOL_NAME },
          temperature: options.temperature,
        })
        .pipe(
          Effect.mapError(
            (err) =>
              new GenerateObjectError({
                message: `generateObject: generate failed (attempt ${attempt + 1}): ${errToMessage(err)}`,
                model: options.model,
                cause: err as unknown,
              }),
          ),
        );

      // 找到 __generateObject__ toolCall
      const toolCall = response.toolCalls.find((tc) => tc.name === GENERATE_OBJECT_TOOL_NAME);

      if (!toolCall) {
        // 软失败：模型未调用 tool，可重试
        lastError = new GenerateObjectError({
          message: `generateObject: model did not call the forced \`${GENERATE_OBJECT_TOOL_NAME}\` tool (attempt ${attempt + 1})`,
          model: options.model,
        });
        // 追加失败原因：assistant 回复 + user 提示
        attemptMessages = [
          ...attemptMessages,
          {
            role: 'assistant',
            content: response.content || '(empty response)',
          },
          {
            role: 'user',
            content: `You must call the \`${GENERATE_OBJECT_TOOL_NAME}\` tool with the structured output. The previous attempt did not call it. Please call the tool now.`,
          },
        ];
        continue;
      }

      // Schema 解码（用 Effect.either 避免直接失败，便于重试）
      const decodedEither = yield* Effect.either(
        Schema.decodeUnknown(options.schema)(toolCall.args),
      );

      if (decodedEither._tag === 'Left') {
        // 软失败：schema 解码失败，可重试
        const decodeErr = decodedEither.left;
        lastError = new GenerateObjectError({
          message: `generateObject: schema decode failed (attempt ${attempt + 1}): ${String(decodeErr)}`,
          model: options.model,
          cause: decodeErr as unknown,
        });
        // 追加失败原因：assistant 的 toolCall args + user 解码错误提示
        attemptMessages = [
          ...attemptMessages,
          {
            role: 'assistant',
            content: JSON.stringify(toolCall.args),
          },
          {
            role: 'user',
            content: `The previous tool call failed schema validation: ${String(decodeErr)}. Please call \`${GENERATE_OBJECT_TOOL_NAME}\` again with valid structured output matching the schema.`,
          },
        ];
        continue;
      }

      // 成功：返回 GenerateObjectResponse
      return {
        object: decodedEither.right,
        usage: {
          inputTokens: response.usage.promptTokens,
          outputTokens: response.usage.completionTokens,
        },
        finishReason: mapFinishReason(response.finishReason),
      };
    }

    // 重试耗尽
    return yield* Effect.fail(
      lastError ??
        new GenerateObjectError({
          message: `generateObject: failed after ${maxRetries + 1} attempts`,
          model: options.model,
        }),
    );
  });
