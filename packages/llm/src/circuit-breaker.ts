import { Schema } from '@effect/schema';
import { Context, Duration, Effect, Layer, Ref, Schedule } from 'effect';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerState {
  readonly state: CircuitState;
  readonly failureCount: number;
  readonly lastFailureAt: number;
  readonly openedAt: number;
}

export interface CircuitBreakerOptions {
  readonly failMax?: number;
  readonly resetTimeoutMs?: number;
  readonly name?: string;
}

export class CircuitBreakerOpenError extends Schema.TaggedError<CircuitBreakerOpenError>()(
  'CircuitBreakerOpenError',
  { message: Schema.String },
) {}

const defaultBreakerOptions: Required<CircuitBreakerOptions> = {
  failMax: 5,
  resetTimeoutMs: 60_000,
  name: 'default',
};

export interface CircuitBreakerService {
  readonly name: string;
  readonly allowCall: Effect.Effect<boolean>;
  readonly recordSuccess: Effect.Effect<void>;
  readonly recordFailure: Effect.Effect<void>;
  readonly getState: Effect.Effect<CircuitBreakerState>;
}

export class CircuitBreaker extends Context.Tag('LlmCircuitBreaker')<
  CircuitBreaker,
  CircuitBreakerService
>() {}

export function makeCircuitBreaker(
  options: CircuitBreakerOptions = {},
): Effect.Effect<CircuitBreakerService, never, never> {
  const opts = { ...defaultBreakerOptions, ...options };
  return Ref.make<CircuitBreakerState>({
    state: 'CLOSED' as const,
    failureCount: 0,
    lastFailureAt: 0,
    openedAt: 0,
  }).pipe(
    Effect.map((ref): CircuitBreakerService => {
      const now = () => Date.now();
      return {
        name: opts.name,
        allowCall: Effect.gen(function* () {
          const state = yield* Ref.get(ref);
          if (state.state === 'CLOSED') return true;
          if (state.state === 'OPEN') {
            const elapsed = now() - state.openedAt;
            if (elapsed >= opts.resetTimeoutMs) {
              yield* Ref.set(ref, { ...state, state: 'HALF_OPEN' as const });
              return true;
            }
            return false;
          }
          return true;
        }),
        recordSuccess: Ref.set(ref, {
          state: 'CLOSED' as const,
          failureCount: 0,
          lastFailureAt: 0,
          openedAt: 0,
        }),
        recordFailure: Effect.gen(function* () {
          const state = yield* Ref.get(ref);
          const t = now();
          if (state.state === 'HALF_OPEN') {
            yield* Ref.set(ref, {
              ...state,
              state: 'OPEN' as const,
              failureCount: 1,
              openedAt: t,
              lastFailureAt: t,
            });
            return;
          }
          const failureCount = state.failureCount + 1;
          if (failureCount >= opts.failMax) {
            yield* Ref.set(ref, {
              state: 'OPEN' as const,
              failureCount,
              openedAt: t,
              lastFailureAt: t,
            });
          } else {
            yield* Ref.set(ref, { ...state, failureCount, lastFailureAt: t });
          }
        }),
        getState: Ref.get(ref),
      };
    }),
  );
}

export function withCircuitBreaker<A, E, R>(
  self: Effect.Effect<A, E, R>,
  breaker: CircuitBreakerService,
): Effect.Effect<A, E | CircuitBreakerOpenError, R> {
  return Effect.gen(function* () {
    const allowed = yield* breaker.allowCall;
    if (!allowed) {
      yield* Effect.fail(
        new CircuitBreakerOpenError({ message: `熔断器开启，请求被拒绝: ${breaker.name}` }),
      );
    }
    return yield* self.pipe(
      Effect.tap(() => breaker.recordSuccess),
      Effect.tapError(() => breaker.recordFailure),
    );
  });
}

export function circuitBreakerLayer(options: CircuitBreakerOptions = {}) {
  return Layer.effect(CircuitBreaker, makeCircuitBreaker(options));
}
