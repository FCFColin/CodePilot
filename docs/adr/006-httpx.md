> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-006: 使用 httpx 作为 HTTP 客户端

## 状态

已采纳

## 上下文

CodePilot 需要一个 HTTP 客户端库来与 LLM Provider API（OpenAI、Anthropic 等）通信，同时 WebFetchTool 也需要抓取网页内容。核心需求：异步支持、超时控制、HTTP/2 可选。

可选方案：

1. **requests** — Python 最流行的 HTTP 库，但仅支持同步
2. **aiohttp** — 原生异步 HTTP 客户端/服务器，社区广泛使用
3. **httpx** — 现代 HTTP 客户端，同步/异步双模式，API 兼容 requests

## 决策

选择 **httpx**，用于所有 HTTP 通信场景。

## 理由

1. **同步/异步双模式**：`httpx.Client` 和 `httpx.AsyncClient` 共享相同 API，工具层可灵活选择同步或异步调用，无需维护两套 HTTP 库。

2. **API 兼容 requests**：团队从 requests 迁移几乎零成本，`httpx.get()`、`httpx.post()` 等接口与 requests 一致。

3. **被主流 SDK 内部使用**：OpenAI Python SDK (`openai`) 和 Anthropic Python SDK (`anthropic`) 均基于 httpx 构建，保持 HTTP 层统一避免依赖冲突。

4. **分层超时配置**：`httpx.Timeout(connect=5, read=30, write=10, pool=5)` 支持细粒度超时，适合 LLM API 长连接场景。

5. **HTTP/2 可选支持**：通过 `httpx.HTTPTransport(http2=True)` 可选启用 HTTP/2，为未来多路复用优化预留空间。

6. **SSRF 防护集成**：WebFetchTool 使用 `httpx.AsyncBaseTransport` 自定义 DNS 解析，实现 IP Pinning 防 TOCTOU 攻击，httpx 的 transport 抽象为此提供了干净接口。

## 后果

### 优势

- 统一 HTTP 层：LLM API 调用、Web 抓取、未来可能的代理通信共用一个库
- 异步优先：与 asyncio 事件循环无缝集成
- 生态兼容：与 OpenAI/Anthropic SDK 共享依赖，不增加额外体积

### 劣势

- 比 requests 略重（约 500KB），但对 CLI 工具可接受
- HTTP/2 需要额外安装 `h2` 依赖，默认不启用
- 社区规模小于 requests，但增长迅速且被 FastAPI 官方推荐

