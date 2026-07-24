// AgentV2 注册表单元测试（Task 3: 重建 AgentRegistry 轻量版）。
//
// 覆盖：
// - 默认 list 返回 3 个内置 agent (build/plan/review)
// - defaultID = "build"
// - select 无参返回 build
// - select 有参返回指定 agent
// - select 不存在的 id 回退到 default
// - resolve 不存在的 id 抛 AgentNotFoundError
// - register 新 agent 后 list 包含
// - register 重复 id 抛 DuplicateAgentError
//
// 每次 Effect.provide(AgentV2Live) 构建全新 Layer scope，测试间状态隔离。
// 错误断言用 Effect.either 把 fail 转成 Either.Left，避免 FiberFailure 包装干扰 toBeInstanceOf。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  AgentV2,
  AgentV2Live,
  AgentNotFoundError,
  DuplicateAgentError,
} from '../agent-registry';

/** 提供 AgentV2Live 并运行到 Promise。 */
const run = <A, E>(eff: Effect.Effect<A, E, AgentV2>): Promise<A> =>
  Effect.runPromise(Effect.provide(eff, AgentV2Live) as unknown as Effect.Effect<A>);

describe('AgentV2: 内置 agent 注册表', () => {
  it('list 返回 3 个内置 agent (build/plan/review)', async () => {
    const ids = await run(
      Effect.gen(function* () {
        const svc = yield* AgentV2;
        const list = yield* svc.list();
        return list.map((a) => a.id).sort();
      }),
    );
    expect(ids).toEqual(['build', 'plan', 'review']);
  });

  it('defaultID = "build"', async () => {
    const svc = await run(AgentV2);
    expect(svc.defaultID).toBe('build');
  });

  it('select 无参返回 build', async () => {
    const def = await run(
      Effect.gen(function* () {
        const svc = yield* AgentV2;
        return yield* svc.select();
      }),
    );
    expect(def.id).toBe('build');
  });

  it('select 有参返回指定 agent', async () => {
    const def = await run(
      Effect.gen(function* () {
        const svc = yield* AgentV2;
        return yield* svc.select('plan');
      }),
    );
    expect(def.id).toBe('plan');
  });

  it('select 不存在的 id 回退到 default (build)', async () => {
    const def = await run(
      Effect.gen(function* () {
        const svc = yield* AgentV2;
        return yield* svc.select('nonexistent');
      }),
    );
    expect(def.id).toBe('build');
  });

  it('resolve 不存在的 id 抛 AgentNotFoundError', async () => {
    const result = await run(
      Effect.either(
        Effect.gen(function* () {
          const svc = yield* AgentV2;
          return yield* svc.resolve('ghost');
        }),
      ),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(AgentNotFoundError);
    }
  });

  it('register 新 agent 后 list 包含', async () => {
    const def = await run(
      Effect.gen(function* () {
        const svc = yield* AgentV2;
        yield* svc.register({ id: 'custom', name: 'Custom' });
        const list = yield* svc.list();
        return list.find((a) => a.id === 'custom');
      }),
    );
    expect(def?.id).toBe('custom');
    expect(def?.name).toBe('Custom');
  });

  it('register 重复 id 抛 DuplicateAgentError', async () => {
    const result = await run(
      Effect.either(
        Effect.gen(function* () {
          const svc = yield* AgentV2;
          yield* svc.register({ id: 'build', name: 'dup' });
        }),
      ),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(DuplicateAgentError);
    }
  });
});