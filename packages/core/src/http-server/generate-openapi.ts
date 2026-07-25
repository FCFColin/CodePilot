/**
 * OpenAPI 3.1 spec generator — 从 HTTP Server 路由定义自动生成 API 契约。
 *
 * 用法:
 *   bun run packages/core/src/http-server/generate-openapi.ts > api-spec.json
 *   bun run openapi:generate   (via packages/core/package.json)
 *
 * 生成产物 (openapi.json) 是 SDK 客户端代码生成的唯一事实来源:
 *   - openapi-typescript    -> TypeScript 类型 (sdks/vscode)
 *   - openapi-python-client -> Python SDK (packages/sdk-python)
 *
 * 设计要点 (P3-C-1):
 * - 纯读取 routes.ts 的 Api.routes，不启动 HTTP server
 * - 路径参数 :id 转换为 OpenAPI {id} 格式
 * - 每个 handler 关联请求/响应 schema（基于 handlers.ts 的实际行为）
 * - 安全方案: Basic Auth（可选，password 配置时启用）
 *
 * 当 HTTP server 增删改路由时，重新运行本脚本即可刷新契约；
 * CI 中的 API schema diff 会基于此产物检测 breaking change（见 docs/sdk-versioning.md）。
 */
import { Api } from './routes';

// ============================================================================
// 类型定义
// ============================================================================

type SchemaObject = {
  readonly type?: string | ReadonlyArray<string>;
  readonly description?: string;
  readonly properties?: Readonly<Record<string, SchemaObject>>;
  readonly items?: SchemaObject;
  readonly required?: ReadonlyArray<string>;
  readonly additionalProperties?: boolean | SchemaObject;
  readonly enum?: ReadonlyArray<string | number | boolean>;
  readonly format?: string;
  readonly nullable?: boolean;
  readonly oneOf?: ReadonlyArray<SchemaObject>;
  readonly ['$ref']?: string;
};

type ParameterObject = {
  readonly name: string;
  readonly in: 'path' | 'query' | 'header';
  readonly required: boolean;
  readonly description?: string;
  readonly schema: SchemaObject;
};

type ResponseObject = {
  readonly description: string;
  readonly content?: Readonly<Record<string, { readonly schema: SchemaObject }>>;
};

type OperationObject = {
  readonly operationId: string;
  readonly summary: string;
  readonly description?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly parameters?: ReadonlyArray<ParameterObject>;
  readonly requestBody?: {
    readonly description: string;
    readonly required: boolean;
    readonly content: Readonly<Record<string, { readonly schema: SchemaObject }>>;
  };
  readonly responses: Readonly<Record<string, ResponseObject>>;
  readonly security?: ReadonlyArray<Record<string, ReadonlyArray<string>>>;
  readonly ['x-sse']?: boolean;
};

interface HandlerSchema {
  readonly summary: string;
  readonly tags: ReadonlyArray<string>;
  readonly requestBody?: { readonly schema: SchemaObject; readonly description: string };
  readonly responses: Readonly<Record<string, ResponseObject>>;
  readonly sse?: boolean;
  readonly queryParameters?: ReadonlyArray<ParameterObject>;
}

// ============================================================================
// 复用 schema 片段
// ============================================================================

const ErrorSchema: SchemaObject = {
  type: 'object',
  description: '错误响应',
  properties: { error: { type: 'string', description: '错误信息' } },
  required: ['error'],
};

const OkSchema: SchemaObject = {
  type: 'object',
  description: '操作成功',
  properties: { ok: { type: 'boolean', description: '成功标志', enum: [true] } },
  required: ['ok'],
};

const SessionInfoSchema: SchemaObject = {
  type: 'object',
  description: '会话元信息',
  properties: {
    id: { type: 'string', description: '会话 ID' },
    title: { type: 'string', description: '会话标题', nullable: true },
    createdAt: { type: ['string', 'number'], description: '创建时间（ISO 字符串或毫秒时间戳）' },
    updatedAt: { type: ['string', 'number'], description: '更新时间（ISO 字符串或毫秒时间戳）' },
  },
  required: ['id', 'title', 'createdAt', 'updatedAt'],
};

const SessionMessageSchema: SchemaObject = {
  type: 'object',
  description: '会话消息（形状由调用方决定）',
  additionalProperties: true,
};

const ProviderTestResultSchema: SchemaObject = {
  type: 'object',
  description: 'Provider 测试结果',
  properties: {
    ok: { type: 'boolean', description: '是否可用' },
    provider: { type: 'string', description: 'Provider 名称' },
    error: { type: 'string', description: '失败时的错误信息' },
  },
  required: ['ok', 'provider'],
};

const HealthSchema: SchemaObject = {
  type: 'object',
  description: '健康检查结果',
  properties: {
    status: { type: 'string', description: '状态', enum: ['ok'] },
    timestamp: { type: 'integer', description: '毫秒时间戳', format: 'int64' },
    version: { type: 'string', description: 'server 版本' },
  },
  required: ['status', 'timestamp', 'version'],
};

const SSEEventSchema: SchemaObject = {
  type: 'object',
  description: 'SSE 事件帧',
  properties: {
    type: {
      type: 'string',
      description: '事件类型',
      enum: [
        'server.connected', 'session.created', 'session.updated', 'session.deleted',
        'session.status.changed', 'agent.delta', 'agent.turn_end', 'agent.error', 'error',
      ],
    },
    data: { type: 'object', description: '事件负载', additionalProperties: true },
  },
  required: ['type', 'data'],
};

const AgentPromptResponseSchema: SchemaObject = {
  type: 'object',
  description: 'Agent prompt 响应（收集全部事件后返回）',
  properties: {
    sessionId: { type: 'string', description: '会话 ID' },
    events: { type: 'array', description: 'Agent 事件列表', items: { type: 'object', additionalProperties: true } },
  },
  required: ['sessionId', 'events'],
};

const JsonResponse = (schema: SchemaObject): ResponseObject => ({
  description: '',
  content: { 'application/json': { schema } },
});

// ============================================================================
// Handler -> Schema 映射（基于 handlers.ts 的实际行为）
// ============================================================================

const HANDLER_SCHEMAS: Readonly<Record<string, HandlerSchema>> = {
  'health.check': {
    summary: '健康检查', tags: ['health'],
    responses: { '200': JsonResponse(HealthSchema) },
  },
  'session.list': {
    summary: '列出全部会话', tags: ['session'],
    responses: {
      '200': JsonResponse({ type: 'object', properties: { data: { type: 'array', items: SessionInfoSchema } }, required: ['data'] }),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'session.create': {
    summary: '创建新会话', tags: ['session'],
    responses: {
      '201': JsonResponse({ type: 'object', properties: { id: { type: 'string', description: '新会话 ID' } }, required: ['id'] }),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'session.get': {
    summary: '获取会话元信息', tags: ['session'],
    responses: {
      '200': JsonResponse({ type: 'object', properties: { data: SessionInfoSchema }, required: ['data'] }),
      '404': JsonResponse(ErrorSchema),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'session.update': {
    summary: '更新会话标题', tags: ['session'],
    requestBody: {
      schema: { type: 'object', properties: { title: { type: 'string', description: '会话标题' } }, required: ['title'] },
      description: '会话更新字段',
    },
    responses: {
      '200': JsonResponse(OkSchema),
      '400': JsonResponse(ErrorSchema),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'session.delete': {
    summary: '删除会话（级联删除消息/文件/权限/工具调用）', tags: ['session'],
    responses: { '200': JsonResponse(OkSchema), '500': JsonResponse(ErrorSchema) },
  },
  'session.messages': {
    summary: '获取会话消息历史（按 seq 升序）', tags: ['session'],
    responses: {
      '200': JsonResponse({ type: 'object', properties: { data: { type: 'array', items: SessionMessageSchema } }, required: ['data'] }),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'events.subscribe': {
    summary: '订阅 SSE 事件流', tags: ['event'], sse: true,
    responses: { '200': { description: 'SSE 事件流（持续推送 server/session/agent 事件）', content: { 'text/event-stream': { schema: SSEEventSchema } } } },
  },
  'agent.run': {
    summary: '运行 Agent（SSE 流式推送）', tags: ['agent'], sse: true,
    requestBody: {
      schema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '用户输入' },
          goalMode: { type: 'boolean', description: '是否启用 goal 模式' },
          goal: { type: 'string', description: 'goal 模式下的目标' },
        },
        required: ['prompt'],
      },
      description: 'Agent 运行输入',
    },
    responses: {
      '200': { description: 'SSE 事件流（agent.delta / agent.turn_end / agent.error）', content: { 'text/event-stream': { schema: SSEEventSchema } } },
      '400': JsonResponse(ErrorSchema),
    },
  },
  'agent.prompt': {
    summary: '运行 Agent 并收集全部事件后返回 JSON', tags: ['agent'],
    requestBody: {
      schema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '用户输入' },
          goalMode: { type: 'boolean', description: '是否启用 goal 模式' },
          goal: { type: 'string', description: 'goal 模式下的目标' },
        },
        required: ['prompt'],
      },
      description: 'Agent 运行输入',
    },
    responses: {
      '200': JsonResponse(AgentPromptResponseSchema),
      '400': JsonResponse(ErrorSchema),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'config.get': {
    summary: '获取配置（可按 key 点路径查询）', tags: ['config'],
    queryParameters: [
      { name: 'key', in: 'query', required: false, description: '点路径配置键（如 "provider"），省略则返回全部配置', schema: { type: 'string' } },
    ],
    responses: {
      '200': JsonResponse({
        description: '配置对象或单个值',
        oneOf: [
          { type: 'object', additionalProperties: true },
          { type: 'string' }, { type: 'number' }, { type: 'boolean' },
          { type: 'array', items: {} }, { type: 'null' },
        ],
      }),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'config.set': {
    summary: '设置单个配置项（点路径）', tags: ['config'],
    requestBody: {
      schema: {
        type: 'object',
        properties: {
          key: { type: 'string', description: '点路径配置键' },
          value: { description: '配置值（任意类型）', additionalProperties: true },
        },
        required: ['key'],
      },
      description: '配置更新',
    },
    responses: { '200': JsonResponse(OkSchema), '400': JsonResponse(ErrorSchema), '500': JsonResponse(ErrorSchema) },
  },
  'config.reset': {
    summary: '重新加载配置', tags: ['config'],
    responses: { '200': JsonResponse(OkSchema), '500': JsonResponse(ErrorSchema) },
  },
  'provider.list': {
    summary: '列出已注册 provider 名', tags: ['provider'],
    responses: {
      '200': JsonResponse({ type: 'object', properties: { data: { type: 'array', items: { type: 'string' } } }, required: ['data'] }),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'provider.setDefault': {
    summary: '设置默认 provider', tags: ['provider'],
    requestBody: {
      schema: { type: 'object', properties: { provider: { type: 'string', description: 'provider 名称' } }, required: ['provider'] },
      description: '默认 provider 设置',
    },
    responses: {
      '200': JsonResponse({ type: 'object', properties: { ok: { type: 'boolean', enum: [true] }, provider: { type: 'string' } }, required: ['ok', 'provider'] }),
      '400': JsonResponse(ErrorSchema),
      '500': JsonResponse(ErrorSchema),
    },
  },
  'provider.test': {
    summary: '测试 provider 连通性', tags: ['provider'],
    responses: { '200': JsonResponse(ProviderTestResultSchema), '500': JsonResponse(ErrorSchema) },
  },
  'tool.list': {
    summary: '列出已注册工具名', tags: ['tool'],
    responses: {
      '200': JsonResponse({ type: 'object', properties: { data: { type: 'array', items: { type: 'string' } } }, required: ['data'] }),
      '500': JsonResponse(ErrorSchema),
    },
  },
};

// ============================================================================
// 路径转换 + 装配
// ============================================================================

function toOpenApiPath(
  segments: ReadonlyArray<{ readonly type: 'literal' | 'param'; readonly value: string }>,
): { readonly path: string; readonly params: ReadonlyArray<string> } {
  const parts: string[] = [];
  const params: string[] = [];
  for (const seg of segments) {
    if (seg.type === 'param') {
      parts.push(`{${seg.value}}`);
      params.push(seg.value);
    } else {
      parts.push(seg.value);
    }
  }
  return { path: `/${parts.join('/')}`, params };
}

function pathParameterObject(name: string): ParameterObject {
  return { name, in: 'path', required: true, description: `路径参数 ${name}`, schema: { type: 'string' } };
}

function buildOpenApiSpec(): unknown {
  const paths: Record<string, Record<string, OperationObject>> = {};

  for (const route of Api.routes) {
    const { path, params } = toOpenApiPath(route.segments);
    const method = route.method.toLowerCase();
    const schema = HANDLER_SCHEMAS[route.handler];
    if (!schema) continue;

    const allParameters = [...params.map(pathParameterObject), ...(schema.queryParameters ?? [])];
    const operation: OperationObject = {
      operationId: route.handler.replace(/\./g, '_'),
      summary: schema.summary,
      tags: schema.tags,
      responses: schema.responses,
      security: [{ BasicAuth: [] }],
      parameters: allParameters.length > 0 ? allParameters : undefined,
      requestBody: schema.requestBody
        ? {
            description: schema.requestBody.description,
            required: true,
            content: { 'application/json': { schema: schema.requestBody.schema } },
          }
        : undefined,
      ['x-sse']: schema.sse ? true : undefined,
    };

    if (!paths[path]) paths[path] = {};
    paths[path][method] = operation;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'CodePilot HTTP Server API',
      version: '1.0.0',
      description: 'CodePilot CLI HTTP Server REST API 契约。由 packages/core/src/http-server/generate-openapi.ts 从 routes.ts 自动生成。SSE 端点（agent.run / events.subscribe）通过 x-sse 标记。',
    },
    servers: [
      { url: 'http://127.0.0.1:{port}', description: '本地 HTTP server（端口由调用方决定）', variables: { port: { default: '0', description: '动态分配端口' } } },
    ],
    components: {
      securitySchemes: {
        BasicAuth: {
          type: 'http', scheme: 'basic',
          description: 'Basic Auth（可选）。当 server 启动时配置了 password 则启用；未配置时所有端点可匿名访问。',
        },
      },
    },
    security: [{ BasicAuth: [] }],
    tags: [
      { name: 'health', description: '健康检查' },
      { name: 'session', description: '会话 CRUD + 消息' },
      { name: 'agent', description: 'Agent 运行' },
      { name: 'config', description: '配置读写' },
      { name: 'provider', description: 'Provider 管理' },
      { name: 'tool', description: '工具列表' },
      { name: 'event', description: 'SSE 事件订阅' },
    ],
    paths,
  };
}

function main(): void {
  const spec = buildOpenApiSpec();
  process.stdout.write(`${JSON.stringify(spec, null, 2)}\n`);
}

main();
