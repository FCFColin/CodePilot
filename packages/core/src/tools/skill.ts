import { Context, Effect, Layer, Schema } from 'effect';
import {
  SkillService,
  SkillError as CanonicalSkillError,
  type SkillInfo as CanonicalSkillInfo,
} from '../skill';
import { SkillInput } from '../schema';
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from '@codepilot/tool';
import { decodeInput as makeDecoder } from '../utils';
import type { ToolV2 } from '@codepilot/tool';
import { toolDefinitionToV2 } from './registry/v2-bridge';

/**
 * skill tool — 激活技能并加载领域知识（迁移自 Python use_skill.py）。
 *
 * 对应 Python: codepilot_tools/_impl/use_skill.py
 *
 * 设计要点（与 Python 版对齐）:
 * - 输入: skill_name（Python）→ skillName（TS camelCase）
 * - 通过 SkillService 加载技能 instructions（Python: registry.load_instructions）
 * - 返回技能元数据 + 完整 instructions（Python 一致）
 * - 技能不存在时返回可用列表（Python: registry.list_skills）
 *
 * 与 Python 版差异:
 * - Python 使用 SkillRegistry（codepilot/skills/registry.py）；TS 端 canonical SkillService
 *   已在 `packages/core/src/skill/service.ts` 实现（T1.E.4 已落地，含 8 方法 + SkillRegistryLive）
 * - 本文件 skill 工具直接消费 canonical SkillService（Task 2.4: 原 SkillToolService Tag 已合并入 SkillService）
 *   4 方法接口（get/list/loadInstructions/activate），供工具依赖注入与测试 mock
 * - skill 工具接受 SkillService + readFile/yamlParse 回调作为 deps
 *   （audit-v2 #14 / C2：原占位误用 "SkillService" 标识符与 skill/service.ts 重复）
 */

export const name = 'skill';

type SkillInputType = typeof SkillInput.Type;

export const description = `Activate a named skill and return its full instructions. Skills are on-demand domain knowledge (best practices, scenarios, guides). Use listSkills=true to enumerate available skills. Once activated, the instructions should be added to the agent's context.`;

// ============================================================================
// SkillToolDeps — skill 工具依赖（Task 2.4: 原 SkillToolService Tag 已合并入 SkillService）
// ============================================================================

/** Skill 工具错误类型（重命名以避免与 canonical SkillError 导出冲突，T9.1 #12）。 */
export class SkillToolError extends Schema.TaggedError<SkillToolError>('SkillToolError')(
  'SkillToolError',
  {
    message: Schema.String,
    skillName: Schema.String.pipe(Schema.optional),
    cause: Schema.Unknown.pipe(Schema.optional),
  },
) {}

// ============================================================================
// Tool factory
// ============================================================================

/** skill 工具依赖（Task 2.4: 直接消费 canonical SkillService + 回调）。 */
export interface SkillToolDeps {
  /** canonical SkillService 实例 */
  readonly canonical: typeof SkillService.Service;
  /** 读取技能文件内容（由调用方注入 fs 实现） */
  readonly readFile: (path: string) => Effect.Effect<string, CanonicalSkillError>;
  /** YAML frontmatter 解析器（由调用方注入 js-yaml 等） */
  readonly yamlParse: (text: string) => unknown;
}

const decodeInput = makeDecoder(name, SkillInput);

/**
 * 创建 skill 工具实例。
 *
 * @param deps.canonical canonical SkillService 实例 (Task 2.4: 原 SkillToolService 已合并)
 */
export const makeSkillTool = (deps: SkillToolDeps): ToolDefinition => ({
  name,
  description: `Activate a named skill and return its full instructions. Skills are on-demand domain knowledge (best practices, scenarios, guides). Use action='list' to enumerate available skills. Use action='search' with a 'query' parameter to search skills by name or description. Use action='execute' with 'skillName' to activate. Once activated, the instructions should be added to the agent's context.`,
  execute: (rawInput: unknown, _ctx: ToolContext): Effect.Effect<ToolResult, ToolError> =>
    Effect.gen(function* () {
      const input = yield* decodeInput(rawInput);
      const action = (input as { action?: string }).action ?? 'execute';

      // search action: 搜索技能 (Task 2.4: 用 canonical.list() + 客户端过滤)
      if (action === 'search') {
        const query = (input as { query?: string }).query ?? '';
        if (!query.trim()) {
          return yield* Effect.fail(
            ToolError.validation(name, 'query parameter is required for search action'),
          );
        }
        const all = yield* deps.canonical
          .list()
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Skill list failed: ${err.message}`, err),
            ),
          );
        const q = query.toLowerCase().trim();
        const results = all.filter((s) => {
          const n = s.name.toLowerCase();
          const d = s.description.toLowerCase();
          if (n.includes(q) || d.includes(q)) return true;
          const tokens = q.split(/\s+/);
          return tokens.every((t) => n.includes(t) || d.includes(t));
        });
        if (results.length === 0) {
          return textResult(`No skills found matching '${query}'.`, {
            isError: true,
            metadata: { action: 'search', query, resultCount: 0 },
          });
        }
        const lines = results.map((s) => `  - ${s.name}: ${s.description} (source: ${s.source})`);
        return textResult(
          `Found ${results.length} skill(s) matching '${query}':\n${lines.join('\n')}`,
          { metadata: { action: 'search', query, resultCount: results.length } },
        );
      }

      // list action: 列出所有技能
      if (action === 'list') {
        const available = yield* deps.canonical
          .list()
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Skill list failed: ${err.message}`, err),
            ),
          );
        const lines = available.map((s) => `  - ${s.name}: ${s.description} (source: ${s.source})`);
        return textResult(`Available skills (${available.length}):\n${lines.join('\n')}`, {
          metadata: { action: 'list', count: available.length },
        });
      }

      // info action: 获取技能元数据
      if (action === 'info') {
        const skillName = (input as { skillName?: string }).skillName;
        if (!skillName || !skillName.trim()) {
          return yield* Effect.fail(
            ToolError.validation(name, 'skillName parameter is required for info action'),
          );
        }
        const info = yield* deps.canonical
          .get(skillName)
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Skill info failed: ${err.message}`, err),
            ),
          );
        if (!info) {
          return textResult(`Skill '${skillName}' not found.`, {
            isError: true,
            metadata: { action: 'info', skillName, found: false },
          });
        }
        return textResult(
          `Skill: ${info.name}\nDescription: ${info.description}\nSource: ${info.source}`,
          { metadata: { action: 'info', skillName, found: true } },
        );
      }

      // execute action (default): 激活技能
      const skillName = (input as { skillName?: string }).skillName;
      if (!skillName || !skillName.trim()) {
        return yield* Effect.fail(ToolError.validation(name, 'skillName parameter is required'));
      }
      // Task 2.4: activate = canonical.get() + canonical.loadInstructions() 组合
      const activation = yield* Effect.gen(function* () {
        const info = yield* deps.canonical
          .get(skillName)
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Skill activation failed: ${err.message}`, err),
            ),
          );
        if (info === null) return null;
        const instructions = yield* deps.canonical
          .loadInstructions(skillName, deps.readFile, deps.yamlParse)
          .pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Skill loadInstructions failed: ${err.message}`, err),
            ),
          );
        if (instructions === null) return null;
        return {
          skill: { name: info.name, description: info.description, source: info.source },
          instructions,
        };
      });
      if (!activation) {
        const available = yield* deps.canonical
          .list()
          .pipe(Effect.catchAll(() => Effect.succeed([])));
        const hint =
          available.length > 0
            ? `Available skills: ${available.map((s) => s.name).join(', ')}`
            : 'No skills registered';
        return textResult(`Skill '${skillName}' not found. ${hint}`, {
          isError: true,
          metadata: { skillName, available: available.map((s) => s.name) },
        });
      }
      const output =
        `Skill '${activation.skill.name}' activated.\n` +
        `Source: ${activation.skill.source}\n` +
        `Description: ${activation.skill.description}\n\n` +
        `--- Instructions ---\n${activation.instructions}`;
      return textResult(output, {
        metadata: {
          skillName: activation.skill.name,
          source: activation.skill.source,
          instructionsLength: activation.instructions.length,
        },
      });
    }),
});

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * 创建 skill 工具 V2 实例（opaque ToolV2）。
 *
 * 与 legacy makeSkillTool 并行：
 * - legacy makeSkillTool(deps): ToolDefinition，继续通过 ToolRegistryService 注册
 * - V2 makeSkillToolV2(deps): ToolV2，通过 LocationRegistry 注册（Task 14）
 *
 * 未集成 ManagedFiles（skill output 为 instructions 文本，不会超阈值）。
 */
export const makeSkillToolV2 = (deps: SkillToolDeps): ToolV2<typeof SkillInput.Type, unknown> =>
  toolDefinitionToV2(makeSkillTool(deps), SkillInput);
