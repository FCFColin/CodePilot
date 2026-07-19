// @codepilot/llm — Resilience 桶文件
//
// Task P3-11：压缩为纯 re-export，实际逻辑分布在：
// - rate-limiter.ts: 令牌桶限流
// - circuit-breaker.ts: 熔断器（CLOSED/OPEN/HALF_OPEN）
// - retry.ts: 瞬时错误检测 + 指数退避重试
// - failover.ts: 多 provider 故障切换（依赖 CircuitBreaker 管理 health）

export {
  makeRateLimiter,
  withRateLimiter,
  rateLimit,
  rateLimiterLayer,
  RateLimiter,
  RateLimiterError,
  type RateLimiterService,
  type RateLimiterOptions,
} from "./rate-limiter"

export {
  makeCircuitBreaker,
  withCircuitBreaker,
  circuitBreakerLayer,
  CircuitBreaker,
  CircuitBreakerOpenError,
  type CircuitBreakerService,
  type CircuitBreakerOptions,
  type CircuitBreakerState,
  type CircuitState,
} from "./circuit-breaker"

export {
  isTransientError,
  retryEffect,
  retry,
  type RetryOptions,
} from "./retry"