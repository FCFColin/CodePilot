> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-004: 使用 tenacity 做异步重试

## 状态

已采纳

## 上下文

CodePilot 通过 HTTP 调用 LLM Provider API（OpenAI 兼容 / Anthropic），网络请求天然不可靠：超时、限流（429）、服务端错误（5xx）等瞬时故障频发。需要重试机制应对这些故障。

可选方案：

1. **手写重试循环** — 简单直接，但代码重复、不易组合
2. **tenacity** — 声明式重试库，支持异步、指数退避、可组合条件
3. **backoff** — 另一个重试库，API 风格不同，异步支持较弱

## 决策

选择 **tenacity**，封装为 `retry_with_backoff` 辅助函数（`resilience.py`）。

## 理由

1. **声明式 API**：`@retry(stop=stop_after_attempt(3), wait=wait_exponential(min=1, max=10), retry=retry_if_exception_type(...))` 一行声明重试策略，无需手写 while 循环和异常处理。

2. **原生 async 支持**：tenacity 的 `@retry` 装饰器直接支持 `async def` 函数，无需额外适配。CodePilot 的 Provider 调用全部是异步的。

3. **可组合的重试条件**：`retry_if_exception_type((TimeoutError, ConnectionError))` 精确指定触发重试的异常类型，避免对不可重试错误（如认证失败 401）做无意义重试。

4. **指数退避**：`wait_exponential(multiplier=1, min=1, max=10)` 实现退避间隔逐步增大（1s → 2s → 4s → 8s → 10s），避免在下游恢复期造成请求风暴。

5. **与熔断器配合**：`CircuitBreakerWrapper` 在连续失败达到阈值后熔断，`retry_with_backoff` 在熔断前做有限重试，两者互补：重试应对瞬时故障，熔断应对持续故障。

6. **行业验证**：tenacity 是 Python 生态最广泛使用的重试库（GitHub 6k+ stars），被 Kubernetes Python 客户端、AWS SDK 等项目采用。

## 后果

### 优势

- 重试逻辑声明式、可读性强
- 原生 async 支持，无适配成本
- 指数退避避免请求风暴
- 与熔断器互补，覆盖瞬时和持续故障
- 减少手写重试代码约 80%

### 劣势

- 引入外部依赖（`tenacity>=8.0`）
- 装饰器堆叠可能影响调试（异常栈中多出 tenacity 帧）
- `reraise=True` 配置下，最终异常是原始异常而非重试耗尽异常，可能混淆
- 全局重试策略不够灵活（当前 `retry_with_backoff` 为工厂函数，每次调用可自定义参数，已缓解）

