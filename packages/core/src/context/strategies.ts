import { Effect } from 'effect';
import type { Tokenizer } from './tokenizer';
import type { CompressLLM } from './compress-llm';
import {
  CompressionStats,
  ContextError,
  IMPORTANCE_INDICATORS,
  LAYER_THRESHOLDS,
  LAYERED_PARAMS,
  type ContentBlock,
  type Message,
} from './types';

function blockToText(block: ContentBlock | string): string | null {
  if (typeof block === 'string') return block;
  const text = block.text ?? (typeof block.content === 'string' ? block.content : undefined);
  if (typeof text === 'string') return text;
  if (Array.isArray(block.content)) return contentToText(block.content);
  if (block.type) return `[${block.type}]`;
  return null;
}

function contentToText(content: Message['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      const t = blockToText(block);
      if (t !== null) parts.push(t);
    }
    return parts.join('\n');
  }
  return '';
}

function messagesToText(messages: ReadonlyArray<Message>): string {
  const lines: string[] = [];
  for (const msg of messages) {
    lines.push(`[${msg.role}]: ${contentToText(msg.content)}`);
  }
  return lines.join('\n\n');
}

function isToolOutput(content: Message['content']): boolean {
  if (typeof content === 'string') return content.includes('Result:') || content.length > 500;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block === 'string' && (block.includes('Result:') || block.length > 500))
        return true;
      if (typeof block === 'object' && block !== null) {
        const t = block.text ?? (typeof block.content === 'string' ? block.content : undefined);
        if (typeof t === 'string' && (t.includes('Result:') || t.length > 500)) return true;
      }
    }
  }
  return false;
}

function splitMessages(
  messages: ReadonlyArray<Message>,
  preserveRecentTurns: number,
  tokenizer?: Tokenizer,
  minPreserveRatio = 0,
): [Message[], Message[]] {
  if (preserveRecentTurns <= 0 || messages.length === 0) {
    return [messages.slice(), []];
  }
  const userIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'user') userIndices.push(i);
  }
  if (userIndices.length < preserveRecentTurns) {
    return [[], messages.slice()];
  }
  let splitIdx = userIndices[userIndices.length - preserveRecentTurns];
  if (tokenizer && minPreserveRatio > 0) {
    const totalTokens = tokenizer.countMessages(messages);
    const minPreserveTokens = Math.floor(totalTokens * minPreserveRatio);
    let preservedTokens = tokenizer.countMessages(messages.slice(splitIdx));
    while (preservedTokens < minPreserveTokens && splitIdx > 0) {
      splitIdx = Math.max(0, splitIdx - 1);
      preservedTokens = tokenizer.countMessages(messages.slice(splitIdx));
    }
  }
  return [messages.slice(0, splitIdx), messages.slice(splitIdx)];
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + '...';
}

function extractiveSummary(messages: ReadonlyArray<Message>, tokenizer: Tokenizer): string {
  if (messages.length === 0) return '';
  const lines: string[] = [];
  const totalTokens = tokenizer.countMessages(messages);
  lines.push(`[Summary of ${messages.length} earlier messages (${totalTokens} tokens)]`);
  const first = messages[0];
  lines.push(`First [${first.role}]: ${truncateText(contentToText(first.content), 200)}`);
  if (messages.length > 2) {
    lines.push(`... ${messages.length - 2} messages omitted ...`);
  }
  if (messages.length > 1) {
    const last = messages[messages.length - 1];
    lines.push(`Last [${last.role}]: ${truncateText(contentToText(last.content), 200)}`);
  }
  return lines.join('\n');
}

function compressTruncate(compressible: ReadonlyArray<Message>, tokenizer: Tokenizer): string {
  const n = compressible.length;
  const tokens = tokenizer.countMessages(compressible);
  return `[Earlier conversation truncated: ${n} messages, ${tokens} tokens]`;
}

function compressSummary(
  compressible: ReadonlyArray<Message>,
  tokenizer: Tokenizer,
  compressLLM?: CompressLLM['Type'],
  previousSummary?: string,
): Effect.Effect<string, ContextError> {
  return Effect.gen(function* () {
    if (compressLLM) {
      const available = yield* compressLLM.isAvailable();
      if (available) {
        const result = yield* compressLLM
          .summarize({
            messages: compressible,
            previousSummary,
            style: 'brief',
          })
          .pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning(
                '[ContextStrategies] LLM summarize 失败（降级到 extractiveSummary）',
                { cause },
              ).pipe(Effect.andThen(Effect.succeed(null))),
            ),
          );
        if (result && result.summary) {
          return result.summary;
        }
      }
    }
    return extractiveSummary(compressible, tokenizer);
  });
}

function isImportantMessage(msg: Message): boolean {
  const text = contentToText(msg.content).toLowerCase();
  for (const kw of IMPORTANCE_INDICATORS.ERROR_KEYWORDS) {
    if (text.includes(kw.toLowerCase())) return true;
  }
  for (const kw of IMPORTANCE_INDICATORS.DECISION_KEYWORDS) {
    if (text.includes(kw.toLowerCase())) return true;
  }
  if (msg.role === 'system') return true;
  return false;
}

function classifyByImportance(messages: ReadonlyArray<Message>): {
  important: Message[];
  secondary: Message[];
  oldest: Message[];
} {
  if (messages.length === 0) {
    return { important: [], secondary: [], oldest: [] };
  }
  const third = Math.max(1, Math.floor(messages.length / 3));
  const oldest = messages.slice(0, third);
  const secondary = messages.slice(third, third * 2);
  const recent = messages.slice(third * 2);

  const important: Message[] = [];
  for (const msg of recent) {
    if (isImportantMessage(msg)) important.push(msg);
  }
  if (important.length < Math.floor(IMPORTANCE_INDICATORS.HYBRID_PRESERVE_IMPORTANT_MAX / 2)) {
    for (const msg of secondary) {
      if (isImportantMessage(msg)) important.push(msg);
    }
  }
  return { important, secondary, oldest };
}

function compressHybrid(
  compressible: ReadonlyArray<Message>,
  tokenizer: Tokenizer,
  compressLLM?: CompressLLM['Type'],
): Effect.Effect<{ summary: string; preservedMessages: Message[] }, ContextError> {
  return Effect.gen(function* () {
    const { important, secondary, oldest } = classifyByImportance(compressible);
    const preservedMessages = important.slice(
      0,
      IMPORTANCE_INDICATORS.HYBRID_PRESERVE_IMPORTANT_MAX,
    );

    let secondarySummary = '';
    if (secondary.length > 0) {
      secondarySummary = yield* compressSummary(secondary, tokenizer, compressLLM);
    }

    const oldestSummary = compressTruncate(oldest, tokenizer);

    const parts: string[] = [];
    if (oldestSummary) parts.push(oldestSummary);
    if (secondarySummary) parts.push(`[Secondary messages summary]\n${secondarySummary}`);
    if (preservedMessages.length > 0) {
      parts.push(`[Preserved important messages]\n${messagesToText(preservedMessages)}`);
    }

    return {
      summary: parts.join('\n\n'),
      preservedMessages,
    };
  });
}

function extractKeywords(text: string, count: number): string[] {
  const words = text
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .filter((w) => !/^[0-9\W]+$/.test(w));
  const unique = [...new Set(words)];
  return unique.sort((a, b) => b.length - a.length).slice(0, count);
}

function compressL2(
  compressible: ReadonlyArray<Message>,
  tokenizer: Tokenizer,
  compressLLM?: CompressLLM['Type'],
): Effect.Effect<{ summary: string; preservedMessages: Message[] }, ContextError> {
  return Effect.gen(function* () {
    if (compressible.length === 0) {
      return { summary: '', preservedMessages: [] };
    }

    const recentCount = IMPORTANCE_INDICATORS.L2_RECENT_RAW_COUNT;
    const batchSize = IMPORTANCE_INDICATORS.L2_MIDDLE_BATCH_SIZE;

    const recentRaw = compressible.slice(-Math.min(recentCount, compressible.length));
    const remaining = compressible.slice(0, compressible.length - recentRaw.length);

    const middleEnd = Math.max(0, remaining.length - batchSize);
    const middle = middleEnd > 0 ? remaining.slice(0, middleEnd) : [];
    const oldest = middleEnd > 0 ? remaining.slice(middleEnd) : remaining;

    const preservedMessages = recentRaw;

    let middleSummary = '';
    if (middle.length > 0) {
      const batches: Message[][] = [];
      for (let i = 0; i < middle.length; i += batchSize) {
        batches.push(middle.slice(i, i + batchSize));
      }
      const batchSummaries: string[] = [];
      for (const batch of batches) {
        const summary = yield* compressSummary(batch, tokenizer, compressLLM);
        batchSummaries.push(summary);
      }
      middleSummary = batchSummaries.join('\n\n');
    }

    let oldestKeywords = '';
    if (oldest.length > 0) {
      const keywordsPerMsg = IMPORTANCE_INDICATORS.L2_OLDEST_KEYWORDS_PER_MSG;
      const keywordLines = oldest.map((msg) => {
        const text = contentToText(msg.content);
        const words = extractKeywords(text, keywordsPerMsg);
        return `[${msg.role}]: ${words.join(', ')}`;
      });
      oldestKeywords = `[Oldest messages keywords]\n${keywordLines.join('\n')}`;
    }

    const parts: string[] = [];
    if (oldestKeywords) parts.push(oldestKeywords);
    if (middleSummary) parts.push(`[Middle messages summary]\n${middleSummary}`);
    if (preservedMessages.length > 0) {
      parts.push(`[Recent ${preservedMessages.length} raw messages preserved]`);
    }

    return {
      summary: parts.join('\n\n'),
      preservedMessages,
    };
  });
}

interface LayeredConfig {
  readonly tokenizer: Tokenizer;
}

function compressLayered(
  messages: ReadonlyArray<Message>,
  systemPrompt: string,
  currentTokens: number,
  maxTokens: number,
  cfg: LayeredConfig,
  compressLLM?: CompressLLM['Type'],
): Effect.Effect<{ messages: Message[]; stats: CompressionStats }, ContextError> {
  return Effect.gen(function* () {
    const { tokenizer } = cfg;
    const usageRatio = maxTokens > 0 ? currentTokens / maxTokens : 0;
    let stats = new CompressionStats({
      before_tokens: currentTokens,
      after_tokens: currentTokens,
      messages_compressed: 0,
      strategy: 'layered',
      layers_applied: [],
      messages_removed: 0,
    });
    if (usageRatio < LAYER_THRESHOLDS.LAYER_0) {
      return { messages: [...messages], stats };
    }

    let compressed = [...messages];

    if (usageRatio >= LAYER_THRESHOLDS.LAYER_0) {
      compressed = maskObservations(compressed, maxTokens, tokenizer);
      stats = new CompressionStats({
        ...stats,
        layers_applied: [...stats.layers_applied, 'observation_masking'],
      });
      const newTokens = tokenizer.countMessages(compressed);
      if (maxTokens > 0 && newTokens / maxTokens < LAYER_THRESHOLDS.LAYER_1) {
        stats = new CompressionStats({ ...stats, after_tokens: newTokens });
        return { messages: compressed, stats };
      }
    }

    if (usageRatio >= LAYER_THRESHOLDS.LAYER_1) {
      compressed = truncateToolResults(compressed);
      stats = new CompressionStats({
        ...stats,
        layers_applied: [...stats.layers_applied, 'tool_result_truncation'],
      });
      const newTokens = tokenizer.countMessages(compressed);
      if (maxTokens > 0 && newTokens / maxTokens < LAYER_THRESHOLDS.LAYER_2) {
        stats = new CompressionStats({ ...stats, after_tokens: newTokens });
        return { messages: compressed, stats };
      }
    }

    if (usageRatio >= LAYER_THRESHOLDS.LAYER_2) {
      const [compressible, preserved] = splitPreserveTail(
        compressed,
        Math.floor(maxTokens * LAYERED_PARAMS.PRESERVE_TAIL_RATIO),
        tokenizer,
      );
      if (compressible.length > 0) {
        const l2Result = yield* compressL2(compressible, tokenizer, compressLLM);
        stats = new CompressionStats({
          ...stats,
          layers_applied: [...stats.layers_applied, 'l2_layered_compression'],
          messages_compressed: compressible.length,
        });
        const summaryMsg: Message = {
          role: 'system',
          content: l2Result.summary,
          _compressed: true,
        };
        compressed = [summaryMsg, ...l2Result.preservedMessages, ...preserved];
      }
      const newTokens = tokenizer.countMessages(compressed);
      if (maxTokens > 0 && newTokens / maxTokens < LAYER_THRESHOLDS.LAYER_3) {
        stats = new CompressionStats({ ...stats, after_tokens: newTokens });
        return { messages: compressed, stats };
      }
    }

    compressed = forceTruncate(compressed, maxTokens, tokenizer);
    stats = new CompressionStats({
      ...stats,
      layers_applied: [...stats.layers_applied, 'force_truncation'],
      after_tokens: tokenizer.countMessages(compressed),
    });
    return { messages: compressed, stats };
  });
}

function splitPreserveTail(
  messages: ReadonlyArray<Message>,
  preserveTokens: number,
  tokenizer: Tokenizer,
): [Message[], Message[]] {
  let preservedCount = 0;
  let preservedTokens = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msgTokens = tokenizer.countMessage(messages[i]);
    if (preservedTokens + msgTokens > preserveTokens) break;
    preservedTokens += msgTokens;
    preservedCount++;
  }
  const splitIdx = messages.length - preservedCount;
  return [messages.slice(0, splitIdx), messages.slice(splitIdx)];
}

function maskObservations(
  messages: ReadonlyArray<Message>,
  maxTokens: number,
  tokenizer: Tokenizer,
): Message[] {
  const preserveTokens = Math.floor(maxTokens * LAYERED_PARAMS.PRESERVE_TAIL_RATIO);
  const [old, recent] = splitPreserveTail(messages, preserveTokens, tokenizer);
  const result: Message[] = [];
  for (const msg of old) {
    if (msg.role === 'tool' || msg.role === 'ipython') {
      const content = msg.content;
      if (typeof content === 'string' && content.length > LAYERED_PARAMS.MAX_SINGLE_RESULT_CHARS) {
        const lines = content.split('\n');
        if (
          lines.length >
          LAYERED_PARAMS.OBSERVATION_HEAD_LINES + LAYERED_PARAMS.OBSERVATION_TAIL_LINES
        ) {
          const head = lines.slice(0, LAYERED_PARAMS.OBSERVATION_HEAD_LINES).join('\n');
          const tail = lines.slice(-LAYERED_PARAMS.OBSERVATION_TAIL_LINES).join('\n');
          const folded =
            lines.length -
            LAYERED_PARAMS.OBSERVATION_HEAD_LINES -
            LAYERED_PARAMS.OBSERVATION_TAIL_LINES;
          result.push({ ...msg, content: `${head}\n[... ${folded} lines folded ...]\n${tail}` });
          continue;
        }
      }
    }
    result.push(msg);
  }
  result.push(...recent);
  return result;
}

function truncateToolResults(messages: ReadonlyArray<Message>): Message[] {
  const result: Message[] = [];
  for (const msg of messages) {
    if (msg.role === 'tool' || msg.role === 'ipython') {
      const content = msg.content;
      if (
        typeof content === 'string' &&
        content.length > LAYERED_PARAMS.MAX_SINGLE_RESULT_CHARS * 2
      ) {
        const lines = content.split('\n');
        if (lines.length > 30) {
          const head = lines.slice(0, 10).join('\n');
          const tail = lines.slice(-5).join('\n');
          result.push({
            ...msg,
            content: `${head}\n[... ${lines.length - 15} lines truncated ...]\n${tail}`,
          });
          continue;
        }
      }
    }
    result.push(msg);
  }
  return result;
}

function forceTruncate(
  messages: ReadonlyArray<Message>,
  maxTokens: number,
  tokenizer: Tokenizer,
): Message[] {
  const targetTokens = Math.floor(maxTokens * 0.7);
  const preserveTokens = Math.floor(maxTokens * LAYERED_PARAMS.PRESERVE_TAIL_RATIO);
  const [oldMsgs, recentMsgs] = splitPreserveTail(messages, preserveTokens, tokenizer);
  let total = tokenizer.countMessages(messages);
  const compressedMsgs: Message[] = [];
  const truncatable: Message[] = [];
  for (const msg of oldMsgs) {
    if (msg._compressed) compressedMsgs.push(msg);
    else truncatable.push(msg);
  }
  let removeCount = 0;
  while (removeCount < truncatable.length && total > targetTokens) {
    total -= tokenizer.countMessage(truncatable[removeCount]);
    removeCount++;
  }
  return [...compressedMsgs, ...truncatable.slice(removeCount), ...recentMsgs];
}

export {
  blockToText,
  contentToText,
  messagesToText,
  isToolOutput,
  splitMessages,
  compressTruncate,
  compressSummary,
  compressHybrid,
  compressL2,
  compressLayered,
  splitPreserveTail,
  maskObservations,
  truncateToolResults,
  forceTruncate,
};
export type { LayeredConfig };
