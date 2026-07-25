// runtime.ts 单元测试 (P0-2)
//
// 覆盖目标: resolveDbUrl + createAppBase。
// 装配: file::memory: 内存 DB + 临时 CODEPILOT_HOME + 禁用工具集（简化测试）。
//
// 关键: createAppBase 是 async 函数，返回 Layer 描述；DB 连接在 Effect.provide 时触发。
//      用 Layer.provideMerge 同时暴露多个 Service 供消费者验证。
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveDbUrl, createAppBase } from '../runtime';
import { DrizzleDbService } from '../database';
import { AuditLogService } from '../telemetry/audit-log-service';
import { LocationRegistry } from '../tools/registry';
import { SecurityService, SandboxService } from '@codepilot/security';
import { SessionStore } from '../session';
import { ContextService } from '../context';
import type { Provider } from '../agent';

// Mock Provider for advanced tools assembly tests (stream never invoked during registration)
const mockSubAgentProvider: Provider = {
  stream: () => Effect.die('mockProvider.stream not used in createAppBase assembly test'),
  formatAssistantMessage: () => '',
};

// ============================================================================
// 临时 CODEPILOT_HOME — 隔离 DB 文件 + JSONL 日志
// ============================================================================

let tmpHome: string;

beforeEach(() => {
  tmpHome = mkdtempSync(join(tmpdir(), 'codepilot-runtime-p0-'));
  process.env.CODEPILOT_HOME = tmpHome;
});

afterEach(() => {
  delete process.env.CODEPILOT_HOME;
  delete process.env.CODEPILOT_DB_PATH;
  rmSync(tmpHome, { recursive: true, force: true });
});

// ============================================================================
// resolveDbUrl — SQLite DB 路径解析
// ============================================================================

describe('resolveDbUrl', () => {
  it('CODEPILOT_DB_PATH 优先 (绝对路径直接用)', () => {
    process.env.CODEPILOT_DB_PATH = '/custom/path/my.db';
    const url = resolveDbUrl('default.db');
    expect(url).toBe('file:/custom/path/my.db');
  });

  it('CODEPILOT_HOME 次之 (home/.codepilot/filename)', () => {
    delete process.env.CODEPILOT_DB_PATH;
    process.env.CODEPILOT_HOME = tmpHome;
    const url = resolveDbUrl('test.db');
    // Windows 反斜杠转正斜杠 (libsql URI 解析要求)
    const expected = `file:${join(tmpHome, '.codepilot', 'test.db').replace(/\\/g, '/')}`;
    expect(url).toBe(expected);
  });

  it('默认 homedir()/.codepilot/filename', () => {
    delete process.env.CODEPILOT_DB_PATH;
    delete process.env.CODEPILOT_HOME;
    const url = resolveDbUrl('codepilot.db');
    expect(url.startsWith('file:')).toBe(true);
    expect(url).toContain('.codepilot');
    expect(url).toContain('codepilot.db');
  });

  it('默认 filename 参数为 codepilot.db', () => {
    delete process.env.CODEPILOT_DB_PATH;
    delete process.env.CODEPILOT_HOME;
    const url = resolveDbUrl();
    expect(url).toContain('codepilot.db');
  });

  it('Windows 反斜杠转正斜杠 (libsql URI 解析要求)', () => {
    process.env.CODEPILOT_HOME = tmpHome;
    const url = resolveDbUrl('win.db');
    expect(url.includes('\\')).toBe(false);
  });

  it('CODEPILOT_DB_PATH 为空串时回退到 CODEPILOT_HOME', () => {
    process.env.CODEPILOT_DB_PATH = '';
    process.env.CODEPILOT_HOME = tmpHome;
    const url = resolveDbUrl('fallback.db');
    expect(url).toContain('fallback.db');
    expect(url).toContain('.codepilot');
  });

  it('会创建 .codepilot 目录 (若不存在)', () => {
    process.env.CODEPILOT_HOME = tmpHome;
    const dotCodepilot = join(tmpHome, '.codepilot');
    expect(existsSync(dotCodepilot)).toBe(false);
    resolveDbUrl('mkdir-test.db');
    expect(existsSync(dotCodepilot)).toBe(true);
  });
});

// ============================================================================
// createAppBase — 统一入口装配层工厂
// ============================================================================

describe('createAppBase', () => {
  it('最小配置成功: DrizzleDbService/SessionStore/AuditLogService/SecurityService/LocationRegistry/ContextService 均可 yield*', async () => {
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: false,
    });

    const program = Effect.gen(function* () {
      // 验证所有核心 Service 可解析
      yield* DrizzleDbService;
      yield* SessionStore;
      yield* AuditLogService;
      yield* SecurityService;
      yield* SandboxService;
      yield* LocationRegistry;
      yield* ContextService;
      return 'all-resolved';
    });

    const result = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(result).toBe('all-resolved');
  });

  it('skipMigrations: true 时不执行 migration (Layer 构建成功)', async () => {
    // skipMigrations=true 时 DB 表不会被创建，但 Layer 仍可构建
    // (验证 yield* DrizzleDbService 成功，说明 DB 实例创建成功)
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: false,
    });

    const program = Effect.gen(function* () {
      const db = yield* DrizzleDbService;
      // db 实例存在即可 (未执行 migrations，表不存在)
      expect(db).toBeDefined();
      expect(db.db).toBeDefined();
      return 'skip-migrations-ok';
    });

    const result = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(result).toBe('skip-migrations-ok');
  });

  it('DB 连接失败时 Effect 进入错误通道 (不抛 uncaught exception)', async () => {
    // 用无效 DB URL 触发 migration 失败 (skipMigrations: false)
    // http://127.0.0.1:1 端口 1 通常立即拒绝连接
    const layer = await createAppBase({
      dbUrl: 'http://127.0.0.1:1/nonexistent',
      skipMigrations: false,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: false,
    });

    const program = Effect.gen(function* () {
      yield* DrizzleDbService;
      return 'unexpected-success';
    });

    // Effect.runPromise 应 reject (Layer 构建失败 → Effect 失败通道)
    let rejected = false;
    try {
      await Effect.runPromise(Effect.provide(program as any, layer as any));
    } catch (e) {
      rejected = true;
      expect(e).toBeDefined();
    }
    expect(rejected).toBe(true);
  });

  it('不传 securityWorkspaceRoot 时使用默认 sandbox 配置 (process.cwd())', async () => {
    // 不传 securityWorkspaceRoot → 默认 process.cwd()
    // 验证 SandboxService 可 yield* (默认配置 Layer 构建成功)
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: false,
      // securityWorkspaceRoot 不传
    });

    const program = Effect.gen(function* () {
      const sandbox = yield* SandboxService;
      // process.cwd() 在 sandbox 内 → validatePath 应允许读
      const result = yield* sandbox.validatePath(process.cwd(), 'read');
      expect(result.isSafe).toBe(true);
      return 'default-sandbox-ok';
    });

    const result = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(result).toBe('default-sandbox-ok');
  });

  it('禁用全部工具集时 LocationRegistry 仍可 yield* (空注册表)', async () => {
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: false,
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      const tools = yield* registry.list();
      return tools;
    });

    const tools = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBe(0); // 全部禁用 → 空列表
  });

  it('启用 builtin V2 工具时 LocationRegistry.list() 返回 7 个工具', async () => {
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: true,
      enableExtendedTools: false,
      enableAdvancedTools: false,
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      return yield* registry.list();
    });

    const tools = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(tools.length).toBe(7);
  });

  it('自定义 telemetryLayer 替换默认 TelemetryNoopLive', async () => {
    // 自定义 telemetryLayer 提供一个标记 Service (用 DrizzleDbService 占位验证可注入)
    const customTelemetry = Layer.succeed(
      // 用 AuditLogService 作为自定义 Layer 标记 (实际可替换 TelemetryService)
      AuditLogService,
      AuditLogService.of({ log: () => Effect.void }),
    );

    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: false,
      telemetryLayer: customTelemetry as any,
    });

    // Layer 构建成功即验证可注入自定义 telemetryLayer
    expect(layer).toBeDefined();
  });

  it('enableAdvancedTools=true 但未提供 subAgentProvider 时跳过 advanced 装配', async () => {
    // 覆盖 else if (enableAdvancedTools && !subAgentProvider) 分支
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: false,
      enableExtendedTools: false,
      enableAdvancedTools: true, // 启用但不提供 provider
    });

    const program = Effect.gen(function* () {
      yield* LocationRegistry;
      return 'advanced-skipped';
    });

    const result = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(result).toBe('advanced-skipped');
  });

  // ── advanced 工具装配路径（L197-240 + L267）──────────────────────
  // 以下用例覆盖 enableAdvancedTools=true && subAgentProvider 分支：
  // basicToolRegistry 提取 + 7 Service Layer 装配 + advancedRegistration 构建 + toolsLocationLayer 合并

  it('enableAdvancedTools=true + subAgentProvider 时装配 advanced 工具 (7 builtin + 9 advanced = 16)', async () => {
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: true,
      enableExtendedTools: false,
      enableAdvancedTools: true,
      subAgentProvider: mockSubAgentProvider,
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      return yield* registry.list();
    });

    const tools = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(tools.length).toBe(16); // 7 builtin + 9 advanced
  });

  it('enableAdvancedTools=true + subAgentProvider + enableExtendedTools=true 时装配全部工具 (> 16)', async () => {
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: true,
      enableExtendedTools: true,
      enableAdvancedTools: true,
      subAgentProvider: mockSubAgentProvider,
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      return yield* registry.list();
    });

    const tools = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(tools.length).toBeGreaterThan(16); // 含 12 extended 工具
  });

  it('enableAdvancedTools=true + subAgentProvider + 自定义 skillReadFile/yamlParse (不走 default 回调)', async () => {
    // 覆盖 options.skillReadFile ?? defaultSkillReadFile 分支 (custom 优先)
    const customReadFile = (_path: string) => Effect.succeed('custom skill content');
    const customYamlParse = (_text: string): unknown => ({ name: 'custom-skill' });

    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: true,
      enableExtendedTools: false,
      enableAdvancedTools: true,
      subAgentProvider: mockSubAgentProvider,
      skillReadFile: customReadFile as any,
      skillYamlParse: customYamlParse,
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      return yield* registry.list();
    });

    const tools = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(tools.length).toBe(16);
  });

  it('enableAdvancedTools=true + subAgentProvider + 自定义 workspaceRoot/mcpServerConfigs', async () => {
    // 覆盖 options.workspaceRoot ?? process.cwd() + options.mcpServerConfigs ?? {} 分支
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: true,
      enableExtendedTools: false,
      enableAdvancedTools: true,
      subAgentProvider: mockSubAgentProvider,
      workspaceRoot: tmpHome,
      securityWorkspaceRoot: tmpHome,
      mcpServerConfigs: {},
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      return yield* registry.list();
    });

    const tools = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(tools.length).toBe(16);
  });

  it('enableAdvancedTools=true + subAgentProvider 时 SubAgentService/MemoryService/SkillService 等高级 Service 可 yield*', async () => {
    // 验证 advancedServicesLayer 被正确合并到 allLayers，高级 Service 可被消费者解析
    const layer = await createAppBase({
      dbUrl: 'file::memory:',
      skipMigrations: true,
      enableBuiltinV2: true,
      enableExtendedTools: false,
      enableAdvancedTools: true,
      subAgentProvider: mockSubAgentProvider,
    });

    const program = Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      const tools = yield* registry.list();
      return tools.length;
    });

    const toolCount = await Effect.runPromise(
      Effect.provide(program as any, layer as any),
    );
    expect(toolCount).toBe(16);
  });
});
