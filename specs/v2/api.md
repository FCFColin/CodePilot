# HTTP API Spec

## Why
CodePilot `@codepilot/server` 需统一 RESTful 路由契约，对齐 OpenCode server 的 API 组（health / session / agent / config / provider / tool / event），明确路由匹配、SSE 流式与 handler 命名规范。当前 server 依赖 core/db（非 pure HTTP），未来将解耦为"Layer 注入式 pure HTTP"。

## What Changes
- **已实现**：`@codepilot/server` 路由表（`routes.ts`）— 7 个 API 组共 18 条路由：
  - Health：`GET /api/health`
  - Session：`GET/POST /api/session`、`GET/PATCH/DELETE /api/session/:id`、`GET /api/session/:id/messages`、`GET /api/session/:id/events`
  - Agent：`POST /api/session/:id/agent/run`、`POST /api/session/:id/agent/prompt`
  - Config：`GET/PUT /api/config`、`POST /api/config/reset`
  - Provider：`GET /api/provider`、`PUT /api/provider/default`、`POST /api/provider/:id/test`
  - Tool：`GET /api/tool`
  - Event：`GET /api/event`
- **已实现**：`matchRoute(method, path)` — segment 拆分（`literal` / `param`），param 解码 `decodeURIComponent`，返回 `{ handler, params }` 或 `null`。
- **已实现**：`ApiRoute` 接口 — `{ handler: string, params: Record<string, string> }`，handler 命名为 `<group>.<action>`（如 `session.list`、`agent.run`、`events.subscribe`）。
- **已实现**：`server.ts` HTTP 服务入口 + `handlers.ts` handler 实现 + `services.ts` 服务层 + `events.ts` SSE 事件流。
- **已实现**：Session events / event subscribe 通过 SSE（Server-Sent Events）流式推送。
- **部分实现**：server 依赖 `core + llm + tool + security + db`（非 pure