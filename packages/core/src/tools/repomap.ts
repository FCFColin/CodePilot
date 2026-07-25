import { Effect, Schema } from 'effect';
import { RepoMapService } from '../repomap';
import { RepoMapInput } from '../schema';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import type { ToolV2 } from '../tool-framework';

/**
 * repomap tool — 生成代码库结构地图（迁移自 Python repomap/mapper.py）。
 *
 * 对应 Python: codepilot/repomap/mapper.py（RepoMapper）+
 *             codepilot_tools 中无直接等价（Python 通过 ContextProvider 集成）。
 *
 * 设计要点（与 Python 版对齐）:
 * - build(rootPath): 生成仓库结构摘要（Python: RepoMapper.build()）
 * - buildForQuery(rootPath, query): 按查询相关性排序（Python: build_for_query）
 * - 返回渲染文本（Python: RepoMap.rendered_text）
 *
 * 与 Python 版差异:
 * - Python 通过 ContextProvider 注入；TS 暴露为 agent tool
 * - Python 静默失败返回空字符串；TS 通过 RepoMapError 标签化失败
 * - 上层调用方可用 Effect.catchAll 回退为空 RepoMap
 *
 * 依赖: RepoMapService（tree-sitter WASM 解析 + PageRank 排序）
 */

export const name = 'repomap';

type RepoMapInputType = typeof RepoMapInput.Type;

export const description = `Generate a repository structure map for the given workspace root. Lists files ranked by importance (PageRank over symbol graph). Optionally pass a query to rank files by relevance. Useful for understanding codebase layout, finding key files, or providing context to subagents. Tree-sitter parsing may fail silently for unsupported languages.`;

const decodeInput = makeDecoder(name, RepoMapInput);

export interface RepoMapToolDeps {
  readonly repomap: typeof RepoMapService.Service;
}

/**
 * repomap 工具核心执行逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。
 *
 * @param deps.repomap RepoMapService 实例
 * @param input 已解码的工具输入
 */
const runRepoMap = (
  deps: RepoMapToolDeps,
  input: RepoMapInputType,
): Effect.Effect<ToolResult, ToolError> =>
  Effect.gen(function* () {
    if (!input.rootPath || !input.rootPath.trim()) {
      return yield* Effect.fail(ToolError.validation(name, 'rootPath parameter is required'));
    }

    const repoMap = input.query
      ? yield* deps.repomap
          .buildForQuery(input.rootPath, input.query)
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `RepoMap build failed: ${err.message}`, err),
            ),
          )
      : yield* deps.repomap
          .build(input.rootPath)
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `RepoMap build failed: ${err.message}`, err),
            ),
          );

    const output =
      `# Repository Map: ${input.rootPath}\n` +
      (input.query ? `Query: ${input.query}\n` : '') +
      `Files: ${repoMap.entries.length}\n\n` +
      `--- Map ---\n${repoMap.text || '(empty)'}`;
    return textResult(output, {
      metadata: {
        rootPath: input.rootPath,
        query: input.query,
        fileCount: repoMap.entries.length,
        signatureHash: repoMap.hash,
      },
    });
  });

/**
 * repomap 工具执行函数（从 V1 factory 提取，供 V2 + 测试共用）。
 *
 * @param deps.repomap RepoMapService 实例
 * @param rawInput 工具输入（待解码）
 * @param _ctx 工具上下文
 */
export const executeRepoMapTool = (
  deps: RepoMapToolDeps,
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> =>
  Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runRepoMap(deps, input);
  });

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * 创建 repomap 工具 V2 实例（opaque ToolV2）。
 *
 * 原生 V2 实现：execute 接收已解码输入（RepoMapInput.Type）+ V2 ToolCallContext，
 * 内部调用 runRepoMap（保留业务逻辑）。
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地，参考 glob pilot 决策）；
 *   repomap 输出由仓库规模决定，大仓库场景后续随 V2 ManagedFiles API 一并接入。
 */
export const makeRepoMapToolV2 = (
  deps: RepoMapToolDeps,
): ToolV2<typeof RepoMapInput.Type, unknown> =>
  Tool.make({
    name,
    description,
    input: RepoMapInput,
    output: Schema.Unknown,
    execute: (input, _ctx) => runRepoMap(deps, input),
  });
