import { Schema } from '@effect/schema';
import { Context, Duration, Effect, Layer, Ref } from 'effect';

export interface RateLimiterOptions {
  readonly count: number;
  readonly periodMs: number;
}

export interface RateLimiterService {
  readonly options: RateLimiterOptions;
  readonly acquire: Effect.Effect<void>;
  readonly getCount: Effect.Effect<number>;
}

export class RateLimiter extends Context.Tag('LlmRateLimiter')<RateLimiter, RateLimiterService>() {}

export class RateLimiterError extends Schema.TaggedError<RateLimiterError>()('RateLimiterError', {
  message: Schema.String,
}) {}

export function makeRateLimiter(options: RateLimiterOptions): Effect.Effect<RateLimiterService> {
  return Effect.gen(function* () {
    const timestamps = yield* Ref.make<ReadonlyArray<number>>([]);

    const tryAcquire = Effect.gen(function* () {
      const now = Date.now();
      const windowStart = now - options.periodMs;

      const validCount = yield* Ref.modify(timestamps, (arr) => {
        const valid = arr.filter((t) => t > windowStart);
        return [valid.length, valid] as const;
      });

      if (validCount < options.count) {
        yield* Ref.update(timestamps, (arr) => [...arr, now]);
        return true as const;
      }

      const current = yield* Ref.get(timestamps);
      const earliest = current[0];
      const waitMs = options.periodMs - (now - earliest) + 1;
      if (waitMs > 0) {
        yield* Effect.sleep(Duration.millis(waitMs));
      }
      return false as const;
    });

    const acquire = Effect.gen(function* () {
      let acquired = false;
      while (!acquired) {
        acquired = yield* tryAcquire;
      }
    });

    const getCount = Effect.gen(function* () {
      const now = Date.now();
      const windowStart = now - options.periodMs;
      const arr = yield* Ref.get(timestamps);
      return arr.filter((t) => t > windowStart).length;
    });

    return { options, acquire, getCount } as RateLimiterService;
  });
}

export function withRateLimiter<A, E, R>(
  self: Effect.Effect<A, E, R>,
  limiter: RateLimiterService,
): Effect.Effect<A, E, R> {
  return Effect.gen(function* () {
    yield* limiter.acquire;
    return yield* self;
  });
}

export function rateLimit<A, E, R>(
  self: Effect.Effect<A, E, R>,
  options: RateLimiterOptions,
): Effect.Effect<A, E, R> {
  const ref = { current: null as RateLimiterService | null };

  return Effect.gen(function* () {
    if (!ref.current) {
      ref.current = yield* makeRateLimiter(options);
    }
    return yield* withRateLimiter(self, ref.current);
  });
}

export function rateLimiterLayer(options: RateLimiterOptions) {
  return Layer.effect(RateLimiter, makeRateLimiter(options));
}
