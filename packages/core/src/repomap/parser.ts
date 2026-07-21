// @codepilot/core — repomap tree-sitter 解析器
// : web-tree-sitter npm 包 + 异步初始化
//
// 🔴 红色无等价物（自研）：
// - Python 使用 tree-sitter-language-pack（同步 API）
// - TS 使用 web-tree-sitter npm 包（异步 init + 异步 Language.load）
// - API 差异：Python 节点 start_point 是元组，TS 是 Point 对象 { row, column }
// - WASM 路径解析：tree-sitter-wasms 包提供预构建的 tree-sitter-python.wasm
//
// 三层架构中的「解析层」：接收源码 → 返回 Symbol 列表

import { Parser, Language, type Node, type Tree } from 'web-tree-sitter';
import { createRequire } from 'node:module';
import * as nodePath from 'node:path';
import * as nodeUrl from 'node:url';
import * as nodeFs from 'node:fs';
import { Effect, Ref } from 'effect';
import { Symbol } from './types';
import { RepoMapError } from './types';

// ============================================================================
// 节点类型 → 符号 kind 映射（对应 Python _SYMBOL_NODE_TYPES）
// ============================================================================

const SYMBOL_NODE_TYPES: ReadonlyMap<string, 'class' | 'def'> = new Map([
  ['class_definition', 'class'],
  ['function_definition', 'def'],
  ['method_definition', 'def'],
]);

// ============================================================================
// 解析器状态（用 Ref 保证 Fiber 安全）
// ============================================================================

interface ParserState {
  readonly initDone: boolean;
  readonly language: Language | null;
  readonly loadFailed: boolean;
}

const parserStateRef = Effect.runSync(
  Ref.make<ParserState>({ initDone: false, language: null, loadFailed: false }),
);

/**
 * 解析 tree-sitter-python.wasm 文件路径。
 *
 * 优先使用 require.resolve（Node/Bun 均支持）；失败回退到模块相对路径推导。
 */
function resolvePythonWasmPath(): string {
  // 方案 1：createRequire + require.resolve（最可靠）
  try {
    const require = createRequire(import.meta.url);
    return require.resolve('tree-sitter-wasms/out/tree-sitter-python.wasm');
  } catch {
    // continue to fallback
  }

  // 方案 2：基于当前模块路径推导（packages/core/src/repomap/parser.ts）
  // → 上溯 4 层至 packages/core/node_modules
  const here = nodePath.dirname(nodeUrl.fileURLToPath(import.meta.url));
  const candidates = [
    nodePath.join(
      here,
      '..',
      '..',
      'node_modules',
      'tree-sitter-wasms',
      'out',
      'tree-sitter-python.wasm',
    ),
    nodePath.join(
      here,
      '..',
      '..',
      '..',
      '..',
      'node_modules',
      'tree-sitter-wasms',
      'out',
      'tree-sitter-python.wasm',
    ),
    nodePath.join(
      process.cwd(),
      'node_modules',
      'tree-sitter-wasms',
      'out',
      'tree-sitter-python.wasm',
    ),
    nodePath.join(
      process.cwd(),
      'packages',
      'core',
      'node_modules',
      'tree-sitter-wasms',
      'out',
      'tree-sitter-python.wasm',
    ),
  ];
  for (const p of candidates) {
    try {
      if (nodeFs.existsSync(p)) return p;
    } catch {
      // continue
    }
  }
  // 兜底返回最可能的候选路径
  return candidates[0]!;
}

/**
 * 初始化 Parser 单例 + 加载 Python 语言。
 *
 * 对应 Python 的 `from tree_sitter_language_pack import get_parser`。
 * 失败时将 loadFailed 设为 true，后续 parsePython 直接返回空数组
 * （等价 Python 不可用时的静默回退）。
 */
const ensureParser = Effect.catchAll(
  Effect.gen(function* () {
    const state = yield* Ref.get(parserStateRef);
    if (state.loadFailed) return null;
    if (!state.initDone) {
      yield* Effect.tryPromise(() => Parser.init());
      yield* Ref.update(parserStateRef, (s) => ({ ...s, initDone: true }));
    }
    if (state.language === null) {
      const wasmPath = resolvePythonWasmPath();
      const lang = yield* Effect.tryPromise(async () => {
        // 优先尝试直接路径加载；失败则读取文件为 Uint8Array 加载
        try {
          return await Language.load(wasmPath);
        } catch {
          const wasmBytes = await nodeFs.promises.readFile(wasmPath);
          return Language.load(wasmBytes);
        }
      });
      yield* Ref.update(parserStateRef, (s) => ({ ...s, language: lang }));
    }
    const updated = yield* Ref.get(parserStateRef);
    if (updated.language === null || updated.loadFailed) return null;
    const parser = new Parser();
    parser.setLanguage(updated.language);
    return parser;
  }),
  () =>
    Ref.update(parserStateRef, (s) => ({ ...s, loadFailed: true })).pipe(
      Effect.map(() => null as Parser | null),
    ),
);

// ============================================================================
// parsePython — 解析 Python 源码,提取类与函数符号
// ============================================================================

/**
 * 使用 web-tree-sitter 解析 Python 源码，提取类与函数符号。
 *
 * 对应 Python parse_python(source)：
 * - tree-sitter 不可用 → 返回空数组（静默回退，不抛异常）
 * - 解析失败 → 返回空数组
 * - 成功 → 递归遍历 AST，收集 class_definition / function_definition 节点
 *
 * 返回 Effect，失败时 yield RepoMapError（与 Python 静默回退略不同，
 * 上层可用 Effect.catchAll 回退为空数组）。
 */
export const parsePython: (source: string) => Effect.Effect<ReadonlyArray<Symbol>, RepoMapError> = (
  source,
) =>
  Effect.gen(function* () {
    if (!source || source.length === 0) return [];

    const parser = yield* ensureParser.pipe(
      Effect.flatMap((p) => {
        if (p === null) {
          return Effect.fail(
            new RepoMapError({
              message: 'tree-sitter-language-pack 不可用',
              operation: 'parse',
            }),
          );
        }
        return Effect.succeed(p);
      }),
    );

    // web-tree-sitter 的 parse 接受字符串；失败返回 null
    const tree = yield* Effect.tryPromise({
      try: async () => parser.parse(source) as Tree | null,
      catch: (e) =>
        new RepoMapError({
          message: `tree-sitter 解析失败: ${String(e)}`,
          operation: 'parse',
          cause: e,
        }),
    });

    if (tree === null) return [];

    try {
      const symbols: Symbol[] = [];
      walk(tree.rootNode, symbols, source);
      return symbols;
    } finally {
      // 释放 tree 资源（web-tree-sitter 需手动 delete 避免 WASM 内存泄漏）
      try {
        tree.delete();
      } catch {
        // ignore
      }
    }
  });

// ============================================================================
// walk — 递归遍历 AST,收集符号节点（对应 Python _walk）
// ============================================================================

/**
 * 递归遍历 AST 节点，收集 class/function 定义符号。
 *
 * 对应 Python _walk(node, symbols, source)：
 * - 命中 SYMBOL_NODE_TYPES 中的节点类型 → 提取符号
 * - 递归处理所有子节点
 */
function walk(node: Node, symbols: Symbol[], source: string): void {
  const kind = SYMBOL_NODE_TYPES.get(node.type);
  if (kind !== undefined) {
    const nameNode = node.childForFieldName('name');
    if (nameNode !== null) {
      const name = nameNode.text;
      if (name) {
        const line = node.startPosition.row + 1; // 0-based → 1-based
        const signature = extractSignature(node, source);
        symbols.push({ name, kind, line, signature });
      }
    }
  }
  for (const child of node.children) {
    if (child !== null) walk(child, symbols, source);
  }
}

// ============================================================================
// extractSignature — 提取签名（对应 Python _extract_signature）
// ============================================================================

/**
 * 提取符号签名（函数参数列表或类基类列表）。
 *
 * 对应 Python _extract_signature(node, source)：
 * - function_definition: 提取 parameters 字段
 * - class_definition: 提取 superclasses 字段
 */
function extractSignature(node: Node, source: string): string {
  try {
    if (node.type === 'function_definition') {
      const params = node.childForFieldName('parameters');
      if (params !== null) return params.text;
    } else if (node.type === 'class_definition') {
      const supers = node.childForFieldName('superclasses');
      if (supers !== null) return supers.text;
    }
  } catch {
    return '';
  }
  return '';
}

// ============================================================================
// 工具函数：检测 tree-sitter 是否可用
// ============================================================================

/**
 * 检测 tree-sitter 是否可用（对应 Python RepoMapper.is_available）。
 *
 * 不触发实际解析，仅检测 wasm 加载状态。
 * 用于在 build 前快速判定是否需要降级为空输出。
 */
export function isParserAvailable(): boolean {
  const state = Effect.runSync(Ref.get(parserStateRef));
  return !state.loadFailed && state.language !== null;
}

/**
 * 强制标记 Parser 为不可用（测试钩子，对应 Python _force_unavailable）。
 */
export function forceUnavailable(): void {
  Effect.runSync(Ref.update(parserStateRef, (s) => ({ ...s, loadFailed: true })));
}

/**
 * 重置 Parser 状态（测试钩子，便于在不同测试用例间隔离）。
 */
export function resetParserState(): void {
  Effect.runSync(Ref.set(parserStateRef, { initDone: false, language: null, loadFailed: false }));
}
