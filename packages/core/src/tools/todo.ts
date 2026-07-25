import { Effect, Ref, Schema } from 'effect';
import { TodoInput } from '../schema';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import type { ToolV2 } from '../tool-framework';

/**
 * todo tool — 内存 Todo 列表管理（对应 Python plan_tool.py 语义）。
 *
 * 设计要点（与 Python plan_tool.py 对齐）:
 * - 类级别存储当前 todo 列表（Python: _current_plan 类属性；TS: Effect Ref<Map>）
 * - 支持 add/list/update/remove/clear 操作（Python: create/update/status）
 * - 步骤状态: pending/in_progress/completed/failed（Python 一致）
 * - 格式化输出含状态图标（Python: [ ]/[~]/[✓]/[✗]）
 *
 * 与 Python 版差异:
 * - Python 仅支持单计划（_current_plan）；TS 支持多 todo 项（按 id 索引）
 * - Python 状态 status 改名为 action=list；Python create → TS add
 * - TS 新增 remove/clear 操作
 * - 使用 Effect Ref 替代 Python 类属性（Fiber 安全）
 * - 进程级共享：Ref 在模块加载时创建，跨 ToolContext 共享
 */

export const name = 'todo';

type TodoInputType = typeof TodoInput.Type;

export const description = `Manage an in-memory todo list. Actions: add (create a todo with content+priority), list (show all), update (change status by id), remove (delete by id), clear (delete all). Statuses: pending/in_progress/completed/failed. Priorities: low/medium/high. Note: todos are session-scoped and lost on process restart.`;

interface TodoItem {
  readonly id: string;
  readonly content: string;
  readonly status: 'pending' | 'in_progress' | 'completed' | 'failed';
  readonly priority: 'low' | 'medium' | 'high';
  readonly createdAt: number;
  readonly updatedAt: number;
}

// Ref.unsafeMake 避免在模块作用域调用 Effect.runSync（Effect-TS 反模式）
let todosRef: Ref.Ref<Map<string, TodoItem>> | undefined;
const getTodosRef = (): Ref.Ref<Map<string, TodoItem>> => {
  if (!todosRef) {
    todosRef = Ref.unsafeMake(new Map<string, TodoItem>());
  }
  return todosRef;
};

let idCounterRef = 0;
const nextId = (): string => {
  idCounterRef += 1;
  return `todo-${Date.now().toString(36)}-${idCounterRef}`;
};

const decodeInput = makeDecoder(name, TodoInput);

const STATUS_ICONS: Record<TodoItem['status'], string> = {
  pending: '[ ]',
  in_progress: '[~]',
  completed: '[✓]',
  failed: '[✗]',
};

const PRIORITY_ORDER: Record<TodoItem['priority'], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function formatTodoList(todos: Map<string, TodoItem>): string {
  if (todos.size === 0) return 'Todo list is empty.';
  const items = Array.from(todos.values()).sort((a, b) => {
    if (a.status === 'completed' && b.status !== 'completed') return 1;
    if (a.status !== 'completed' && b.status === 'completed') return -1;
    const pr = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (pr !== 0) return pr;
    return a.createdAt - b.createdAt;
  });
  const lines = items.map(
    (t) =>
      `  ${STATUS_ICONS[t.status]} [${t.priority.toUpperCase().padEnd(6)}] ${t.id}: ${t.content}`,
  );
  const completed = items.filter((t) => t.status === 'completed').length;
  lines.push('');
  lines.push(`Progress: ${completed}/${items.length} completed`);
  return lines.join('\n');
}

function addAction(input: TodoInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.content || !input.content.trim()) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=add requires 'content' parameter"),
      );
    }
    const id = nextId();
    const now = Date.now();
    const item: TodoItem = {
      id,
      content: input.content.trim(),
      status: 'pending',
      priority: input.priority ?? 'medium',
      createdAt: now,
      updatedAt: now,
    };
    const ref = getTodosRef();
    yield* Ref.update(ref, (m) => {
      const next = new Map(m);
      next.set(id, item);
      return next;
    });
    const list = yield* Ref.get(ref);
    return textResult(`Todo added: ${id}\n\n${formatTodoList(list)}`, {
      metadata: { action: 'add', id },
    });
  });
}

function listAction(): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const list = yield* Ref.get(getTodosRef());
    return textResult(formatTodoList(list), {
      metadata: { action: 'list', count: list.size },
    });
  });
}

function updateAction(input: TodoInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.id) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=update requires 'id' parameter"),
      );
    }
    if (!input.status) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=update requires 'status' parameter"),
      );
    }
    const ref = getTodosRef();
    const map = yield* Ref.get(ref);
    const existing = map.get(input.id);
    if (!existing) {
      return yield* Effect.fail(ToolError.execution(name, `Todo not found: ${input.id}`));
    }
    const updated: TodoItem = { ...existing, status: input.status, updatedAt: Date.now() };
    yield* Ref.update(ref, (m) => {
      const next = new Map(m);
      next.set(input.id!, updated);
      return next;
    });
    const list = yield* Ref.get(ref);
    return textResult(`Todo updated: ${input.id} → ${input.status}\n\n${formatTodoList(list)}`, {
      metadata: { action: 'update', id: input.id, status: input.status },
    });
  });
}

function removeAction(input: TodoInputType): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!input.id) {
      return yield* Effect.fail(
        ToolError.validation(name, "action=remove requires 'id' parameter"),
      );
    }
    const ref = getTodosRef();
    const map = yield* Ref.get(ref);
    if (!map.has(input.id)) {
      return yield* Effect.fail(ToolError.execution(name, `Todo not found: ${input.id}`));
    }
    yield* Ref.update(ref, (m) => {
      const next = new Map(m);
      next.delete(input.id!);
      return next;
    });
    const list = yield* Ref.get(ref);
    return textResult(`Todo removed: ${input.id}\n\n${formatTodoList(list)}`, {
      metadata: { action: 'remove', id: input.id },
    });
  });
}

function clearAction(): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const ref = getTodosRef();
    const before = yield* Ref.get(ref);
    yield* Ref.set(ref, new Map());
    return textResult(`Cleared ${before.size} todo(s).`, {
      metadata: { action: 'clear', removed: before.size },
    });
  });
}

/** 测试辅助：清空所有 todo（仅测试使用）。 */
export const clearAllTodos = (): Effect.Effect<void> => Ref.set(getTodosRef(), new Map());

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    switch (input.action) {
      case 'add':
        return yield* addAction(input);
      case 'list':
        return yield* listAction();
      case 'update':
        return yield* updateAction(input);
      case 'remove':
        return yield* removeAction(input);
      case 'clear':
        return yield* clearAction();
      default:
        return yield* Effect.fail(
          ToolError.validation(name, `Unsupported action: ${input.action}`),
        );
    }
  });
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * todo tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 未集成 ManagedFiles（todo output 为列表文本，不会超阈值）。
 */
export const TodoToolV2: ToolV2<typeof TodoInput.Type, unknown> = Tool.make({
  name,
  description,
  input: TodoInput,
  output: Schema.Unknown,
  execute: (input) =>
    Effect.gen(function* () {
      switch (input.action) {
        case 'add':
          return yield* addAction(input);
        case 'list':
          return yield* listAction();
        case 'update':
          return yield* updateAction(input);
        case 'remove':
          return yield* removeAction(input);
        case 'clear':
          return yield* clearAction();
        default:
          return yield* Effect.fail(
            ToolError.validation(name, `Unsupported action: ${input.action}`),
          );
      }
    }),
});
