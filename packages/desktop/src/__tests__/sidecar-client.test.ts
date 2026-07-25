// sidecar-client.test.ts — Task 7.3: RPC handler 注册表覆盖测试
//
// 验证 httpPathToRpcMethod 的路由注册表 HTTP_RPC_ROUTES 中每个 rpcMethod
// 都在 sidecar-handlers.ts 的 createSidecarHandlers 返回对象里有对应 handler，
// 防止注册表引用不存在的 RPC method（导致 callSidecar 运行时调用未注册方法）。
//
// 同时验证路由表的排除语义（/providers/default、/providers/configs 不被 :id 误匹配）
// 与原 14 分支 if-else 实现行为完全一致。

import { describe, it, expect, beforeAll } from 'bun:test';
import {
  HTTP_RPC_ROUTES,
  httpPathToRpcMethod,
  type HttpRouteEntry,
} from '../sidecar-client';
import {
  buildTestSidecarLayer,
  memoizeSidecarLayer,
  createSidecarHandlers,
} from '../sidecar-entry';

// createSidecarHandlers 返回的 handler key 集合（在 beforeAll 中初始化）
let handlerKeys: Set<string>;

beforeAll(async () => {
  // P0-5: ConfigManager.load 校验 config.provider 在 providers 中且 API Key 非空。
  // 测试环境无真实 key，设置占位值使校验通过（与 sidecar-http-path.test.ts 一致）。
  if (!process.env.CODEPILOT_API_KEY) {
    process.env.CODEPILOT_API_KEY = 'sk-test';
  }
  const ctx = await memoizeSidecarLayer(buildTestSidecarLayer());
  const handlers = createSidecarHandlers(ctx);
  handlerKeys = new Set(Object.keys(handlers));
});

// 将路由 pattern 还原为可访问的 HTTP path：字面量段保留，参数段（:id / :id!...）用 'x' 替换。
function patternToPath(entry: HttpRouteEntry): string {
  const segs = entry.pattern.map((p) => (p.startsWith(':') ? 'x' : p));
  return '/' + segs.join('/');
}

describe('Task 7.3: RPC handler 注册表覆盖', () => {
  it('HTTP_RPC_ROUTES 中每个 rpcMethod 在 sidecar-handlers 中有对应 handler', () => {
    // 核心断言：注册表引用的每个 RPC 方法名都必须有对应 handler 实现。
    // 若失败，说明注册表新增了路由但 sidecar-handlers.ts 未实现对应 handler。
    const missing = HTTP_RPC_ROUTES.map((r) => r.rpcMethod).filter((m) => !handlerKeys.has(m));
    expect(missing).toEqual([]);
  });

  it('HTTP_RPC_ROUTES 无重复条目（相同 method + pattern）', () => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const r of HTTP_RPC_ROUTES) {
      const key = `${r.method} ${r.pattern.join('/')}`;
      if (seen.has(key)) dupes.push(key);
      seen.add(key);
    }
    expect(dupes).toEqual([]);
  });

  it('每个注册表条目都能被 httpPathToRpcMethod 正确匹配（round-trip）', () => {
    // 用 'x' 替换参数段，验证每个路由条目都能命中其声明的 rpcMethod。
    for (const entry of HTTP_RPC_ROUTES) {
      const path = patternToPath(entry);
      expect(httpPathToRpcMethod(path, entry.method)).toBe(entry.rpcMethod);
    }
  });

  it('注册表覆盖原 14 个 if-else 分支的全部 rpcMethod', () => {
    const rpcMethods = new Set(HTTP_RPC_ROUTES.map((r) => r.rpcMethod));
    // 与原 httpPathToRpcMethod 实现的 14 个返回值一一对应
    expect(rpcMethods).toEqual(
      new Set([
        'session:list',
        'session:create',
        'session:delete',
        'session:update',
        'config:get',
        'config:set',
        'config:reset',
        'provider:list',
        'provider:set-default',
        'provider:list-configs',
        'provider:set',
        'provider:delete',
        'provider:test',
        'tool:list',
        'llm:complete',
        'agent:run',
      ]),
    );
  });
});

describe('Task 7.3: providers 路由排除语义（与原实现一致）', () => {
  // 原实现：/providers/default 与 /providers/configs 在 :id 通配分支前命中字面量分支，
  // 非 matching method 时返回 null；:id 分支注释明确 "segments[1] !== 'default' 且 !== 'configs'"。
  it('PUT /providers/default → provider:set-default（非 provider:set）', () => {
    expect(httpPathToRpcMethod('/providers/default', 'PUT')).toBe('provider:set-default');
  });

  it('GET /providers/configs → provider:list-configs', () => {
    expect(httpPathToRpcMethod('/providers/configs', 'GET')).toBe('provider:list-configs');
  });

  it('GET /providers/default → null（不被 :id PUT/DELETE 误匹配）', () => {
    expect(httpPathToRpcMethod('/providers/default', 'GET')).toBeNull();
  });

  it('DELETE /providers/default → null', () => {
    expect(httpPathToRpcMethod('/providers/default', 'DELETE')).toBeNull();
  });

  it('PUT /providers/configs → null（不被 :id PUT 误匹配）', () => {
    expect(httpPathToRpcMethod('/providers/configs', 'PUT')).toBeNull();
  });

  it('DELETE /providers/configs → null', () => {
    expect(httpPathToRpcMethod('/providers/configs', 'DELETE')).toBeNull();
  });

  it('POST /providers/:id/test → provider:test（任意 id，含 default/configs）', () => {
    // 原实现 3 段路由只校验 segments[2]==='test'，不校验 segments[1]，故 default/configs 也命中
    expect(httpPathToRpcMethod('/providers/anthropic/test', 'POST')).toBe('provider:test');
    expect(httpPathToRpcMethod('/providers/default/test', 'POST')).toBe('provider:test');
    expect(httpPathToRpcMethod('/providers/configs/test', 'POST')).toBe('provider:test');
  });

  it('PUT /providers/anthropic → provider:set（普通 id 命中 :id 路由）', () => {
    expect(httpPathToRpcMethod('/providers/anthropic', 'PUT')).toBe('provider:set');
  });

  it('DELETE /providers/anthropic → provider:delete', () => {
    expect(httpPathToRpcMethod('/providers/anthropic', 'DELETE')).toBe('provider:delete');
  });
});

describe('Task 7.3: 不支持的路由返回 null', () => {
  it('未知路径返回 null', () => {
    expect(httpPathToRpcMethod('/unknown', 'GET')).toBeNull();
  });

  it('不支持的方法返回 null', () => {
    // /sessions 仅支持 GET/POST
    expect(httpPathToRpcMethod('/sessions', 'PUT')).toBeNull();
    expect(httpPathToRpcMethod('/sessions', 'DELETE')).toBeNull();
    // /tools 仅支持 GET
    expect(httpPathToRpcMethod('/tools', 'POST')).toBeNull();
  });

  it('路径段数不匹配返回 null', () => {
    expect(httpPathToRpcMethod('/sessions/a/b/c', 'GET')).toBeNull();
    expect(httpPathToRpcMethod('/config/a/b', 'GET')).toBeNull();
  });

  it('query string 被正确剥离后再匹配', () => {
    expect(httpPathToRpcMethod('/sessions?foo=bar', 'GET')).toBe('session:list');
    expect(httpPathToRpcMethod('/config?key=foo', 'GET')).toBe('config:get');
    expect(httpPathToRpcMethod('/providers/default?x=1', 'PUT')).toBe('provider:set-default');
  });

  it('空路径与根路径返回 null', () => {
    expect(httpPathToRpcMethod('', 'GET')).toBeNull();
    expect(httpPathToRpcMethod('/', 'GET')).toBeNull();
  });
});
