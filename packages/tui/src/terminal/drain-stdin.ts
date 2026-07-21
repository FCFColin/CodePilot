// drain-stdin.ts — 退出时清理 stdin 残留字节 (Task 19.7)
//
// 设计依据: Task 19 spec
//   - TUI 退出时 stdin 可能有残留字节 (用户快速按键 / IME 组合未完成 / paste 部分到达)
//   - 残留字节若不清理, 会泄漏到 shell (出现 "ghost commands")
//   - drain: 同步读取所有可用字节
//   - drainWithTimeout: 异步等待 + 超时 (防止 stdin 阻塞)
//
// 来源:
//   - Node.js ReadStream API (readableLength / read() / 'readable' 事件)
//   - .reference/langcli/src/ink/clearTerminal.ts (退出清理参考)
//
// 生命周期: 用 Effect.scoped 在 TUI 退出时自动 drain
//   (调用方在 Effect.scoped 中使用, scope 退出时 finalizer 自动调用 drain)

import { Effect, Scope, Duration, Option } from 'effect';

// ---------------------------------------------------------------------------
// DrainStdin 接口
// ---------------------------------------------------------------------------

export interface DrainStdin {
  /** 退出时清理残留字节 (同步读取所有可用字节) */
  readonly drain: () => Effect.Effect<readonly Uint8Array[]>;
  /** 带超时的 drain (异步等待 'readable' 事件, 防止 stdin 阻塞) */
  readonly drainWithTimeout: (ms: number) => Effect.Effect<readonly Uint8Array[]>;
}

// ---------------------------------------------------------------------------
// 工厂函数
// ---------------------------------------------------------------------------

/**
 * 创建 DrainStdin。
 *
 * 长生命资源（stdin drain finalizer）由返回 Effect 的 Scope 管理:
 * 调用方在 Effect.scoped 中使用, scope 退出时自动 drain。
 *
 * 参数:
 *   - stdin: 可选, 默认 process.stdin (NodeJS.ReadStream)
 *
 * 注意: 若 stdin 已被销毁或非 TTY (测试环境), drain 返回 []。
 */
export function makeDrainStdin(opts: {
  stdin?: NodeJS.ReadStream;
}): Effect.Effect<DrainStdin, never, Scope.Scope> {
  return Effect.gen(function* () {
    const stdin = opts.stdin ?? process.stdin;

    // 同步读取所有可用字节
    const drainSync = (): Uint8Array[] => {
      // stdin 可能已销毁或非可读状态
      const s = stdin as unknown as {
        readableLength?: number;
        read?: (size?: number) => Buffer | null;
        destroyed?: boolean;
        readable?: boolean;
      };
      if (s.destroyed === true || s.readable === false) return [];
      if (typeof s.read !== 'function') return [];
      if (!s.readableLength || s.readableLength === 0) return [];

      const chunks: Uint8Array[] = [];
      while (s.readableLength! > 0) {
        const chunk = s.read!();
        if (chunk === null) break;
        // Buffer → Uint8Array (零拷贝: 共享底层 ArrayBuffer)
        chunks.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      }
      return chunks;
    };

    // 异步 drain: 同步读取 + 等待 'readable' 事件 (带超时)
    const drainAsync = (ms: number): Effect.Effect<readonly Uint8Array[]> => {
      // 先同步 drain 当前可用字节
      const initialChunks = drainSync();

      // 若 stdin 无更多数据到达 (非 flowing / 已 ended), 直接返回
      const s = stdin as unknown as {
        readableFlowing?: boolean | null;
        readableEnded?: boolean;
        destroyed?: boolean;
      };
      if (s.destroyed === true || s.readableEnded === true) {
        return Effect.succeed(initialChunks);
      }

      // 异步等待 'readable' 事件, 带超时
      return Effect.async<readonly Uint8Array[]>((resume) => {
        const collected: Uint8Array[] = [...initialChunks];

        const onReadable = () => {
          const more = drainSync();
          collected.push(...more);
        };

        const s2 = stdin as unknown as {
          on?: (event: string, cb: () => void) => void;
          off?: (event: string, cb: () => void) => void;
        };

        s2.on?.('readable', onReadable);

        // 超时后完成, 返回已收集的字节
        const timer = setTimeout(() => {
          s2.off?.('readable', onReadable);
          resume(Effect.succeed(collected));
        }, ms);

        // 返回取消逻辑
        return Effect.sync(() => {
          clearTimeout(timer);
          s2.off?.('readable', onReadable);
        });
      }).pipe(
        // Effect.timeoutOption 兜底: 若 async 回调未在 ms 内完成, 强制返回已收集的字节
        // timeoutOption 返回 Option<readonly Uint8Array[]>, None 表示超时
        Effect.timeoutOption(Duration.millis(ms)),
        Effect.map((opt) => Option.getOrElse(opt, () => initialChunks as readonly Uint8Array[])),
      );
    };

    const manager: DrainStdin = {
      drain: () => Effect.sync(() => drainSync() as readonly Uint8Array[]),

      drainWithTimeout: (ms) => drainAsync(ms),
    };

    // 注册 finalizer: scope 退出时自动 drain
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        try {
          drainSync();
        } catch {
          // 静默失败: stdin 可能已销毁
        }
      }),
    );

    return manager;
  });
}
