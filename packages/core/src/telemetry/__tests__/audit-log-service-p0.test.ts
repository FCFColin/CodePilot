// audit-log-service.ts 单元测试 (P0-2)
//
// 覆盖目标: AuditLogServiceLive.log / auditLogEvent / querySessionAuditLog / num
// 以及依赖 jsonl-logger.ts 的轮转与清理逻辑。
//
// 装配: makeDrizzleDbLive({ url: 'file::memory:' }) 真实内存 DB + 临时 CODEPILOT_HOME。
// 关键: 用 Layer.provideMerge 同时暴露 AuditLogService + DrizzleDbService；
//      querySessionAuditLog 测试把 insert + query 放同一 Effect.provide 共享内存库实例。
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
  readdirSync,
  statSync,
  mkdirSync,
  readFileSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AuditLogService,
  AuditLogServiceLive,
  auditLogEvent,
  querySessionAuditLog,
  type AuditLogEvent,
} from '../audit-log-service';
import { DrizzleDbService, makeDrizzleDbLive, type Database } from '../../database';
import { auditLog } from '../../database/schema';
import { eq, asc } from 'drizzle-orm';
import { withRequestId, getTraceId } from '../trace-context';
import { appendJsonlLog } from '../jsonl-logger';

// ============================================================================
// 临时 CODEPILOT_HOME — 隔离 JSONL 日志写入，避免污染 ~/.codepilot
// ============================================================================

let tmpHome: string;

beforeEach(() => {
  tmpHome = mkdtempSync(join(tmpdir(), 'codepilot-audit-p0-'));
  process.env.CODEPILOT_HOME = tmpHome;
});

afterEach(() => {
  delete process.env.CODEPILOT_HOME;
  rmSync(tmpHome, { recursive: true, force: true });
});

// 构建内存 DB Layer（执行 migrations 创建 audit_log 表）
function makeTestDbLayer() {
  return makeDrizzleDbLive({ url: 'file::memory:' });
}

// 构建审计 Layer（同时暴露 AuditLogService + DrizzleDbService 供消费者查询验证）
function makeAuditLayer() {
  const dbLayer = makeTestDbLayer();
  return Layer.provideMerge(AuditLogServiceLive, dbLayer);
}

// ============================================================================
// jsonl-logger 轮转与清理（必须先于 AuditLogServiceLive 测试运行，
// 因 cleanupOldLogs 内部 cleanupDone 标志每进程只执行一次）
// ============================================================================

describe('jsonl-logger 轮转与清理', () => {
  // 注意: 清理测试必须第一个运行 — cleanupOldLogs 内部 cleanupDone 标志每进程只执行一次,
  // 一旦任何 appendJsonlLog 调用触发过清理, 后续调用不再执行清理逻辑。
  it('超过 7 天的日志文件被清理 (保留 ≤ 7 天)', () => {
    const logsDir = join(tmpHome, '.codepilot', 'logs');
    mkdirSync(logsDir, { recursive: true });
    const oldStamp = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const oldFile = join(logsDir, `codepilot-${oldStamp}.jsonl`);
    writeFileSync(oldFile, '{"old":true}\n', 'utf8');
    const oldTime = (Date.now() - 8 * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(oldFile, oldTime, oldTime);
    expect(existsSync(oldFile)).toBe(true);

    // 首次调用 appendJsonlLog 触发 cleanupOldLogs
    appendJsonlLog({ tsMs: Date.now(), type: 'trigger', level: 'info' });

    expect(existsSync(oldFile)).toBe(false);
  });

  it('写入单条 JSON Lines 日志，字段完整性 (tsMs/type/level/sessionId/traceId/eventTag)', () => {
    const logsDir = join(tmpHome, '.codepilot', 'logs');
    appendJsonlLog({
      tsMs: 1700000000000,
      type: 'llm.call',
      level: 'info',
      sessionId: 'sess-1',
      traceId: 'trace-1',
      eventTag: 'llm.call',
      result: 'success',
    });
    const files = readdirSync(logsDir);
    expect(files.length).toBeGreaterThanOrEqual(1);
    const logFile = files.find((f) => f.endsWith('.jsonl'));
    expect(logFile).toBeDefined();
    const content = readFileSync(join(logsDir, logFile!), 'utf8');
    const parsed = JSON.parse(content.trim());
    expect(parsed.tsMs).toBe(1700000000000);
    expect(parsed.type).toBe('llm.call');
    expect(parsed.level).toBe('info');
    expect(parsed.sessionId).toBe('sess-1');
    expect(parsed.traceId).toBe('trace-1');
    expect(parsed.eventTag).toBe('llm.call');
    expect(parsed.result).toBe('success');
  });

  it('当日志文件超过 10MB 时滚动到序号文件', () => {
    const logsDir = join(tmpHome, '.codepilot', 'logs');
    mkdirSync(logsDir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10);
    const basePath = join(logsDir, `codepilot-${stamp}.jsonl`);
    const big = 'x'.repeat(10 * 1024 * 1024 + 1);
    writeFileSync(basePath, big, 'utf8');
    expect(statSync(basePath).size).toBeGreaterThanOrEqual(10 * 1024 * 1024);

    appendJsonlLog({ tsMs: Date.now(), type: 'tool.execute', level: 'info' });

    const sameDay = readdirSync(logsDir).filter((f) => f.startsWith(`codepilot-${stamp}`));
    expect(sameDay.length).toBeGreaterThanOrEqual(2);
    const seqFile = sameDay.find((f) => /\.(\d+)\.jsonl$/.test(f));
    expect(seqFile).toBeDefined();
    expect(existsSync(basePath)).toBe(true); // 旧文件保留
  });
});

// ============================================================================
// AuditLogServiceLive.log — DB 写入 + JSONL 镜像 + FiberRef 传播
// ============================================================================

describe('AuditLogServiceLive.log', () => {
  it('写入审计日志，DB 行字段完整 (type/level/details/sessionId/traceId/eventTag/tsMs)', async () => {
    const auditLayer = makeAuditLayer();
    const event: AuditLogEvent = {
      type: 'tool.execute',
      level: 'warn',
      details: { foo: 'bar' },
      result: 'success',
      sessionId: 'sess-A',
      workspaceRoot: '/tmp/ws',
      eventTag: 'tool.execute',
      toolName: 'bash',
      durationMs: 42,
      isError: false,
    };

    const program = Effect.gen(function* () {
      const svc = yield* AuditLogService;
      yield* svc.log(event);
      const db = yield* DrizzleDbService;
      const rows = yield* Effect.promise(() =>
        db.db.select().from(auditLog).where(eq(auditLog.type, 'tool.execute')).all(),
      );
      return rows;
    });

    const rows = await Effect.runPromise(Effect.provide(program, auditLayer));
    expect(rows.length).toBe(1);
    const row = rows[0];
    expect(row.type).toBe('tool.execute');
    expect(row.level).toBe('warn');
    expect(row.result).toBe('success');
    expect(row.sessionId).toBe('sess-A');
    expect(row.eventTag).toBe('tool.execute');
    expect(row.tsMs).toBeGreaterThan(0);
    const details = JSON.parse(row.details);
    expect(details.foo).toBe('bar');
    expect(details.workspaceRoot).toBe('/tmp/ws');
    expect(details.toolName).toBe('bash');
    expect(details.durationMs).toBe(42);
    expect(details.isError).toBe(false);
    expect(details.requestId).toBeNull(); // 默认空串 → null
  });

  it('默认 level=info，drop counter > 0 时写入 warn 级别 (eventbus.dropped)', async () => {
    const auditLayer = makeAuditLayer();
    const program = Effect.gen(function* () {
      const svc = yield* AuditLogService;
      yield* svc.log({ type: 'normal.event', eventTag: 'llm.call' });
      yield* svc.log({
        type: 'eventbus.dropped',
        eventTag: 'eventbus.dropped',
        level: 'warn',
        sessionId: 'sess-drop',
        details: { dropCount: 5 },
        result: 'dropped',
      });
      const db = yield* DrizzleDbService;
      const rows = yield* Effect.promise(() =>
        db.db.select().from(auditLog).orderBy(asc(auditLog.id)).all(),
      );
      return rows;
    });

    const rows = await Effect.runPromise(Effect.provide(program, auditLayer));
    expect(rows.length).toBe(2);
    expect(rows[0].level).toBe('info');
    expect(rows[1].level).toBe('warn');
    expect(rows[1].type).toBe('eventbus.dropped');
  });

  it('trace_id 在同一 session 多条日志中保持一致 (withRequestId 包裹)', async () => {
    const auditLayer = makeAuditLayer();
    const program = Effect.gen(function* () {
      const svc = yield* AuditLogService;
      yield* withRequestId(
        Effect.gen(function* () {
          yield* svc.log({ type: 'a', sessionId: 'sess-T' });
          yield* svc.log({ type: 'b', sessionId: 'sess-T' });
          const tid = yield* getTraceId();
          expect(tid).not.toBe('');
        }),
      );
      const db = yield* DrizzleDbService;
      const rows = yield* Effect.promise(() =>
        db.db.select().from(auditLog).orderBy(asc(auditLog.id)).all(),
      );
      return rows;
    });

    const rows = await Effect.runPromise(Effect.provide(program, auditLayer));
    expect(rows.length).toBe(2);
    expect(rows[0].traceId).not.toBeNull();
    expect(rows[0].traceId).toBe(rows[1].traceId);
  });

  it('DB 写入失败时 catchAllCause 降级，Effect 仍成功 (不抛错)', async () => {
    // mock DrizzleDbService：db.insert 链抛错
    const failingDb = {
      insert: () => ({
        values: () => ({
          run: () => Promise.reject(new Error('disk full')),
        }),
      }),
      select: () => ({
        from: () => ({
          where: () => ({ orderBy: () => ({ all: () => [] }) }),
        }),
      }),
    } as unknown as Database;

    const failingDbService = DrizzleDbService.of({
      db: failingDb,
      upsertSession: () => Effect.void,
      selectSession: () => Effect.succeed(undefined),
      archiveSession: () => Effect.void,
      insertMessage: () => Effect.void,
      selectMessages: () => Effect.succeed([]),
      updateSessionTokens: () => Effect.void,
    });
    const failingLayer = Layer.succeed(DrizzleDbService, failingDbService);
    const auditLayer = Layer.provide(AuditLogServiceLive, failingLayer);

    const program = Effect.gen(function* () {
      const svc = yield* AuditLogService;
      yield* svc.log({ type: 'will.fail', eventTag: 'llm.call' });
      return 'ok';
    });

    const result = await Effect.runPromise(Effect.provide(program, auditLayer));
    expect(result).toBe('ok'); // catchAllCause 降级为 logWarning，Effect 成功
  });

  it('完整指标字段填充 (LLM/工具/压缩指标全量写入 details JSON)', async () => {
    const auditLayer = makeAuditLayer();
    const event: AuditLogEvent = {
      type: 'llm.call',
      eventTag: 'llm.call',
      model: 'gpt-4',
      provider: 'openai',
      inputTokens: 100,
      outputTokens: 50,
      latencyMs: 200,
      compactStrategy: 'summarize',
      beforeTokens: 1000,
      afterTokens: 500,
    };

    const program = Effect.gen(function* () {
      const svc = yield* AuditLogService;
      yield* svc.log(event);
      const db = yield* DrizzleDbService;
      const rows = yield* Effect.promise(() => db.db.select().from(auditLog).all());
      return rows;
    });

    const rows = await Effect.runPromise(Effect.provide(program, auditLayer));
    const details = JSON.parse(rows[0].details);
    expect(details.model).toBe('gpt-4');
    expect(details.provider).toBe('openai');
    expect(details.inputTokens).toBe(100);
    expect(details.outputTokens).toBe(50);
    expect(details.latencyMs).toBe(200);
    expect(details.compactStrategy).toBe('summarize');
    expect(details.beforeTokens).toBe(1000);
    expect(details.afterTokens).toBe(500);
  });
});

// ============================================================================
// auditLogEvent 助手 — R=never，未装配时 no-op
// ============================================================================

describe('auditLogEvent 助手 (R=never)', () => {
  it('未装配 AuditLogService 时 no-op (不抛错)', async () => {
    await Effect.runPromise(auditLogEvent({ type: 'test', eventTag: 'llm.call' }));
    expect(true).toBe(true);
  });

  it('装配 AuditLogService 后调用 log', async () => {
    const auditLayer = makeAuditLayer();
    const program = Effect.gen(function* () {
      yield* auditLogEvent({ type: 'via.helper', eventTag: 'tool.execute', sessionId: 'sess-H' });
      const db = yield* DrizzleDbService;
      const rows = yield* Effect.promise(() => db.db.select().from(auditLog).all());
      return rows;
    });

    const rows = await Effect.runPromise(Effect.provide(program, auditLayer));
    expect(rows.length).toBe(1);
    expect(rows[0].type).toBe('via.helper');
    expect(rows[0].sessionId).toBe('sess-H');
  });
});

// ============================================================================
// querySessionAuditLog — session 审计日志聚合查询
// 关键: insert + query 必须在同一 Effect.provide 中共享同一内存库实例
// ============================================================================

// 原始行类型（直接插入 audit_log 表）
interface RawRow {
  type: string;
  level?: string;
  details?: string;
  result?: string | null;
  error?: string | null;
  sessionId?: string | null;
  traceId?: string | null;
  eventTag?: string | null;
  tsMs?: number | null;
}

// 辅助：在 dbLayer 上 insert rows + query，返回 summary（共享同一 dbLayer 构建）
function runInsertAndQuery(
  dbLayer: Layer.Layer<never, never, never>,
  sessionId: string,
  rows: RawRow[],
) {
  const program = Effect.gen(function* () {
    const db = yield* DrizzleDbService;
    for (const r of rows) {
      yield* Effect.promise(() =>
        db.db
          .insert(auditLog)
          .values({
            type: r.type,
            level: (r.level ?? 'info') as 'debug' | 'info' | 'warn' | 'error',
            details: r.details ?? '{}',
            result: r.result ?? null,
            error: r.error ?? null,
            sessionId: r.sessionId ?? sessionId,
            traceId: r.traceId ?? null,
            eventTag: r.eventTag ?? null,
            tsMs: r.tsMs ?? 0,
          })
          .run(),
      );
    }
    return yield* querySessionAuditLog(sessionId);
  });
  return Effect.runPromise(Effect.provide(program, dbLayer));
}

describe('querySessionAuditLog', () => {
  it('空结果返回零值摘要', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await Effect.runPromise(
      Effect.provide(querySessionAuditLog('empty-sess'), dbLayer),
    );
    expect(summary.sessionId).toBe('empty-sess');
    expect(summary.llmCalls).toBe(0);
    expect(summary.llmAvgLatencyMs).toBe(0);
    expect(summary.llmMaxLatencyMs).toBe(0);
    expect(summary.totalInputTokens).toBe(0);
    expect(summary.toolCalls).toBe(0);
    expect(summary.toolCallsByName).toEqual([]);
    expect(summary.contextCompactions).toBe(0);
    expect(summary.eventsDropped).toBe(0);
    expect(summary.securityBlocks).toBe(0);
    expect(summary.firstTsMs).toBeNull();
    expect(summary.lastTsMs).toBeNull();
    expect(summary.traceId).toBeNull();
  });

  it('llm.call 聚合: 调用次数 / 平均+最大延迟 / 总 tokens', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-llm', [
      {
        type: 'llm.call',
        eventTag: 'llm.call',
        tsMs: 100,
        details: JSON.stringify({ latencyMs: 100, inputTokens: 10, outputTokens: 5 }),
      },
      {
        type: 'llm.call',
        eventTag: 'llm.call',
        tsMs: 200,
        details: JSON.stringify({ latencyMs: 300, inputTokens: 20, outputTokens: 15 }),
      },
    ]);
    expect(summary.llmCalls).toBe(2);
    expect(summary.llmAvgLatencyMs).toBe(200); // (100+300)/2
    expect(summary.llmMaxLatencyMs).toBe(300);
    expect(summary.totalInputTokens).toBe(30);
    expect(summary.totalOutputTokens).toBe(20);
    expect(summary.firstTsMs).toBe(100);
    expect(summary.lastTsMs).toBe(200);
  });

  it('num() 边界: NaN/Infinity/字符串 → null (不计入 latency/tokens)', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-num', [
      {
        type: 'llm.call',
        eventTag: 'llm.call',
        tsMs: 1,
        details: JSON.stringify({
          latencyMs: 'not-a-number',
          inputTokens: NaN,
          outputTokens: Infinity,
        }),
      },
      {
        type: 'llm.call',
        eventTag: 'llm.call',
        tsMs: 2,
        details: JSON.stringify({ latencyMs: 200, inputTokens: 5, outputTokens: 5 }),
      },
    ]);
    expect(summary.llmCalls).toBe(2);
    // 仅 200 计入 sum; avg = 200/2 = 100
    expect(summary.llmAvgLatencyMs).toBe(100);
    expect(summary.llmMaxLatencyMs).toBe(200);
    expect(summary.totalInputTokens).toBe(5); // NaN 不计入
    expect(summary.totalOutputTokens).toBe(5); // Infinity 不计入
  });

  it('tool.execute 聚合: 按工具名分组 + 排序', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-tool', [
      { type: 'tool.execute', eventTag: 'tool.execute', tsMs: 1, details: JSON.stringify({ toolName: 'bash' }) },
      { type: 'tool.execute', eventTag: 'tool.execute', tsMs: 2, details: JSON.stringify({ toolName: 'grep' }) },
      { type: 'tool.execute', eventTag: 'tool.execute', tsMs: 3, details: JSON.stringify({ toolName: 'bash' }) },
      { type: 'tool.execute', eventTag: 'tool.execute', tsMs: 4, details: JSON.stringify({ toolName: 123 }) },
    ]);
    expect(summary.toolCalls).toBe(4);
    expect(summary.toolCallsByName[0]).toEqual({ name: 'bash', count: 2 }); // 排序第一
    expect(summary.toolCallsByName.map((t) => t.name)).toContain('grep');
    expect(summary.toolCallsByName.map((t) => t.name)).toContain('unknown'); // 非字符串 → 'unknown'
  });

  it('context.compact 聚合: 次数 + 首个策略', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-compact', [
      { type: 'context.compact', eventTag: 'context.compact', tsMs: 1, details: JSON.stringify({ compactStrategy: 'summarize' }) },
      { type: 'context.compact', eventTag: 'context.compact', tsMs: 2, details: JSON.stringify({ compactStrategy: 'truncate' }) },
    ]);
    expect(summary.contextCompactions).toBe(2);
    expect(summary.compactStrategy).toBe('summarize');
  });

  it('eventbus.dropped 聚合: dropCount 求和 (无 dropCount 时默认 1)', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-drop', [
      { type: 'eventbus.dropped', eventTag: 'eventbus.dropped', tsMs: 1, details: JSON.stringify({ dropCount: 5 }) },
      { type: 'eventbus.dropped', eventTag: 'eventbus.dropped', tsMs: 2, details: JSON.stringify({ dropCount: 3 }) },
      { type: 'eventbus.dropped', eventTag: 'eventbus.dropped', tsMs: 3, details: JSON.stringify({}) },
    ]);
    expect(summary.eventsDropped).toBe(9); // 5+3+1
  });

  it('security.block 聚合: 拦截次数', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-sec', [
      { type: 'security.block', eventTag: 'security.block', tsMs: 1 },
      { type: 'security.block', eventTag: 'security.block', tsMs: 2 },
    ]);
    expect(summary.securityBlocks).toBe(2);
  });

  it('details JSON 解析失败时跳过指标 (不影响计数)', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-badjson', [
      { type: 'llm.call', eventTag: 'llm.call', tsMs: 1, details: '{invalid json' },
    ]);
    expect(summary.llmCalls).toBe(1); // 计数仍递增
    expect(summary.llmAvgLatencyMs).toBe(0);
    expect(summary.totalInputTokens).toBe(0);
  });

  it('traceId 从首行非空值提取', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-trace', [
      { type: 'a', eventTag: null, tsMs: 1, traceId: null },
      { type: 'b', eventTag: null, tsMs: 2, traceId: 'trace-X' },
      { type: 'c', eventTag: null, tsMs: 3, traceId: 'trace-Y' },
    ]);
    expect(summary.traceId).toBe('trace-X');
  });

  it('未识别的 eventTag 不计入任何聚合 (但仍记录 firstTsMs/lastTsMs)', async () => {
    const dbLayer = makeTestDbLayer();
    const summary = await runInsertAndQuery(dbLayer, 'sess-other', [
      { type: 'unknown', eventTag: 'something.else', tsMs: 1 },
      { type: 'no-tag', eventTag: null, tsMs: 2 },
    ]);
    expect(summary.llmCalls).toBe(0);
    expect(summary.toolCalls).toBe(0);
    expect(summary.contextCompactions).toBe(0);
    expect(summary.eventsDropped).toBe(0);
    expect(summary.securityBlocks).toBe(0);
    expect(summary.firstTsMs).toBe(1);
    expect(summary.lastTsMs).toBe(2);
  });
});
