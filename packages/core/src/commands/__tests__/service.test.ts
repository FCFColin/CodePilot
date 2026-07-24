// CommandV2 Service 单测 (Task 2.6)
// 覆盖 register/get/list/update/remove/transform + 错误路径。
// 每个 runWith 提供独立 CommandV2Live（Ref 状态隔离）。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  CommandV2,
  CommandV2Live,
  DuplicateCommand,
  CommandNotFound,
  type CommandInfo,
} from '../service';

const runWith = <A, E>(effect: Effect.Effect<A, E, CommandV2>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, CommandV2Live));

// 用 Effect.either 把 fail 转为 Either.Left，避免 FiberFailure 包装导致 instanceof 失效
const runEither = <A, E>(effect: Effect.Effect<A, E, CommandV2>) =>
  Effect.runPromise(Effect.either(Effect.provide(effect, CommandV2Live)));

const sample = (name: string): CommandInfo => ({
  name,
  description: `${name} 命令`,
  template: `---\nname: ${name}\n---\nbody`,
});

describe('CommandV2 register/get/list', () => {
  it('register 后 get 返回命令定义', async () => {
    const cmd = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('init'));
        return yield* svc.get('init');
      }),
    );
    expect(cmd?.name).toBe('init');
    expect(cmd?.description).toBe('init 命令');
  });

  it('register 后 list 包含该命令', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('build'));
        return yield* svc.list();
      }),
    );
    expect(list.some((c) => c.name === 'build')).toBe(true);
  });

  it('重复 register 同名抛 DuplicateCommand', async () => {
    const result = await runEither(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('dup'));
        yield* svc.register(sample('dup'));
      }),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(DuplicateCommand);
    }
  });
});

describe('CommandV2 update', () => {
  it('update 修改已有命令', async () => {
    const cmd = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('up'));
        yield* svc.update('up', { description: 'updated' });
        return yield* svc.get('up');
      }),
    );
    expect(cmd?.description).toBe('updated');
    expect(cmd?.name).toBe('up');
  });

  it('update 不存在的命令抛 CommandNotFound', async () => {
    const result = await runEither(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.update('nope', { description: 'x' });
      }),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(CommandNotFound);
    }
  });
});

describe('CommandV2 remove', () => {
  it('remove 移除命令', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('rm'));
        yield* svc.remove('rm');
        return yield* svc.list();
      }),
    );
    expect(list.some((c) => c.name === 'rm')).toBe(false);
  });

  it('remove 不存在的命令抛 CommandNotFound', async () => {
    const result = await runEither(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.remove('nope');
      }),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(CommandNotFound);
    }
  });
});

describe('CommandV2 transform', () => {
  it('草稿事务：更新多个命令后原子提交', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('a'));
        yield* svc.register(sample('b'));
        return yield* svc.transform((draft) =>
          Effect.gen(function* () {
            yield* draft.update('a', { description: 'A2' });
            yield* draft.update('b', { description: 'B2' });
            yield* draft.set(sample('c'));
            return draft.list();
          }),
        );
      }),
    );
    const names = result.map((c) => c.name).sort();
    expect(names).toEqual(['a', 'b', 'c']);
    const desc = Object.fromEntries(result.map((c) => [c.name, c.description]));
    expect(desc.a).toBe('A2');
    expect(desc.b).toBe('B2');
  });

  it('事务提交后 get 反映变更', async () => {
    const cmd = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('t'));
        yield* svc.transform((draft) =>
          Effect.gen(function* () {
            yield* draft.update('t', { description: 'transformed' });
          }),
        );
        return yield* svc.get('t');
      }),
    );
    expect(cmd?.description).toBe('transformed');
  });

  it('草稿 set 重复名抛 DuplicateCommand', async () => {
    const result = await runEither(
      Effect.gen(function* () {
        const svc = yield* CommandV2;
        yield* svc.register(sample('exist'));
        yield* svc.transform((draft) =>
          Effect.gen(function* () {
            yield* draft.set(sample('exist'));
          }),
        );
      }),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(DuplicateCommand);
    }
  });
});
