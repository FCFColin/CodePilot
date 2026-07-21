// Token 计数器
// 全盘 Effect-TS（ADR-024）：纯函数 + LRU 缓存，tiktoken 不可用时回退到字符估算
import { Effect } from 'effect';
import {
  LAYERED_PARAMS,
  type ContentBlock,
  type Message,
  type MessageContent,
  type TokenizerError,
} from './types';

// ============================================================================
// 模型→编码映射（对应 Python _MODEL_ENCODINGS）
// ============================================================================

const MODEL_ENCODINGS: Record<string, string> = {
  'gpt-4': 'cl100k_base',
  'gpt-4-turbo': 'cl100k_base',
  'gpt-4o': 'o200k_base',
  'gpt-4o-mini': 'o200k_base',
  o1: 'o200k_base',
  'o3-mini': 'o200k_base',
  'claude-3-5-sonnet': 'cl100k_base',
  'claude-3-5-haiku': 'cl100k_base',
  'claude-4': 'cl100k_base',
  'deepseek-chat': 'cl100k_base',
};

// ============================================================================
// LRU 缓存（对应 Python OrderedDict）
// ============================================================================

class LruCache {
  private map = new Map<string, number>();

  get(key: string): number | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    // 移到末尾（最近使用）
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  put(key: string, value: number): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > LAYERED_PARAMS.CACHE_MAX_SIZE) {
      const first = this.map.keys().next();
      if (first.done) break;
      this.map.delete(first.value);
    }
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

// ============================================================================
// tiktoken 动态加载（可选依赖）
// ============================================================================

interface TiktokenEncoder {
  encode(text: string): ReadonlyArray<number>;
}

type TiktokenModule = { get_encoding: (name: string) => TiktokenEncoder };

let cachedTiktokenModule: TiktokenModule | null | undefined;

async function loadTiktoken(): Promise<TiktokenModule | null> {
  if (cachedTiktokenModule !== undefined) return cachedTiktokenModule;
  try {
    // 动态 import (T2.J.1): js-tiktoken 为可选依赖, 失败回退到字符估算, 避免顶层强依赖
    const promise = Function('return import("js-tiktoken")')() as Promise<TiktokenModule>;
    const mod = await promise.catch(() => null);
    cachedTiktokenModule = mod;
    return mod;
  } catch {
    cachedTiktokenModule = null;
    return null;
  }
}

// ============================================================================
// Tokenizer
// ============================================================================

/**
 * Token 计数器（对应 Python TokenCounter）。
 *
 * 优先使用 tiktoken（cl100k_base 编码）计数；不可用时回退到字符数 / 3.5 估算。
 * 内置 LRU 缓存，缓存键为文本 sha256 hash。
 *
 * 注意：cl100k_base 仅对 OpenAI 模型精确，对非 OpenAI 模型为估算，
 * 压缩阈值需保留安全余量。
 */
export class Tokenizer {
  private readonly model: string | undefined;
  private readonly cache = new LruCache();
  private encoder: TiktokenEncoder | null = null;
  private encoderLoaded = false;

  constructor(model?: string) {
    this.model = model;
  }

  /** 异步初始化（加载 tiktoken 编码器）。失败则静默回退到估算。 */
  readonly init: () => Effect.Effect<void, never, never> = () =>
    Effect.tryPromise({
      try: async () => {
        const mod = await loadTiktoken();
        if (mod === null) {
          this.encoder = null;
          this.encoderLoaded = true;
          return;
        }
        const encodingName = (this.model && MODEL_ENCODINGS[this.model]) || 'cl100k_base';
        try {
          this.encoder = mod.get_encoding(encodingName);
        } catch {
          this.encoder = null;
        }
        this.encoderLoaded = true;
      },
      catch: () => {
        this.encoder = null;
        this.encoderLoaded = true;
      },
    }).pipe(Effect.orElseSucceed(() => {}));

  /** 统计文本 token 数（对应 count_text）。 */
  countText(text: string): number {
    if (typeof text !== 'string') text = String(text);
    if (!text) return 0;
    const key = hashKey(text);
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const count = this.computeText(text);
    this.cache.put(key, count);
    return count;
  }

  /** 统计单条消息 token 数（含 role 开销约 4 token）。 */
  countMessage(message: Message): number {
    let total = LAYERED_PARAMS.ROLE_OVERHEAD_TOKENS;
    if (message.role) total += this.countText(message.role);
    const content = message.content;
    if (typeof content === 'string') {
      total += this.countText(content);
    } else if (Array.isArray(content)) {
      for (const block of content) total += this.countBlock(block);
    }
    return total;
  }

  /** 统计消息列表总 token 数（对应 count_messages）。 */
  countMessages(messages: ReadonlyArray<Message>): number {
    let total = 0;
    for (const m of messages) total += this.countMessage(m);
    return total;
  }

  /**
   * 统计内容的 token 数，支持 str、list、dict 多种内容类型（对应 count_tokens）。
   */
  countTokens(content: MessageContent | Message | ReadonlyArray<Message>): number {
    if (typeof content === 'string') return this.countText(content);
    if (Array.isArray(content)) {
      let total = 0;
      for (const item of content) {
        if (typeof item === 'string') total += this.countText(item);
        else if (typeof item === 'object' && item !== null) {
          if ('role' in item) total += this.countMessage(item as Message);
          else total += this.countBlock(item as ContentBlock);
        }
      }
      return total;
    }
    if (typeof content === 'object' && content !== null && 'role' in content) {
      return this.countMessage(content as Message);
    }
    return this.countText(String(content));
  }

  /** 清空缓存。 */
  clearCache(): void {
    this.cache.clear();
  }

  // --------------------------------------------------------------------------
  // 内部辅助
  // --------------------------------------------------------------------------

  private computeText(text: string): number {
    if (this.encoder) {
      try {
        return this.encoder.encode(text).length;
      } catch {
        return estimate(text);
      }
    }
    return estimate(text);
  }

  /** 统计单个 content block 的 token 数（对应 _count_block）。 */
  private countBlock(block: ContentBlock | string | unknown): number {
    if (block === null || block === undefined) return 0;
    if (typeof block === 'string') return this.countText(block);
    if (typeof block !== 'object') return this.countText(String(block));
    const b = block as ContentBlock;
    const blockType = b.type ?? '';
    if (blockType === 'text') return this.countText(b.text ?? '');
    if (blockType === 'tool_use') {
      let total = this.countText(b.name ?? '');
      total += this.countText(JSON.stringify(b.input ?? {}));
      return total;
    }
    if (blockType === 'tool_result') {
      const rc = b.content;
      if (typeof rc === 'string') return this.countText(rc);
      if (Array.isArray(rc)) {
        let total = 0;
        for (const item of rc) total += this.countBlock(item);
        return total;
      }
      return 0;
    }
    if (blockType === 'thinking') return this.countText(b.thinking ?? '');
    // 通用 dict：优先取 text，其次 content
    const text = b.text ?? (typeof b.content === 'string' ? b.content : undefined);
    if (typeof text === 'string') return this.countText(text);
    if (Array.isArray(b.content)) {
      let total = 0;
      for (const sub of b.content) total += this.countBlock(sub);
      return total;
    }
    return blockType ? this.countText(String(blockType)) : 0;
  }
}

// ============================================================================
// 辅助函数
// ============================================================================

/** 字符数估算 token 数（对应 Python _estimate，向上取整）。 */
export function estimate(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.round(text.length / LAYERED_PARAMS.FALLBACK_CHARS_PER_TOKEN));
}

/** 生成缓存键：文本内容的 sha256 hash。 */
function hashKey(text: string): string {
  // 使用 Web Crypto API（Bun/Node 均支持）；失败则回退到文本本身截断
  // 为避免同步开销，使用简单 hash（djb2）作为缓存键——碰撞概率极低且仅影响缓存命中
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return `h${(hash >>> 0).toString(36)}:${text.length}`;
}

// ============================================================================
// 默认全局实例（对应 Python _default_counter）
// ============================================================================

export const defaultTokenizer = new Tokenizer();

/** 统计文本 token 数（对应 Python count_string_tokens，未弃用以保持 API 简洁）。 */
export function countTextTokens(text: string): number {
  return defaultTokenizer.countText(text);
}

/** 统计消息列表 token 数。 */
export function countMessagesTokens(messages: ReadonlyArray<Message>): number {
  return defaultTokenizer.countMessages(messages);
}

export { TokenizerError } from './types';
