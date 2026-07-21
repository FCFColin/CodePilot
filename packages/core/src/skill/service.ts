// @codepilot/core — Skill 模块（作为 Plugin 的 transform 域）
//
// 设计要点:
// - Skill 是 Plugin 的 transform 域：通过 asPluginTransform() 暴露为
//   声明了 transform_system_prompt 能力的 PluginManifest，由 PluginService 加载。
// - frontmatter 解析（YAML）保留 Python 的正则实现，运行时由调用方提供 YAML 解析。
// - 按需加载：scan_directory 仅记录 SkillInfo，loadInstructions 才读取正文（首次缓存）。

/// <reference path="./types.d.ts" />
// service.ts 通过 ./bundled 间接导入 .md 文件；引用 ./types.d.ts 使 *.md 模块声明
// 在依赖 core 的包（cli/desktop）tsc 编译范围内可见（其 tsconfig include 不含 core/src）。
import { Context, Effect, Layer, Ref } from 'effect';
import type { PluginManifest } from '../plugin';
import { DEFAULT_PLUGIN_CAPABILITIES } from '../plugin';
import { BUNDLED_SKILLS } from './bundled';

// ============================================================================
// 错误类型
// ============================================================================

export type SkillErrorTag = 'SkillNotFoundError' | 'SkillLoadError' | 'SkillParseError';

export class SkillError {
  readonly _tag: SkillErrorTag;
  readonly skillName?: string;
  readonly message: string;

  constructor(_tag: SkillErrorTag, message: string, opts?: { skillName?: string }) {
    this._tag = _tag;
    this.message = message;
    this.skillName = opts?.skillName;
  }

  static notFound(name: string): SkillError {
    return new SkillError('SkillNotFoundError', `Skill not found: ${name}`, { skillName: name });
  }
  static load(name: string, message: string): SkillError {
    return new SkillError('SkillLoadError', message, { skillName: name });
  }
  static parse(message: string): SkillError {
    return new SkillError('SkillParseError', message);
  }
}

// ============================================================================
// 数据模型（对应 Python SkillInfo）
// ============================================================================

/** 技能来源（对应 Python source 字段）。 */
export type SkillSource = 'global' | 'project';

/** 技能元信息（对应 Python SkillInfo）。 */
export interface SkillInfo {
  readonly name: string;
  readonly description: string;
  readonly source: SkillSource;
  readonly file_path: string;
  readonly triggers: ReadonlyArray<string>;
  /** 技能适用场景说明（bundled skills 从 frontmatter 解析，可选）。 */
  readonly whenToUse?: string;
}

// ============================================================================
// Frontmatter 解析（对应 Python parse_frontmatter）
// ============================================================================

const FRONTMATTER_RE = /^---\s*\n(.*?)\n---\s*\n(.*)$/s;

export interface ParsedFrontmatter {
  readonly data: Record<string, unknown>;
  readonly body: string;
}

/**
 * 解析 YAML frontmatter 和正文（对应 Python parse_frontmatter）。
 *
 * 此函数仅做正则切分；YAML 字符串到对象的转换由调用方注入 `yamlParse` 回调完成。
 * 这样核心包不强行依赖 YAML 库（Python 端用 PyYAML，TS 端由上层选择 js-yaml 等）。
 */
export function parseFrontmatter(
  content: string,
  yamlParse: (text: string) => unknown,
): ParsedFrontmatter | null {
  const match = content.match(FRONTMATTER_RE);
  if (!match) return null;
  const yamlText = match[1];
  const body = match[2];
  try {
    const data = yamlParse(yamlText);
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
    return { data: data as Record<string, unknown>, body };
  } catch {
    return null;
  }
}

// ============================================================================
// SkillService — 服务接口 + Tag
// ============================================================================

export interface SkillInterface {
  /** 注册技能（同名覆盖，project 覆盖 global）。 */
  readonly register: (skill: SkillInfo) => Effect.Effect<void, SkillError>;
  /** 注册全部内置技能（解析 frontmatter 并预填充 instructions 缓存）。 */
  readonly registerBundledSkills: (
    yamlParse: (text: string) => unknown,
  ) => Effect.Effect<number, SkillError>;
  /** 扫描目录中的 .md 文件并注册（对应 scan_directory）。 */
  readonly scanDirectory: (
    directory: string,
    source: SkillSource,
    yamlParse: (text: string) => unknown,
    readFile: (path: string) => Effect.Effect<string, SkillError>,
    listMarkdown: (dir: string) => Effect.Effect<ReadonlyArray<string>, SkillError>,
  ) => Effect.Effect<number, SkillError>;
  /** 列出所有已注册技能。 */
  readonly list: () => Effect.Effect<ReadonlyArray<SkillInfo>, SkillError>;
  /** 按名获取技能。 */
  readonly get: (name: string) => Effect.Effect<SkillInfo | null, SkillError>;
  /** 按需加载技能完整 instructions（首次加载后缓存）。 */
  readonly loadInstructions: (
    name: string,
    readFile: (path: string) => Effect.Effect<string, SkillError>,
    yamlParse: (text: string) => unknown,
  ) => Effect.Effect<string | null, SkillError>;
  /** 按文本中的触发关键词查找匹配的技能（对应 find_by_trigger）。 */
  readonly findByTrigger: (text: string) => Effect.Effect<ReadonlyArray<SkillInfo>, SkillError>;
  /** 格式化技能列表为可读文本（对应 format_skill_list）。 */
  readonly formatList: () => Effect.Effect<string, SkillError>;
  /** 暴露为 Plugin transform 域：返回声明 transform_system_prompt 的 PluginManifest。 */
  readonly asPluginTransform: () => PluginManifest;
}

export class SkillService extends Context.Tag('SkillService')<SkillService, SkillInterface>() {}

// ============================================================================
// SkillRegistryLive — 实现（Ref<Map> 持有状态）
// ============================================================================

export const SkillRegistryLive = Layer.effect(
  SkillService,
  Effect.gen(function* () {
    const skillsRef = yield* Ref.make<Map<string, SkillInfo>>(new Map());
    const instructionsCacheRef = yield* Ref.make<Map<string, string>>(new Map());

    return SkillService.of({
      register: (skill: SkillInfo) =>
        Effect.gen(function* () {
          yield* Ref.update(skillsRef, (map) => {
            const next = new Map(map);
            next.set(skill.name, skill);
            return next;
          });
        }),

      registerBundledSkills: (yamlParse: (text: string) => unknown) =>
        Effect.gen(function* () {
          let count = 0;
          for (const entry of BUNDLED_SKILLS) {
            // 规范化行尾（Windows \r\n → \n），确保 YAML 解析正则匹配
            const content = entry.content.replace(/\r\n/g, '\n');
            const parsed = parseFrontmatter(content, yamlParse);
            if (parsed === null) continue;
            const { data, body } = parsed;
            const name = typeof data.name === 'string' ? data.name : entry.name;
            const description = typeof data.description === 'string' ? data.description : '';
            const whenToUse = typeof data.whenToUse === 'string' ? data.whenToUse : '';
            const rawTriggers = Array.isArray(data.triggers) ? data.triggers : [];
            const triggers = rawTriggers.map((t) => String(t));
            const file_path = `bundled:${name}`;
            yield* Ref.update(skillsRef, (map) => {
              const next = new Map(map);
              next.set(name, {
                name,
                description,
                source: 'global',
                file_path,
                triggers,
                whenToUse,
              });
              return next;
            });
            // 预填充 instructions 缓存（loadInstructions 不再需要 readFile）
            yield* Ref.update(instructionsCacheRef, (m) => {
              const next = new Map(m);
              next.set(name, body);
              return next;
            });
            count++;
          }
          return count;
        }),

      scanDirectory: (
        directory: string,
        source: SkillSource,
        yamlParse: (text: string) => unknown,
        readFile: (path: string) => Effect.Effect<string, SkillError>,
        listMarkdown: (dir: string) => Effect.Effect<ReadonlyArray<string>, SkillError>,
      ) =>
        Effect.gen(function* () {
          const files = yield* listMarkdown(directory).pipe(
            Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<string>)),
          );
          let count = 0;
          for (const mdFile of Array.from(files).sort()) {
            const content = yield* readFile(mdFile).pipe(Effect.catchAll(() => Effect.succeed('')));
            if (content === '') continue;
            const parsed = parseFrontmatter(content, yamlParse);
            if (parsed === null) continue;
            const { data } = parsed;
            const name = typeof data.name === 'string' ? data.name : mdFile.replace(/\.md$/, '');
            const description = typeof data.description === 'string' ? data.description : '';
            const rawTriggers = Array.isArray(data.triggers) ? data.triggers : [];
            const triggers = rawTriggers.map((t) => String(t));
            yield* Ref.update(skillsRef, (map) => {
              const next = new Map(map);
              next.set(name, { name, description, source, file_path: mdFile, triggers });
              return next;
            });
            count++;
          }
          return count;
        }),

      list: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(skillsRef);
          return Array.from(map.values());
        }),

      get: (name: string) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(skillsRef);
          return map.get(name) ?? null;
        }),

      loadInstructions: (
        name: string,
        readFile: (path: string) => Effect.Effect<string, SkillError>,
        yamlParse: (text: string) => unknown,
      ) =>
        Effect.gen(function* () {
          const cache = yield* Ref.get(instructionsCacheRef);
          if (cache.has(name)) return cache.get(name)!;

          const map = yield* Ref.get(skillsRef);
          const skill = map.get(name);
          if (skill === undefined) return null;

          const content = yield* readFile(skill.file_path).pipe(
            Effect.catchAll(() => Effect.succeed('')),
          );
          if (content === '') return null;
          const parsed = parseFrontmatter(content, yamlParse);
          const body = parsed === null ? content : parsed.body;
          yield* Ref.update(instructionsCacheRef, (m) => {
            const next = new Map(m);
            next.set(name, body);
            return next;
          });
          return body;
        }),

      findByTrigger: (text: string) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(skillsRef);
          const textLower = text.toLowerCase();
          const matches: SkillInfo[] = [];
          for (const skill of map.values()) {
            for (const trigger of skill.triggers) {
              if (
                trigger.toLowerCase().includes(textLower) ||
                textLower.includes(trigger.toLowerCase())
              ) {
                matches.push(skill);
                break;
              }
            }
          }
          return matches;
        }),

      formatList: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(skillsRef);
          const skills = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
          if (skills.length === 0) return '（暂无可用技能）';
          const lines = ['可用技能列表：'];
          for (const skill of skills) {
            const triggers =
              skill.triggers.length > 0 ? ` [triggers: ${skill.triggers.join(', ')}]` : '';
            lines.push(`  • ${skill.name} (${skill.source})${triggers}: ${skill.description}`);
          }
          return lines.join('\n');
        }),

      asPluginTransform: () => ({
        name: 'codepilot-skills',
        version: '0.1.0',
        description: 'Skill 模块作为 Plugin transform 域（注入技能列表到系统提示）',
        capabilities: {
          ...DEFAULT_PLUGIN_CAPABILITIES,
          transform_system_prompt: true,
        },
        provider_ids: [],
        model_ids: [],
        entry_point: '',
        import_timeout_ms: 5000,
        hook_timeout_ms: 3000,
      }),
    });
  }),
);
