> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-014: 精简为本地 CLI——移除企业级设施并以成熟库替换自研弹性组件

## 状态

已采纳 — 2026-06-25

## 上下文

CodePilot 自我定位为"单用户、单进程的精简本地编码 CLI"，但实现层却积累了大量
面向**多实例、集群化、合规审计**场景的企业级设施，造成"宣称精简、实则企业级"的
身份撕裂：

- **Prometheus 指标**（`metrics.py`）：常驻 HTTP `:9100`，暴露 `/metrics`、`/healthz`、
  `/readyz`。拉取式监控模型针对长驻服务集群，本地 CLI 进程既无人抓取，常驻端口也与
  "本地工具"身份相悖（且 `App._init_ui` 无条件启动，属 always-on 反模式）。
- **OpenTelemetry 分布式追踪**（`telemetry.py`）：分布式 trace/span 用于跨服务链路，
  单进程 CLI 用结构化日志 + `request_id` 关联已足够，OTel SDK 约 10MB 且 no-op 维护面大。
- **合规级审计**（`audit.py`，约 502 行）：HMAC-SHA256 签名、SHA256 哈希链、防篡改
  `verify_integrity`、日志轮转、fsync 体操、SOC2/PCI-DSS 措辞。这是为"对抗内部审计与
  抵赖"设计的，远超本地安全留痕所需。
- **自研弹性组件**：`resilience.py` 自研熔断器 + 全局 `circuit_breaker_registry`、
  `rate_limiter.py` 模块级单例 `llm_rate_limiter/tool_rate_limiter`。属重复造通用轮子，
  且全局单例不利测试与注入（参见 ADR-012 已将其标记为可替换候选）。
- **K8s/容器探针**：Dockerfile `HEALTHCHECK` + 为此安装 `curl`，依赖上面的 `/healthz`。

## 决策

将项目实现与"精简本地 CLI"身份对齐：

1. **删除** Prometheus 指标子系统（`metrics.py` 及全部调用点、`start_metrics_server`、
   HTTP 端口与健康端点）。
2. **删除** OpenTelemetry 追踪（`telemetry.py` 及全部 `get_tracer/start_as_current_span/
   _inject_trace_id/setup_telemetry/shutdown_telemetry`），日志关联保留 `request_id`。
3. **降级审计**为轻量本地 JSONL：保留 `audit_logger` 单例、`AuditEventType` 与便捷方法
   （调用点不变），移除 HMAC/哈希链/verify/轮转/fsync/合规措辞。
4. **熔断器替换为 [`aiobreaker`](https://pypi.org/project/aiobreaker/)**（原生异步，
   `pybreaker` 的 asyncio 分支）：provider 自持 `CircuitBreaker(fail_max=5,
   timeout_duration=60s)`，去除全局 registry。
5. **限流器替换为 [`aiolimiter`](https://pypi.org/project/aiolimiter/)**（`AsyncLimiter`）：
   删除全局单例，由 `App` 组合根创建并注入 `AgentLoop`；语义从"超额快速失败"改为
   "超额 `async with` 节流等待"，对本地交互更友好。
6. **修复 provider 抽象泄漏**：`BaseProvider` 新增 `native_tools()` 与 `tool_result_role`，
   `AgentLoop` 委托 provider，删除 `isinstance(self.provider, AnthropicProvider)` 分支。
7. **统一成本计价**到 `CostTracker`（`_UICallbackWithCost`），删除 loop 内硬编码 `$3/$15`
   GPT-4 计价块。
8. **容器/文档对齐**：Dockerfile 去除 `HEALTHCHECK`/`curl`；ADR-005、ADR-011 标记
   Superseded；更新 ADR-012、architecture、roadmap；删除企业 SRE 文档
   （`runbook.md`、`postmortem-template.md`）。

## 关于熔断库的选型修正

最初候选 `pybreaker` 的 `call_async` 基于 Tornado，在 asyncio 事件循环中会阻塞
事件循环（社区有明确警告）。因此改用其 asyncio 分支 **`aiobreaker`**，`await
breaker.call_async(...)` 原生协程友好，并支持 async listener。

注意 `aiobreaker` 的失败语义：在**触发阈值的那一次**调用即抛 `CircuitBreakerError`
（而非先抛原始异常再于下一次打开），熔断打开后续调用持续抛 `CircuitBreakerError`。

## 后果

### 优势

- 实现与"精简本地 CLI"身份一致：启动 REPL/`--version` **不再监听任何端口**。
- 显著减少代码量与依赖（移除 `prometheus_client`、`opentelemetry-*` 整组可选依赖；
  audit 从约 502 行降到约 80 行）。
- 弹性组件交由成熟库维护，减少自研维护面；DI 注入使其可测、可替换。
- provider 差异内聚到各 provider 自身，循环不再知晓具体 provider 类型。

### 劣势

- 失去开箱即用的集群可观测性——若未来需要服务化部署需重新引入（届时应另立 ADR）。
- 审计不再具备防篡改保证——本地单用户场景下可接受，但不适用于对抗性合规审计。
- 引入两个新运行时依赖（`aiobreaker`、`aiolimiter`），但均为轻量、活跃维护的 MIT 库。

## 验证口径

- `codepilot --version` / 启动 REPL 不再监听任何端口。
- `rg "prometheus|opentelemetry|circuit_breaker_registry|llm_rate_limiter|isinstance.*AnthropicProvider"`
  在 `src/` 下零命中。
- `make lint && make typecheck && make test` 全绿，覆盖率 ≥ 80%。

