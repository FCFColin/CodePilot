import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { ApprovalService, ApprovalLive, queuePrompt } from '../approval';
import { ApprovalError } from '../types';
import { YOLO_CONFIRMATION_TEXT } from '../types';

const REQUIRES = ['file_write', 'shell_exec'];

const runWithService = async <A>(
  answers: string[],
  requireApprovalFor: string[] = REQUIRES,
  fn: (a: typeof ApprovalService.Service) => Effect.Effect<A, ApprovalError>,
) => {
  const q = queuePrompt(answers);
  const layer = ApprovalLive({ requireApprovalFor, prompt: q.prompt });
  return Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const a = yield* ApprovalService;
        return yield* fn(a);
      }),
      layer,
    ) as Effect.Effect<A>,
  );
};

describe('ApprovalService Y/N/A/! + YOLO', () => {
  it('approves when operation not in requireApprovalFor', async () => {
    const r = await runWithService([], REQUIRES, (a) => a.request('read'));
    expect(r).toBe(true);
  });

  it("approves on 'yes' (Y)", async () => {
    const r = await runWithService(['y'], REQUIRES, (a) =>
      a.request('file_write', { path: '/tmp/x' }),
    );
    expect(r).toBe(true);
  });

  it("rejects on 'no' (N)", async () => {
    const r = await runWithService(['n'], REQUIRES, (a) =>
      a.request('file_write', { path: '/tmp/x' }),
    );
    expect(r).toBe(false);
  });

  it("approves and auto-approves subsequent on 'always' (A)", async () => {
    const r = await runWithService(['a'], REQUIRES, (a) =>
      Effect.gen(function* () {
        const r1 = yield* a.request('file_write');
        const r2 = yield* a.request('file_write');
        return [r1, r2];
      }),
    );
    expect(r[0]).toBe(true);
    expect(r[1]).toBe(true);
  });

  it("rejects and auto-rejects subsequent on 'never'", async () => {
    const r = await runWithService(['never'], REQUIRES, (a) =>
      Effect.gen(function* () {
        const r1 = yield* a.request('file_write');
        const r2 = yield* a.request('file_write');
        return [r1, r2];
      }),
    );
    expect(r[0]).toBe(false);
    expect(r[1]).toBe(false);
  });

  it('YOLO mode (!) with correct confirmation approves and enables YOLO', async () => {
    const r = await runWithService(['!', YOLO_CONFIRMATION_TEXT], REQUIRES, (a) =>
      Effect.gen(function* () {
        const r1 = yield* a.request('file_write');
        const r2 = yield* a.request('shell_exec');
        return [r1, r2];
      }),
    );
    expect(r[0]).toBe(true);
    expect(r[1]).toBe(true);
  });

  it('YOLO mode (!) with wrong confirmation does not enable', async () => {
    const r = await runWithService(['!', 'wrong text', 'n'], REQUIRES, (a) =>
      Effect.gen(function* () {
        const r1 = yield* a.request('file_write');
        return r1;
      }),
    );
    // 确认失败后进入无效选择重新提示, 第二个答案 "n" 拒绝
    expect(r).toBe(false);
  });

  it('re-prompts on invalid choice then accepts', async () => {
    const r = await runWithService(['xyz', 'y'], REQUIRES, (a) => a.request('file_write'));
    expect(r).toBe(true);
  });

  it('enableYoloMode enables YOLO (subsequent all approved)', async () => {
    const r = await runWithService([], REQUIRES, (a) =>
      Effect.gen(function* () {
        yield* a.enableYoloMode();
        const isYolo = yield* a.isYoloMode();
        const r1 = yield* a.request('file_write');
        return [isYolo, r1];
      }),
    );
    expect(r[0]).toBe(true);
    expect(r[1]).toBe(true);
  });

  it('confirmYoloMode returns true on correct text', async () => {
    const r = await runWithService([], REQUIRES, (a) => a.confirmYoloMode(YOLO_CONFIRMATION_TEXT));
    expect(r).toBe(true);
  });

  it('confirmYoloMode returns false on wrong text', async () => {
    const r = await runWithService([], REQUIRES, (a) => a.confirmYoloMode('wrong'));
    expect(r).toBe(false);
  });

  it('disableYoloMode turns off YOLO', async () => {
    const r = await runWithService([], REQUIRES, (a) =>
      Effect.gen(function* () {
        yield* a.enableYoloMode();
        yield* a.disableYoloMode();
        return yield* a.isYoloMode();
      }),
    );
    expect(r).toBe(false);
  });
});
