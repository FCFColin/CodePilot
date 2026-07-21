/**
 * 路由定义 — RESTful API 路由表。
 *
 * 对齐 OpenCode server 的 API 组：
 * - health: GET /api/health
 * - session: CRUD + list + events
 * - agent: run (SSE streaming)
 * - message: list messages in session
 * - config: get/set
 * - provider: list/test/set-default
 * - tool: list
 * - event: subscribe (SSE)
 */
export interface ApiRoute {
  readonly handler: string;
  readonly params: Record<string, string>;
}

interface RoutePattern {
  readonly method: string;
  readonly pattern: string;
  readonly handler: string;
  readonly segments: ReadonlyArray<{ readonly type: 'literal' | 'param'; readonly value: string }>;
}

function parsePattern(method: string, pattern: string, handler: string): RoutePattern {
  const segments = pattern
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (seg.startsWith(':')) {
        return { type: 'param' as const, value: seg.slice(1) };
      }
      return { type: 'literal' as const, value: seg };
    });
  return { method, pattern, handler, segments };
}

const ROUTES: ReadonlyArray<RoutePattern> = [
  // Health
  parsePattern('GET', '/api/health', 'health.check'),

  // Session
  parsePattern('GET', '/api/session', 'session.list'),
  parsePattern('POST', '/api/session', 'session.create'),
  parsePattern('GET', '/api/session/:id', 'session.get'),
  parsePattern('PATCH', '/api/session/:id', 'session.update'),
  parsePattern('DELETE', '/api/session/:id', 'session.delete'),
  parsePattern('GET', '/api/session/:id/messages', 'session.messages'),
  parsePattern('GET', '/api/session/:id/events', 'events.subscribe'),

  // Agent
  parsePattern('POST', '/api/session/:id/agent/run', 'agent.run'),
  parsePattern('POST', '/api/session/:id/agent/prompt', 'agent.prompt'),

  // Config
  parsePattern('GET', '/api/config', 'config.get'),
  parsePattern('PUT', '/api/config', 'config.set'),
  parsePattern('POST', '/api/config/reset', 'config.reset'),

  // Provider
  parsePattern('GET', '/api/provider', 'provider.list'),
  parsePattern('PUT', '/api/provider/default', 'provider.setDefault'),
  parsePattern('POST', '/api/provider/:id/test', 'provider.test'),

  // Tool
  parsePattern('GET', '/api/tool', 'tool.list'),

  // Event
  parsePattern('GET', '/api/event', 'events.subscribe'),
];

export function matchRoute(method: string, path: string): ApiRoute | null {
  const pathSegments = path.split('/').filter(Boolean);

  for (const route of ROUTES) {
    if (route.method !== method) continue;
    if (route.segments.length !== pathSegments.length) continue;

    const params: Record<string, string> = {};
    let matched = true;

    for (let i = 0; i < route.segments.length; i++) {
      const routeSeg = route.segments[i];
      const pathSeg = pathSegments[i];
      if (routeSeg.type === 'literal') {
        if (routeSeg.value !== pathSeg) {
          matched = false;
          break;
        }
      } else {
        params[routeSeg.value] = decodeURIComponent(pathSeg);
      }
    }

    if (matched) {
      return { handler: route.handler, params };
    }
  }

  return null;
}

export const Api = {
  routes: ROUTES,
  matchRoute,
};
