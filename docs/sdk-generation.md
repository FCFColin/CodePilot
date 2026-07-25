# SDK 客户端代码生成

本文档说明如何从 CodePilot HTTP Server 的路由定义自动生成 OpenAPI 3.1 spec，
并基于该 spec 生成 VSCode (TypeScript) 和 Python SDK 的客户端代码。

> 关联计划：P3-C-1（OpenAPI spec 生成）、P3-C-2（SDK 客户端代码生成）。
> 版本与 breaking change 策略见 [sdk-versioning.md](./sdk-versioning.md)。

## 架构概览

```
routes.ts ──┐
            ├─> generate-openapi.ts ─> openapi.json (事实来源)
handlers.ts ─┘                            ├─> openapi-typescript   ─> TS 类型 (sdks/vscode)
                                          └─> openapi-python-client ─> Python SDK (packages/sdk-python)
```

`generate-openapi.ts` 是一个**纯读取**脚本：它导入 `routes.ts` 中的 `Api.routes`，
结合 `handlers.ts` 中各 handler 的请求/响应行为（在脚本内以 `HANDLER_SCHEMAS` 登记表
维护），装配出 OpenAPI 3.1 文档并输出到 stdout。脚本不启动 HTTP server，可在 CI 中
零副作用运行。

## 1. 生成 OpenAPI spec

从 `packages/core` 目录运行：

```bash
bun run openapi:generate
# 产物：packages/core/openapi.json
```

等价命令（项目根）：

```bash
bun run packages/core/src/http-server/generate-openapi.ts > packages/core/openapi.json
```

产物 `openapi.json` 包含：

- `openapi: "3.1.0"` 文档
- `paths`：14 条唯一路径，18 个 operation（GET/POST/PUT/PATCH/DELETE）
- `components.securitySchemes.BasicAuth`：Basic Auth（可选）
- 每个路径参数（`:id` 转换为 `{id}`）、请求体 schema、响应 schema
- SSE 端点（`agent.run`、`events.subscribe`）以 `x-sse: true` 标记，
  响应 content type 为 `text/event-stream`

### 校验生成的 spec

```bash
# 可选：使用 redocly 校验（需自行安装）
npx @redocly/cli@latest lint packages/core/openapi.json
```

也可以直接用 bun 验证 JSON 合法性：

```bash
bun -e "JSON.parse(require('fs').readFileSync('packages/core/openapi.json','utf8')); console.log('valid')"
```

## 2. TypeScript SDK 类型生成（VSCode SDK）

`openapi-typescript` 用于把 OpenAPI spec 转成 TypeScript 类型定义，供
`sdks/vscode` 扩展在调用 HTTP server 时获得类型安全的请求/响应。

> 当前仓库未安装 `openapi-typescript`（避免引入非必要依赖）。
> 以下为推荐工作流，需要在本地或 CI 中临时安装。

### 生成步骤

```bash
# 在项目根目录
npx openapi-typescript packages/core/openapi.json -o sdks/vscode/src/api-types.d.ts
```

生成产物 `api-types.d.ts` 包含 `paths` 命名空间，可按以下方式消费：

```typescript
import type { paths } from './api-types';

type SessionListResponse =
  paths['/api/session']['get']['responses']['200']['content']['application/json'];
//   ^? { data: ServerSessionInfo[] }
```

### VSCode SDK 现状

`sdks/vscode` 当前通过 JSON-RPC over stdio 与 `codepilot` CLI sidecar 通信
（见 `sdks/vscode/package.json`）。HTTP REST API 类型由 OpenAPI spec 描述，
当 VSCode 扩展切换到直连 HTTP server 模式时，上述类型生成步骤即生效。

## 3. Python SDK 生成

`openapi-python-client` 用于从 OpenAPI spec 生成 Python 客户端代码。

> 当前仓库未安装 `openapi-python-client`（避免引入非必要依赖）。
> 以下为推荐工作流，需要在本地或 CI 中临时安装。

### 生成步骤

```bash
# 安装（临时）
pipx install openapi-python-client

# 从 spec 生成
openapi-python-client generate --url packages/core/openapi.json --package-name codepilot_http
# 产物：./codepilot-http-client/
```

### Python SDK 现状

`packages/sdk-python` 是**已存在**的 Python SDK，当前以 JSON-RPC over stdio
为主传输层（`StdioTransport`），HTTP 作为可选传输层（`HttpTransport`，需 `httpx`）。

- `HttpTransport` 当前通过 JSON-RPC POST 与 server 通信，并非直接消费 REST API。
- 当 Python SDK 增加原生 REST 客户端时，应基于 `openapi.json` 生成模型层，
  并保证 `packages/sdk-python/src/codepilot/models.py` 中的 `Session`、
  `AgentEvent` 等模型与 spec 中的 schema 对齐。

### 模型对齐校验

`packages/sdk-python/src/codepilot/models.py` 已定义以下模型，需与 OpenAPI spec
中的对应 schema 保持字段一致：

| Python 模型            | OpenAPI schema 片段                |
| ---------------------- | ---------------------------------- |
| `Session`              | `SessionInfoSchema`                |
| `AgentEvent`           | `SSEEventSchema`（kind 对应 type）  |
| `ToolCall`             | `SessionMessageSchema` 中的子结构  |

SDK 的 README 已声明：HTTP transport 的契约由本 OpenAPI spec 验证（见
`packages/sdk-python/README.md` 的 "Contract validation" 小节）。

## 4. CI 集成建议

在 CI 中加入以下步骤（见 [sdk-versioning.md](./sdk-versioning.md) 的 breaking change 检测）：

1. `bun run --filter @codepilot/core openapi:generate` — 生成最新 spec
2. `git diff --exit-code packages/core/openapi.json` — 检查 spec 是否已提交且为最新
3. （可选）`npx openapi-typescript ...` 与 `openapi-python-client generate ...` — 重新生成客户端类型并 diff

若 `openapi.json` 与已提交版本存在差异，CI 应失败并提示开发者重新生成并提交 spec。
