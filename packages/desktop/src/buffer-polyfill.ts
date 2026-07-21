// packages/desktop/src/buffer-polyfill.ts
//
// P5-2/fix-launcher-rendering: 最小 Buffer polyfill, 用于 Electron renderer (浏览器) 上下文.
//
// 背景:
//   - Electron renderer 配置为 sandbox: true + nodeIntegration: false + contextIsolation: true,
//     是纯浏览器上下文, 没有 Node.js 的 Buffer 全局.
//   - 但 @codepilot/shared/image/* (resizer.ts / validation.ts / clipboard.ts / store.ts)
//     和 desktop/src/renderer/hooks/usePasteHandler.ts 在模块顶层 / 函数体中直接使用 Buffer 全局.
//   - 在浏览器中执行这些代码会抛 `ReferenceError: Buffer is not defined`.
//
// 本 polyfill 仅覆盖 shared/image 实际调用的 Buffer API (通过 Grep 全量审计确认):
//   静态方法: from(data, encoding?) / alloc(length, fill?) / concat(list)
//   实例方法: toString(encoding?) / writeUInt32BE(value, offset) / readUInt32BE(offset)
//             equals(other) / copy(target, targetStart?, sourceStart?, sourceEnd?)
//   继承自 Uint8Array (无需实现): length / 索引访问 / subarray / slice / set / fill
//
// 注意: 此 polyfill 不实现 Node Buffer 的全部 API (如 writeInt32BE / readInt8 等未使用的方法).
// 仅保证 shared/image 在 renderer 中能正常加载与执行; 任何依赖完整 Buffer API 的代码路径
// (如 resizer.ts 的 PNG 缩放, 内部依赖 node:zlib) 在浏览器中已有 try/catch 降级处理.

// ============================================================================
// BufferPolyfill 实现
// ============================================================================

class BufferPolyfillBase extends Uint8Array {
  toString(encoding?: string): string {
    if (encoding === 'base64') {
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < this.byteLength; i += chunkSize) {
        const chunk = this.subarray(i, Math.min(i + chunkSize, this.byteLength));
        binary += String.fromCharCode.apply(null, Array.from(chunk));
      }
      return typeof btoa === 'function' ? btoa(binary) : encodeBase64Fallback(binary);
    }
    if (encoding === 'binary' || encoding === 'ascii') {
      let s = '';
      for (let i = 0; i < this.byteLength; i++) {
        s += String.fromCharCode(this[i]);
      }
      return s;
    }
    return new TextDecoder('utf-8').decode(this);
  }

  writeUInt32BE(value: number, offset: number): number {
    this[offset] = (value >>> 24) & 0xff;
    this[offset + 1] = (value >>> 16) & 0xff;
    this[offset + 2] = (value >>> 8) & 0xff;
    this[offset + 3] = value & 0xff;
    return offset + 4;
  }

  readUInt32BE(offset: number): number {
    return (
      ((this[offset] << 24) >>> 0) +
      (this[offset + 1] << 16) +
      (this[offset + 2] << 8) +
      this[offset + 3]
    );
  }

  equals(other: Uint8Array): boolean {
    if (this === other) return true;
    if (!other || this.byteLength !== other.byteLength) return false;
    for (let i = 0; i < this.byteLength; i++) {
      if (this[i] !== other[i]) return false;
    }
    return true;
  }

  copy(
    target: Uint8Array,
    targetStart: number = 0,
    sourceStart: number = 0,
    sourceEnd: number = this.byteLength,
  ): number {
    if (sourceStart < 0) sourceStart = 0;
    if (sourceEnd > this.byteLength) sourceEnd = this.byteLength;
    if (sourceStart >= sourceEnd) return 0;
    const bytesToCopy = sourceEnd - sourceStart;
    if (targetStart < 0) targetStart = 0;
    const available = target.byteLength - targetStart;
    const actualCopy = Math.min(bytesToCopy, available);
    if (actualCopy <= 0) return 0;
    for (let i = 0; i < actualCopy; i++) {
      target[targetStart + i] = this[sourceStart + i];
    }
    return actualCopy;
  }
}

function from(
  data: ArrayBuffer | ArrayBufferView | number[] | string,
  encoding?: 'base64' | 'utf-8' | 'utf8' | 'binary' | 'ascii',
): BufferPolyfill {
  if (typeof data === 'string') {
    if (encoding === 'base64') {
      const binary = typeof atob === 'function' ? atob(data) : decodeBase64Fallback(data);
      const result = new BufferPolyfill(binary.length);
      for (let i = 0; i < binary.length; i++) {
        result[i] = binary.charCodeAt(i) & 0xff;
      }
      return result;
    }
    const bytes = new TextEncoder().encode(data);
    const result = new BufferPolyfill(bytes.byteLength);
    result.set(bytes);
    return result;
  }
  if (data instanceof ArrayBuffer) {
    return new BufferPolyfill(data);
  }
  if (ArrayBuffer.isView(data)) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const result = new BufferPolyfill(bytes.byteLength);
    result.set(bytes);
    return result;
  }
  if (Array.isArray(data)) {
    const result = new BufferPolyfill(data.length);
    for (let i = 0; i < data.length; i++) {
      result[i] = data[i] & 0xff;
    }
    return result;
  }
  throw new TypeError('Unsupported data type for Buffer.from');
}

function alloc(length: number, fill: number = 0): BufferPolyfill {
  const buf = new BufferPolyfill(length);
  if (fill !== 0) {
    buf.fill(fill & 0xff);
  }
  return buf;
}

function concat(list: ReadonlyArray<Uint8Array | ArrayBuffer>): BufferPolyfill {
  let totalLength = 0;
  for (const item of list) {
    totalLength += item.byteLength;
  }
  const result = new BufferPolyfill(totalLength);
  let offset = 0;
  for (const item of list) {
    const bytes =
      item instanceof ArrayBuffer
        ? new Uint8Array(item)
        : new Uint8Array(item.buffer, item.byteOffset, item.byteLength);
    result.set(bytes, offset);
    offset += bytes.byteLength;
  }
  return result;
}

interface BufferPolyfill extends BufferPolyfillBase {}
const BufferPolyfill = Object.assign(
  BufferPolyfillBase as (new (length: number) => BufferPolyfill) & (new (buffer: ArrayBuffer) => BufferPolyfill),
  { from, alloc, concat },
);

// ============================================================================
// 兜底实现: 在极老环境 (无 atob / btoa) 中提供 base64 编解码
// ============================================================================

function decodeBase64Fallback(b64: string): string {
  const lookup = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const cleaned = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  let binary = '';
  for (let i = 0; i < cleaned.length; i += 4) {
    const c1 = lookup.indexOf(cleaned[i]);
    const c2 = lookup.indexOf(cleaned[i + 1]);
    const c3 = lookup.indexOf(cleaned[i + 2]);
    const c4 = lookup.indexOf(cleaned[i + 3]);
    binary += String.fromCharCode((c1 << 2) | (c2 >> 4));
    if (c3 !== 64 && cleaned[i + 2] !== '=') {
      binary += String.fromCharCode(((c2 & 15) << 4) | (c3 >> 2));
    }
    if (c4 !== 64 && cleaned[i + 3] !== '=') {
      binary += String.fromCharCode(((c3 & 3) << 6) | c4);
    }
  }
  return binary;
}

function encodeBase64Fallback(binary: string): string {
  const lookup = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let i = 0; i < binary.length; i += 3) {
    const b1 = binary.charCodeAt(i) & 0xff;
    const b2 = i + 1 < binary.length ? binary.charCodeAt(i + 1) & 0xff : -1;
    const b3 = i + 2 < binary.length ? binary.charCodeAt(i + 2) & 0xff : -1;
    result += lookup[b1 >> 2];
    result += lookup[((b1 & 3) << 4) | (b2 >> 4)];
    result += b2 === -1 ? '=' : lookup[((b2 & 15) << 2) | (b3 >> 6)];
    result += b3 === -1 ? '=' : lookup[b3 & 63];
  }
  return result;
}

// ============================================================================
// 注入到 globalThis (必须在所有其他模块加载前执行)
// ============================================================================

const g = globalThis as Record<string, unknown>;
if (typeof g.Buffer === 'undefined') {
  g.Buffer = BufferPolyfill;
}

export { BufferPolyfill as Buffer };
