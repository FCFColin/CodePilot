> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-011: 使用 prometheus_client 进行指标采集

## 状态

Superseded

**Superseded-by**: ADR-014（strip-enterprise-infra）

> 本决策针对"企业级指标暴露"场景（HTTP `/metrics`、`/healthz`、`/readyz` 端点）。随着项目重新
> 定位为**精简本地 CLI**，本地单进程不需要 Prometheus 拉取模型，且常驻 HTTP 端口与"本地工具"
> 身份相悖。`metrics.py` 及所有 Prometheus 调用点已移除。详见 [ADR-014](014-strip-enterprise-infra.md)。

---

## （历史）状态

已采纳

## 上下文

CodePilot 需要采集运行时指标（工具调用次数/延迟、LLM API 请求量/延迟/token 用量、上下文压缩次数等），用于性能监控、容量规划和异常检测。核心需求：标准指标格式、低开销采集、灵活导出。

可选方案：

1. **自研指标系统** — 基于 dict 计数器 + 定时写入文件
2. **statsd/pstatsd** — UDP 协议指标推送，需部署 statsd 服务端
3. **prometheus_client** — Prometheus 官方 Python 客户端，支持推/拉两种模式
4. **OpenTelemetry Metrics** — CNCF 标准可观测性框架，覆盖 traces/metrics/logs

## 决策

选择 **prometheus_client**，用于运行时指标采集。

## 理由

1. **Prometheus 生态标准**：prometheus_client 输出 Prometheus 文本格式，与 Grafana、Alertmanager 等监控生态无缝集成，无需额外适配。

2. **轻量级**：prometheus_client 核心仅提供 Counter/Gauge/Histogram/Summary 四种指标类型，依赖极少，不引入 OpenTelemetry 的完整 SDK（约 10MB）。

3. **灵活导出模式**：
   - 拉模式：启动 HTTP server（`start_http_server(8000)`），Prometheus 主动抓取
   - 推模式：`push_to_gateway()` 适用于短生命周期进程
   - 进程内查询：`registry.get_sample_value()` 直接读取指标值

4. **与 OpenTelemetry 互补**：项目已选择 OpenTelemetry 处理 traces（ADR-005），prometheus_client 专注 metrics，两者职责清晰。OpenTelemetry Metrics SDK 目前 Python 实现尚不成熟（beta 阶段），prometheus_client 是生产就绪的选择。

5. **低开销**：指标采集基于内存原子操作，无 I/O 阻塞，对主循环性能影响 < 0.1%。

6. **不选自研指标系统的理由**：自研系统需自行处理并发安全、时间窗口聚合、格式导出等问题，重复造轮子且不可靠。

## 后果

### 优势

- Prometheus 生态标准，Grafana 可视化开箱即用
- 轻量依赖，不引入 OpenTelemetry Metrics 的完整 SDK
- 四种指标类型覆盖所有监控场景（计数/仪表/直方图/摘要）
- 与 OpenTelemetry traces 互补，不冲突

### 劣势

- 与 Prometheus 绑定，若未来迁移到其他监控系统需适配
- Histogram 默认桶边界针对 HTTP 延迟设计，LLM API 延迟需自定义桶边界
- 多进程模式需使用 `multiprocess` 模式，增加部署复杂度

