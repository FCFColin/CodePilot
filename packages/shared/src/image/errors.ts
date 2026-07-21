/**
 * 图像处理错误类型（plain Error class，不依赖 effect）。
 *
 * shared 包不引入 effect 依赖，因此错误类型是普通 class extends Error。
 * core 包的 Effect 路径在调用 shared 函数时用 Effect.try 捕获并转为
 * Schema.TaggedError。
 */

/** 图像缩放失败（无法在纯 TS 中处理）。 */
export class ImageResizeError extends Error {
  constructor(opts: { message: string; cause?: unknown }) {
    super(opts.message);
    this.name = 'ImageResizeError';
    if (opts.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

/** 图像存储失败（IO 错误）。 */
export class ImageStoreError extends Error {
  constructor(opts: { message: string; path?: string; cause?: unknown }) {
    super(opts.message);
    this.name = 'ImageStoreError';
    if (opts.path !== undefined) {
      (this as { path?: string }).path = opts.path;
    }
    if (opts.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

/** 剪贴板读取失败。 */
export class ClipboardReadError extends Error {
  constructor(opts: { message: string; platform?: string; cause?: unknown }) {
    super(opts.message);
    this.name = 'ClipboardReadError';
    if (opts.platform !== undefined) {
      (this as { platform?: string }).platform = opts.platform;
    }
    if (opts.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}
