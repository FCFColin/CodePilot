# ADR-025: 客户端协议选型

> **Status**: Accepted
> **Date**: 2026-07-06

## Context

本 ADR 决策 OpenCode 架构迁移后,TUI/Desktop 客户端与 server 之间的通信协议选型。引用依据为 [T2.3 Client-Server 协议与 SDK 设计分析](file:///d:/Project/编码智能体CLI/docs/migration/sections/T2.3-client-server-protocol.md)(核实日期 2026-07-06,核实方法为直接读取 opencode-temp/repo/ 本地源码)。

### 1. 现状

CodePilot 当前是单进程 CLI,无 client-server 边界,UI 直接调用 service 层。迁移到 OpenCode 风格架构意味着引入 `Protocol`(端点定义)、`Server`(handlers + routes)、`Client`(生成产物)三个独立包(T2.3 第七节"迁移含义速记")。

### 2. 目标

迁移到 OpenCode 风格架构后,TUI/Desktop 客户端如何与 server 通信?是否复用 OpenCode 既有的协议栈,还是另立协议,或仅采用 Embedded 同进程模式?

### 3. OpenCode 协议栈(详见 T2.3)

依据 T2.3 文件,OpenCode 当前的协议栈由以下四个层面组成:

#### 3.1 HttpApi 权威定义

权威定义位于 `packages/protocol/src/api.ts`,基于 Effect 内置的 `effect/unstable/httpapi` 模块构建,**不使用 effect-http 第三方库**(T2.3 第二节 2.1)。通过 `HttpApi.make("server")` + `HttpApiGroup` + `HttpApiEndpoint` 三层组合而成,共 17 个 HttpApiGroup(注释: `// ... 17 个 group`)。中间件 `Authorization` 与 `SchemaErrorMiddleware` 在最外层包裹所有 group,OpenAPI 元信息通过 `OpenApi.annotations` 附加。

#### 3.2 SDK Contract IR

SDK Contract IR 是 `HttpApi` 的运行时中立编译表示(T2.3 第三节 3.1),由 `packages/httpapi-codegen` 的 `compile()` 函数通过 `HttpApi.reflect(api, { onEndpoint(...) })` 反射遍历权威 HttpApi 生成。每个 endpoint 提取 params/query/headers/payload/success/errors,并计算 `effectPortable` 标记。

代码生成入口位于 `packages/client/script/build.ts`,同时生成两份产物:`emitPromise(contract)` 与 `emitEffectImported(contract, { module, api })`。CI 通过 `check:generated` 脚本检测已提交产物与重新生成结果的偏差,防止漂移。

#### 3.3 双客户端

- **Effect 客户端**(`@opencode-ai/client/effect`):基于 `HttpApiClient.make`,暴露解码后的 Effect 原生值,保留 brand 与 schema 转换,SSE 流暴露为 `Stream`。仅依赖 Effect、Schema、Protocol(浏览器 bundle 安全)。
- **Promise 客户端**(`@opencode-ai/client`):zero-Effect,基于 `fetch`,构造同步。结构化 wire 类型(无 brand、无运行时验证),SSE 流暴露为 `AsyncIterable`,内置手写 SSE 解析器。

客户端投影机制(`packages/client/src/contract.ts`)用 client 本地 placeholder 中间件重新构造 `makeDefaultApi`,使 `@opencode-ai/client` 包运行时零依赖 Core/Server,仅依赖 Protocol 与 Schema(T2.3 第三节末"关键设计")。

#### 3.4 Embedded OpenCode

实现位于 `packages/sdk-next/src/opencode.ts`(T2.3 第四节 4.3)。核心机制:

1. `createEmbeddedRoutes()` 构造无密码认证的 Server 路由 Layer(`password: Option.none()`)
2. `HttpRouter.toWebHandler` 把路由 Layer 转为接受 `Request` 返回 `Response` 的 Web Handler
3. 把 `web.handler(new Request(input, init))` 包装为符合 `typeof globalThis.fetch` 签名的函数
4. `FetchHttpClient.layer` + `Effect.provideService(FetchHttpClient.Fetch, fetch)` 把该 fetch 注入 Effect 客户端

`baseUrl` 为 `http://opencode.local`,永不发起真实网络请求。**同一份 Effect 客户端代码同时服务网络与嵌入式两种 transport**,差异仅在 `FetchHttpClient.Fetch` 服务的来源(`globalThis.fetch` vs in-memory fetch)。嵌入式模式额外暴露 `tools.register(...)` 同进程工具注册能力(网络模式没有)。

#### 3.5 SSE 事件流

两类事件流端点(T2.3 第五节 5.3):

- `events.subscribe()` 是实例级实时流,无重放保证,包含连接/心跳/实例销毁生命周期事件;断连后不自动重连,以 `ClientError` 失败
- `sessions.events({ sessionID, after })` 是 Session 维度的持久化事件流,从指定 aggregate seq 重放后继续推送新事件;传输层失败同样以 `ClientError` 失败,调用方需自行基于 `after` 实现恢复

### 4. 关键决策点

- 是否全盘采用 OpenCode 协议栈(HttpApi + SDK Contract IR + 双客户端 + Embedded)?
- 是否自研精简协议(基于 Express/Fastify/Hono 等 TS 框架)?
- 是否仅用 Embedded 模式避免远程协议?
- 是否采用混合方案(Embedded 主路径 + 远程时降级到精简协议)?

## Options

### Option 1: 全盘采用 OpenCode 协议栈

采用 HttpApi + SDK Contract IR + Effect/Promise 客户端 + Embedded 的完整协议栈。

**特征**:
- Protocol 包用 `effect/unstable/httpapi` 定义 17 个 HttpApiGroup,`Authorization` + `SchemaErrorMiddleware` 包裹
- 用 `httpapi-codegen` 的 `compile()` 反射生成 Contract IR,再 `emitPromise` / `emitEffectImported` 生成两份客户端产物
- 客户端投影机制(`ClientApi` 用 client 本地 placeholder 中间件重新构造 `makeDefaultApi`),运行时零依赖 Core/Server
- 默认 Embedded 模式(`HttpRouter.toWebHandler` 转 fetch 注入),需要远程时切换 `FetchHttpClient.Fetch` 来源为 `globalThis.fetch`
- CI 通过 `check:generated` 检测漂移

**优势**:
- 与 OpenCode 主仓库一致,后续上游同步成本最低
- 同一份 HttpApi 权威定义同时驱动 Server 路由实现与 Client 代码生成,自动一致
- 客户端代码自动生成,减少手写代码
- 同一份 Effect 客户端代码同时服务 Embedded 与 Networked 两种模式,无重复实现
- SSE 流在 Effect 客户端为 `Stream`、Promise 客户端为 `AsyncIterable`,两种语义已实现

**劣势**:
- 学习 Effect HttpApi(`HttpApi.make` + `HttpApiGroup` + `HttpApiEndpoint` + `HttpApiMiddleware` 组合模型)
- 依赖 `httpapi-codegen` 工具链(`compile` + `emitPromise` + `emitEffectImported` + `write`)
- 客户端代码生成增加构建步骤复杂度,CI 需 `check:generated` 防漂移
- Effect 客户端依赖 Effect 运行时,Promise 客户端为避免 Effect 依赖需独立生成 wire 类型

### Option 2: 自研精简协议

用 Express/Fastify/Hono 等 TS 框架自建 HTTP API + 手写客户端,不使用 Effect HttpApi。

**特征**:
- Server 用 TS HTTP 框架定义路由,手写 handler 与 schema(可用 zod / valibot)
- Client 手写 typed fetch wrapper,手写 SSE 解析器
- 不引入 Effect HttpApi 中间件组合模型,Authorization 与 SchemaError 各自手写
- 不引入 SDK Contract IR 与 httpapi-codegen

**优势**:
- 学习曲线低,团队成员对 Express/Fastify/Hono 已有经验
- 不依赖 Effect HttpApi 与 httpapi-codegen 工具链
- 协议完全自主可控,可按需裁剪端点

**劣势**:
- 失去 SDK Contract IR 自动生成,客户端需手写并维护与 server 同步
- 与 OpenCode 主仓库分离,后续上游协议变更需手工迁移
- 无 `check:generated` 一致性保障,server/client 协议漂移需另设机制
- 双客户端(Effect + Promise)若仍需支持,需各自手写两份

### Option 3: Embedded-only

仅使用 Embedded OpenCode 模式,client 与 server 同进程,不暴露 HTTP 端点。

**特征**:
- TUI/Desktop 客户端与 server 在同一进程内,通过 `HttpRouter.toWebHandler` 包装的 in-memory fetch 通信
- 不启动 HTTP server,不监听端口
- 沿用 OpenCode 的 HttpApi 权威定义与 Effect 客户端生成产物(协议层不裁剪)
- `baseUrl` 固定为 `http://opencode.local`,永不发起真实网络请求

**优势**:
- 无远程协议复杂度,无 HTTP over TCP 序列化与反序列化网络开销
- 无端口暴露,安全性高(无 ServerAuth 鉴权需求)
- 启动开销低,无 HTTP server 初始化
- 测试基础设施简单(T2.3 第六节对比表:Embedded 测试难度"较低",纯同进程可使用临时 sqlite)

**劣势**:
- 无法支持远程客户端(TUI/Desktop 在不同机器、Web UI 远程访问场景受限)
- TUI 与 server 强耦合同进程,server 重启即 TUI 重启
- 无法支持 server 独立部署或多客户端共享同一 server
- Embedded 模式下仍走完整 HTTP 编码(同样构造 Request/Response 对象),序列化开销在进程内仍存在

### Option 4: 混合(Embedded 主路径 + 自研远程协议)

默认 Embedded,需要远程时用精简协议(非 Effect HttpApi)。

**特征**:
- 默认路径: TUI/Desktop 与 server 同进程,通过 in-memory fetch 通信(同 Option 3)
- 远程路径: 当 TUI/Desktop 在不同机器时,启用基于 Express/Fastify/Hono 的精简 HTTP 协议
- 两套协议并行,Embedded 沿用 OpenCode 协议栈,远程用自研精简协议

**优势**:
- 默认路径无远程开销(同 Option 3)
- 远程时灵活,可用团队熟悉的 TS 框架
- 默认路径与 OpenCode 主仓库对齐

**劣势**:
- 双协议维护,Embedded 用 Effect HttpApi、远程用自研协议
- 测试矩阵复杂(同一路径需测 Embedded + 远程两种 transport)
- 远程协议失去 SDK Contract IR 自动生成,需手写客户端
- 两套协议端点定义可能漂移,无 `check:generated` 一致性保障

## Consequences

### 短期

- **Option 1**: 团队需学习 Effect HttpApi(`HttpApi.make` + `HttpApiGroup` + `HttpApiEndpoint` + `HttpApiMiddleware`);引入 `httpapi-codegen` 工具链与 `compile` + `emitPromise` + `emitEffectImported` 构建步骤;CI 需配置 `check:generated` 防漂移
- **Option 2**: 需设计精简协议端点列表、schema 校验方案、错误码映射;手写 Effect 与 Promise 两份客户端(若仍需双客户端);另设 server/client 一致性校验机制
- **Option 3**: 仅 Embedded,无远程协议;沿用 OpenCode 协议栈但仅启用 in-memory transport;无 HTTP server 启动与端口管理
- **Option 4**: 双协议设计,需同时落地 Embedded 与自研远程协议;测试矩阵包含两种 transport

### 长期

- **Option 1**: 与 OpenCode 主仓库对齐,上游协议变更可直接同步;客户端代码持续自动生成;协议层与 server/client 解耦清晰(Protocol/Server/Client 三包边界明确)
- **Option 2**: 自主可控但需长期维护手写客户端;与 OpenCode 主仓库分离,上游协议演进需人工迁移;无自动一致性保障
- **Option 3**: 限制远程访问能力,无法支持 Web UI 远程访问、多客户端共享 server、server 独立部署等场景;未来若需远程访问需重新评估
- **Option 4**: 双协议技术债,Embedded 与远程协议端点需长期保持同步;远程协议失去 SDK Contract IR 自动生成收益

## Decision

Option 1: 全盘采用 OpenCode 协议栈

全盘采用 OpenCode 协议栈:HttpApi + SDK Contract IR + Embedded 三件套。与 OpenCode 上游完全一致,可直接复用 @opencode-ai/sdk、@opencode-ai/client、@opencode-ai/server 全部实现。Embedded 模式用于桌面端单进程,Networked 模式用于远程/多进程场景,两者均通过同一协议栈实现。

## References

- [T2.3 Client-Server 协议与 SDK 设计分析](file:///d:/Project/编码智能体CLI/docs/migration/sections/T2.3-client-server-protocol.md)
- [ADR-021: TUI 演进方向——渐进增强而非引入 textual](file:///d:/Project/编码智能体CLI/docs/adr/021-tui-evolution.md)
- [Effect HttpApi 文档](https://effect.website/docs/http-api)
