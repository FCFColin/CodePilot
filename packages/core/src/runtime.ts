// packages/core/src/runtime.ts
// 共享运行时工具: DB 路径解析 + 统一入口装配层工厂
//
// unify-entry-layer-v1: createAppBase 扩展为统一入口装配层，覆盖全部工具+服务。
// CLI/desktop 均调用 createAppBase，消除"三入口三套装配策略"的能力割裂。
//
// Task 1.7 (codebase-deep-slim-v2): V1 工具 Layer 全部删除，统一走 V2 LocationRegistry。
// - BuiltinToolsV2Layer / AdvancedToolsV2Layer / ExtendedToolsV2Layer 注册到 LocationRegistry
// - createAppBase 内部直接通过 LocationRegistry.list() + makeToolRegistryFromV2
//   桥接 V2 ToolV2[] 为 V1 ToolRegistry 供 SubAgentOrchestrator 使用（Task 1.8 内联原 extractBuiltinToolRegistry）

import { Effect, Layer } from 'effect';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { readFile as fsReadFile } from 'node:fs/promises';
import { SessionStoreLive } from './agent';
import { makeToolRegistryFromV2 } from './agent/tool-registry-adapter';
import type { Provider, ToolRegistry } from './agent';
import { QuestionLive } from '@codepilot/tool';
import {
  BuiltinToolsV2Layer,
  makeAdvancedToolsV2Layer,
  ExtendedToolsV2Layer,
  MultiAgentToolsLayer,
} from './tools';
import { LocationRegistryLive, LocationRegistry } from './tools/registry';

import { makeSubAgentOrchestratorLive, ActiveTrackerLive } from './subagent/coordinator';
import { MemoryLive } from './memory/service';
import { RepoMapLive } from './repomap/service';
import { McpClientLive, type McpClientOptions } from '@codepilot/mcp';
import { SkillRegistryLive, SkillError } from './skill/service';
import { SecurityLive, PinnedDnsLive } from '@codepilot/security';
import { TelemetryNoopLive, AuditLogServiceLive } from './telemetry';
import { makeDrizzleDbLive } from '@codepilot/db';
import { PluginLive } from './plugin';
import { ContextLive, ContextProviderRegistrationLayer } from './context';

// ============================================================================
// resolveDbUrl — 共享的 SQLite 数据库路径解析
// ============================================================================

/**
 * 解析 SQLite 数据库 URL (file: 形式)。
 *
 * 优先级:
 * 1. CODEPILOT_DB_PATH 环境变量（绝对路径）
 * 2. CODEPILOT_HOME 环境变量下的 .codepilot/<filename>
 * 3. 默认 ~/.codepilot/<filename>
 *
 * @param filename 数据库文件名 (如 "codepilot.db" 或 "sidecar.db")
 * @returns `file:<绝对路径>` 形式
 */
export function resolveDbUrl(filename = 'codepilot.db'): string {
  const envPath = process.env.CODEPILOT_DB_PATH;
  if (envPath && envPath.length > 0) {
    return `file:${envPath}`;
  }
  const home = process.env.CODEPILOT_HOME ?? homedir();
  const dbPath = join(home, '.codepilot', filename);
  try {
    mkdirSync(dirname(dbPath), { recursive: true });
  } catch {
    // 目录已存在或无权限时忽略
  }
  // libsql URI 解析器需要正斜杠（Windows 反斜杠会导致解析为 :memory:）
  return `file:${dbPath.replace(/\\/g, '/')}`;
}

// ============================================================================
// createAppBase — 统一入口装配层工厂
// ============================================================================
//
// unify-entry-layer-v1: 扩展 createAppBase 覆盖全部工具+服务，CLI/desktop 共用。
//
// 装配内容:
// - DrizzleDbService (供高级服务消费)
// - SessionStore (已满足 DrizzleDbService 依赖)
// - Telemetry (Noop 默认)
// - AuditLogService (依赖 DrizzleDbService)
// - SecurityLive (Sandbox + Approval + OutputFilter + PinnedDns + Ruleset + Evaluator)
// - BuiltinToolsV2Layer (7 builtin V2 → LocationRegistry，Task 1.7 V1 Layer 已删除)
// - ExtendedToolsV2Layer (11 extended V2 → LocationRegistry，Task 1.7 V1 Layer 已删除；codebase-deep-slim-v3 阶段 3.1 删除 3 个 YAGNI 工具后 14→11)
// - MultiAgentToolsLayer (5 multi-agent V2 → LocationRegistry)
// - AdvancedToolsV2Layer (9 advanced V2 → LocationRegistry，需要 subAgentProvider，Task 1.7 V1 Layer 已删除)
// - 6 Service Layer (Memory/RepoMap/Mcp/Skill/SubAgent/ActiveTracker/Question)
// - LocationRegistryLive
//
// 调用方通过 Layer.mergeAll(baseLayer, specificLayers...) 扩展（如 AgentLoop/ConfigManager）。

export interface AppBaseOptions {
  /** SQLite 数据库 URL (如 "file:~/.codepilot/sidecar.db")。 */
  readonly dbUrl: string;
  /** 跳过自动迁移 (sidecar: true, CLI: false)。 */
  readonly skipMigrations?: boolean;
  /** 自定义 Telemetry Layer (默认 TelemetryNoopLive)。 */
  readonly telemetryLayer?: Layer.Layer<unknown>;

  // ── 工具集开关（默认全部 true）──────────────────────────────────
  /** 启用 7 builtin V2 工具（注册到 LocationRegistry）。默认 true。 */
  readonly enableBuiltinV2?: boolean;
  /** 启用 12 extended 工具（注册到 ToolRegistryService，codebase-deep-slim-v3 阶段 3.1 删除 3 个 YAGNI 后）。默认 true。 */
  readonly enableExtendedTools?: boolean;
  /** 启用 5 multi-agent V2 工具（注册到 LocationRegistry）。默认 true。 */
  readonly enableMultiAgentTools?: boolean;
  /**
   * 启用 9 advanced 工具（注册到 ToolRegistryService）。
   * 需要 subAgentProvider；未提供时跳过 advanced 并 log warning。
   * 默认 true。
   */
  readonly enableAdvancedTools?: boolean;

  // ── 服务配置 ────────────────────────────────────────────────────
  /** MemoryLive 的工作区根路径（默认 process.cwd()）。 */
  readonly workspaceRoot?: string;
  /** SecurityLive 的 sandbox 工作区根路径（默认 process.cwd()）。 */
  readonly securityWorkspaceRoot?: string;
  /** McpClientLive 的 serverConfigs（默认 {}）。 */
  readonly mcpServerConfigs?: McpClientOptions['serverConfigs'];

  // ── Advanced 工具依赖（enableAdvancedTools=true 时）─────────────
  /**
   * SubAgentOrchestrator 的 LLM Provider。
   * CLI 传 config provider，desktop 传 makeChatAdapter()。
   * 未提供时跳过 advanced 工具装配。
   */
  readonly subAgentProvider?: Provider;

  /**
   * Skill 文件读取回调（默认用 node:fs/promises）。
   * 调用方可注入 js-yaml 等实现。
   */
  readonly skillReadFile?: (path: string) => Effect.Effect<string, SkillError>;
  /**
   * Skill YAML frontmatter 解析回调。
   * 默认 noop（返回 {}），skill 用文件名作为 name。
   * CLI 传 js-yaml load 获得完整 frontmatter 解析。
   */
  readonly skillYamlParse?: (text: string) => unknown;
}

// ─── 默认 Skill 回调（core 不依赖 js-yaml）──────────────────────────

/** 默认 Skill 文件读取（node:fs/promises + SkillError.load）。 */
const defaultSkillReadFile = (path: string): Effect.Effect<string, SkillError> =>
  Effect.tryPromise({
    try: () => fsReadFile(path, 'utf-8'),
    catch: (e) => SkillError.load(path, `Failed to read skill file ${path}: ${String(e)}`),
  });

/** 默认 YAML 解析（noop，返回 {}）；skill 用文件名作为 name，description/triggers 为空。 */
const defaultSkillYamlParse = (_text: string): unknown => ({});

/**
 * createAppBase — 统一入口装配层工厂。
 *
 * 装配 CLI 与 desktop 共同的全套工具+服务，输出 Layer 提供:
 * - DrizzleDbService + SessionStore + Telemetry + AuditLogService
 * - SecurityLive (Sandbox/Approval/PinnedDns/Ruleset/Evaluator)
 * - BuiltinTools V1+V2 + Extended + MultiAgent + Advanced（可选）
 * - 6 Service Layer (Memory/RepoMap/Mcp/Skill/SubAgent/ActiveTracker/Question)
 * - LocationRegistryLive
 *
 * 调用方通过 Layer.mergeAll(baseLayer, agentLoopLayer, ...) 扩展。
 *
 * @param options 装配配置（工具集开关 + 服务依赖）
 * @returns Promise<Layer>（advanced 工具需要 async 提取 basicToolRegistry）
 */
export async function createAppBase(
  options: AppBaseOptions,
): Promise<Layer.Layer<unknown, never, unknown>> {
  // 用 any 擦除 Layer 类型参数，避免 Layer.mergeAll 的 intersection 类型冲突。
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type AnyLayer = Layer.Layer<any, any, any>;

  // ── 1. 基础装配: db + session + telemetry + audit ──────────────
  const dbLayer = makeDrizzleDbLive({
    url: options.dbUrl,
    skipMigrations: options.skipMigrations ?? false,
  });
  const sessionLayer = Layer.provideMerge(SessionStoreLive, dbLayer) as AnyLayer;
  const telemetryLayer = (options.telemetryLayer ?? TelemetryNoopLive) as AnyLayer;
  const auditLayer = Layer.provide(AuditLogServiceLive, dbLayer) as AnyLayer;

  // ── 2. Security（提供 PinnedDnsService 等）─────────────────────
  const securityWorkspaceRoot = options.securityWorkspaceRoot ?? process.cwd();
  const securityLayer = SecurityLive({
    sandbox: { workspaceRoot: securityWorkspaceRoot },
  }) as AnyLayer;

  // ── 3. V2 工具注册（builtin V2 + extended V2 + multi-agent V2 + advanced V2 → LocationRegistry）─
  // Task 1.7 (codebase-deep-slim-v2): V1 工具 Layer 全部删除，所有工具统一注册到 LocationRegistry
  const enableBuiltinV2 = options.enableBuiltinV2 ?? true;
  const enableMultiAgentTools = options.enableMultiAgentTools ?? true;
  const enableExtendedTools = options.enableExtendedTools ?? true;
  const enableAdvancedTools = options.enableAdvancedTools ?? true;

  // ── 4. Advanced 工具（需要 SubAgentOrchestrator + 7 Service）────
  let advancedRegistration: AnyLayer | null = null;
  let advancedServicesLayer: AnyLayer | null = null;
  if (enableAdvancedTools && options.subAgentProvider) {
    // 5a. 提取 basicToolRegistry（仅 builtin，避免子代理递归）
    // Task 1.8 (codebase-deep-slim-v2): 原 extractBuiltinToolRegistry 辅助函数已删除，
    // 直接通过 LocationRegistry.list() + makeToolRegistryFromV2 获取 V2 工具桥接。
    const builtinOnlyLayer = Layer.provideMerge(BuiltinToolsV2Layer, LocationRegistryLive);
    const basicToolRegistry = await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* LocationRegistry;
        const tools = yield* registry.list();
        return makeToolRegistryFromV2(tools);
      }).pipe(Effect.provide(builtinOnlyLayer)),
    );

    // 5b. 装配 7 Service Layer
    const mcpLayer = Layer.provide(
      McpClientLive({ serverConfigs: options.mcpServerConfigs ?? {} }),
      PinnedDnsLive,
    ) as AnyLayer;
    const skillReadFile = options.skillReadFile ?? defaultSkillReadFile;
    const skillYamlParse = options.skillYamlParse ?? defaultSkillYamlParse;
    // Task 2.4: SkillToolService 已合并入 SkillService; servicesLayer 直接含 SkillRegistryLive
    const workspaceRoot = options.workspaceRoot ?? process.cwd();
    const servicesLayer = Layer.mergeAll(
      MemoryLive({ workspaceRoot }),
      RepoMapLive(),
      mcpLayer,
      SkillRegistryLive,
      makeSubAgentOrchestratorLive({
        provider: options.subAgentProvider,
        toolRegistry: basicToolRegistry,
      }),
      ActiveTrackerLive,
      QuestionLive,
      PluginLive,
    ) as AnyLayer;
    // RepoMapLive 依赖 DrizzleDbService → 注入 dbLayer
    const servicesLayerWithDb = Layer.provide(servicesLayer, dbLayer) as AnyLayer;

    // 5c. makeAdvancedToolsV2Layer 依赖 LocationRegistry + 7 Service (含 canonical SkillService)
    advancedRegistration = Layer.provide(
      makeAdvancedToolsV2Layer({ readFile: skillReadFile, yamlParse: skillYamlParse }),
      servicesLayerWithDb,
    ) as AnyLayer;
    advancedServicesLayer = servicesLayerWithDb;
  } else if (enableAdvancedTools && !options.subAgentProvider) {
    // 启用 advanced 但未提供 subAgentProvider：跳过并 log
    Effect.runSync(
      Effect.logWarning(
        '[createAppBase] enableAdvancedTools=true 但未提供 subAgentProvider，跳过 advanced 工具装配',
      ),
    );
  }

  // ── 6. V2 工具注册 Layer 合并（builtin + extended + multi-agent + advanced）
  //   所有 V2 Layer 都依赖 LocationRegistry，统一通过 LocationRegistryLive 注入
  const v2RegistrationLayers: AnyLayer[] = [];
  if (enableBuiltinV2) v2RegistrationLayers.push(BuiltinToolsV2Layer as AnyLayer);
  if (enableExtendedTools) v2RegistrationLayers.push(ExtendedToolsV2Layer as AnyLayer);
  if (enableMultiAgentTools) v2RegistrationLayers.push(MultiAgentToolsLayer as AnyLayer);
  if (advancedRegistration) v2RegistrationLayers.push(advancedRegistration);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const v2ToolsInner: AnyLayer | null =
    v2RegistrationLayers.length > 0
      ? ((Layer.mergeAll as any)(...v2RegistrationLayers) as AnyLayer)
      : null;
  // advancedRegistration 已经通过 servicesLayerWithDb 注入 7 Service + dbLayer；
  // 其他 V2 Layer 仅依赖 LocationRegistry。统一 provide LocationRegistryLive。
  // 注：advancedRegistration 内部已 contain servicesLayerWithDb，但 LocationRegistry
  // 仍未注入；此处统一通过 Layer.provideMerge 注入 LocationRegistryLive。
  const v2ToolsLayer: AnyLayer | null = v2ToolsInner
    ? ((Layer.provideMerge as any)(v2ToolsInner, LocationRegistryLive as AnyLayer) as AnyLayer)
    : null;

  // ── 7. Context（Task 2.1b）─────────────────────────────────────
  const contextLayer = ContextLive({ dbUrl: options.dbUrl }) as AnyLayer;
  // ContextProviderRegistrationLayer 依赖 ContextService（由 contextLayer 提供），
  // 需要用 Layer.provide 手动注入（Layer.mergeAll 不解析层间依赖）。
  const contextRegistrationLayer = (Layer.provide as any)(
    ContextProviderRegistrationLayer as AnyLayer,
    contextLayer,
  ) as AnyLayer;

  // ── 8. mergeAll 全部（dbLayer 保留供消费者可见）─────────────────
  const allLayers: AnyLayer[] = [
    dbLayer as AnyLayer,
    sessionLayer,
    telemetryLayer,
    auditLayer,
    securityLayer,
    contextLayer,
    contextRegistrationLayer,
  ];
  // advancedServicesLayer 已包含 dbLayer + 6 Service（LocationRegistry 在 v2ToolsLayer 注入），
  // 但 mergeAll 仍需要它可见供 AgentLoopService 等消费者解析（MemoryService/RepoMapService 等）
  if (advancedServicesLayer) allLayers.push(advancedServicesLayer);
  if (v2ToolsLayer) allLayers.push(v2ToolsLayer);

  // spread AnyLayer[] 到 Layer.mergeAll（用 as any 绕过 tuple 类型推断限制）
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (Layer.mergeAll as any)(...allLayers) as unknown as Layer.Layer<unknown, never, unknown>;
}
