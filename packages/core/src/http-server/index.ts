/**
 * @codepilot/server — HTTP Server 包入口
 *
 * 提供 REST API + SSE 事件流，使 CLI 和 Desktop 共享同一后端。
 *
 * 架构对齐 OpenCode server 包：
 * - 基于原生 Node.js http 模块（不引入 effect/platform http 依赖开销）
 * - RESTful 路由：/api/session, /api/agent, /api/config, /api/provider, /api/tool
 * - SSE 端点：/api/session/:id/events
 * - Basic Auth 中间件（可选）
 * - 健康检查：/api/health
 *
 * 解耦说明（server-decouple-pure-v1）：
 * - 本包为零业务依赖的纯 HTTP 框架（仅依赖 effect + node:http）
 * - 业务能力通过 services.ts 定义的 Service Tag 暴露
 * - 调用方（cli/desktop）负责构建适配 Layer 注入实现
 */
export {
  createServer,
  checkAuth,
  type ServerOptions,
  type HttpServer,
  type HttpRequest,
  type HttpResponse,
} from './server';

export { Api, type ApiRoute } from './routes';

export {
  SessionHandlers,
  AgentHandlers,
  ConfigHandlers,
  ProviderHandlers,
  ToolHandlers,
  EventHandlers,
  HealthHandlers,
} from './handlers';

export { type ServerEvent } from './events';

// Service Tag — 调用方构建适配 Layer 时需引用
export {
  ServerError,
  ServerSessionStore,
  type ServerSessionInfo,
  type ServerSessionMessage,
  ServerAgentRunner,
  type ServerAgentRunInput,
  type ServerAgentEvent,
  ServerConfigStore,
  ServerProviderRegistry,
  type ServerProviderTestResult,
  ServerToolRegistry,
  type ServerServices,
} from './services';
