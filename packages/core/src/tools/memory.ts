import { Effect } from 'effect';
import { MemoryService } from '../memory';
import { MemoryInput } from '../schema';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder } from '../utils';
import type { ToolV2 } from '@codepilot/tool';
import { toolDefinitionToV2 } from './registry/v2-bridge';

/**
 * memory tool — 跨会话持久记忆操作（迁移自 Python memory/manager.py）。
 *
 * 对应 Python: codepilot/memory/manager.py（MemoryManager）+
 *             codepilot_tools 中无直接等价（Python 通过 /memory 命令调用）。
 *
 * 设计要点（与 Python 版对齐）:
 * - add: 保存记忆（Python: save_project_memory / save_global_memory）
 * - get: 按 key 获取（Python: list_memories()[scope][index]）
 * - list: 列出全部（Python: list_memories()）
 * - delete: 按 key 删除（Python: delete_project_memory / delete_global_memory）
 * - clear: 清空（Python: clear_all_memories）
 * - render: 渲染为文本（Python: get_all_memories_text）
 * - scope: project/general（Python 一致）
 *
 * 与 Python 版差异:
 * - Python 通过 CLI /memory 命令调用；TS 暴露为 agent tool
 * - Python index-based 访问；TS key-based 访问（与 MemoryService 设计一致）
 * - Python 区分 project/global 双层；TS 统一 scope 字段
 *
 * 依赖: MemoryService（持久化由 Layer 实现，Drizzle SQLite memories 表）
 */

export const name = 'memory';

type MemoryInputType = typeof MemoryInput.Type;

export const description = `Persist and query cross-session memory. Actions: add (key+content, optional scope/tags), get (by key), list (optional scope filter), delete (by key), clear (all or by scope), render (all memory as text). Scopes: project (workspace-scoped, default) or general (global). Memory survives process restarts.`;

const decodeInput = makeDecoder(name, MemoryInput);

export interface MemoryToolDeps {
  readonly memory: typeof MemoryService.Service;
}

/**
 * 创建 memory 工具实例。
 *
 * @param deps.memory MemoryService 实例
 */
export const makeMemoryTool = (deps: MemoryToolDeps): ToolDefinition => ({
  name,
  description,
  execute: (rawInput: unknown, _ctx: ToolContext): Effect.Effect<ToolResult, ToolError> =>
    Effect.gen(function* () {
      const input = yield* decodeInput(rawInput);
      const mem = deps.memory;

      switch (input.action) {
        case 'add': {
          if (!input.key || !input.key.trim()) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=add requires 'key' parameter"),
            );
          }
          if (!input.content || !input.content.trim()) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=add requires 'content' parameter"),
            );
          }
          yield* mem
            .add(input.key, input.content, {
              scope: input.scope,
              tags: input.tags,
            })
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Memory add failed: ${err.message}`, err),
              ),
            );
          return textResult(`Memory saved: ${input.key} (scope=${input.scope ?? 'project'})`, {
            metadata: { action: 'add', key: input.key, scope: input.scope ?? 'project' },
          });
        }

        case 'get': {
          if (!input.key) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=get requires 'key' parameter"),
            );
          }
          const entry = yield* mem
            .get(input.key)
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Memory get failed: ${err.message}`, err),
              ),
            );
          if (!entry) {
            return textResult(`Memory not found: ${input.key}`, {
              isError: true,
              metadata: { action: 'get', key: input.key, found: false },
            });
          }
          const output =
            `Key: ${entry.key}\n` +
            `Scope: ${entry.scope}\n` +
            `Created: ${entry.createdAt}\n` +
            `Updated: ${entry.updatedAt}\n` +
            `Tags: ${entry.tags.join(', ') || '(none)'}\n\n` +
            `--- Content ---\n${entry.content}`;
          return textResult(output, {
            metadata: {
              action: 'get',
              key: entry.key,
              scope: entry.scope,
              contentLength: entry.content.length,
            },
          });
        }

        case 'list': {
          const entries = yield* mem
            .list(input.scope ? { scope: input.scope } : undefined)
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Memory list failed: ${err.message}`, err),
              ),
            );
          if (entries.length === 0) {
            return textResult('Memory store is empty.', {
              metadata: { action: 'list', count: 0 },
            });
          }
          const lines = entries.map(
            (e) =>
              `  - [${e.scope}] ${e.key}: ${e.content.slice(0, 80)}${e.content.length > 80 ? '...' : ''}`,
          );
          return textResult(`Memory (${entries.length} entries):\n${lines.join('\n')}`, {
            metadata: { action: 'list', count: entries.length },
          });
        }

        case 'delete': {
          if (!input.key) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=delete requires 'key' parameter"),
            );
          }
          yield* mem
            .delete(input.key)
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Memory delete failed: ${err.message}`, err),
              ),
            );
          return textResult(`Memory deleted: ${input.key}`, {
            metadata: { action: 'delete', key: input.key },
          });
        }

        case 'clear': {
          yield* mem
            .clear(input.scope ? { scope: input.scope } : undefined)
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Memory clear failed: ${err.message}`, err),
              ),
            );
          return textResult(
            `Memory cleared${input.scope ? ` (scope=${input.scope})` : ' (all scopes)'}`,
            {
              metadata: { action: 'clear', scope: input.scope },
            },
          );
        }

        case 'render': {
          const text = yield* mem
            .renderAllText()
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Memory render failed: ${err.message}`, err),
              ),
            );
          return textResult(text || '(no memory entries)', {
            metadata: { action: 'render', length: text.length },
          });
        }
      }
    }),
});

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * 创建 memory 工具 V2 实例（opaque ToolV2）。
 *
 * 与 legacy makeMemoryTool 并行：
 * - legacy makeMemoryTool(deps): ToolDefinition，继续通过 ToolRegistryService 注册
 * - V2 makeMemoryToolV2(deps): ToolV2，通过 LocationRegistry 注册（Task 14）
 *
 * 未集成 ManagedFiles（memory output 为列表/文本，不会超阈值）。
 */
export const makeMemoryToolV2 = (deps: MemoryToolDeps): ToolV2<typeof MemoryInput.Type, unknown> =>
  toolDefinitionToV2(makeMemoryTool(deps), MemoryInput);
